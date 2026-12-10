// DV PDF Tools — motor de utilidades PDF (unir, dividir, extraer páginas, comprimir).
// Todo se hace en local con pdf.js; ningún archivo sale del equipo.
import * as pdfjs from './build/pdf.mjs';
import { postprocesar } from './pdfpost.js';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('build/pdf.worker.mjs', import.meta.url).href;

export const PDFJS_VERSION = pdfjs.version;
export { pdfjs };

const DOC_OPTS = {
  cMapUrl: new URL('web/cmaps/', import.meta.url).href,
  cMapPacked: true,
  standardFontDataUrl: new URL('web/standard_fonts/', import.meta.url).href,
  iccUrl: new URL('web/iccs/', import.meta.url).href,
  wasmUrl: new URL('web/wasm/', import.meta.url).href,
  isEvalSupported: false,
};

/** Error con mensaje en español pensado para mostrarse tal cual. */
export class DvError extends Error {
  constructor(msg, code) { super(msg); this.code = code || 'error'; }
}

const copy = (u8) => (u8 instanceof Uint8Array ? u8.slice() : new Uint8Array(u8));

/** Libera un documento abierto con abrir(). */
export function cerrar(pdf) {
  try { const t = pdf && pdf.loadingTask; if (t) t.destroy(); else if (pdf && pdf.cleanup) pdf.cleanup(); } catch (_) { /* nada */ }
}

export function esPdf(bytes) {
  // La cabecera %PDF- puede aparecer dentro de los primeros 1024 bytes.
  const n = Math.min(bytes.length, 1024);
  for (let i = 0; i + 4 < n; i++) {
    if (bytes[i] === 0x25 && bytes[i + 1] === 0x50 && bytes[i + 2] === 0x44 && bytes[i + 3] === 0x46 && bytes[i + 4] === 0x2d) return true;
  }
  return false;
}

/** Abre un PDF. Lanza DvError('password') si pide contraseña (o es incorrecta). */
export async function abrir(bytes, password) {
  if (!esPdf(bytes)) throw new DvError('No parece un PDF válido.', 'invalido');
  const task = pdfjs.getDocument({ ...DOC_OPTS, data: copy(bytes), password: password || undefined });
  try {
    const pdf = await task.promise;
    return pdf;
  } catch (e) {
    try { task.destroy(); } catch (_) { /* nada */ }
    if (e && e.name === 'PasswordException') {
      throw new DvError(e.code === 2 ? 'Contraseña incorrecta.' : 'Este PDF está protegido con contraseña.', 'password');
    }
    throw new DvError('No se puede leer este PDF (¿está dañado?).', 'invalido');
  }
}

/** Información básica de un PDF. */
export async function inspeccionar(bytes, password) {
  const pdf = await abrir(bytes, password);
  try {
    const page = await pdf.getPage(1);
    const vp = page.getViewport({ scale: 1 });
    let titulo = '';
    try { const m = await pdf.getMetadata(); titulo = (m.info && m.info.Title) || ''; } catch (_) { /* nada */ }
    return { paginas: pdf.numPages, ancho: vp.width, alto: vp.height, titulo, tamano: bytes.length };
  } finally {
    cerrar(pdf);
  }
}

/**
 * Interpreta un texto de páginas ("1-3, 5, 8-") y devuelve índices (base 0) en el orden indicado.
 * "todas" o vacío = todas. Se permiten rangos inversos ("5-1") y repeticiones.
 */
