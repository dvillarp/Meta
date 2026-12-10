// DV PDF Tools — postproceso de PDFs generados por pdf.js.
// 1) Reescribe el objeto /Info (autor, título, "Producido con DV PDF Tools").
// 2) Opcional: recomprime las imágenes (JPEG/Flate) para reducir el tamaño conservando texto y enlaces.
// Opera sobre la salida de PDFEditor de pdf.js (xref en flujo, objetos de nivel superior sin cifrar).

const dec = (u8, a, b) => {
  let s = '';
  const e = Math.min(b === undefined ? u8.length : b, u8.length);
  for (let i = a || 0; i < e; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(e, i + 8192)));
  return s;
};
const enc = (s) => {
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 255;
  return u;
};
const concat = (partes) => {
  let n = 0;
  for (const p of partes) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of partes) { out.set(p, o); o += p.length; }
  return out;
};

// ---------------------------------------------------------------- análisis sintáctico mínimo

const WS = (c) => c === 32 || c === 10 || c === 13 || c === 9 || c === 12 || c === 0;
const DELIM = (c) => c === 40 || c === 41 || c === 60 || c === 62 || c === 91 || c === 93 || c === 123 || c === 125 || c === 47 || c === 37;

function skipWs(s, i) {
  while (i < s.length) {
    const c = s.charCodeAt(i);
    if (WS(c)) i++;
    else if (c === 37) { while (i < s.length && s.charCodeAt(i) !== 10 && s.charCodeAt(i) !== 13) i++; }
    else break;
  }
  return i;
}

function readToken(s, i) {
  let j = i;
  while (j < s.length && !WS(s.charCodeAt(j)) && !DELIM(s.charCodeAt(j))) j++;
  return j;
}

/** Lee un valor PDF desde i; devuelve el índice final (el valor es s.slice(i, fin)). */
function readValue(s, i) {
  i = skipWs(s, i);
  const c = s.charCodeAt(i);
  if (c === 60 && s.charCodeAt(i + 1) === 60) { // <<
    return parseDictAt(s, i).end;
  }
  if (c === 91) { // [
    let j = i + 1;
    for (;;) {
      j = skipWs(s, j);
      if (j >= s.length) throw new Error('array sin cerrar');
      if (s.charCodeAt(j) === 93) return j + 1;
      j = readValue(s, j);
    }
  }
  if (c === 40) { // ( cadena )
    let depth = 0;
    let j = i;
    for (; j < s.length; j++) {
      const d = s.charCodeAt(j);
      if (d === 92) { j++; continue; }
      if (d === 40) depth++;
      else if (d === 41) { depth--; if (depth === 0) return j + 1; }
    }
    throw new Error('cadena sin cerrar');
  }
  if (c === 60) { // <hex>
    const j = s.indexOf('>', i);
    if (j < 0) throw new Error('hex sin cerrar');
    return j + 1;
  }
  if (c === 47) return readToken(s, i + 1); // /Nombre
  const j = readToken(s, i);
  if (j === i) throw new Error('token inesperado');
  const tok = s.slice(i, j);
  if (/^\d+$/.test(tok)) { // ¿referencia "n g R"?
    let k = skipWs(s, j);
    const k2 = readToken(s, k);
    if (k2 > k && /^\d+$/.test(s.slice(k, k2))) {
      let k3 = skipWs(s, k2);
      if (s.charCodeAt(k3) === 82 && (k3 + 1 >= s.length || WS(s.charCodeAt(k3 + 1)) || DELIM(s.charCodeAt(k3 + 1)))) return k3 + 1;
    }
  }
  return j;
}

