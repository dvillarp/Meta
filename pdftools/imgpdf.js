// DV PDF Tools — crear un PDF a partir de imágenes (JPG, PNG, WebP, GIF, BMP…).
// Todo en local. Los JPEG sin cambios se incrustan tal cual; el resto se decodifica y se guarda como JPEG.

const enc = new TextEncoder();

export class ImgError extends Error {
  constructor(msg, code) { super(msg); this.code = code || 'error'; }
}

/** Niveles de calidad: lado máximo (px) y calidad JPEG al recodificar. */
export const CALIDADES = {
  maxima: { maxLado: Infinity, q: 0.92 },
  equilibrada: { maxLado: 2480, q: 0.85 },
  reducida: { maxLado: 1600, q: 0.7 },
};

/** Tamaños de página en puntos (1/72 pulgada). */
export const A4 = { w: 595.28, h: 841.89 };
export const MARGENES = { ninguno: 0, pequeno: 18, normal: 36 };

export function tipoImagen(b) {
  if (!b || b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'gif';
  if (b[0] === 0x42 && b[1] === 0x4d) return 'bmp';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp';
  // AVIF / HEIC: ....ftyp
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return 'otro';
  return null;
}
export const esImagen = (bytes) => !!tipoImagen(bytes);

/** Lee dimensiones, componentes y orientación EXIF de un JPEG. null si no es un JPEG que se pueda incrustar tal cual. */
export function leerJpeg(b) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  let orient = 1;
  let orientPos = -1;
  let orientLE = false;
  let sof = null;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    let m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { i += 2; continue; }
    if (m === 0xd9 || m === 0xda) break;
    const len = (b[i + 2] << 8) | b[i + 3];
    if (len < 2) break;
    if (m === 0xe1 && len >= 14 && b[i + 4] === 0x45 && b[i + 5] === 0x78 && b[i + 6] === 0x69 && b[i + 7] === 0x66) {
      const o = leerOrientacion(b, i + 10, i + 2 + len);
      if (o) { orient = o.valor; orientPos = o.pos; orientLE = o.le; }
    }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      if (i + 10 <= b.length) sof = { marker: m, h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8], comps: b[i + 9], bits: b[i + 4] };
    }
    i += 2 + len;
  }
  if (!sof) return null;
  sof.orient = orient;
  sof.orientPos = orientPos;
  sof.orientLE = orientLE;
  // Sólo SOF0/1/2 (baseline, extendido y progresivo) con 8 bits; 1 o 3 componentes.
  sof.directo = [0xc0, 0xc1, 0xc2].includes(sof.marker) && sof.bits === 8 && (sof.comps === 1 || sof.comps === 3) && sof.w > 0 && sof.h > 0;
  return sof;
}

function leerOrientacion(b, ini, fin) {
  try {
    const le = b[ini] === 0x49;
    const u16 = (o) => (le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]);
    const u32 = (o) => (le ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0 : ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0);
    if (u16(ini + 2) !== 42) return null;
    const ifd = ini + u32(ini + 4);
    if (ifd + 2 > fin) return null;
    const n = u16(ifd);
    for (let k = 0; k < n; k++) {
      const e = ifd + 2 + k * 12;
      if (e + 12 > fin) break;
      if (u16(e) === 0x0112) {
        const v = u16(e + 8);
        return v >= 1 && v <= 8 ? { valor: v, pos: e + 8, le } : null;
      }
    }
  } catch (_) { /* nada */ }
  return null;
}

// Matriz de canvas que lleva la imagen sin girar a su orientación correcta (EXIF 1..8).
function matrizOrientacion(o, w, h) {
  switch (o) {
    case 2: return [-1, 0, 0, 1, w, 0];
    case 3: return [-1, 0, 0, -1, w, h];
    case 4: return [1, 0, 0, -1, 0, h];
    case 5: return [0, 1, 1, 0, 0, 0];
    case 6: return [0, 1, -1, 0, h, 0];
    case 7: return [0, -1, -1, 0, h, w];
    case 8: return [0, -1, 1, 0, 0, w];
    default: return [1, 0, 0, 1, 0, 0];
  }
}