export function parsearPaginas(texto, total) {
  const t = String(texto == null ? '' : texto).trim().toLowerCase();
  if (!t || t === 'todas' || t === 'todo' || t === 'all' || t === '*') return Array.from({ length: total }, (_, i) => i);
  const out = [];
  for (const parteRaw of t.split(/[,;\s]+/)) {
    const parte = parteRaw.trim();
    if (!parte) continue;
    let m;
    if ((m = /^(\d+)$/.exec(parte))) {
      const a = +m[1];
      if (a < 1 || a > total) throw new DvError(`La página ${a} no existe (el PDF tiene ${total}).`, 'rango');
      out.push(a - 1);
    } else if ((m = /^(\d*)\s*[-–—]\s*(\d*)$/.exec(parte)) && (m[1] || m[2])) {
      const a = m[1] ? +m[1] : 1;
      const b = m[2] ? +m[2] : total;
      if (a < 1 || a > total) throw new DvError(`La página ${a} no existe (el PDF tiene ${total}).`, 'rango');
      if (b < 1 || b > total) throw new DvError(`La página ${b} no existe (el PDF tiene ${total}).`, 'rango');
      if (a <= b) for (let i = a; i <= b; i++) out.push(i - 1);
      else for (let i = a; i >= b; i--) out.push(i - 1);
    } else {
      throw new DvError(`No entiendo «${parteRaw}». Usa algo como 1-3, 5, 8-`, 'rango');
    }
  }
  if (!out.length) throw new DvError('No has indicado ninguna página.', 'rango');
  return out;
}

/** Texto compacto "1-3, 5, 8-10" a partir de índices base 0 (solo para nombres/mensajes). */
export function resumirPaginas(indices) {
  const partes = [];
  let i = 0;
  while (i < indices.length) {
    let j = i;
    while (j + 1 < indices.length && indices[j + 1] === indices[j] + 1) j++;
    partes.push(j > i ? `${indices[i] + 1}-${indices[j] + 1}` : `${indices[i] + 1}`);
    i = j + 1;
  }
  return partes.join(', ');
}

/**
 * Construye un PDF nuevo.
 * fuentes: [{ bytes, password?, paginas?: number[] (índices base 0; por defecto todas) }]
 * Devuelve Uint8Array.
 */
export async function construir(fuentes, { progreso, imagenes = null, soloSiMenor = false } = {}) {
  if (!fuentes.length) throw new DvError('No hay nada que procesar.', 'vacio');
  const pdf0 = await abrir(fuentes[0].bytes, fuentes[0].password);
  try {
    const infos = [];
    let slot = 0;
    for (let f = 0; f < fuentes.length; f++) {
      const src = fuentes[f];
      let numPaginas;
      if (f === 0) numPaginas = pdf0.numPages;
      else {
        const p = await abrir(src.bytes, src.password);
        numPaginas = p.numPages;
        cerrar(p);
      }
      const lista = src.paginas || Array.from({ length: numPaginas }, (_, i) => i);
      if (!lista.length) continue;
      for (const i of lista) {
        if (i < 0 || i >= numPaginas) throw new DvError('Página fuera de rango.', 'rango');
      }
      const doc = f === 0 ? null : copy(src.bytes);
      const base = f === 0 ? {} : { password: src.password || undefined };
      const ascendente = lista.every((v, k) => k === 0 || v > lista[k - 1]);
      if (ascendente) {
        infos.push({ ...base, document: doc, includePages: lista, pageIndices: lista.map((_, k) => slot + k) });
        slot += lista.length;
      } else {
        // Orden libre o repetidas: una entrada por página.
        for (const i of lista) {
          infos.push({ ...base, document: doc === null ? null : copy(src.bytes), includePages: [i], pageIndices: [slot++] });
        }
      }
    }
    if (!infos.length) throw new DvError('No hay páginas que procesar.', 'vacio');
    if (progreso) progreso(0.1);
    const res = await pdf0.extractPages(infos);
    if (!res || !res.length) throw new DvError('No se pudo generar el PDF (¿alguno de los archivos está dañado o protegido?).', 'fallo');
    const base = res instanceof Uint8Array ? res : new Uint8Array(res);
    // Metadatos del primer archivo (pdf.js los reemplaza por "anonymous/Firefox").
    let info = {};
    try {
      const m = await pdf0.getMetadata();
      const i = (m && m.info) || {};
      info = { Title: i.Title, Author: i.Author, Subject: i.Subject, Keywords: i.Keywords, Creator: i.Creator };
      if (typeof i.CreationDate === 'string' && i.CreationDate) info.CreationDate = '(' + i.CreationDate.replace(/([\\()])/g, '\\$1') + ')';
    } catch (_) { /* sin metadatos */ }
    const post = await postprocesar(base, {
      info,
      imagenes,
      progreso: progreso ? (f) => progreso(0.2 + 0.8 * f) : null,
    });
    construir.ultimo = post;
    if (progreso) progreso(1);
    return post.bytes;
  } finally {
    cerrar(pdf0);
  }
}