/** Diccionario en s[i..] ("<<"). Devuelve { entries: [[clave, textoValor]], end } */
function parseDictAt(s, i) {
  if (s.charCodeAt(i) !== 60 || s.charCodeAt(i + 1) !== 60) throw new Error('no es un diccionario');
  const entries = [];
  let j = i + 2;
  for (;;) {
    j = skipWs(s, j);
    if (j >= s.length) throw new Error('diccionario sin cerrar');
    if (s.charCodeAt(j) === 62 && s.charCodeAt(j + 1) === 62) return { entries, end: j + 2 };
    if (s.charCodeAt(j) !== 47) throw new Error('clave esperada');
    const kEnd = readToken(s, j + 1);
    const key = s.slice(j + 1, kEnd);
    const vStart = skipWs(s, kEnd);
    const vEnd = readValue(s, vStart);
    entries.push([key, s.slice(vStart, vEnd)]);
    j = vEnd;
  }
}

const getRaw = (entries, k) => { for (const e of entries) if (e[0] === k) return e[1]; return undefined; };
const getInt = (entries, k) => { const v = getRaw(entries, k); return v !== undefined && /^-?\d+$/.test(v.trim()) ? parseInt(v, 10) : undefined; };
const refNum = (raw) => { const m = raw && /^(\d+)\s+\d+\s+R$/.exec(raw.trim()); return m ? +m[1] : undefined; };
const nombres = (raw) => { const r = []; if (raw) { const re = /\/([^\s/<>\[\]()%]+)/g; let m; while ((m = re.exec(raw))) r.push(m[1]); } return r; };

function parseParms(raw, n) {
  const out = new Array(n).fill(null);
  if (!raw) return out;
  raw = raw.trim();
  if (raw[0] === '<') { out[0] = parseDictAt(raw, 0).entries; return out; }
  if (raw[0] === '[') {
    let j = 1; let k = 0;
    for (;;) {
      j = skipWs(raw, j);
      if (raw[j] === ']' || j >= raw.length) break;
      const e = readValue(raw, j);
      const v = raw.slice(j, e);
      if (v[0] === '<' && v[1] === '<' && k < n) out[k] = parseDictAt(v, 0).entries;
      k++; j = e;
    }
  }
  return out;
}

// ---------------------------------------------------------------- codificaciones

async function inflate(u8) {
  const ds = new DecompressionStream('deflate');
  const w = ds.writable.getWriter();
  w.write(u8).catch(() => {});
  w.close().catch(() => {});
  return new Uint8Array(await new Response(ds.readable).arrayBuffer());
}
async function deflate(u8) {
  const cs = new CompressionStream('deflate');
  const w = cs.writable.getWriter();
  w.write(u8).catch(() => {});
  w.close().catch(() => {});
  return new Uint8Array(await new Response(cs.readable).arrayBuffer());
}

function ascii85(u8) {
  const out = [];
  let tuple = 0; let count = 0;
  for (let i = 0; i < u8.length; i++) {
    const c = u8[i];
    if (WS(c)) continue;
    if (c === 0x7e) break; // ~>
    if (c === 0x7a && count === 0) { out.push(0, 0, 0, 0); continue; } // z
    if (c < 0x21 || c > 0x75) throw new Error('ASCII85 inválido');
    tuple = tuple * 85 + (c - 0x21); count++;
    if (count === 5) {
      out.push((tuple >>> 24) & 255, (tuple >>> 16) & 255, (tuple >>> 8) & 255, tuple & 255);
      tuple = 0; count = 0;
    }
  }
  if (count > 1) {
    for (let k = count; k < 5; k++) tuple = tuple * 85 + 84;
    const b = [(tuple >>> 24) & 255, (tuple >>> 16) & 255, (tuple >>> 8) & 255, tuple & 255];
    for (let k = 0; k < count - 1; k++) out.push(b[k]);
  }
  return Uint8Array.from(out);
}

function asciiHex(u8) {
  const out = [];
  let hi = -1;
  for (let i = 0; i < u8.length; i++) {
    const c = u8[i];
    if (c === 0x3e) break;
    let v;
    if (c >= 48 && c <= 57) v = c - 48; else if (c >= 65 && c <= 70) v = c - 55; else if (c >= 97 && c <= 102) v = c - 87; else continue;
    if (hi < 0) hi = v; else { out.push(hi * 16 + v); hi = -1; }
  }
  if (hi >= 0) out.push(hi * 16);
  return Uint8Array.from(out);
}

