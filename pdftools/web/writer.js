// DV PDF Tools — modo Editar (Writer). Todo en local: el PDF no sale del equipo.
// Los cambios viven en una capa sobre el visor y NO tocan el PDF original: solo se escribe un PDF nuevo al pulsar «Guardar PDF».
// Motor de escritura: pdf-lib (lib/pdf-lib.min.js) + el motor de páginas de pdf.js (../pdfcore.js: unir, extraer, borrar, reordenar).
import * as core from '../pdfcore.js';

const PL = window.PDFLib;
const $ = (s, r) => (r || document).querySelector(s);
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; return e; };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs || {}) e.setAttribute(k, attrs[k]); return e; };

let APP = null;
const ST = {
  on: false, tool: 'sel', objs: [], sel: null, undo: [], redo: [], imgs: {}, nid: 1, dirty: false,
  docHist: [], wm: null, num: null, dims: {}, firma: null, avisoTapar: false, bloqueado: false,
};
const CFG = { color: '#d32f2f', size: 16, width: 2, font: 'Helvetica', hl: '#ffe600', ul: '#d32f2f', st: '#d32f2f', cover: '#000000' };
const FUENTES = {
  Helvetica: { pdf: 'Helvetica', css: 'Helvetica, Arial, "Liberation Sans", sans-serif', et: 'Helvetica' },
  HelveticaBold: { pdf: 'HelveticaBold', css: 'Helvetica, Arial, "Liberation Sans", sans-serif', peso: 'bold', et: 'Helvetica negrita' },
  TimesRoman: { pdf: 'TimesRoman', css: '"Times New Roman", Times, "Liberation Serif", serif', et: 'Times' },
  TimesRomanBold: { pdf: 'TimesRomanBold', css: '"Times New Roman", Times, "Liberation Serif", serif', peso: 'bold', et: 'Times negrita' },
  Courier: { pdf: 'Courier', css: '"Courier New", Courier, "Liberation Mono", monospace', et: 'Courier' },
};

// ---------------------------------------------------------------- utilidades
let toastT = null;
function aviso(txt, err) {
  let t = $('#dvwToast');
  if (!t) { t = el('div'); t.id = 'dvwToast'; document.body.appendChild(t); }
  t.textContent = txt; t.className = (err ? 'dvw-err ' : '') + 'dvw-vis';
  clearTimeout(toastT); toastT = setTimeout(() => { t.className = err ? 'dvw-err' : ''; }, err ? 6000 : 3200);
}
function hex2rgb(h) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(h || '') || [0, '00', '00', '00'];
  return PL.rgb(parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255);
}
const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(u8.length, i + 8192))); return btoa(s); };
const leerUrl = async (url) => new Uint8Array(await (await fetch(url)).arrayBuffer());
const nombreBase = () => {
  let n = '';
  try { const u = String(APP.url || APP._title || ''); n = decodeURIComponent(u.split('?')[0].split('/').pop() || ''); } catch (_) { n = ''; }
  if (!n || !/\.pdf$/i.test(n)) { try { n = String(APP._contentDispositionFilename || '') || n; } catch (_) { /* nada */ } }
  n = String(n || 'documento').replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|]+/g, '_').trim();
  return n || 'documento';
};
const pct = (v, tot) => (v / tot * 100) + '%';
const cqw = (v, W) => (v / W * 100) + 'cqw';

// ---------------------------------------------------------------- plataforma (Windows Electron / Android WebView)
function crearHost() {
  if (window.dv && window.dv.writer) {
    const W = window.dv.writer;
    return {
      plataforma: 'windows',
      async elegir(tipo) {
        const r = await W.elegir(tipo);
        const out = [];
        for (const f of r || []) out.push({ nombre: f.nombre, bytes: await leerUrl(f.url) });
        return out;
      },
      guardar: (nombre, bytes) => W.guardar(nombre, bytes),
    };
  }
  const top = window.parent !== window ? window.parent : window;
  const N = window.dvNative || (top && top.dvNative);
  let esperaPick = null, esperaOut = null;
  window.dvwEsperando = false;
  window.dvwPicked = async (arr) => {
    const cb = esperaPick; esperaPick = null; window.dvwEsperando = !!esperaOut;
    if (!cb) return;
    const out = [];
    for (const f of arr || []) {
      try { out.push({ nombre: f.name, bytes: await leerUrl(new URL('../__open/' + f.id + '/' + encodeURIComponent(f.name), location.href).href) }); } catch (_) { /* se omite */ }
      try { N.release(f.id); } catch (_) { /* nada */ }
    }
    cb(out);
  };
  window.dvwOutDone = (ok, msg) => { const cb = esperaOut; esperaOut = null; window.dvwEsperando = !!esperaPick; if (cb) cb({ ok: !!ok, msg: msg || '' }); };
  const rid = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (x) => x.toString(16).padStart(2, '0')).join('');
  return {
    plataforma: 'android',
    elegir: (tipo) => new Promise((res) => {
      if (!N) return res([]);
      esperaPick = res; window.dvwEsperando = true;
      if (tipo === 'imagenes') N.pickImages(); else N.pickPdfs(false);
    }),
    async guardar(nombre, bytes) {
      if (!N) return { ok: false, msg: 'No hay puente con Android' };
      const id = rid();
      N.outBegin(id);
      const TAM = 196608;
      for (let o = 0; o < bytes.length; o += TAM) {
        N.outChunk(id, b64(bytes.subarray(o, Math.min(bytes.length, o + TAM))));
        if ((o / TAM) % 8 === 7) await new Promise((x) => setTimeout(x, 0));
      }
      N.outEnd(id);
      return new Promise((res) => { esperaOut = res; window.dvwEsperando = true; N.outAction(id, nombre, 'save'); });
    },
  };
}
let HOST = null;

// ---------------------------------------------------------------- páginas y capas
function numPaginas() { return APP.pdfDocument ? APP.pdfDocument.numPages : 0; }
function pageView(pn) { try { return APP.pdfViewer.getPageView(pn - 1); } catch (_) { return null; } }
function dimsDe(pn) {
  const pv = pageView(pn);
  if (pv && pv.pdfPage) {
    const vp = pv.pdfPage.getViewport({ scale: 1 });
    ST.dims[pn] = { w: vp.width, h: vp.height };
  }
  return ST.dims[pn] || null;
}
function overlayDe(pn) { const pv = pageView(pn); return pv && pv.div ? pv.div.querySelector(':scope > .dvw-ov') : null; }
function asegurarOverlay(pn) {
  const pv = pageView(pn);
  if (!pv || !pv.div || !pv.pdfPage) return null;
  const d = dimsDe(pn);
  let ov = pv.div.querySelector(':scope > .dvw-ov');
  if (ov) return ov;
  ov = el('div', 'dvw-ov'); ov.dataset.pn = String(pn);
  const svg = svgEl('svg', { class: 'dvw-svg', viewBox: '0 0 ' + d.w + ' ' + d.h, preserveAspectRatio: 'none' });
  ov.appendChild(svg);
  pv.div.appendChild(ov);
  pintarPagina(pn);
  return ov;
}
function overlays() { return Array.from(document.querySelectorAll('#viewer .dvw-ov')); }
function ptDe(ov, ev) {
  const r = ov.getBoundingClientRect(), d = ST.dims[Number(ov.dataset.pn)];
  return { x: (ev.clientX - r.left) / r.width * d.w, y: (ev.clientY - r.top) / r.height * d.h };
}

// ---------------------------------------------------------------- modelo de objetos
function nuevoId() { return ST.nid++; }
function snapshot() { return JSON.stringify({ o: ST.objs, wm: ST.wm, num: ST.num }); }
function marcarCambio() {
  ST.undo.push(ST.pendiente !== undefined ? ST.pendiente : snapshot());
  if (ST.undo.length > 100) ST.undo.shift();
  ST.redo = []; ST.dirty = true; refrescarBotones();
}
// Se llama ANTES de modificar: guarda el estado previo para deshacer.
function antes() { ST.pendiente = snapshot(); }
function despues() { marcarCambio(); ST.pendiente = undefined; }
function restaurar(s) {
  const o = JSON.parse(s); ST.objs = o.o; ST.wm = o.wm; ST.num = o.num; ST.sel = null;
  pintarTodo(); refrescarBotones();
}
function deshacer() { if (!ST.undo.length) return; ST.redo.push(snapshot()); restaurar(ST.undo.pop()); ST.dirty = true; }
function rehacer() { if (!ST.redo.length) return; ST.undo.push(snapshot()); restaurar(ST.redo.pop()); ST.dirty = true; }
function porId(id) { return ST.objs.find((o) => o.id === id) || null; }
function anadir(o) { antes(); o.id = nuevoId(); ST.objs.push(o); despues(); pintarPagina(o.p + 1); return o; }
function quitar(o) { antes(); ST.objs = ST.objs.filter((x) => x !== o); if (ST.sel === o.id) ST.sel = null; despues(); pintarPagina(o.p + 1); }