/** Une varios PDFs (en el orden dado). */
export function unir(fuentes, opts) {
  return construir(fuentes, opts);
}

/** Extrae las páginas indicadas de un PDF a un PDF nuevo. */
export function extraer(fuente, indices, opts) {
  return construir([{ ...fuente, paginas: indices }], opts);
}

/**
 * Divide un PDF en varios. grupos: array de arrays de índices (base 0).
 * Devuelve [{ indices, bytes }].
 */
export async function dividir(fuente, grupos, { progreso } = {}) {
  const out = [];
  for (let g = 0; g < grupos.length; g++) {
    const bytes = await construir([{ ...fuente, paginas: grupos[g] }]);
    out.push({ indices: grupos[g], bytes });
    if (progreso) progreso((g + 1) / grupos.length);
  }
  return out;
}

/** Grupos para dividir: modo 'cada' (cada N páginas), 'rangos' ("1-3; 4-6; 7-"), 'una' (una por página). */
export function gruposDeDivision(modo, total, valor) {
  if (modo === 'una') return Array.from({ length: total }, (_, i) => [i]);
  if (modo === 'cada') {
    const n = Math.max(1, Math.floor(+valor || 1));
    const g = [];
    for (let i = 0; i < total; i += n) g.push(Array.from({ length: Math.min(n, total - i) }, (_, k) => i + k));
    return g;
  }
  // rangos separados por ; o salto de línea
  const partes = String(valor || '').split(/[;\n]+/).map((s) => s.trim()).filter(Boolean);
  if (!partes.length) throw new DvError('Indica los rangos, por ejemplo: 1-3; 4-6; 7-', 'rango');
  return partes.map((p) => parsearPaginas(p, total));
}

/** Niveles de compresión. dpi = resolución máxima equivalente a página completa. */
export const NIVELES = {
  1: { nombre: 'Suave', imagenes: null },
  2: { nombre: 'Equilibrada', dpi: 150, calidad: 0.75 },
  3: { nombre: 'Máxima', dpi: 96, calidad: 0.5 },
};

/**
 * Comprime un PDF conservando texto, enlaces y marcadores (solo se recomprimen imágenes).
 * Devuelve { bytes, antes, despues, ahorro, sinCambios, imagenes:{total,reducidas} }.
 */
export async function comprimir(fuente, nivel, { progreso } = {}) {
  const cfg = NIVELES[nivel] || NIVELES[2];
  let imagenes = null;
  if (cfg.dpi) {
    const pdf = await abrir(fuente.bytes, fuente.password);
    let maxPt = 0;
    try {
      for (let i = 1; i <= pdf.numPages; i++) {
        const pg = await pdf.getPage(i);
        const [x0, y0, x1, y1] = pg.view;
        maxPt = Math.max(maxPt, Math.abs(x1 - x0), Math.abs(y1 - y0));
      }
    } finally { cerrar(pdf); }
    imagenes = { maxLado: Math.round((maxPt * cfg.dpi) / 72), calidad: cfg.calidad, minPixeles: 60000, maxPixeles: 60e6, fuerzaJpeg: false };
  }
  const bytes = await construir([{ ...fuente }], { progreso, imagenes });
  const post = construir.ultimo || {};
  const antes = fuente.bytes.length;
  const sinCambios = bytes.length >= antes;
  return {
    bytes: sinCambios ? null : bytes,
    antes,
    despues: sinCambios ? antes : bytes.length,
    ahorro: sinCambios ? 0 : antes - bytes.length,
    sinCambios,
    imagenes: post.imagenes || { total: 0, reducidas: 0, ahorro: 0 },
    aviso: post.aviso || null,
  };
}

// Crear PDF a partir de imágenes
export { imagenesAPdf, esImagen, tipoImagen, ImgError, CALIDADES as CALIDADES_IMG } from './imgpdf.js';