function lienzo(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
async function aJpeg(cv, q) {
  let blob;
  if (cv.convertToBlob) blob = await cv.convertToBlob({ type: 'image/jpeg', quality: q });
  else blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', q));
  if (!blob) throw new ImgError('No se pudo preparar una de las imágenes.');
  return new Uint8Array(await blob.arrayBuffer());
}

async function decodificar(bytes, info) {
  // Se anula la etiqueta de giro EXIF en una copia: así ningún navegador endereza la imagen por su cuenta
  // y el giro lo aplicamos nosotros siempre igual.
  if (info && info.orient !== 1 && info.orientPos >= 0) {
    bytes = bytes.slice();
    if (info.orientLE) { bytes[info.orientPos] = 1; bytes[info.orientPos + 1] = 0; } else { bytes[info.orientPos] = 0; bytes[info.orientPos + 1] = 1; }
  }
  const blob = new Blob([bytes]);
  try {
    return await createImageBitmap(blob, { imageOrientation: 'none' });
  } catch (_) {
    // Reintento sin opciones (WebView antiguos).
    return createImageBitmap(blob);
  }
}

/**
 * Prepara una imagen para el PDF: devuelve { jpeg, w, h, gris } con el JPEG listo para incrustar.
 * - Un JPEG correcto, sin giro EXIF y que cabe en el nivel elegido se usa tal cual.
 * - El resto se decodifica, se endereza según EXIF, se reduce si hace falta y se guarda como JPEG sobre fondo blanco.
 */
export async function prepararImagen(bytes, calidad) {
  const cfg = CALIDADES[calidad] || CALIDADES.equilibrada;
  const tipo = tipoImagen(bytes);
  if (!tipo) throw new ImgError('No es una imagen que se pueda usar.');
  let info = null;
  if (tipo === 'jpeg') info = leerJpeg(bytes);
  const orient = info ? info.orient : 1;
  if (info && info.directo && orient === 1 && Math.max(info.w, info.h) <= cfg.maxLado && !(calidad === 'reducida' && bytes.length > 400000)) {
    return { jpeg: bytes, w: info.w, h: info.h, gris: info.comps === 1, directo: true };
  }
  let bmp;
  try { bmp = await decodificar(bytes, info); } catch (_) {
    throw new ImgError(tipo === 'otro' ? 'Este formato de imagen (HEIC/AVIF) no se puede leer aquí. Conviértelo antes a JPG o PNG.' : 'No se puede leer esta imagen.');
  }
  try {
    const sw = bmp.width; const sh = bmp.height;
    const giraEje = orient >= 5;
    let ow = giraEje ? sh : sw; let oh = giraEje ? sw : sh;
    const k = Math.min(1, cfg.maxLado / Math.max(ow, oh));
    const fw = Math.max(1, Math.round(ow * k)); const fh = Math.max(1, Math.round(oh * k));
    const cv = lienzo(fw, fh);
    const cx = cv.getContext('2d');
    cx.imageSmoothingEnabled = true;
    cx.imageSmoothingQuality = 'high';
    cx.fillStyle = '#ffffff';
    cx.fillRect(0, 0, fw, fh);
    const m = matrizOrientacion(orient, sw, sh);
    cx.setTransform(m[0] * k, m[1] * k, m[2] * k, m[3] * k, m[4] * k, m[5] * k);
    cx.drawImage(bmp, 0, 0);
    cx.setTransform(1, 0, 0, 1, 0, 0);
    const jpeg = await aJpeg(cv, cfg.q);
    // Si recodificar no ha ayudado y el original sirve, se queda el original.
    if (info && info.directo && orient === 1 && k === 1 && jpeg.length >= bytes.length) {
      return { jpeg: bytes, w: info.w, h: info.h, gris: info.comps === 1, directo: true };
    }
    return { jpeg, w: fw, h: fh, gris: false, directo: false };
  } finally {
    try { bmp.close(); } catch (_) { /* nada */ }
  }
}

// ---------------------------------------------------------------- escritura del PDF

class Salida {
  constructor() { this.partes = []; this.pos = 0; this.offs = []; }
  txt(s) { const u = enc.encode(s); this.partes.push(u); this.pos += u.length; }
  bin(u) { this.partes.push(u); this.pos += u.length; }
  obj(n, cuerpo) { this.offs[n] = this.pos; this.txt(`${n} 0 obj\n${cuerpo}\nendobj\n`); }
  objStream(n, dict, datos) {
    this.offs[n] = this.pos;
    this.txt(`${n} 0 obj\n<< ${dict} /Length ${datos.length} >>\nstream\n`);
    this.bin(datos);
    this.txt('\nendstream\nendobj\n');
  }
  juntar() {
    const out = new Uint8Array(this.pos);
    let o = 0;
    for (const p of this.partes) { out.set(p, o); o += p.length; }
    return out;
  }
}

const num = (x) => String(Math.round(x * 100) / 100);
const pdfStr = (s) => {
  const t = String(s || '');
  if (/^[\x20-\x7e]*$/.test(t)) return '(' + t.replace(/([\\()])/g, '\\$1') + ')';
  let h = 'FEFF';
  for (let i = 0; i < t.length; i++) h += t.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase();
  return '<' + h + '>';
};
const pdfFecha = (d) => {
  const p = (n, l = 2) => String(n).padStart(l, '0');
  return `D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
};

/** Calcula la página y la colocación de la imagen. giro: 0, 90, 180 o 270 (sentido horario). */
export function disposicion(w, h, giro, pagina, margen) {
  const impar = giro === 90 || giro === 270;
  const ew = impar ? h : w; const eh = impar ? w : h; // tamaño visto en pantalla
  let PW; let PH; let m = 0;
  if (pagina === 'a4') {
    m = margen || 0;
    if (ew > eh) { PW = A4.h; PH = A4.w; } else { PW = A4.w; PH = A4.h; }
  } else {
    let esc = 72 / 150;
    const largo = Math.max(ew, eh) * esc;
    if (largo > 1200) esc = 1200 / Math.max(ew, eh);
    if (Math.max(ew, eh) * esc < 100) esc = 100 / Math.max(ew, eh);
    PW = ew * esc; PH = eh * esc;
  }
  // Caja sin girar (la que se escribe en MediaBox); /Rotate la lleva a la vista final.
  const BW = impar ? PH : PW; const BH = impar ? PW : PH;
  const dispW = BW - 2 * m; const dispH = BH - 2 * m;
  const s = Math.min(dispW / w, dispH / h);
  const dw = w * s; const dh = h * s;
  return { BW, BH, x: (BW - dw) / 2, y: (BH - dh) / 2, dw, dh };
}

/**
 * Crea un PDF con una página por imagen.
 * imagenes: [{ nombre, bytes, giro? }]   opciones: { pagina: 'imagen'|'a4', margen: 'ninguno'|'pequeno'|'normal', calidad, titulo, progreso }
 * Devuelve { bytes, paginas, directas, aviso? }.
 */
export async function imagenesAPdf(imagenes, opciones = {}) {
  if (!imagenes || !imagenes.length) throw new ImgError('Añade al menos una imagen.');
  const pagina = opciones.pagina === 'imagen' ? 'imagen' : 'a4';
  const margen = MARGENES[opciones.margen] !== undefined ? MARGENES[opciones.margen] : MARGENES.pequeno;
  const calidad = CALIDADES[opciones.calidad] ? opciones.calidad : 'equilibrada';
  const prog = opciones.progreso || (() => {});
  const n = imagenes.length;
  const out = new Salida();
  out.txt('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  // Objetos: 1 catálogo, 2 páginas, 3 info, luego por imagen: página, contenido, imagen.
  const kids = [];
  let directas = 0;
  const fallos = [];
  let hechas = 0;
  for (let i = 0; i < n; i++) {
    const it = imagenes[i];
    prog(i / n);
    await new Promise((r) => setTimeout(r, 0));
    let p;
    try {
      p = await prepararImagen(it.bytes, calidad);
    } catch (e) {
      throw new ImgError(`«${it.nombre}»: ${e.message}`);
    }
    if (p.directo) directas++;
    const giro = ((it.giro || 0) % 360 + 360) % 360;
    const d = disposicion(p.w, p.h, giro, pagina, margen);
    const base = 4 + hechas * 3;
    const pg = base; const ct = base + 1; const im = base + 2;
    kids.push(`${pg} 0 R`);
    const contenido = enc.encode(`q ${num(d.dw)} 0 0 ${num(d.dh)} ${num(d.x)} ${num(d.y)} cm /Im0 Do Q\n`);
    out.objStream(im, `/Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /${p.gris ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode`, p.jpeg);
    out.objStream(ct, '', contenido);
    out.obj(pg, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(d.BW)} ${num(d.BH)}]${giro ? ` /Rotate ${giro}` : ''} /Resources << /ProcSet [/PDF /ImageB /ImageC] /XObject << /Im0 ${im} 0 R >> >> /Contents ${ct} 0 R >>`);
    hechas++;
  }
  prog(0.97);
  const titulo = opciones.titulo || '';
  out.obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  out.obj(2, `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] >>`);
  out.obj(3, `<< ${titulo ? `/Title ${pdfStr(titulo)} ` : ''}/Producer (DV PDF Tools) /Creator (DV PDF Tools) /CreationDate (${pdfFecha(new Date())}) >>`);
  const total = 4 + hechas * 3;
  const xref = out.pos;
  let t = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let k = 1; k < total; k++) t += `${String(out.offs[k]).padStart(10, '0')} 00000 n \n`;
  t += `trailer\n<< /Size ${total} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  out.txt(t);
  prog(1);
  return { bytes: out.juntar(), paginas: hechas, directas, fallos };
}