/** Deshace los predictores PNG (Predictor >= 10). */
function unpredict(data, colors, bpc, columns) {
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  const rowLen = Math.ceil((colors * bpc * columns) / 8);
  const rows = Math.floor(data.length / (rowLen + 1));
  const out = new Uint8Array(rows * rowLen);
  for (let r = 0; r < rows; r++) {
    const f = data[r * (rowLen + 1)];
    const src = r * (rowLen + 1) + 1;
    const dst = r * rowLen;
    const up = dst - rowLen;
    for (let i = 0; i < rowLen; i++) {
      const x = data[src + i];
      const a = i >= bpp ? out[dst + i - bpp] : 0;
      const b = r > 0 ? out[up + i] : 0;
      const c = (r > 0 && i >= bpp) ? out[up + i - bpp] : 0;
      let v;
      switch (f) {
        case 0: v = x; break;
        case 1: v = x + a; break;
        case 2: v = x + b; break;
        case 3: v = x + ((a + b) >> 1); break;
        case 4: {
          const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c);
          v = x + (pa <= pb && pa <= pc ? a : (pb <= pc ? b : c));
          break;
        }
        default: throw new Error('predictor PNG desconocido');
      }
      out[dst + i] = v & 255;
    }
  }
  return out;
}

/**
 * Decodifica la cadena de filtros de un flujo. Devuelve { jpeg: Uint8Array } si termina en DCTDecode,
 * { raw: Uint8Array } si queda en bruto, o null si hay un filtro no soportado.
 */
async function decodificar(datos, filtros, parms, w, h, comps) {
  let d = datos;
  for (let i = 0; i < filtros.length; i++) {
    const f = filtros[i];
    if (f === 'DCTDecode' || f === 'DCT') {
      return i === filtros.length - 1 ? { jpeg: d } : null;
    } else if (f === 'FlateDecode' || f === 'Fl') {
      d = await inflate(d);
      const p = parms[i];
      const pred = p ? getInt(p, 'Predictor') : undefined;
      if (pred && pred > 1) {
        if (pred < 10) return null;
        const colors = (p && getInt(p, 'Colors')) || 1;
        const bpc = (p && getInt(p, 'BitsPerComponent')) || 8;
        const cols = (p && getInt(p, 'Columns')) || 1;
        d = unpredict(d, colors, bpc, cols);
      }
    } else if (f === 'ASCII85Decode' || f === 'A85') {
      d = ascii85(d);
    } else if (f === 'ASCIIHexDecode' || f === 'AHx') {
      d = asciiHex(d);
    } else {
      return null;
    }
  }
  return { raw: d };
}