function medida(o) { // caja del objeto en puntos (coordenadas de la página tal como se ve, origen arriba-izquierda)
  switch (o.type) {
    case 'text': {
      const e = domDe(o);
      const d = ST.dims[o.p + 1];
      if (e && d) { const ov = e.parentNode; const r = e.getBoundingClientRect(), R = ov.getBoundingClientRect(); if (R.width) return { x: o.x, y: o.y, w: r.width / R.width * d.w, h: r.height / R.height * d.h }; }
      const lineas = String(o.t || '').split('\n');
      return { x: o.x, y: o.y, w: Math.max(...lineas.map((l) => l.length)) * o.size * 0.55, h: lineas.length * o.size * 1.2 };
    }
    case 'cover': case 'img': return { x: o.x, y: o.y, w: o.w, h: o.h };
    case 'rect': return { x: Math.min(o.x, o.x + o.w), y: Math.min(o.y, o.y + o.h), w: Math.abs(o.w), h: Math.abs(o.h) };
    case 'line': return { x: Math.min(o.x1, o.x2), y: Math.min(o.y1, o.y2), w: Math.abs(o.x2 - o.x1), h: Math.abs(o.y2 - o.y1) };
    case 'ink': {
      let a = 1e9, b = 1e9, c = -1e9, d2 = -1e9;
      for (const p of o.pts) { a = Math.min(a, p[0]); b = Math.min(b, p[1]); c = Math.max(c, p[0]); d2 = Math.max(d2, p[1]); }
      return { x: a, y: b, w: c - a, h: d2 - b };
    }
    case 'hl': case 'ul': case 'st': {
      let a = 1e9, b = 1e9, c = -1e9, d2 = -1e9;
      for (const r of o.rects) { a = Math.min(a, r.x); b = Math.min(b, r.y); c = Math.max(c, r.x + r.w); d2 = Math.max(d2, r.y + r.h); }
      return { x: a, y: b, w: c - a, h: d2 - b };
    }
    default: return { x: 0, y: 0, w: 0, h: 0 };
  }
}
function mover(o, dx, dy) {
  switch (o.type) {
    case 'line': o.x1 += dx; o.y1 += dy; o.x2 += dx; o.y2 += dy; break;
    case 'ink': o.pts = o.pts.map((p) => [p[0] + dx, p[1] + dy]); break;
    case 'hl': case 'ul': case 'st': o.rects = o.rects.map((r) => ({ x: r.x + dx, y: r.y + dy, w: r.w, h: r.h })); break;
    default: o.x += dx; o.y += dy;
  }
}
const redimensionable = (o) => o.type === 'img' || o.type === 'cover' || o.type === 'rect';