/** Componentes y bits de un JPEG (marcador SOF); null si no se reconoce. */
function infoJpeg(u8) {
  let i = 2;
  if (u8[0] !== 0xff || u8[1] !== 0xd8) return null;
  while (i + 9 < u8.length) {
    if (u8[i] !== 0xff) { i++; continue; }
    const m = u8[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    const len = (u8[i + 2] << 8) | u8[i + 3];
    if ((m >= 0xc0 && m <= 0xcf) && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { bits: u8[i + 4], h: (u8[i + 5] << 8) | u8[i + 6], w: (u8[i + 7] << 8) | u8[i + 8], comps: u8[i + 9], progresivo: m === 0xc2 };
    }
    i += 2 + len;
  }
  return null;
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
  if (!blob) throw new Error('no se pudo codificar JPEG');
  return new Uint8Array(await blob.arrayBuffer());
}
const ctx2d = (cv) => {
  const c = cv.getContext('2d', { willReadFrequently: false });
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = 'high';
  return c;
};

// ---------------------------------------------------------------- estructura del PDF

async function leerEstructura(bytes) {
  const cola = dec(bytes, Math.max(0, bytes.length - 64));
  const m = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(cola);
  if (!m) throw new Error('sin startxref');
  const xrefOff = parseInt(m[1], 10);
  const cab = dec(bytes, xrefOff, Math.min(bytes.length, xrefOff + 1500));
  const mh = /^(\d+)\s+(\d+)\s+obj\s*/.exec(cab);
  if (!mh) throw new Error('xref no es un flujo');
  const d0 = mh[0].length;
  const { entries: xd, end } = parseDictAt(cab, d0);
  if (!/^\/XRef$/.test((getRaw(xd, 'Type') || '').trim())) throw new Error('no es XRef');
  const filtroX = nombres(getRaw(xd, 'Filter'));
  if (getRaw(xd, 'DecodeParms') !== undefined || filtroX.length > 1 || (filtroX.length === 1 && filtroX[0] !== 'FlateDecode')) throw new Error('xref con filtros no soportados');
  const len = getInt(xd, 'Length');
  let p = skipWs(cab, end);
  if (cab.slice(p, p + 6) !== 'stream') throw new Error('sin stream');
  p += 6;
  if (cab[p] === '\r') p++;
  if (cab[p] === '\n') p++;
  const dataStart = xrefOff + p;
  let data = bytes.subarray(dataStart, dataStart + len);
  if (filtroX.length === 1) data = await inflate(data);
  const W = nombresNum(getRaw(xd, 'W'));
  const size = getInt(xd, 'Size');
  const index = getRaw(xd, 'Index') ? nombresNum(getRaw(xd, 'Index')) : [0, size];
  const rec = W[0] + W[1] + W[2];
  const entradas = [];
  let o = 0;
  for (let k = 0; k < index.length; k += 2) {
    for (let n = 0; n < index[k + 1]; n++) {
      const rd = (w) => { let v = 0; for (let t = 0; t < w; t++) v = v * 256 + data[o++]; return v; };
      const t = W[0] === 0 ? 1 : rd(W[0]);
      const a = rd(W[1]);
      const b = rd(W[2]);
      entradas.push({ num: index[k] + n, t, a, b });
    }
  }
  if (o !== data.length || data.length % rec) throw new Error('xref con tamaño inesperado');
  return { xrefOff, xrefNum: +mh[1], xd, W, entradas, index };
}
function nombresNum(raw) { return (raw.match(/\d+/g) || []).map(Number); }

const utf16hex = (s) => { let h = 'FEFF'; for (let i = 0; i < s.length; i++) h += s.charCodeAt(i).toString(16).padStart(4, '0'); return `<${h}>`; };
export function pdfString(s) {
  s = String(s == null ? '' : s);
  if (/^[\x20-\x7e]*$/.test(s)) return '(' + s.replace(/([\\()])/g, '\\$1') + ')';
  return utf16hex(s);
}
export function pdfDate(d) {
  const p = (n, l = 2) => String(n).padStart(l, '0');
  return `(D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z)`;
}

function bytesNecesarios(v) { let n = 1; while (v >= 2 ** (8 * n)) n++; return n; }

// ---------------------------------------------------------------- imágenes

async function procesarImagen(img, bytes, ctx, opt, esSMask) {
  const { entries } = img;
  const w = getInt(entries, 'Width');
  const h = getInt(entries, 'Height');
  if (!w || !h || w * h < opt.minPixeles || w * h > opt.maxPixeles) return null;
  if ((getRaw(entries, 'ImageMask') || '').trim() === 'true') return null;
  if (getRaw(entries, 'Mask') !== undefined || getRaw(entries, 'Matte') !== undefined) return null;
  const bpc = getInt(entries, 'BitsPerComponent') || 8;
  if (bpc !== 8) return null;
  let cs = (getRaw(entries, 'ColorSpace') || '').trim();
  let comps;
  if (cs === '/DeviceRGB' || cs === '/CalRGB' || cs === '/RGB') comps = 3;
  else if (cs === '/DeviceGray' || cs === '/CalGray' || cs === '/G') comps = 1;
  else if (/^\[\s*\/ICCBased\s+\d+\s+\d+\s+R\s*\]$/.test(cs)) {
    const n = refNum(cs.replace(/^\[\s*\/ICCBased\s+/, '').replace(/\s*\]$/, ''));
    const icc = n !== undefined ? ctx.cabeceraObjeto(n) : null;
    comps = icc ? getInt(icc, 'N') : undefined;
    if (comps !== 1 && comps !== 3) return null;
  } else return null;
  const dec0 = getRaw(entries, 'Decode');
  if (dec0 !== undefined && !/^\[\s*0\s+1(\s+0\s+1)*\s*\]$/.test(dec0.trim())) return null;

  const filtros = nombres(getRaw(entries, 'Filter'));
  const parms = parseParms(getRaw(entries, 'DecodeParms'), filtros.length);
  const datos = bytes.subarray(img.ini, img.ini + img.len);
  const r = await decodificar(datos, filtros, parms, w, h, comps);
  if (!r) return null;

  const escala = Math.min(1, opt.maxLado / Math.max(w, h));
  const nw = Math.max(1, Math.round(w * escala));
  const nh = Math.max(1, Math.round(h * escala));
  let nuevo; let nuevoCS = null; let filtro; let fuenteComps = comps;

  if (r.jpeg) {
    const inf = infoJpeg(r.jpeg);
    if (!inf || inf.bits !== 8 || (inf.comps !== 1 && inf.comps !== 3)) return null;
    if (inf.comps !== comps) return null;
    const bmp = await createImageBitmap(new Blob([r.jpeg], { type: 'image/jpeg' }), { imageOrientation: 'none', colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    try {
      const cv = lienzo(nw, nh);
      const c = ctx2d(cv);
      c.fillStyle = '#fff'; c.fillRect(0, 0, nw, nh);
      c.drawImage(bmp, 0, 0, nw, nh);
      nuevo = await aJpeg(cv, opt.calidad);
    } finally { try { bmp.close(); } catch (_) { /* nada */ } }
    filtro = 'DCTDecode';
    if (comps === 1) nuevoCS = '/DeviceRGB'; // el codificador del navegador siempre genera YCbCr
    if (comps === 1 && !esSMask) { /* gris -> RGB: solo se acepta si compensa (comprobado abajo) */ }
  } else {
    const raw = r.raw;
    if (raw.length < w * h * comps) return null;
    const rgba = new Uint8ClampedArray(w * h * 4);
    if (comps === 3) for (let i = 0, j = 0, k = 0; i < w * h; i++, j += 3, k += 4) { rgba[k] = raw[j]; rgba[k + 1] = raw[j + 1]; rgba[k + 2] = raw[j + 2]; rgba[k + 3] = 255; }
    else for (let i = 0, k = 0; i < w * h; i++, k += 4) { const v = raw[i]; rgba[k] = v; rgba[k + 1] = v; rgba[k + 2] = v; rgba[k + 3] = 255; }
    const full = lienzo(w, h);
    ctx2d(full).putImageData(new ImageData(rgba, w, h), 0, 0);
    let cv = full;
    if (escala < 1) { cv = lienzo(nw, nh); ctx2d(cv).drawImage(full, 0, 0, nw, nh); }
    const foto = img.len > 0.35 * w * h * comps; // mucha entropía = fotografía
    if (esSMask || (!foto && !opt.fuerzaJpeg)) {
      if (escala >= 0.85) return null; // gráficos/máscaras: solo se reducen si cambia de verdad el tamaño
      const px = ctx2d(cv).getImageData(0, 0, nw, nh).data;
      const planar = new Uint8Array(nw * nh * comps);
      if (comps === 3) for (let i = 0, j = 0, k = 0; i < nw * nh; i++, j += 3, k += 4) { planar[j] = px[k]; planar[j + 1] = px[k + 1]; planar[j + 2] = px[k + 2]; }
      else for (let i = 0, k = 0; i < nw * nh; i++, k += 4) planar[i] = px[k];
      nuevo = await deflate(planar);
      filtro = 'FlateDecode';
    } else {
      nuevo = await aJpeg(cv, opt.calidad);
      filtro = 'DCTDecode';
      if (comps === 1) nuevoCS = '/DeviceRGB';
    }
  }
  const limite = filtro === 'DCTDecode' && escala >= 1 ? 0.85 : 0.92;
  if (nuevo.length >= img.len * limite) return null;
  return { nuevo, nw, nh, filtro, nuevoCS, fuenteComps };
}

function serializarImagen(img, res) {
  const quitar = new Set(['Length', 'Filter', 'DecodeParms', 'Width', 'Height', 'BitsPerComponent', 'Decode']);
  if (res.nuevoCS) quitar.add('ColorSpace');
  const partes = [];
  for (const [k, v] of img.entries) if (!quitar.has(k)) partes.push(`/${k} ${v}`);
  partes.push(`/Width ${res.nw}`, `/Height ${res.nh}`, '/BitsPerComponent 8');
  if (res.nuevoCS) partes.push(`/ColorSpace ${res.nuevoCS}`);
  partes.push(`/Filter /${res.filtro}`, `/Length ${res.nuevo.length}`);
  const cab = enc(`${img.num} ${img.gen} obj\n<< ${partes.join(' ')} >>\nstream\n`);
  const cola = enc('\nendstream\nendobj\n');
  return concat([cab, res.nuevo, cola]);
}

// ---------------------------------------------------------------- API

/**
 * @param {Uint8Array} bytes   PDF generado por pdf.js (PDFEditor)
 * @param {object} o
 *   info: { Title, Author, Subject, Keywords, Creator, CreationDate (Date|string) }  (se añade Producer y ModDate)
 *   imagenes: null | { maxLado, calidad, minPixeles, fuerzaJpeg }
 *   progreso: (0..1) => void
 * @returns {{bytes, imagenes:{total, reducidas, ahorro}}}  (si algo falla devuelve el original)
 */
export async function postprocesar(bytes, o = {}) {
  const resultadoVacio = { bytes, imagenes: { total: 0, reducidas: 0, ahorro: 0 }, aviso: null };
  let est;
  try { est = await leerEstructura(bytes); } catch (e) { return { ...resultadoVacio, aviso: 'estructura: ' + e.message }; }
  try {
    const objs = est.entradas.filter((e) => e.t === 1 && e.num !== est.xrefNum).sort((a, b) => a.a - b.a);
    if (!objs.length) return resultadoVacio;
    objs.forEach((e, i) => { e.ini0 = e.a; e.fin0 = i + 1 < objs.length ? objs[i + 1].a : est.xrefOff; });
    const porNum = new Map(objs.map((e) => [e.num, e]));
    const lee = (e, max) => dec(bytes, e.ini0, Math.min(e.fin0, e.ini0 + max));

    const cabeceraObjeto = (num) => {
      const e = porNum.get(num);
      if (!e) return null;
      try {
        const s = lee(e, 1500);
        const m = /^\d+\s+\d+\s+obj\s*/.exec(s);
        return m ? parseDictAt(s, m[0].length).entries : null;
      } catch (_) { return null; }
    };

    const repl = new Map();
    const stats = { total: 0, reducidas: 0, ahorro: 0 };

    // ---- imágenes
    if (o.imagenes) {
      const imgs = [];
      for (const e of objs) {
        const s = lee(e, 1600);
        const m = /^(\d+)\s+(\d+)\s+obj\s*/.exec(s);
        if (!m || s.charCodeAt(m[0].length) !== 60) continue;
        if (!/\/Subtype\s*\/Image/.test(s.slice(0, 1500))) continue;
        try {
          const { entries, end } = parseDictAt(s, m[0].length);
          if (!/^\/Image$/.test((getRaw(entries, 'Subtype') || '').trim())) continue;
          const len = getInt(entries, 'Length');
          if (len === undefined) continue;
          let p = skipWs(s, end);
          if (s.slice(p, p + 6) !== 'stream') continue;
          p += 6;
          if (s[p] === '\r') p++;
          if (s[p] === '\n') p++;
          imgs.push({ num: e.num, gen: +m[2], entries, ini: e.ini0 + p, len });
        } catch (_) { /* imagen rara: se deja como está */ }
      }
      const smasks = new Set();
      for (const im of imgs) { const n = refNum(getRaw(im.entries, 'SMask')); if (n !== undefined) smasks.add(n); }
      stats.total = imgs.length;
      const ctx = { cabeceraObjeto };
      let hechas = 0;
      for (const im of imgs) {
        try {
          const r = await procesarImagen(im, bytes, ctx, o.imagenes, smasks.has(im.num));
          if (r) {
            repl.set(im.num, serializarImagen(im, r));
            stats.reducidas++;
            stats.ahorro += im.len - r.nuevo.length;
          }
        } catch (_) { /* esta imagen se deja igual */ }
        hechas++;
        if (o.progreso) o.progreso(hechas / imgs.length);
      }
    }

    // ---- Info
    const infoNum = refNum(getRaw(est.xd, 'Info'));
    if (infoNum !== undefined && porNum.has(infoNum) && o.info) {
      const i = o.info;
      const ahora = new Date();
      const p = [];
      const cad = (k, v) => { if (v !== undefined && v !== null && String(v) !== '') p.push(`/${k} ${pdfString(v)}`); };
      cad('Title', i.Title); cad('Author', i.Author); cad('Subject', i.Subject); cad('Keywords', i.Keywords); cad('Creator', i.Creator);
      cad('Producer', 'DV PDF Tools');
      if (i.CreationDate) p.push(`/CreationDate ${typeof i.CreationDate === 'string' ? i.CreationDate : pdfDate(i.CreationDate)}`);
      p.push(`/ModDate ${pdfDate(ahora)}`);
      repl.set(infoNum, enc(`${infoNum} 0 obj\n<< ${p.join(' ')} >>\nendobj\n`));
    }

    // ---- reensamblado
    const primero = objs[0].ini0;
    const partes = [bytes.subarray(0, primero)];
    const nuevoOff = new Map();
    let pos = primero;
    for (const e of objs) {
      nuevoOff.set(e.num, pos);
      const pieza = repl.get(e.num) || bytes.subarray(e.ini0, e.fin0);
      partes.push(pieza);
      pos += pieza.length;
    }
    nuevoOff.set(est.xrefNum, pos);
    const w1 = bytesNecesarios(pos);
    const [w0, , w2] = est.W;
    const rec = w0 + w1 + w2;
    const tabla = new Uint8Array(est.entradas.length * rec);
    let o2 = 0;
    const wr = (v, n) => { for (let t = n - 1; t >= 0; t--) { tabla[o2 + t] = v % 256; v = Math.floor(v / 256); } o2 += n; };
    for (const e of est.entradas) {
      let a = e.a;
      if (e.t === 1) { a = nuevoOff.get(e.num); if (a === undefined) throw new Error('objeto sin posición'); }
      wr(e.t, w0); wr(a, w1); wr(e.b, w2);
    }
    const xd = est.xd;
    const xp = [];
    for (const k of ['Size', 'Root', 'Info', 'Encrypt']) { const v = getRaw(xd, k); if (v !== undefined) xp.push(`/${k} ${v}`); }
    xp.push('/Type /XRef');
    const idx = getRaw(xd, 'Index'); if (idx !== undefined) xp.push(`/Index ${idx}`);
    xp.push(`/W [${w0} ${w1} ${w2}]`);
    const id = getRaw(xd, 'ID'); if (id !== undefined) xp.push(`/ID ${id}`);
    let tablaOut = tabla;
    if (tabla.length > 256) {
      const z = await deflate(tabla);
      if (z.length < tabla.length) { tablaOut = z; xp.push('/Filter /FlateDecode'); }
    }
    xp.push(`/Length ${tablaOut.length}`);
    partes.push(enc(`${est.xrefNum} 0 obj\n<< ${xp.join(' ')} >>\nstream\n`), tablaOut, enc(`\nendstream\nendobj\nstartxref\n${pos}\n%%EOF\n`));
    return { bytes: concat(partes), imagenes: stats, aviso: null };
  } catch (e) {
    return { ...resultadoVacio, aviso: 'postproceso: ' + (e && e.message) };
  }
}