// ---------------------------------------------------------------- dibujo en pantalla
function domDe(o) { const pv = pageView(o.p + 1); return pv && pv.div ? pv.div.querySelector('[data-oid="' + o.id + '"]:not(.dvw-hit):not(.dvw-hitf)') : null; }
function estiloTexto(e, o, W) {
  const f = FUENTES[o.font] || FUENTES.Helvetica;
  e.style.fontFamily = f.css; e.style.fontWeight = f.peso || 'normal';
  e.style.fontSize = cqw(o.size, W); e.style.color = o.color;
}
function pintarPagina(pn) {
  const ov = overlayDe(pn), d = ST.dims[pn];
  if (!ov || !d) return;
  const svg = ov.querySelector('.dvw-svg');
  while (svg.firstChild) svg.removeChild(svg.firstChild);
  Array.from(ov.children).forEach((c) => { if (c !== svg) ov.removeChild(c); });
  for (const o of ST.objs) {
    if (o.p !== pn - 1) continue;
    const dibuja = (e) => { e.dataset.oid = String(o.id); return e; };
    if (o.type === 'text') {
      const e = dibuja(el('div', 'dvw-o dvw-text')); e.textContent = o.t; e.style.left = pct(o.x, d.w); e.style.top = pct(o.y, d.h); estiloTexto(e, o, d.w); ov.appendChild(e);
    } else if (o.type === 'cover') {
      const e = dibuja(el('div', 'dvw-o dvw-cover')); e.style.left = pct(o.x, d.w); e.style.top = pct(o.y, d.h); e.style.width = pct(o.w, d.w); e.style.height = pct(o.h, d.h);
      const t = el('div', 'dvw-ct'); t.textContent = o.t || ''; estiloTexto(t, o, d.w); e.appendChild(t); ov.appendChild(e);
    } else if (o.type === 'img') {
      const e = dibuja(el('div', 'dvw-o dvw-img')); e.style.left = pct(o.x, d.w); e.style.top = pct(o.y, d.h); e.style.width = pct(o.w, d.w); e.style.height = pct(o.h, d.h);
      const im = el('img'); im.src = ST.imgs[o.img].url; im.alt = ''; im.draggable = false; e.appendChild(im); ov.appendChild(e);
    } else if (o.type === 'ink') {
      const dd = 'M' + o.pts.map((p) => p[0].toFixed(2) + ' ' + p[1].toFixed(2)).join(' L');
      const p = dibuja(svgEl('path', { d: o.pts.length === 1 ? dd + ' L' + (o.pts[0][0] + 0.01) + ' ' + o.pts[0][1] : dd, fill: 'none', stroke: o.color, 'stroke-width': o.width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
      const h = dibuja(svgEl('path', { d: p.getAttribute('d'), class: 'dvw-hit', 'stroke-width': Math.max(10, o.width), 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
      svg.appendChild(p); svg.appendChild(h);
    } else if (o.type === 'line') {
      const p = dibuja(svgEl('line', { x1: o.x1, y1: o.y1, x2: o.x2, y2: o.y2, stroke: o.color, 'stroke-width': o.width, 'stroke-linecap': 'round' }));
      const h = dibuja(svgEl('line', { x1: o.x1, y1: o.y1, x2: o.x2, y2: o.y2, class: 'dvw-hit', 'stroke-width': Math.max(10, o.width) }));
      svg.appendChild(p); svg.appendChild(h);
    } else if (o.type === 'rect') {
      const r = medida(o);
      const p = dibuja(svgEl('rect', { x: r.x, y: r.y, width: r.w, height: r.h, fill: 'none', stroke: o.color, 'stroke-width': o.width }));
      const h = dibuja(svgEl('rect', { x: r.x, y: r.y, width: r.w, height: r.h, class: 'dvw-hit', 'stroke-width': Math.max(10, o.width) }));
      svg.appendChild(p); svg.appendChild(h);
    } else if (o.type === 'hl' || o.type === 'ul' || o.type === 'st') {
      for (const r of o.rects) {
        let p;
        if (o.type === 'hl') { p = dibuja(svgEl('rect', { x: r.x, y: r.y, width: r.w, height: r.h, fill: o.color, 'fill-opacity': 0.45, class: 'dvw-hitf' })); p.style.mixBlendMode = 'multiply'; }
        else {
          const y = o.type === 'ul' ? r.y + r.h : r.y + r.h * 0.55, g = Math.max(0.8, r.h * 0.07);
          p = dibuja(svgEl('line', { x1: r.x, y1: y, x2: r.x + r.w, y2: y, stroke: o.color, 'stroke-width': g }));
          svg.appendChild(dibuja(svgEl('line', { x1: r.x, y1: y, x2: r.x + r.w, y2: y, class: 'dvw-hit', 'stroke-width': Math.max(10, g) })));
        }
        svg.appendChild(p);
      }
    }
  }
  // marca de agua y numeración (vista previa)
  if (ST.wm) {
    const w = el('div', 'dvw-wm'); w.textContent = ST.wm.t; w.style.fontSize = cqw(ST.wm.size, d.w); w.style.color = ST.wm.color; w.style.opacity = String(ST.wm.op);
    w.style.fontFamily = FUENTES.HelveticaBold.css; w.style.fontWeight = 'bold'; w.style.left = '50%'; w.style.top = '50%';
    w.style.transform = 'translate(-50%,-50%) rotate(' + (-ST.wm.ang) + 'deg)'; ov.appendChild(w);
  }
  if (ST.num && pn >= ST.num.desde) {
    const n = el('div', 'dvw-num'); n.textContent = etiquetaNum(pn - 1); n.style.fontSize = cqw(ST.num.size, d.w); n.style.color = '#000'; n.style.fontFamily = FUENTES.Helvetica.css;
    const m = ST.num.margen, pos = ST.num.pos;
    if (pos[0] === 't') n.style.top = pct(m, d.h); else n.style.bottom = pct(m, d.h);
    if (pos[1] === 'l') n.style.left = pct(m, d.w); else if (pos[1] === 'r') n.style.right = pct(m, d.w); else { n.style.left = '50%'; n.style.transform = 'translateX(-50%)'; }
    ov.appendChild(n);
  }
  // caja de selección
  const s = porId(ST.sel);
  if (s && s.p === pn - 1 && ST.on) {
    const b = medida(s), pad = s.type === 'text' ? 1 : 0;
    const bx = el('div', 'dvw-selbox'); bx.style.left = pct(b.x - pad, d.w); bx.style.top = pct(b.y - pad, d.h); bx.style.width = pct(Math.max(b.w + 2 * pad, 4), d.w); bx.style.height = pct(Math.max(b.h + 2 * pad, 4), d.h);
    if (redimensionable(s)) { const h = el('div', 'dvw-handle'); h.dataset.handle = '1'; bx.appendChild(h); }
    ov.appendChild(bx);
  }
}
function pintarTodo() { for (let pn = 1; pn <= numPaginas(); pn++) pintarPagina(pn); }
function etiquetaNum(i) {
  const n = ST.num; const total = numPaginas(); const k = i + n.inicio - (n.desde - 1);
  const act = i + 1 - (n.desde - 1) + (n.inicio - 1);
  void k;
  if (n.fmt === 'n') return String(act);
  if (n.fmt === 'nm') return act + ' / ' + (total - (n.desde - 1) + (n.inicio - 1));
  return 'Página ' + act + ' de ' + (total - (n.desde - 1) + (n.inicio - 1));
}

// ---------------------------------------------------------------- selección, mover, redimensionar y crear
let drag = null, creando = null;
const esCrea = (t) => ['text', 'ink', 'line', 'rect', 'cover'].includes(t);
const esMarca = (t) => ['hl', 'ul', 'st'].includes(t);
function seleccionar(id) {
  const ant = porId(ST.sel); ST.sel = id;
  if (ant) pintarPagina(ant.p + 1);
  const o = porId(id);
  if (o) { pintarPagina(o.p + 1); sincronizarProps(o); }
  refrescarBotones();
}
function propsAlObjeto() {
  const o = porId(ST.sel); if (!o) return;
  antes();
  if (o.type === 'text' || o.type === 'cover') { o.color = CFG.color; o.size = CFG.size; o.font = CFG.font; }
  else if (o.type === 'ink' || o.type === 'line' || o.type === 'rect') { o.color = CFG.color; o.width = CFG.width; }
  else if (esMarca(o.type)) { o.color = CFG.color; }
  despues(); pintarPagina(o.p + 1);
}
function sincronizarProps(o) {
  if (!o) return;
  if (o.color) CFG.color = o.color;
  if (o.size) CFG.size = o.size;
  if (o.width) CFG.width = o.width;
  if (o.font) CFG.font = o.font;
  const set = (id, v) => { const e = $('#' + id); if (e) e.value = v; };
  set('dvwColor', CFG.color); set('dvwSize', CFG.size); set('dvwWidth', CFG.width); set('dvwFont', CFG.font);
}
function colorDeHerramienta(t) { return t === 'hl' ? CFG.hl : t === 'ul' ? CFG.ul : t === 'st' ? CFG.st : CFG.color; }
function ponerHerramienta(t) {
  if (ST.editando) cerrarEdicion();
  ST.tool = t;
  document.body.className = document.body.className.replace(/\bdvw-t-\S+|\bdvw-crea\b/g, '').trim();
  document.body.classList.add('dvw-t-' + t);
  if (esCrea(t)) document.body.classList.add('dvw-crea');
  if (esMarca(t)) { CFG.color = colorDeHerramienta(t); const c = $('#dvwColor'); if (c) c.value = CFG.color; }
  else if (t === 'text' || t === 'cover') { /* mantiene color de texto */ }
  if (t !== 'sel') seleccionar(null);
  refrescarBotones();
  if (t === 'cover' && !ST.avisoTapar) {
    ST.avisoTapar = true;
    aviso('Tapar pone un rectángulo blanco encima. El texto original sigue dentro del PDF (se puede copiar): no sirve para ocultar datos secretos.', false);
  }
}
function claseObjetoBajo(t) { return t && t.closest ? t.closest('[data-oid]') : null; }

document.addEventListener('pointerdown', (ev) => {
  if (!ST.on || ev.button > 0) return;
  const t = ev.target;
  if (t.closest && (t.closest('#dvwBar') || t.closest('.dvw-modal') || t.closest('#toolbarContainer'))) return;
  if (ST.editando && !(t.closest && t.closest('.dvw-edit'))) cerrarEdicion();
  // asa de redimensionar
  if (t.dataset && t.dataset.handle) {
    const o = porId(ST.sel); const ov = t.closest('.dvw-ov'); if (!o || !ov) return;
    ev.preventDefault(); ev.stopPropagation();
    antes();
    drag = { modo: 'size', o, ov, orig: JSON.parse(JSON.stringify(o)) };
    return;
  }
  if (ST.tool === 'sel') {
    const od = claseObjetoBajo(t);
    if (od && od.dataset.oid) {
      const o = porId(Number(od.dataset.oid)); const ov = od.closest('.dvw-ov') || od.ownerSVGElement && od.ownerSVGElement.parentNode;
      if (o && ov) {
        ev.preventDefault();
        seleccionar(o.id);
        antes();
        drag = { modo: 'move', o, ov, ini: ptDe(ov, ev), movido: false };
      }
    } else if (!t.closest('.annotationLayer') && !t.closest('.dvw-selbox')) { if (ST.sel) seleccionar(null); }
    return;
  }
  if (esCrea(ST.tool)) {
    const ov = t.closest && t.closest('.dvw-ov'); if (!ov) return;
    ev.preventDefault();
    const p = ptDe(ov, ev), pn = Number(ov.dataset.pn);
    if (ST.tool === 'text') { crearTexto(pn, p.x, p.y); return; }
    creando = { tipo: ST.tool, ov, pn, ini: p, cur: p, pts: [[p.x, p.y]] };
    previa();
  }
}, true);

document.addEventListener('pointermove', (ev) => {
  if (drag) {
    const o = drag.o, d = ST.dims[o.p + 1];
    if (drag.modo === 'move') {
      const p = ptDe(drag.ov, ev), dx = p.x - drag.ini.x, dy = p.y - drag.ini.y;
      if (!drag.movido && Math.abs(dx) + Math.abs(dy) < 1.5) return;
      drag.movido = true; mover(o, dx, dy); drag.ini = p; pintarPagina(o.p + 1);
    } else {
      const p = ptDe(drag.ov, ev);
      const ar = drag.orig.w / (drag.orig.h || 1);
      let w = Math.max(6, p.x - o.x), h = Math.max(6, p.y - o.y);
      if (o.type === 'img') h = w / ar;
      o.w = clamp(w, 6, d.w); o.h = clamp(h, 6, d.h); pintarPagina(o.p + 1);
    }
    ev.preventDefault();
  } else if (creando) {
    creando.cur = ptDe(creando.ov, ev);
    if (creando.tipo === 'ink') creando.pts.push([creando.cur.x, creando.cur.y]);
    previa(); ev.preventDefault();
  }
}, true);

document.addEventListener('pointerup', async (ev) => {
  if (drag) {
    const d = drag; drag = null;
    if (d.modo === 'move' && !d.movido) { ST.pendiente = undefined; return; }
    despues(); pintarPagina(d.o.p + 1);
    return;
  }
  if (creando) {
    const c = creando; creando = null; quitarPrevia();
    const p = c.cur, i = c.ini, dd = ST.dims[c.pn];
    if (c.tipo === 'ink') {
      const pts = c.pts.length === 1 ? [c.pts[0]] : c.pts;
      anadir({ type: 'ink', p: c.pn - 1, pts, color: CFG.color, width: CFG.width });
    } else if (Math.abs(p.x - i.x) > 3 || Math.abs(p.y - i.y) > 3) {
      if (c.tipo === 'line') anadir({ type: 'line', p: c.pn - 1, x1: i.x, y1: i.y, x2: clamp(p.x, 0, dd.w), y2: clamp(p.y, 0, dd.h), color: CFG.color, width: CFG.width });
      else if (c.tipo === 'rect') anadir({ type: 'rect', p: c.pn - 1, x: Math.min(i.x, p.x), y: Math.min(i.y, p.y), w: Math.abs(p.x - i.x), h: Math.abs(p.y - i.y), color: CFG.color, width: CFG.width });
      else if (c.tipo === 'cover') {
        const h = Math.abs(p.y - i.y);
        const o = anadir({ type: 'cover', p: c.pn - 1, x: Math.min(i.x, p.x), y: Math.min(i.y, p.y), w: Math.abs(p.x - i.x), h, t: '', size: clamp(Math.round(h * 0.7), 6, 48), color: CFG.cover, font: CFG.font });
        ponerHerramienta('sel'); seleccionar(o.id); editarTexto(o);
      }
    }
  }
  if (ST.on && esMarca(ST.tool)) setTimeout(aplicarSeleccionTexto, 30);
}, true);

function previa() {
  quitarPrevia();
  const c = creando; if (!c) return;
  const d = ST.dims[c.pn];
  if (c.tipo === 'ink' || c.tipo === 'line') {
    const svg = c.ov.querySelector('.dvw-svg');
    const e = c.tipo === 'ink'
      ? svgEl('path', { d: 'M' + c.pts.map((p) => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' L'), fill: 'none', stroke: CFG.color, 'stroke-width': CFG.width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
      : svgEl('line', { x1: c.ini.x, y1: c.ini.y, x2: c.cur.x, y2: c.cur.y, stroke: CFG.color, 'stroke-width': CFG.width, 'stroke-linecap': 'round' });
    e.setAttribute('class', 'dvw-previa'); svg.appendChild(e);
  } else {
    const e = el('div', 'dvw-prev ' + (c.tipo === 'cover' ? 'dvw-prev-cov' : 'dvw-prev-rect') + ' dvw-previa');
    e.style.left = pct(Math.min(c.ini.x, c.cur.x), d.w); e.style.top = pct(Math.min(c.ini.y, c.cur.y), d.h);
    e.style.width = pct(Math.abs(c.cur.x - c.ini.x), d.w); e.style.height = pct(Math.abs(c.cur.y - c.ini.y), d.h);
    c.ov.appendChild(e);
  }
}
function quitarPrevia() { document.querySelectorAll('.dvw-previa').forEach((e) => e.remove()); }

// ---------------------------------------------------------------- texto
function crearTexto(pn, x, y) {
  const o = anadir({ type: 'text', p: pn - 1, x, y: y - CFG.size * 0.6, t: '', size: CFG.size, color: CFG.color, font: CFG.font });
  editarTexto(o, true);
}
function editarTexto(o, nuevo) {
  if (ST.editando) cerrarEdicion();
  pintarPagina(o.p + 1);
  let e = domDe(o); if (!e) return;
  if (o.type === 'cover') e = e.querySelector('.dvw-ct');
  ST.editando = { o, e, nuevo: !!nuevo, antes: o.t };
  e.contentEditable = 'plaintext-only';
  if (e.contentEditable !== 'plaintext-only') e.contentEditable = 'true';
  e.classList.add('dvw-edit'); e.style.pointerEvents = 'auto';
  e.addEventListener('keydown', teclaEdicion);
  e.focus();
  try { const r = document.createRange(); r.selectNodeContents(e); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r); if (nuevo || !o.t) s.collapseToEnd(); } catch (_) { /* nada */ }
}
function teclaEdicion(ev) { if (ev.key === 'Escape') { ev.preventDefault(); cerrarEdicion(); } ev.stopPropagation(); }
function cerrarEdicion() {
  const ed = ST.editando; if (!ed) return;
  ST.editando = null;
  ed.e.removeEventListener('keydown', teclaEdicion);
  let t = String(ed.e.innerText || '').replace(/\r/g, '').replace(/\n$/, '');
  const o = ed.o;
  if (o.type === 'text' && !t.trim()) { ST.objs = ST.objs.filter((x) => x !== o); ST.undo.pop(); if (!ST.undo.length) ST.dirty = ST.dirty && ST.docHist.length > 0; if (ST.sel === o.id) ST.sel = null; pintarPagina(o.p + 1); refrescarBotones(); return; }
  if (t !== (ed.antes || '')) { antes(); o.t = t; despues(); } else if (ed.nuevo) { o.t = t; }
  if (ed.nuevo) ST.nuevoCerrado = true;
  pintarPagina(o.p + 1); refrescarBotones();
}
document.addEventListener('dblclick', (ev) => {
  if (!ST.on || ST.tool !== 'sel') return;
  const od = claseObjetoBajo(ev.target);
  const o = od && od.dataset.oid ? porId(Number(od.dataset.oid)) : null;
  if (o && (o.type === 'text' || o.type === 'cover')) { ev.preventDefault(); seleccionar(o.id); editarTexto(o); }
}, true);

// ---------------------------------------------------------------- resaltar / subrayar / tachar (sobre texto seleccionado)
function aplicarSeleccionTexto() {
  if (!ST.on || !esMarca(ST.tool)) return;
  const s = window.getSelection(); if (!s || s.isCollapsed || !s.rangeCount) return;
  const rects = Array.from(s.getRangeAt(0).getClientRects()).filter((r) => r.width > 1 && r.height > 1);
  if (!rects.length) return;
  const porPag = {};
  for (const ov of overlays()) {
    const R = ov.getBoundingClientRect(), pn = Number(ov.dataset.pn), d = ST.dims[pn];
    for (const r of rects) {
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      if (cx < R.left || cx > R.right || cy < R.top || cy > R.bottom) continue;
      (porPag[pn] = porPag[pn] || []).push({ x: (r.left - R.left) / R.width * d.w, y: (r.top - R.top) / R.height * d.h, w: r.width / R.width * d.w, h: r.height / R.height * d.h });
    }
  }
  const pns = Object.keys(porPag);
  if (!pns.length) return;
  antes();
  for (const pn of pns) {
    // une rectángulos de la misma línea que se solapan
    const lista = porPag[pn].sort((a, b) => (a.y - b.y) || (a.x - b.x)), unidos = [];
    for (const r of lista) {
      const u = unidos[unidos.length - 1];
      if (u && Math.abs(u.y - r.y) < u.h * 0.5 && r.x <= u.x + u.w + 2) { const x2 = Math.max(u.x + u.w, r.x + r.w); u.w = x2 - u.x; u.h = Math.max(u.h, r.h); } else unidos.push({ ...r });
    }
    ST.objs.push({ id: nuevoId(), type: ST.tool, p: Number(pn) - 1, rects: unidos, color: colorDeHerramienta(ST.tool) });
  }
  despues();
  s.removeAllRanges();
  pns.forEach((pn) => pintarPagina(Number(pn)));
}
let selT = null;
document.addEventListener('selectionchange', () => { if (!ST.on || !esMarca(ST.tool)) return; clearTimeout(selT); selT = setTimeout(() => { const s = window.getSelection(); if (s && !s.isCollapsed) aplicarSeleccionTexto(); }, 900); });

// ---------------------------------------------------------------- imágenes y firma
async function normalizarImagen(bytes) {
  const blob = new Blob([bytes]);
  const url = URL.createObjectURL(blob);
  try {
    const im = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('No se pudo leer la imagen')); i.src = url; });
    const esJpg = bytes[0] === 0xff && bytes[1] === 0xd8, esPng = bytes[0] === 0x89 && bytes[1] === 0x50;
    const maxLado = 2400, k = Math.min(1, maxLado / Math.max(im.naturalWidth, im.naturalHeight));
    if ((esJpg || esPng) && k === 1) return { bytes, mime: esJpg ? 'image/jpeg' : 'image/png', w: im.naturalWidth, h: im.naturalHeight, blob };
    const cv = document.createElement('canvas'); cv.width = Math.round(im.naturalWidth * k); cv.height = Math.round(im.naturalHeight * k);
    cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
    const b = await new Promise((res) => cv.toBlob(res, 'image/png'));
    return { bytes: new Uint8Array(await b.arrayBuffer()), mime: 'image/png', w: cv.width, h: cv.height, blob: b };
  } finally { URL.revokeObjectURL(url); }
}
function registrarImagen(n) {
  const id = 'i' + nuevoId();
  ST.imgs[id] = { bytes: n.bytes, mime: n.mime, url: URL.createObjectURL(n.blob || new Blob([n.bytes], { type: n.mime })), w: n.w, h: n.h };
  return id;
}
function colocarImagen(imgId, frac) {
  const pn = clamp(APP.pdfViewer.currentPageNumber || 1, 1, numPaginas()); dimsDe(pn);
  const d = ST.dims[pn], im = ST.imgs[imgId];
  const w = Math.min(d.w * (frac || 0.4), im.w), h = w * im.h / im.w;
  const o = anadir({ type: 'img', p: pn - 1, x: (d.w - w) / 2, y: Math.min(d.h * 0.3, d.h - h), w, h, img: imgId });
  ponerHerramienta('sel'); seleccionar(o.id);
  return o;
}
async function anadirImagen() {
  const r = await HOST.elegir('imagenes');
  if (!r.length) return;
  try { const n = await normalizarImagen(r[0].bytes); colocarImagen(registrarImagen(n), 0.4); }
  catch (e) { aviso('No se pudo añadir la imagen: ' + e.message, true); }
}

function modal(titulo, cuerpoFn, botones) {
  const m = el('div', 'dvw-modal'), caja = el('div', 'dvw-caja'), cu = el('div', 'dvw-cuerpo'), pie = el('div', 'dvw-pie');
  caja.appendChild(el('h2', '', titulo)); caja.appendChild(cu); caja.appendChild(pie); m.appendChild(caja); document.body.appendChild(m);
  const api = { m, cu, pie, cerrar: () => m.remove() };
  cuerpoFn(cu, api);
  for (const b of botones || []) {
    const x = el('button', b.cls || '', b.txt); x.type = 'button';
    x.addEventListener('click', async () => { const r = b.fn ? await b.fn(api) : true; if (r !== false) api.cerrar(); });
    pie.appendChild(x);
  }
  return api;
}
function dialogoFirma() {
  let dibujado = false;
  modal('Firma', (cu, api) => {
    cu.appendChild(el('p', '', 'Dibuja tu firma con el ratón o el dedo, o carga una imagen de tu firma (PNG/JPG).'));
    const cv = el('canvas'); cv.id = 'dvwFirmaCv'; cv.width = 900; cv.height = 300; cu.appendChild(cv);
    const g = cv.getContext('2d'); g.lineWidth = 5; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#111';
    let pintando = false, ult = null;
    const pos = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * cv.width, (e.clientY - r.top) / r.height * cv.height]; };
    cv.addEventListener('pointerdown', (e) => { pintando = true; ult = pos(e); g.beginPath(); g.moveTo(ult[0], ult[1]); g.lineTo(ult[0] + 0.1, ult[1]); g.stroke(); dibujado = true; cv.setPointerCapture(e.pointerId); e.preventDefault(); });
    cv.addEventListener('pointermove', (e) => { if (!pintando) return; const p = pos(e); g.beginPath(); g.moveTo(ult[0], ult[1]); g.lineTo(p[0], p[1]); g.stroke(); ult = p; e.preventDefault(); });
    const fin = () => { pintando = false; };
    cv.addEventListener('pointerup', fin); cv.addEventListener('pointercancel', fin);
    const fila = el('div'); fila.style.marginTop = '8px';
    const b1 = el('button', 'dvw-b', 'Borrar'); b1.type = 'button'; b1.addEventListener('click', () => { g.clearRect(0, 0, cv.width, cv.height); dibujado = false; });
    const b2 = el('button', 'dvw-b', 'Cargar imagen de firma…'); b2.type = 'button'; b2.style.marginLeft = '8px';
    b2.addEventListener('click', async () => {
      const r = await HOST.elegir('imagenes'); if (!r.length) return;
      try { const n = await normalizarImagen(r[0].bytes); ST.firma = { n }; colocarImagen(registrarImagen(n), 0.3); api.cerrar(); aviso('Firma añadida: arrástrala y ajusta el tamaño con el cuadro rojo'); }
      catch (e) { aviso('No se pudo leer la imagen: ' + e.message, true); }
    });
    fila.appendChild(b1); fila.appendChild(b2);
    if (ST.firma) { const b3 = el('button', 'dvw-b', 'Usar la última firma'); b3.type = 'button'; b3.style.marginLeft = '8px'; b3.addEventListener('click', () => { colocarImagen(registrarImagen(ST.firma.n), 0.3); api.cerrar(); }); fila.appendChild(b3); }
    cu.appendChild(fila);
    api.cv = cv;
  }, [
    { txt: 'Cancelar' },
    { txt: 'Añadir firma', cls: 'dvw-ok', fn: async (api) => {
      if (!dibujado) { aviso('Dibuja primero la firma', true); return false; }
      const cv = api.cv, g = cv.getContext('2d'), dat = g.getImageData(0, 0, cv.width, cv.height).data;
      let x0 = cv.width, y0 = cv.height, x1 = 0, y1 = 0;
      for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) if (dat[(y * cv.width + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      const pad = 6, c2 = document.createElement('canvas'); c2.width = x1 - x0 + 2 * pad; c2.height = y1 - y0 + 2 * pad;
      c2.getContext('2d').drawImage(cv, x0 - pad, y0 - pad, c2.width, c2.height, 0, 0, c2.width, c2.height);
      const b = await new Promise((res) => c2.toBlob(res, 'image/png'));
      const n = { bytes: new Uint8Array(await b.arrayBuffer()), mime: 'image/png', w: c2.width, h: c2.height, blob: b };
      ST.firma = { n }; colocarImagen(registrarImagen(n), 0.28);
      aviso('Firma añadida: arrástrala y ajusta el tamaño con el cuadro rojo');
    } },
  ]);
}

// ---------------------------------------------------------------- marca de agua y numeración
function dialogoMarca() {
  const w = ST.wm || { t: 'BORRADOR', size: 80, color: '#999999', op: 0.3, ang: 45 };
  modal('Marca de agua', (cu, api) => {
    const f = (lbl, input) => { const l = el('label'); l.appendChild(el('span', '', lbl)); l.appendChild(input); cu.appendChild(l); return input; };
    const t = el('input'); t.type = 'text'; t.value = w.t; f('Texto', t);
    const s = el('input'); s.type = 'number'; s.min = '8'; s.max = '300'; s.value = String(w.size); f('Tamaño (pt)', s);
    const c = el('input'); c.type = 'color'; c.value = w.color; f('Color', c);
    const o = el('input'); o.type = 'range'; o.min = '5'; o.max = '100'; o.value = String(Math.round(w.op * 100)); f('Opacidad', o);
    const a = el('input'); a.type = 'number'; a.min = '-90'; a.max = '90'; a.value = String(w.ang); f('Giro (grados)', a);
    cu.appendChild(el('p', 'dvw-aviso', 'Se aplica a todas las páginas al guardar. Verás una vista previa sobre cada página. Esta marca es la tuya; la app no añade ninguna.'));
    api.val = () => ({ t: t.value.trim(), size: clamp(Number(s.value) || 60, 8, 300), color: c.value, op: clamp(Number(o.value) / 100, 0.05, 1), ang: clamp(Number(a.value) || 0, -90, 90) });
  }, [
    { txt: 'Cancelar' },
    ST.wm ? { txt: 'Quitar marca', cls: 'dvw-peligro', fn: () => { antes(); ST.wm = null; despues(); pintarTodo(); } } : null,
    { txt: 'Aplicar', cls: 'dvw-ok', fn: (api) => { const v = api.val(); if (!v.t) { aviso('Escribe el texto de la marca de agua', true); return false; } antes(); ST.wm = v; despues(); pintarTodo(); } },
  ].filter(Boolean));
}
function dialogoNumeros() {
  const n = ST.num || { fmt: 'pn', pos: 'bc', size: 10, inicio: 1, desde: 1, margen: 24 };
  modal('Numerar páginas', (cu, api) => {
    const f = (lbl, input) => { const l = el('label'); l.appendChild(el('span', '', lbl)); l.appendChild(input); cu.appendChild(l); return input; };
    const fm = el('select'); [['pn', 'Página 1 de N'], ['nm', '1 / N'], ['n', '1']].forEach(([v, t]) => { const op = el('option', '', t); op.value = v; fm.appendChild(op); }); fm.value = n.fmt; f('Formato', fm);
    const ps = el('select'); [['bc', 'Abajo, centro'], ['br', 'Abajo, derecha'], ['bl', 'Abajo, izquierda'], ['tc', 'Arriba, centro'], ['tr', 'Arriba, derecha'], ['tl', 'Arriba, izquierda']].forEach(([v, t]) => { const op = el('option', '', t); op.value = v; ps.appendChild(op); }); ps.value = n.pos; f('Posición', ps);
    const sz = el('input'); sz.type = 'number'; sz.min = '6'; sz.max = '40'; sz.value = String(n.size); f('Tamaño (pt)', sz);
    const ds = el('input'); ds.type = 'number'; ds.min = '1'; ds.max = String(numPaginas()); ds.value = String(n.desde); f('Empezar en la página', ds);
    const ini = el('input'); ini.type = 'number'; ini.min = '0'; ini.max = '9999'; ini.value = String(n.inicio); f('Primer número', ini);
    api.val = () => ({ fmt: fm.value, pos: ps.value, size: clamp(Number(sz.value) || 10, 6, 40), desde: clamp(Number(ds.value) || 1, 1, numPaginas()), inicio: Math.round(Number(ini.value) || 1), margen: 24 });
  }, [
    { txt: 'Cancelar' },
    ST.num ? { txt: 'Quitar números', cls: 'dvw-peligro', fn: () => { antes(); ST.num = null; despues(); pintarTodo(); } } : null,
    { txt: 'Aplicar', cls: 'dvw-ok', fn: (api) => { antes(); ST.num = api.val(); despues(); pintarTodo(); } },
  ].filter(Boolean));
}

// ---------------------------------------------------------------- escritura del PDF
async function bytesTrabajo() {
  try { return new Uint8Array(await APP.pdfDocument.saveDocument()); }
  catch (_) { return new Uint8Array(await APP.pdfDocument.getData()); }
}
function matriz(pg) {
  const cb = pg.getCropBox ? pg.getCropBox() : pg.getMediaBox(), x0 = cb.x, y0 = cb.y, W = cb.width, H = cb.height;
  const rot = ((Math.round(pg.getRotation().angle) % 360) + 360) % 360;
  const dw = rot % 180 ? H : W, dh = rot % 180 ? W : H;
  let m;
  if (rot === 90) m = [0, 1, -1, 0, x0 + W, y0];
  else if (rot === 180) m = [-1, 0, 0, -1, x0 + W, y0 + H];
  else if (rot === 270) m = [0, -1, 1, 0, x0, y0 + H];
  else m = [1, 0, 0, 1, x0, y0];
  return { m, dw, dh };
}
function limpiarTexto(font, s) {
  let cs; try { cs = new Set(font.getCharacterSet()); } catch (_) { cs = null; }
  let out = '';
  for (const ch of String(s)) { const cp = ch.codePointAt(0); if (ch === '\t') out += '    '; else if (!cs || cs.has(cp)) out += ch; else out += '?'; }
  return out;
}
async function dibujarObjetos(doc, objs, conExtras) {
  const pgs = doc.getPages(), fuentes = {}, imgs = {};
  const fnt = async (n) => fuentes[n] || (fuentes[n] = await doc.embedFont(PL.StandardFonts[(FUENTES[n] || FUENTES.Helvetica).pdf]));
  const porPagina = {};
  for (const o of objs) (porPagina[o.p] = porPagina[o.p] || []).push(o);
  for (let i = 0; i < pgs.length; i++) {
    const lista = porPagina[i] || [], pg = pgs[i];
    const hayWm = conExtras && ST.wm, hayNum = conExtras && ST.num && i + 1 >= ST.num.desde;
    if (!lista.length && !hayWm && !hayNum) continue;
    const { m, dw, dh } = matriz(pg);
    pg.pushOperators(PL.pushGraphicsState(), PL.concatTransformationMatrix(m[0], m[1], m[2], m[3], m[4], m[5]));
    const up = (y) => dh - y;
    for (const o of lista) {
      if (o.type === 'text' || (o.type === 'cover' && o.t)) {
        const font = await fnt(o.font), lineas = limpiarTexto(font, o.t).split('\n');
        const px = o.type === 'cover' ? o.x + dw * 0.004 : o.x, py = o.y;
        if (o.type === 'cover') {
          pg.drawRectangle({ x: o.x, y: up(o.y + o.h), width: o.w, height: o.h, color: PL.rgb(1, 1, 1) });
          // el texto nuevo no se sale del rectángulo (igual que en pantalla)
          pg.pushOperators(PL.pushGraphicsState(), PL.rectangle(o.x, up(o.y + o.h), o.w, o.h), PL.clip(), PL.endPath());
        }
        lineas.forEach((ln, k) => { if (ln) pg.drawText(ln, { x: px, y: up(py + o.size * 0.94 + k * o.size * 1.2), size: o.size, font, color: hex2rgb(o.color) }); });
        if (o.type === 'cover') pg.pushOperators(PL.popGraphicsState());
      } else if (o.type === 'cover') {
        pg.drawRectangle({ x: o.x, y: up(o.y + o.h), width: o.w, height: o.h, color: PL.rgb(1, 1, 1) });
      } else if (o.type === 'img') {
        const im = ST.imgs[o.img];
        if (!imgs[o.img]) imgs[o.img] = im.mime === 'image/jpeg' ? await doc.embedJpg(im.bytes) : await doc.embedPng(im.bytes);
        pg.drawImage(imgs[o.img], { x: o.x, y: up(o.y + o.h), width: o.w, height: o.h });
      } else if (o.type === 'ink') {
        const c = hex2rgb(o.color);
        if (o.pts.length === 1) pg.drawCircle({ x: o.pts[0][0], y: up(o.pts[0][1]), size: o.width / 2, color: c });
        else for (let k = 1; k < o.pts.length; k++) pg.drawLine({ start: { x: o.pts[k - 1][0], y: up(o.pts[k - 1][1]) }, end: { x: o.pts[k][0], y: up(o.pts[k][1]) }, thickness: o.width, color: c, lineCap: PL.LineCapStyle.Round });
      } else if (o.type === 'line') {
        pg.drawLine({ start: { x: o.x1, y: up(o.y1) }, end: { x: o.x2, y: up(o.y2) }, thickness: o.width, color: hex2rgb(o.color), lineCap: PL.LineCapStyle.Round });
      } else if (o.type === 'rect') {
        const r = medida(o);
        pg.drawRectangle({ x: r.x, y: up(r.y + r.h), width: r.w, height: r.h, borderColor: hex2rgb(o.color), borderWidth: o.width });
      } else if (o.type === 'hl') {
        for (const r of o.rects) pg.drawRectangle({ x: r.x, y: up(r.y + r.h), width: r.w, height: r.h, color: hex2rgb(o.color), opacity: 1, blendMode: PL.BlendMode.Multiply });
      } else if (o.type === 'ul' || o.type === 'st') {
        for (const r of o.rects) {
          const y = o.type === 'ul' ? r.y + r.h : r.y + r.h * 0.55;
          pg.drawLine({ start: { x: r.x, y: up(y) }, end: { x: r.x + r.w, y: up(y) }, thickness: Math.max(0.8, r.h * 0.07), color: hex2rgb(o.color) });
        }
      }
    }
    if (hayWm) {
      const w = ST.wm, font = await fnt('HelveticaBold'), t = limpiarTexto(font, w.t);
      const tw = font.widthOfTextAtSize(t, w.size), th = w.size * 0.7, a = w.ang * Math.PI / 180;
      const cx = dw / 2, cy = dh / 2;
      pg.drawText(t, { x: cx - (tw / 2) * Math.cos(a) + (th / 2) * Math.sin(a), y: cy - (tw / 2) * Math.sin(a) - (th / 2) * Math.cos(a), size: w.size, font, color: hex2rgb(w.color), opacity: w.op, rotate: PL.degrees(w.ang) });
    }
    if (hayNum) {
      const n = ST.num, font = await fnt('Helvetica'), t = etiquetaNum(i), tw = font.widthOfTextAtSize(t, n.size);
      const x = n.pos[1] === 'l' ? n.margen : n.pos[1] === 'r' ? dw - n.margen - tw : (dw - tw) / 2;
      const y = n.pos[0] === 't' ? dh - n.margen - n.size * 0.75 : n.margen;
      pg.drawText(t, { x, y, size: n.size, font, color: PL.rgb(0, 0, 0) });
    }
    pg.pushOperators(PL.popGraphicsState());
  }
}
async function construirPdf(conExtras) {
  const base = await bytesTrabajo();
  const doc = await PL.PDFDocument.load(base, { updateMetadata: false });
  await dibujarObjetos(doc, ST.objs, conExtras);
  return new Uint8Array(await doc.save());
}
async function guardarPdf() {
  if (ST.bloqueado) return;
  ST.bloqueado = true; aviso('Preparando el PDF…');
  try {
    if (ST.editando) cerrarEdicion();
    const bytes = await construirPdf(true);
    const r = await HOST.guardar(nombreBase() + '-editado.pdf', bytes);
    if (r && r.ok) { aviso('PDF guardado' + (r.ruta ? ': ' + r.ruta : '') + '. El original no se ha tocado.'); ST.dirty = false; refrescarBotones(); }
    else if (r && r.msg && r.msg !== 'cancelado') aviso(r.msg, true);
  } catch (e) { aviso('No se pudo guardar: ' + (e && e.message || e), true); }
  finally { ST.bloqueado = false; }
}

// ---------------------------------------------------------------- páginas (borrar, girar, reordenar, extraer) y unir
async function recargar(bytes, nombre) {
  const pn = APP.pdfViewer.currentPageNumber || 1;
  ST.dims = {}; ST.sel = null;
  await APP.open({ data: bytes, filename: nombre || (nombreBase() + '.pdf') });
  ST.irA = pn;
}
async function aplicarPaginas(items, rotaciones) {
  // 1) lo dibujado se incorpora al documento de trabajo (la marca de agua y los números siguen pendientes); 2) borrar/reordenar con el motor de pdf.js; 3) girar con pdf-lib
  const antesBytes = await bytesTrabajo();
  const snap = { bytes: antesBytes, estado: snapshot() };
  let bytes = ST.objs.length ? await construirPdf(false) : antesBytes;
  const indices = items.filter((x) => !x.del).map((x) => x.o);
  if (!indices.length) throw new Error('No puedes borrar todas las páginas');
  bytes = await core.construir([{ bytes, paginas: indices }]);
  const hayRot = items.some((x) => !x.del && x.rot % 360);
  if (hayRot) {
    const doc = await PL.PDFDocument.load(bytes, { updateMetadata: false });
    const pgs = doc.getPages(); let k = 0;
    for (const it of items) { if (it.del) continue; if (it.rot % 360) pgs[k].setRotation(PL.degrees((pgs[k].getRotation().angle + it.rot) % 360)); k++; }
    bytes = new Uint8Array(await doc.save());
  }
  void rotaciones;
  ST.docHist.push(snap);
  ST.objs = []; ST.undo = []; ST.redo = []; ST.dirty = true;
  await recargar(bytes);
}
async function deshacerPaginas() {
  const s = ST.docHist.pop(); if (!s) { aviso('No hay cambios de páginas que deshacer'); return false; }
  await recargar(s.bytes); const o = JSON.parse(s.estado); ST.objs = o.o; ST.wm = o.wm; ST.num = o.num; ST.undo = []; ST.redo = [];
  setTimeout(pintarTodo, 600); return true;
}
function dialogoPaginas() {
  const n = numPaginas(); if (!n) return;
  const items = Array.from({ length: n }, (_, i) => ({ o: i, rot: 0, del: false, sel: false }));
  let api2 = null, dragIdx = null;
  const cuadro = (cu) => {
    cu.textContent = '';
    cu.appendChild(el('p', '', 'Gira, borra o cambia el orden (arrastra o usa ◀ ▶). Marca las páginas que quieras extraer a un PDF nuevo. Nada cambia hasta que pulses «Aplicar cambios».'));
    const g = el('div', 'dvw-grid'); cu.appendChild(g);
    items.forEach((it, pos) => {
      const c = el('div', 'dvw-pag' + (it.del ? ' dvw-del' : '') + (it.sel ? ' dvw-sel' : '')); c.draggable = true;
      const cb = el('input'); cb.type = 'checkbox'; cb.checked = it.sel; cb.title = 'Marcar para extraer'; cb.addEventListener('change', () => { it.sel = cb.checked; c.classList.toggle('dvw-sel', it.sel); });
      const mini = el('div', 'dvw-mini'); const cv = el('canvas'); cv.style.transform = 'rotate(' + it.rot + 'deg)'; mini.appendChild(cv);
      pintarMiniatura(it.o, cv);
      const nn = el('div', 'dvw-n', 'Pág. ' + (it.o + 1) + (it.rot ? ' · ' + it.rot + '°' : '') + (it.del ? ' · borrar' : ''));
      const bs = el('div', 'dvw-bs');
      const bt = (t, ti, fn) => { const b = el('button', '', t); b.type = 'button'; b.title = ti; b.addEventListener('click', fn); bs.appendChild(b); };
      bt('◀', 'Mover antes', () => { if (pos > 0) { items.splice(pos - 1, 0, items.splice(pos, 1)[0]); cuadro(cu); } });
      bt('↻', 'Girar 90°', () => { it.rot = (it.rot + 90) % 360; cuadro(cu); });
      bt(it.del ? '↩' : '🗑', it.del ? 'No borrar' : 'Borrar página', () => { it.del = !it.del; cuadro(cu); });
      bt('▶', 'Mover después', () => { if (pos < items.length - 1) { items.splice(pos + 1, 0, items.splice(pos, 1)[0]); cuadro(cu); } });
      c.addEventListener('dragstart', (e) => { dragIdx = pos; e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', String(pos)); } catch (_) { /* nada */ } });
      c.addEventListener('dragover', (e) => { e.preventDefault(); c.classList.add('dvw-arr'); });
      c.addEventListener('dragleave', () => c.classList.remove('dvw-arr'));
      c.addEventListener('drop', (e) => { e.preventDefault(); if (dragIdx === null || dragIdx === pos) return; items.splice(pos, 0, items.splice(dragIdx, 1)[0]); dragIdx = null; cuadro(cu); });
      c.append(cb, mini, nn, bs); g.appendChild(c);
    });
  };
  api2 = modal('Páginas', (cu) => cuadro(cu), [
    { txt: 'Cerrar' },
    { txt: '↶ Deshacer último cambio de páginas', fn: async () => { await deshacerPaginas(); } },
    { txt: 'Extraer marcadas a un PDF…', fn: async () => {
      const marc = items.filter((x) => x.sel && !x.del); if (!marc.length) { aviso('Marca primero las páginas que quieres extraer (casilla arriba a la izquierda)', true); return false; }
      try {
        let bytes = await construirPdf(true);
        bytes = await core.construir([{ bytes, paginas: marc.map((x) => x.o) }]);
        if (marc.some((x) => x.rot % 360)) { const doc = await PL.PDFDocument.load(bytes, { updateMetadata: false }); const pgs = doc.getPages(); marc.forEach((x, k) => { if (x.rot % 360) pgs[k].setRotation(PL.degrees((pgs[k].getRotation().angle + x.rot) % 360)); }); bytes = new Uint8Array(await doc.save()); }
        const r = await HOST.guardar(nombreBase() + '-extraido.pdf', bytes);
        if (r && r.ok) aviso('Páginas extraídas' + (r.ruta ? ': ' + r.ruta : '')); else if (r && r.msg && r.msg !== 'cancelado') aviso(r.msg, true);
      } catch (e) { aviso('No se pudo extraer: ' + (e && e.message || e), true); }
      return false;
    } },
    { txt: 'Aplicar cambios', cls: 'dvw-ok', fn: async () => {
      const cambia = items.some((x, i) => x.o !== i || x.del || x.rot % 360);
      if (!cambia) return true;
      if (ST.objs.length && !window.confirm('Lo que has dibujado se incorporará al documento antes de cambiar las páginas (ya no se podrá mover). ¿Seguir?')) return false;
      try { await aplicarPaginas(items); aviso('Páginas actualizadas. El original no se ha tocado hasta que guardes.'); } catch (e) { aviso('No se pudo: ' + (e && e.message || e), true); return false; }
    } },
  ]);
  void api2;
}
async function pintarMiniatura(i, cv) {
  try {
    const pg = await APP.pdfDocument.getPage(i + 1), vp0 = pg.getViewport({ scale: 1 }), k = 130 / Math.max(vp0.width, vp0.height), vp = pg.getViewport({ scale: k });
    cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
    await pg.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
  } catch (_) { /* sin miniatura */ }
}
async function unirPdf() {
  const r = await HOST.elegir('pdf'); if (!r.length) return;
  const otro = r[0];
  if (!core.esPdf(otro.bytes)) { aviso('Ese archivo no parece un PDF', true); return; }
  modal('Unir PDF', (cu) => {
    cu.appendChild(el('p', '', 'Se unirá «' + otro.nombre + '» con el PDF que tienes abierto. El resultado se queda abierto aquí; para tenerlo como archivo pulsa «Guardar PDF».'));
    const l = el('label'); l.appendChild(el('span', '', 'Dónde'));
    const s = el('select'); [['fin', 'Añadir al final'], ['ini', 'Añadir al principio']].forEach(([v, t]) => { const o = el('option', '', t); o.value = v; s.appendChild(o); }); l.appendChild(s); cu.appendChild(l);
    cu.dataset.donde = 'fin'; s.addEventListener('change', () => { cu.dataset.donde = s.value; });
  }, [
    { txt: 'Cancelar' },
    { txt: 'Unir', cls: 'dvw-ok', fn: async (api) => {
      try {
        const donde = api.cu.dataset.donde;
        const antesBytes = await bytesTrabajo(), snap = { bytes: antesBytes, estado: snapshot() };
        const mio = ST.objs.length ? await construirPdf(false) : antesBytes;
        const bytes = await core.unir(donde === 'ini' ? [{ bytes: otro.bytes }, { bytes: mio }] : [{ bytes: mio }, { bytes: otro.bytes }]);
        ST.docHist.push(snap); ST.objs = []; ST.undo = []; ST.redo = []; ST.dirty = true;
        await recargar(bytes); aviso('PDFs unidos. Guarda el resultado con «Guardar PDF».');
      } catch (e) { aviso('No se pudo unir: ' + (e && e.message || e), true); return false; }
    } },
  ]);
}

// ---------------------------------------------------------------- barra y modos
function boton(txt, titulo, fn, id) { const b = el('button', '', txt); b.type = 'button'; b.title = titulo; if (id) b.id = id; b.addEventListener('click', fn); return b; }
function crearBarra() {
  const bar = el('div'); bar.id = 'dvwBar'; bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Herramientas de edición');
  const g0 = boton('💾 Guardar PDF', 'Guardar como PDF nuevo (el original no se modifica)', guardarPdf, 'dvwGuardar'); g0.className = 'dvw-guardar'; bar.appendChild(g0);
  bar.appendChild(el('span', 'dvw-sep'));
  const herr = [
    ['sel', '☝ Seleccionar', 'Seleccionar y mover. Doble clic en un texto para editarlo. Rellena formularios pulsando en sus campos.'],
    ['text', 'T Texto', 'Añadir texto: pulsa donde quieras escribir'],
    ['hl', '🖍 Resaltar', 'Selecciona texto del PDF para resaltarlo'],
    ['st', 'S̶ Tachar', 'Selecciona texto del PDF para tacharlo'],
    ['ul', 'U̲ Subrayar', 'Selecciona texto del PDF para subrayarlo'],
    ['ink', '✎ Dibujar', 'Dibujo a mano alzada'],
    ['line', '╱ Línea', 'Arrastra para dibujar una línea'],
    ['rect', '▭ Rectángulo', 'Arrastra para dibujar un rectángulo'],
    ['cover', '⬜ Tapar', 'Arrastra sobre el texto que quieras tapar con un rectángulo blanco y escribe encima el nuevo texto'],
  ];
  for (const [t, txt, ti] of herr) { const b = boton(txt, ti, () => ponerHerramienta(t)); b.dataset.tool = t; bar.appendChild(b); }
  bar.appendChild(boton('🖼 Imagen', 'Añadir una imagen PNG/JPG', anadirImagen));
  bar.appendChild(boton('✍ Firma', 'Añadir tu firma dibujada o una imagen de firma', dialogoFirma));
  const sep = () => { bar.appendChild(el('span', 'dvw-sep')); };
  sep();
  const col = el('input'); col.type = 'color'; col.id = 'dvwColor'; col.value = CFG.color; col.title = 'Color'; col.addEventListener('input', () => { CFG.color = col.value; if (esMarca(ST.tool)) CFG[ST.tool] = col.value; if (ST.tool === 'cover') CFG.cover = col.value; propsAlObjeto(); });
  bar.appendChild(col);
  bar.appendChild(el('span', 'dvw-lbl', 'Tamaño'));
  const sz = el('input'); sz.type = 'number'; sz.id = 'dvwSize'; sz.min = '4'; sz.max = '200'; sz.value = String(CFG.size); sz.title = 'Tamaño del texto (pt)'; sz.addEventListener('change', () => { CFG.size = clamp(Number(sz.value) || 16, 4, 200); propsAlObjeto(); });
  bar.appendChild(sz);
  bar.appendChild(el('span', 'dvw-lbl', 'Grosor'));
  const gw = el('input'); gw.type = 'number'; gw.id = 'dvwWidth'; gw.min = '0.5'; gw.max = '40'; gw.step = '0.5'; gw.value = String(CFG.width); gw.title = 'Grosor de línea (pt)'; gw.addEventListener('change', () => { CFG.width = clamp(Number(gw.value) || 2, 0.5, 40); propsAlObjeto(); });
  bar.appendChild(gw);
  const fo = el('select'); fo.id = 'dvwFont'; fo.title = 'Tipo de letra';
  for (const k in FUENTES) { const o = el('option', '', FUENTES[k].et); o.value = k; fo.appendChild(o); }
  fo.value = CFG.font; fo.addEventListener('change', () => { CFG.font = fo.value; propsAlObjeto(); });
  bar.appendChild(fo);
  sep();
  bar.appendChild(boton('↶', 'Deshacer (Ctrl+Z)', deshacer, 'dvwUndo'));
  bar.appendChild(boton('↷', 'Rehacer (Ctrl+Y)', rehacer, 'dvwRedo'));
  bar.appendChild(boton('🗑 Borrar', 'Borrar el objeto seleccionado (Supr)', () => { const o = porId(ST.sel); if (o) quitar(o); }, 'dvwDel'));
  sep();
  bar.appendChild(boton('📄 Páginas', 'Borrar, girar, reordenar y extraer páginas', dialogoPaginas));
  bar.appendChild(boton('➕ Unir PDF', 'Unir otro PDF a este', unirPdf));
  bar.appendChild(boton('💧 Marca de agua', 'Añadir marca de agua a todas las páginas', dialogoMarca));
  bar.appendChild(boton('# Numerar', 'Numerar páginas', dialogoNumeros));
  const f = el('span', 'dvw-form', '📝 Este PDF tiene campos: púlsalos para rellenarlos'); f.id = 'dvwForm'; f.hidden = true; bar.appendChild(f);
  return bar;
}
function refrescarBotones() {
  document.querySelectorAll('#dvwBar button[data-tool]').forEach((b) => b.classList.toggle('dvw-on', b.dataset.tool === ST.tool));
  const u = $('#dvwUndo'), r = $('#dvwRedo'), d = $('#dvwDel');
  if (u) u.disabled = !ST.undo.length; if (r) r.disabled = !ST.redo.length; if (d) d.disabled = !ST.sel;
  const t = $('#dvwToggle'); if (t) t.classList.toggle('dvw-sucio', ST.dirty);
}
function activarEdicion(v) {
  if (v === ST.on) return;
  if (!v && ST.editando) cerrarEdicion();
  if (v && !APP.pdfDocument) { aviso('Espera a que el PDF termine de cargar', true); return; }
  ST.on = v;
  document.body.classList.toggle('dvw-on', v);
  const t = $('#dvwToggle');
  if (t) { t.classList.toggle('dvw-activo', v); t.querySelector('.dvw-txt').textContent = v ? '📖 Volver a Leer' : '✏️ Editar'; t.querySelector('.dvw-txtc').textContent = v ? '📖 Leer' : '✏️ Editar'; t.title = v ? 'Volver al modo lectura (los cambios se conservan hasta que cierres el PDF)' : 'Editar este PDF (el original no se modifica hasta que guardes)'; }
  if (v) {
    try { if (APP.pdfViewer.pagesRotation) APP.pdfViewer.pagesRotation = 0; } catch (_) { /* nada */ }
    ponerHerramienta('sel');
    for (let pn = 1; pn <= numPaginas(); pn++) asegurarOverlay(pn);
    detectarFormulario();
  } else {
    document.body.className = document.body.className.replace(/\bdvw-t-\S+|\bdvw-crea\b/g, '').trim();
    seleccionar(null);
    window.getSelection().removeAllRanges();
  }
  pintarTodo(); refrescarBotones();
  if (ST.ajustaAlto) setTimeout(ST.ajustaAlto, 0);
}
async function detectarFormulario() {
  let hay = false;
  try {
    const f = await APP.pdfDocument.getFieldObjects();
    hay = !!f && Object.keys(f).length > 0;
    for (let i = 1; !hay && i <= Math.min(numPaginas(), 150); i++) {
      const an = await (await APP.pdfDocument.getPage(i)).getAnnotations();
      hay = an.some((x) => x.subtype === 'Widget' && x.fieldType);
    }
  } catch (_) { /* sin formulario */ }
  const e = $('#dvwForm'); if (e) e.hidden = !hay;
}
document.addEventListener('keydown', (ev) => {
  if (!ST.on || ST.editando || (ev.target && /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName))) return;
  if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && ev.key.toLowerCase() === 'z') { ev.preventDefault(); deshacer(); }
  else if ((ev.ctrlKey || ev.metaKey) && (ev.key.toLowerCase() === 'y' || (ev.shiftKey && ev.key.toLowerCase() === 'z'))) { ev.preventDefault(); rehacer(); }
  else if (ev.key === 'Delete' || ev.key === 'Backspace') { const o = porId(ST.sel); if (o) { ev.preventDefault(); quitar(o); } }
  else if (ev.key === 'Escape') { ponerHerramienta('sel'); seleccionar(null); }
  else if (ev.key.startsWith('Arrow') && ST.sel) {
    const o = porId(ST.sel), k = ev.shiftKey ? 10 : 1; ev.preventDefault(); antes();
    mover(o, ev.key === 'ArrowLeft' ? -k : ev.key === 'ArrowRight' ? k : 0, ev.key === 'ArrowUp' ? -k : ev.key === 'ArrowDown' ? k : 0); despues(); pintarPagina(o.p + 1);
  }
}, true);
window.addEventListener('beforeunload', (e) => { if (ST.dirty) { e.preventDefault(); e.returnValue = ''; } });

// ---------------------------------------------------------------- arranque
async function iniciar() {
  APP = window.PDFViewerApplication;
  if (!APP || !PL) return;
  await APP.initializedPromise;
  HOST = crearHost();
  const dcha = $('#toolbarViewerRight');
  if (!dcha) return;
  const t = el('button'); t.id = 'dvwToggle'; t.type = 'button';
  t.appendChild(el('span', 'dvw-punto')); t.appendChild(el('span', 'dvw-txt', '✏️ Editar')); t.appendChild(el('span', 'dvw-txtc', '✏️ Editar'));
  t.title = 'Editar este PDF (el original no se modifica hasta que guardes)';
  t.addEventListener('click', () => activarEdicion(!ST.on));
  dcha.insertBefore(t, dcha.firstChild);
  const bar = crearBarra(); document.body.appendChild(bar);
  const ajustaAlto = () => { document.body.style.setProperty('--dvw-h', ST.on ? bar.offsetHeight + 'px' : '0px'); };
  ST.ajustaAlto = ajustaAlto;
  try { new ResizeObserver(ajustaAlto).observe(bar); } catch (_) { /* nada */ }
  window.addEventListener('resize', ajustaAlto);
  const eb = APP.eventBus;
  const alPintar = (e) => { if (ST.on || ST.objs.length || ST.wm || ST.num) asegurarOverlay(e.pageNumber); };
  eb.on('pagerendered', alPintar);
  eb.on('pagesinit', () => { ST.dims = {}; });
  eb.on('pagesloaded', () => {
    for (let pn = 1; pn <= numPaginas(); pn++) alPintar({ pageNumber: pn });
    if (ST.on) detectarFormulario();
    if (ST.irA) { try { APP.pdfViewer.currentPageNumber = Math.min(ST.irA, numPaginas()); } catch (_) { /* nada */ } ST.irA = 0; }
  });
  eb.on('scalechanging', () => { if (ST.on) quitarPrevia(); });
  eb.on('rotationchanging', () => { if (ST.on) { try { APP.pdfViewer.pagesRotation = 0; } catch (_) { /* nada */ } } });
  window.DVWriter = {
    activar: activarEdicion, herramienta: ponerHerramienta, estado: () => ST, objetos: () => ST.objs, construir: construirPdf, anadir, seleccionar,
    pintarTodo, deshacer, rehacer, aplicarPaginas, config: CFG, host: () => HOST, dims: dimsDe, setHost: (h) => { HOST = h; }, nombreBase, aplicarSeleccionTexto,
    ponerMarca: (w) => { ST.wm = w; pintarTodo(); }, ponerNumeros: (n) => { ST.num = n; pintarTodo(); }, guardar: guardarPdf, unir: unirPdf, bytes: bytesTrabajo,
  };
  refrescarBotones();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
