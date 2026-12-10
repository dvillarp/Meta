// DV PDF Tools — pantalla "Utilidades PDF" (unir, dividir, extraer páginas, comprimir).
import { host } from './tools-host.js';
import * as core from './pdfcore.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0).replace('.', ',')} KB`;
  return `${(n / 1048576).toFixed(n < 10485760 ? 2 : 1).replace('.', ',')} MB`;
};
const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;
const base = (nombre) => String(nombre).replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80) || 'documento';
const limpiarNombre = (s, def) => (String(s || '').replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|]+/g, '_').trim().slice(0, 100) || def);

const MODOS = {
  unir: { multi: true, intro: 'Junta varios PDFs en uno solo, en el orden que elijas. Si quieres, indica qué páginas de cada uno.' },
  dividir: { multi: false, intro: 'Parte un PDF en varios archivos: cada cierto número de páginas, por rangos o una página por archivo.' },
  extraer: { multi: false, intro: 'Saca algunas páginas de un PDF y guárdalas en un archivo nuevo. Toca las miniaturas o escribe las páginas.' },
  comprimir: { multi: false, intro: 'Reduce el tamaño del PDF recomprimiendo sus imágenes. El texto, los enlaces y los marcadores se conservan.' },
  imagenes: { multi: true, imagenes: true, intro: 'Convierte fotos e imágenes (JPG, PNG, WebP…) en un PDF, una por página. Ordénalas y gíralas como quieras.' },
};

const S = {
  modo: 'unir',
  arch: { unir: [], dividir: [], extraer: [], comprimir: [], imagenes: [] },
  opts: { unirNombre: 'Unido', dividir: { tipo: 'cada', n: 1, rangos: '' }, extraer: { texto: '' }, comprimir: { nivel: 2 }, imagenes: { nombre: 'Imágenes', tocado: false, pagina: 'a4', margen: 'pequeno', calidad: 'equilibrada' } },
  res: null,
  ocupado: false,
  pdfMini: null,
  miniTok: 0,
};
let nid = 1;

// ------------------------------------------------------------------ utilidades de interfaz

let toastT = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('on'), 3200);
}

const actual = () => S.arch[S.modo];
const okFiles = (modo = S.modo) => S.arch[modo].filter((f) => f.estado === 'ok');

// ------------------------------------------------------------------ esqueleto del panel

function montar() {
  for (const b of document.querySelectorAll('#modos button')) b.setAttribute('aria-selected', String(b.dataset.modo === S.modo));
  const cfg = MODOS[S.modo];
  $('#panel').innerHTML = `
    <div class="pag">
      <p class="intro">${esc(cfg.intro)}</p>
      <div id="z-arch"></div>
      <div id="z-op"></div>
      <div id="z-accion"></div>
      <div id="z-res"></div>
    </div>`;
  pintarArchivos();
  pintarOpciones();
  pintarAccion();
  pintarResultado();
}

function pintarArchivos() {
  const z = $('#z-arch');
  if (!z) return;
  const lista = actual();
  const multi = MODOS[S.modo].multi;
  const esImg = !!MODOS[S.modo].imagenes;
  if (!lista.length) {
    z.innerHTML = `<div class="vacio">
      <div>${esImg ? 'Añade las imágenes que quieres convertir' : multi ? 'Añade los PDFs que quieres unir' : 'Elige el PDF con el que quieres trabajar'}</div>
      <div class="pista">También puedes arrastrarlas hasta aquí</div>
      <button class="btn pri" id="elegir" type="button">${esImg ? 'Añadir imágenes…' : multi ? 'Añadir PDFs…' : 'Elegir PDF…'}</button>
    </div>`;
    $('#elegir').onclick = elegir;
    return;
  }
  const filas = lista.map((f, i) => {
    const estado = f.estado === 'ok' ? (esImg ? `${f.ancho} × ${f.alto} · ${fmt(f.tam)}` : `${plural(f.paginas, 'página', 'páginas')} · ${fmt(f.tam)}`)
      : f.estado === 'cargando' ? 'Leyendo…' : esc(f.msg);
    const pw = f.estado === 'password' ? `<div class="pw"><input type="password" data-pw="${f.id}" placeholder="Contraseña" autocomplete="off"><button class="btn peq" data-desbloquear="${f.id}" type="button">Desbloquear</button></div>` : '';
    const rango = (multi && !esImg && f.estado === 'ok') ? `<input class="rango" type="text" data-rango="${f.id}" value="${esc(f.rango)}" placeholder="Todas (1-3, 5)" aria-label="Páginas de ${esc(f.nombre)}">` : '';
    const giros = esImg && f.estado === 'ok' ? `<button class="ib" data-gi="${f.id}" aria-label="Girar a la izquierda" title="Girar a la izquierda" type="button">↺</button><button class="ib" data-gd="${f.id}" aria-label="Girar a la derecha" title="Girar a la derecha" type="button">↻</button>` : '';
    const orden = multi ? `<button class="ib" data-sube="${f.id}" ${i === 0 ? 'disabled' : ''} aria-label="Subir" type="button">▲</button><button class="ib" data-baja="${f.id}" ${i === lista.length - 1 ? 'disabled' : ''} aria-label="Bajar" type="button">▼</button>` : '';
    return `<div class="arch ${multi ? 'multi' : ''} ${f.estado === 'error' ? 'err' : ''}">
      ${esImg ? `<div class="thumb"><img src="${f.miniUrl || ''}" alt="" draggable="false" style="transform:rotate(${f.giro || 0}deg)${(f.giro || 0) % 180 ? ' scale(.78)' : ''}"></div>` : '<div class="pdfico">PDF</div>'}
      <div class="datos"><div class="nom" title="${esc(f.nombre)}">${esc(f.nombre)}</div><div class="meta">${estado}</div>${pw}</div>
      ${rango}${giros}${orden}
      <button class="ib" data-quita="${f.id}" aria-label="Quitar" type="button">✕</button>
    </div>`;
  }).join('');
  z.innerHTML = `<div class="card">${filas}
    <div class="acciones">
      <button class="btn" id="elegir" type="button">${esImg ? 'Añadir más imágenes…' : multi ? 'Añadir más PDFs…' : 'Cambiar PDF…'}</button>
    </div></div>`;
  $('#elegir').onclick = elegir;
  const buscar = (id) => lista.find((f) => f.id === +id);
  for (const b of z.querySelectorAll('[data-quita]')) b.onclick = () => { quitar(buscar(b.dataset.quita)); };
  for (const b of z.querySelectorAll('[data-sube]')) b.onclick = () => mover(buscar(b.dataset.sube), -1);
  for (const b of z.querySelectorAll('[data-baja]')) b.onclick = () => mover(buscar(b.dataset.baja), 1);
  for (const b of z.querySelectorAll('[data-gi]')) b.onclick = () => girar(buscar(b.dataset.gi), -90);
  for (const b of z.querySelectorAll('[data-gd]')) b.onclick = () => girar(buscar(b.dataset.gd), 90);
  for (const i of z.querySelectorAll('[data-rango]')) i.oninput = () => { buscar(i.dataset.rango).rango = i.value; limpiarRes(); };
  for (const b of z.querySelectorAll('[data-desbloquear]')) {
    const f = buscar(b.dataset.desbloquear);
    const inp = z.querySelector(`[data-pw="${f.id}"]`);
    const go = async () => { f.password = inp.value; f.estado = 'cargando'; await inspeccionar(f); pintarArchivos(); alCambiarArchivos(); };
    b.onclick = go;
    inp.onkeydown = (e) => { if (e.key === 'Enter') go(); };
  }
}

function limpiarRes() {
  if (S.res) { S.res = null; pintarResultado(); }
}

function girar(f, d) {
  if (!f) return;
  f.giro = (((f.giro || 0) + d) % 360 + 360) % 360;
  pintarArchivos();
  limpiarRes();
}

function liberar(f) {
  if (f && f.miniUrl) { try { URL.revokeObjectURL(f.miniUrl); } catch (_) { /* nada */ } f.miniUrl = ''; }
}

function quitar(f) {
  const l = actual();
  liberar(f);
  l.splice(l.indexOf(f), 1);
  pintarArchivos();
  alCambiarArchivos();
}
function mover(f, d) {
  const l = actual();
  const i = l.indexOf(f);
  const j = i + d;
  if (j < 0 || j >= l.length) return;
  [l[i], l[j]] = [l[j], l[i]];
  pintarArchivos();
  limpiarRes();
}

function alCambiarArchivos() {
  limpiarRes();
  pintarOpciones();
  pintarAccion();
}

async function inspeccionar(f) {
  try {
    const i = await core.inspeccionar(f.bytes, f.password);
    f.paginas = i.paginas;
    f.estado = 'ok';
    f.msg = '';
  } catch (e) {
    if (e.code === 'password') { f.estado = 'password'; f.msg = e.message; } else { f.estado = 'error'; f.msg = e.message || 'No se puede leer este PDF.'; }
  }
}

const MIME_IMG = { jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp' };

async function agregarImagenes(lista) {
  const dest = S.arch.imagenes;
  for (const f of lista) {
    if (!core.esImagen(f.bytes)) { toast(`«${f.nombre}» no es una imagen válida`); continue; }
    const tipo = core.tipoImagen(f.bytes);
    const it = { id: nid++, nombre: f.nombre, bytes: f.bytes, tam: f.bytes.length, estado: 'cargando', msg: '', giro: 0, ancho: 0, alto: 0, miniUrl: '' };
    dest.push(it);
    if (S.modo === 'imagenes') pintarArchivos();
    try {
      const blob = new Blob([f.bytes], { type: MIME_IMG[tipo] || 'application/octet-stream' });
      const bmp = await createImageBitmap(blob);
      it.ancho = bmp.width; it.alto = bmp.height;
      try { bmp.close(); } catch (_) { /* nada */ }
      it.miniUrl = URL.createObjectURL(blob);
      it.estado = 'ok';
    } catch (_) {
      it.estado = 'error';
      it.msg = tipo === 'otro' ? 'Formato no compatible (HEIC/AVIF). Conviértela antes a JPG o PNG.' : 'No se puede leer esta imagen.';
    }
  }
  if (!S.opts.imagenes.tocado) {
    const ok = dest.filter((f) => f.estado === 'ok');
    S.opts.imagenes.nombre = ok.length === 1 ? (base(ok[0].nombre).replace(/\.[a-z0-9]{2,5}$/i, '') || 'Imágenes') : 'Imágenes';
  }
  if (S.modo === 'imagenes') { pintarArchivos(); alCambiarArchivos(); }
}

async function agregar(modo, lista) {
  const cfg = MODOS[modo];
  const dest = S.arch[modo];
  if (!lista.length) return;
  if (cfg.imagenes) return agregarImagenes(lista);
  if (!cfg.multi) { dest.length = 0; }
  for (const f of lista) {
    if (!core.esPdf(f.bytes)) { toast(`«${f.nombre}» no es un PDF válido`); continue; }
    const it = { id: nid++, nombre: f.nombre, bytes: f.bytes, password: '', tam: f.bytes.length, paginas: 0, estado: 'cargando', msg: '', rango: '' };
    dest.push(it);
    if (S.modo === modo) pintarArchivos();
    await inspeccionar(it);
    if (!cfg.multi) break;
  }
  if (S.modo === modo) { pintarArchivos(); alCambiarArchivos(); }
}

async function elegir() {
  try {
    const r = MODOS[S.modo].imagenes ? await host.elegirImagenes() : await host.elegirPdfs(MODOS[S.modo].multi);
    if (r && r.length) await agregar(S.modo, r);
  } catch (e) { toast('No se pudo abrir el selector de archivos'); }
}

// ------------------------------------------------------------------ opciones por herramienta

function pintarOpciones() {
  const z = $('#z-op');
  if (!z) return;
  cerrarMiniaturas();
  const f = okFiles()[0];
  if (S.modo === 'imagenes') {
    if (!f) { z.innerHTML = ''; return; }
    const o = S.opts.imagenes;
    const rd = (nombre, k, v, tit, desc) => `<label class="op ${o[k] === v ? 'sel' : ''}"><input type="radio" name="${nombre}" value="${v}" ${o[k] === v ? 'checked' : ''}><span class="grow"><b>${tit}</b><small>${desc}</small></span></label>`;
    z.innerHTML = `<div class="card"><label class="lbl" for="nombre-img">Nombre del PDF resultante</label>
      <input id="nombre-img" type="text" value="${esc(o.nombre)}" autocomplete="off"><div class="pista">Se guardará con la extensión .pdf</div></div>
      <div class="card"><h3>Tamaño de página</h3><div class="opciones">
        ${rd('pagina', 'pagina', 'a4', 'A4', 'Cada imagen se ajusta a una hoja A4 (vertical u horizontal según la foto).')}
        ${rd('pagina', 'pagina', 'imagen', 'Igual que la imagen', 'Cada página tiene la forma de su imagen, sin bordes.')}
      </div>
      <div id="img-margen" ${o.pagina === 'a4' ? '' : 'class="oculto"'}><label class="lbl" for="sel-margen" style="margin-top:12px">Margen</label>
        <select id="sel-margen"><option value="ninguno">Sin margen</option><option value="pequeno">Pequeño</option><option value="normal">Normal</option></select></div></div>
      <div class="card"><h3>Calidad</h3><div class="opciones">
        ${rd('calidad', 'calidad', 'maxima', 'Máxima', 'No reduce el tamaño de las imágenes. El PDF puede pesar mucho.')}
        ${rd('calidad', 'calidad', 'equilibrada', 'Equilibrada — recomendada', 'Hasta unos 300 ppp en A4. Buena calidad con un peso razonable.')}
        ${rd('calidad', 'calidad', 'reducida', 'Reducida', 'Más pequeña, ideal para enviar por correo o WhatsApp.')}
      </div></div>`;
    const ni = $('#nombre-img');
    ni.oninput = () => { o.nombre = ni.value; o.tocado = true; limpiarRes(); };
    const sm = $('#sel-margen'); sm.value = o.margen;
    sm.onchange = () => { o.margen = sm.value; limpiarRes(); };
    for (const r of z.querySelectorAll('input[name="pagina"]')) r.onchange = () => { o.pagina = r.value; $('#img-margen').classList.toggle('oculto', o.pagina !== 'a4'); for (const l of r.closest('.opciones').querySelectorAll('.op')) l.classList.toggle('sel', l.querySelector('input').checked); limpiarRes(); };
    for (const r of z.querySelectorAll('input[name="calidad"]')) r.onchange = () => { o.calidad = r.value; for (const l of r.closest('.opciones').querySelectorAll('.op')) l.classList.toggle('sel', l.querySelector('input').checked); limpiarRes(); };
    return;
  }
  if (S.modo === 'unir') {
    z.innerHTML = okFiles().length ? `<div class="card"><label class="lbl" for="nombre-unir">Nombre del PDF resultante</label>
      <input id="nombre-unir" type="text" value="${esc(S.opts.unirNombre)}" autocomplete="off"><div class="pista">Se guardará con la extensión .pdf</div></div>` : '';
    const i = $('#nombre-unir');
    if (i) i.oninput = () => { S.opts.unirNombre = i.value; limpiarRes(); };
    return;
  }
  if (!f) { z.innerHTML = ''; return; }
  if (S.modo === 'dividir') {
    const o = S.opts.dividir;
    z.innerHTML = `<div class="card"><h3>¿Cómo quieres dividirlo?</h3><div class="opciones">
      <label class="op ${o.tipo === 'cada' ? 'sel' : ''}"><input type="radio" name="tipo" value="cada" ${o.tipo === 'cada' ? 'checked' : ''}>
        <span class="grow"><b>Cada cierto número de páginas</b><small>Por ejemplo, de 3 en 3.</small>
        <div class="sub fila"><span>Páginas por archivo</span><input type="number" id="dv-n" min="1" max="${f.paginas}" value="${o.n}" style="width:90px"></div></span></label>
      <label class="op ${o.tipo === 'rangos' ? 'sel' : ''}"><input type="radio" name="tipo" value="rangos" ${o.tipo === 'rangos' ? 'checked' : ''}>
        <span class="grow"><b>Por rangos</b><small>Separa los archivos con punto y coma: 1-3; 4-6; 7-</small>
        <div class="sub"><input type="text" id="dv-r" value="${esc(o.rangos)}" placeholder="1-3; 4-6; 7-" autocomplete="off"></div></span></label>
      <label class="op ${o.tipo === 'una' ? 'sel' : ''}"><input type="radio" name="tipo" value="una" ${o.tipo === 'una' ? 'checked' : ''}>
        <span class="grow"><b>Una página por archivo</b><small>${plural(f.paginas, 'archivo', 'archivos')} en total.</small></span></label>
    </div><div class="pista" id="dv-prev"></div></div>`;
    for (const r of z.querySelectorAll('input[name="tipo"]')) r.onchange = () => { o.tipo = r.value; for (const l of z.querySelectorAll('.op')) l.classList.toggle('sel', l.querySelector('input').checked); previaDividir(); limpiarRes(); };
    $('#dv-n').oninput = (e) => { o.n = Math.max(1, parseInt(e.target.value, 10) || 1); o.tipo = 'cada'; z.querySelector('input[value="cada"]').checked = true; previaDividir(); limpiarRes(); };
    $('#dv-r').oninput = (e) => { o.rangos = e.target.value; o.tipo = 'rangos'; z.querySelector('input[value="rangos"]').checked = true; previaDividir(); limpiarRes(); };
    previaDividir();
    return;
  }
  if (S.modo === 'extraer') {
    z.innerHTML = `<div class="card"><label class="lbl" for="ex-txt">Páginas a extraer (de ${f.paginas})</label>
      <input id="ex-txt" type="text" value="${esc(S.opts.extraer.texto)}" placeholder="Ej. 1-3, 5, 8-" autocomplete="off">
      <div class="pista" id="ex-prev"></div></div>
      <div class="card"><h3>Miniaturas <small style="font-weight:400;color:var(--suave)">— toca para marcar o desmarcar</small></h3><div class="miniaturas" id="grid"></div></div>`;
    $('#ex-txt').oninput = (e) => { S.opts.extraer.texto = e.target.value; sincronizarSel(f); limpiarRes(); };
    sincronizarSel(f);
    pintarMiniaturas(f);
    return;
  }
  if (S.modo === 'comprimir') {
    const n = S.opts.comprimir.nivel;
    const nv = (k, tit, desc) => `<label class="op ${n === k ? 'sel' : ''}"><input type="radio" name="nivel" value="${k}" ${n === k ? 'checked' : ''}><span class="grow"><b>${tit}</b><small>${desc}</small></span></label>`;
    z.innerHTML = `<div class="card"><h3>Nivel de compresión</h3><div class="opciones">
      ${nv(1, 'Suave — sin pérdida de calidad', 'Limpia y reorganiza el archivo. Ahorra poco, pero no toca las imágenes.')}
      ${nv(2, 'Equilibrada — recomendada', 'Imágenes a un máximo de 150 ppp. Buena calidad para pantalla y para imprimir.')}
      ${nv(3, 'Máxima — el más pequeño', 'Imágenes a un máximo de 96 ppp con más compresión. Ideal para enviar por correo o WhatsApp.')}
    </div><div class="pista">Actual: ${fmt(f.tam)}. Si el PDF no se puede reducir, te lo diré y no se creará ningún archivo.</div></div>`;
    for (const r of z.querySelectorAll('input[name="nivel"]')) r.onchange = () => { S.opts.comprimir.nivel = +r.value; for (const l of z.querySelectorAll('.op')) l.classList.toggle('sel', l.querySelector('input').checked); limpiarRes(); };
  }
}

function gruposActuales(f) {
  const o = S.opts.dividir;
  return core.gruposDeDivision(o.tipo, f.paginas, o.tipo === 'cada' ? o.n : o.rangos);
}
function previaDividir() {
  const f = okFiles()[0];
  const p = $('#dv-prev');
  if (!f || !p) return;
  try {
    const g = gruposActuales(f);
    const t = g.slice(0, 12).map((x) => core.resumirPaginas(x)).join(' · ') + (g.length > 12 ? ' …' : '');
    p.textContent = `Se crearán ${plural(g.length, 'archivo', 'archivos')}: ${t}`;
    p.style.color = '';
  } catch (e) { p.textContent = e.message; p.style.color = 'var(--mal)'; }
}

// ---- extraer: selección + miniaturas
function seleccion(f) {
  if (!S.opts.extraer.texto.trim()) return new Set();
  try { return new Set(core.parsearPaginas(S.opts.extraer.texto, f.paginas)); } catch (_) { return null; }
}
function sincronizarSel(f) {
  const prev = $('#ex-prev');
  let sel = null; let msg = '';
  if (!S.opts.extraer.texto.trim()) msg = 'Aún no has elegido ninguna página.';
  else { try { sel = core.parsearPaginas(S.opts.extraer.texto, f.paginas); msg = `${plural(new Set(sel).size, 'página seleccionada', 'páginas seleccionadas')}${sel.length !== new Set(sel).size ? ' (con repetidas)' : ''}.`; } catch (e) { msg = e.message; } }
  if (prev) { prev.textContent = msg; prev.style.color = (!sel && S.opts.extraer.texto.trim()) ? 'var(--mal)' : ''; }
  const set = new Set(sel || []);
  for (const m of document.querySelectorAll('.mini')) m.classList.toggle('sel', set.has(+m.dataset.i));
}

function cerrarMiniaturas() {
  S.miniTok++;
  if (S.pdfMini) { core.cerrar(S.pdfMini); S.pdfMini = null; }
}

async function pintarMiniaturas(f) {
  const grid = $('#grid');
  if (!grid) return;
  const tok = ++S.miniTok;
  let pdf;
  try { pdf = await core.abrir(f.bytes, f.password); } catch (_) { return; }
  if (tok !== S.miniTok) { core.cerrar(pdf); return; }
  S.pdfMini = pdf;
  const frag = document.createDocumentFragment();
  for (let i = 0; i < f.paginas; i++) {
    const d = document.createElement('div');
    d.className = 'mini';
    d.dataset.i = i;
    d.innerHTML = `<canvas width="90" height="120"></canvas><span>${i + 1}</span>`;
    d.onclick = () => {
      const set = new Set(seleccion(f) || []);
      if (set.has(i)) set.delete(i); else set.add(i);
      S.opts.extraer.texto = core.resumirPaginas([...set].sort((a, b) => a - b));
      const inp = $('#ex-txt'); if (inp) inp.value = S.opts.extraer.texto;
      sincronizarSel(f); limpiarRes();
    };
    frag.appendChild(d);
  }
  grid.appendChild(frag);
  sincronizarSel(f);
  let cola = Promise.resolve();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const io = new IntersectionObserver((ents) => {
    for (const e of ents) {
      if (!e.isIntersecting) continue;
      io.unobserve(e.target);
      const div = e.target;
      cola = cola.then(async () => {
        if (tok !== S.miniTok) return;
        try {
          const pg = await pdf.getPage(+div.dataset.i + 1);
          const v0 = pg.getViewport({ scale: 1 });
          const vp = pg.getViewport({ scale: (110 * dpr) / v0.width });
          const cv = div.querySelector('canvas');
          cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
          await pg.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
        } catch (err) { console.warn("miniatura", err && err.message); }
      });
    }
  }, { root: grid, rootMargin: '200px' });
  for (const m of grid.children) io.observe(m);
}

// ------------------------------------------------------------------ acción principal

const TXT_ACCION = { unir: 'Unir PDFs', dividir: 'Dividir PDF', extraer: 'Extraer páginas', comprimir: 'Comprimir PDF', imagenes: 'Crear PDF' };

function pintarAccion() {
  const z = $('#z-accion');
  if (!z) return;
  const hay = okFiles().length > 0;
  if (!hay) { z.innerHTML = ''; return; }
  z.innerHTML = `<div class="card"><div class="fila"><button class="btn pri" id="ir" type="button">${TXT_ACCION[S.modo]}</button>
    <span class="grow pista" id="estado" style="margin:0"></span></div><div class="progreso oculto" id="barra"><i></i></div><div id="err"></div></div>`;
  $('#ir').onclick = ejecutar;
}

function progreso(f, txt) {
  const b = $('#barra');
  if (!b) return;
  b.classList.remove('oculto');
  b.firstElementChild.style.width = `${Math.round(Math.max(0, Math.min(1, f)) * 100)}%`;
  if (txt !== undefined) { const e = $('#estado'); if (e) e.innerHTML = `<span class="spin"></span>${esc(txt)}`; }
}

function mostrarError(msg) {
  const e = $('#err');
  if (e) e.innerHTML = msg ? `<div class="aviso" style="margin-top:10px">${esc(msg)}</div>` : '';
}

const frame = () => new Promise((r) => setTimeout(r, 20)); // sin rAF: seguiría parado si la ventana queda tapada

async function ejecutar() {
  if (S.ocupado) return;
  mostrarError('');
  S.res = null; pintarResultado();
  const btn = $('#ir');
  S.ocupado = true; btn.disabled = true;
  progreso(0.02, 'Preparando…');
  await frame();
  try {
    const t0 = performance.now();
    if (S.modo === 'unir') await hacerUnir();
    else if (S.modo === 'dividir') await hacerDividir();
    else if (S.modo === 'extraer') await hacerExtraer();
    else if (S.modo === 'imagenes') await hacerImagenes();
    else await hacerComprimir();
    const s = ((performance.now() - t0) / 1000).toFixed(1).replace('.', ',');
    const e = $('#estado'); if (e) e.textContent = `Listo en ${s} s`;
  } catch (e) {
    const e2 = $('#estado'); if (e2) e2.textContent = '';
    mostrarError(e && e.message ? e.message : 'No se ha podido completar la operación.');
  } finally {
    S.ocupado = false;
    const b = $('#ir'); if (b) b.disabled = false;
    const bar = $('#barra'); if (bar) bar.classList.add('oculto');
    pintarResultado();
  }
}

const contar = (bytes) => core.inspeccionar(bytes).then((i) => i.paginas).catch(() => 0);

async function hacerUnir() {
  const fs = okFiles('unir');
  if (fs.length < 2) throw new core.DvError('Añade al menos dos PDFs para poder unirlos.');
  const fuentes = fs.map((f) => {
    let paginas;
    try { paginas = f.rango.trim() ? core.parsearPaginas(f.rango, f.paginas) : undefined; } catch (e) { throw new core.DvError(`${f.nombre}: ${e.message}`); }
    return { bytes: f.bytes, password: f.password, paginas };
  });
  progreso(0.1, 'Uniendo…');
  await frame();
  const bytes = await core.unir(fuentes, { progreso: (p) => progreso(p) });
  const total = fuentes.reduce((a, s, i) => a + (s.paginas ? s.paginas.length : fs[i].paginas), 0);
  S.res = { tipo: 'uno', titulo: 'PDF unido', items: [{ nombre: limpiarNombre(S.opts.unirNombre, 'Unido') + '.pdf', bytes, paginas: total }], nota: `Se han unido ${plural(fs.length, 'archivo', 'archivos')}.` };
}

async function hacerDividir() {
  const f = okFiles('dividir')[0];
  const grupos = gruposActuales(f);
  if (grupos.length > 500) throw new core.DvError('Saldrían demasiados archivos (más de 500).');
  if (grupos.length === 1 && grupos[0].length === f.paginas) throw new core.DvError('Con esa configuración saldría un solo archivo igual al original.');
  const b = base(f.nombre);
  const items = [];
  for (let g = 0; g < grupos.length; g++) {
    progreso(g / grupos.length, `Creando archivo ${g + 1} de ${grupos.length}…`);
    await frame();
    const bytes = await core.construir([{ bytes: f.bytes, password: f.password, paginas: grupos[g] }]);
    const sufijo = grupos[g].length === 1 ? `p${grupos[g][0] + 1}` : `p${core.resumirPaginas(grupos[g]).replace(/, /g, '_')}`;
    items.push({ nombre: `${b}_${sufijo.slice(0, 40)}.pdf`, bytes, paginas: grupos[g].length });
  }
  S.res = { tipo: 'varios', titulo: `${plural(items.length, 'archivo creado', 'archivos creados')}`, items, nota: '' };
}

async function hacerExtraer() {
  const f = okFiles('extraer')[0];
  if (!S.opts.extraer.texto.trim()) throw new core.DvError('Elige las páginas que quieres extraer.');
  const idx = core.parsearPaginas(S.opts.extraer.texto, f.paginas);
  progreso(0.1, 'Extrayendo…');
  await frame();
  const bytes = await core.extraer({ bytes: f.bytes, password: f.password }, idx, { progreso: (p) => progreso(p) });
  const sufijo = core.resumirPaginas(idx).replace(/, /g, '_').slice(0, 40);
  S.res = { tipo: 'uno', titulo: 'Páginas extraídas', items: [{ nombre: `${base(f.nombre)}_p${sufijo}.pdf`, bytes, paginas: idx.length }], nota: '' };
}

async function hacerImagenes() {
  const fs = okFiles('imagenes');
  if (!fs.length) throw new core.DvError('Añade al menos una imagen.');
  const o = S.opts.imagenes;
  if (fs.reduce((t, f) => t + f.tam, 0) > 300 * 1048576) throw new core.DvError('Las imágenes pesan demasiado de una vez (más de 300 MB). Hazlo en dos tandas o usa menos fotos.');
  const nombre = limpiarNombre(o.nombre, 'Imágenes');
  progreso(0.03, 'Creando el PDF…');
  await frame();
  const r = await core.imagenesAPdf(fs.map((f) => ({ nombre: f.nombre, bytes: f.bytes, giro: f.giro || 0 })), {
    pagina: o.pagina, margen: o.margen, calidad: o.calidad, titulo: nombre,
    progreso: (p) => progreso(p, `Preparando imágenes… ${Math.round(p * 100)} %`),
  });
  const saltadas = S.arch.imagenes.length - fs.length;
  S.res = { tipo: 'uno', titulo: 'PDF creado', items: [{ nombre: nombre + '.pdf', bytes: r.bytes, paginas: r.paginas }],
    nota: saltadas > 0 ? `${plural(saltadas, 'imagen no se ha incluido', 'imágenes no se han incluido')} porque no se podían leer.` : '' };
}

async function hacerComprimir() {
  const f = okFiles('comprimir')[0];
  progreso(0.05, 'Comprimiendo… (los PDFs grandes pueden tardar un poco)');
  await frame();
  const r = await core.comprimir({ bytes: f.bytes, password: f.password }, S.opts.comprimir.nivel, { progreso: (p) => progreso(p) });
  if (r.sinCambios) {
    S.res = { tipo: 'nada', titulo: 'No se puede reducir más', nota: S.opts.comprimir.nivel < 3
      ? 'Este PDF ya está bastante optimizado con ese nivel. Prueba con un nivel más fuerte (si no lo has probado ya).'
      : 'Este PDF ya está muy optimizado (o casi todo su peso no son imágenes). No se ha creado ningún archivo.' };
    return;
  }
  const paginas = f.paginas;
  S.res = { tipo: 'uno', comp: r, titulo: 'PDF comprimido', items: [{ nombre: `${base(f.nombre)}_comprimido.pdf`, bytes: r.bytes, paginas }], nota: '' };
}

// ------------------------------------------------------------------ resultado

function pintarResultado() {
  const z = $('#z-res');
  if (!z) return;
  const r = S.res;
  if (!r) { z.innerHTML = ''; return; }
  if (r.tipo === 'nada') { z.innerHTML = `<div class="aviso info"><b>${esc(r.titulo)}</b><br>${esc(r.nota)}</div>`; return; }
  const android = host.plataforma === 'android';
  const cifras = r.comp
    ? `<div class="cifras">${fmt(r.comp.antes)} → ${fmt(r.comp.despues)} <small>(−${Math.max(1, Math.round((r.comp.ahorro / r.comp.antes) * 100))} %)</small></div>
       <div class="pista">${r.comp.imagenes.total ? `${r.comp.imagenes.reducidas} de ${plural(r.comp.imagenes.total, 'imagen', 'imágenes')} recomprimidas.` : 'Este PDF no tiene imágenes grandes: solo se ha reorganizado.'}</div>` : '';
  const filas = r.items.map((it, i) => `<div class="arch">
      <div class="pdfico">PDF</div>
      <div class="datos"><div class="nom" title="${esc(it.nombre)}">${esc(it.nombre)}</div><div class="meta">${plural(it.paginas, 'página', 'páginas')} · ${fmt(it.bytes.length)}</div></div>
      ${r.tipo === 'varios' ? `<button class="btn peq" data-g="${i}" type="button">Guardar…</button><button class="btn peq fant" data-o="${i}" type="button">Abrir</button>` : ''}
    </div>`).join('');
  let acc = '';
  if (r.tipo === 'uno') {
    acc = `<div class="acciones"><button class="btn pri" id="g-uno" type="button">Guardar como…</button>
      <button class="btn" id="o-uno" type="button">Abrir en el visor</button>
      ${android ? '<button class="btn" id="c-uno" type="button">Compartir</button>' : ''}</div>`;
  } else {
    acc = `<div class="acciones"><button class="btn pri" id="g-todos" type="button">${android ? 'Guardar todos en una carpeta…' : 'Guardar todos en una carpeta…'}</button>
      ${android ? '<button class="btn" id="c-todos" type="button">Compartir todos</button>' : ''}</div>`;
  }
  z.innerHTML = `<div class="card res"><h3>${esc(r.titulo)}</h3>${cifras}${r.nota ? `<div class="pista">${esc(r.nota)}</div>` : ''}${filas}${acc}<div class="pista" id="guardado"></div></div>`;
  const dicho = (msg, ruta) => {
    const g = $('#guardado');
    if (!g) return;
    g.textContent = msg;
    if (ruta && host.plataforma === 'windows') {
      const a = document.createElement('button');
      a.className = 'txt'; a.type = 'button'; a.textContent = 'Mostrar en la carpeta';
      a.onclick = () => host.mostrar(ruta);
      g.appendChild(document.createTextNode(' '));
      g.appendChild(a);
    }
  };
  const guardar = async (it) => {
    const res = await host.guardar(it);
    if (res && res.ok) dicho(`Guardado${res.ruta ? ': ' + res.ruta : ''}`, res.ruta);
    else if (res && res.msg && res.msg !== 'cancelado') toast(res.msg);
  };
  if (r.tipo === 'uno') {
    $('#g-uno').onclick = () => guardar(r.items[0]);
    $('#o-uno').onclick = () => host.abrirEnVisor(r.items[0]);
    const c = $('#c-uno'); if (c) c.onclick = () => host.compartir(r.items[0]);
  } else {
    for (const b of z.querySelectorAll('[data-g]')) b.onclick = () => guardar(r.items[+b.dataset.g]);
    for (const b of z.querySelectorAll('[data-o]')) b.onclick = () => host.abrirEnVisor(r.items[+b.dataset.o]);
    $('#g-todos').onclick = async () => {
      const res = await host.guardarVarios(r.items);
      if (res && res.ok) dicho(`Guardados ${r.items.length} archivos${res.ruta ? ' en ' + res.ruta : ''}`, res.ruta);
      else if (res && res.msg && res.msg !== 'cancelado') toast(res.msg);
    };
    const c = $('#c-todos'); if (c) c.onclick = () => host.compartirVarios(r.items);
  }
  z.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// ------------------------------------------------------------------ arranque

function cambiarModo(m) {
  if (S.modo === m) return;
  S.modo = m;
  S.res = null;
  montar();
}

for (const b of document.querySelectorAll('#modos button')) b.onclick = () => cambiarModo(b.dataset.modo);
$('#acerca').onclick = () => host.acerca();
$('#atras').onclick = () => host.cerrar();
if (host.plataforma === 'android') document.body.classList.add('android');

// Arrastrar y soltar (Windows)
let nDrag = 0;
const hayArchivos = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
window.addEventListener('dragenter', (e) => { if (hayArchivos(e)) { nDrag++; $('#soltar').classList.remove('oculto'); } });
window.addEventListener('dragleave', () => { nDrag = Math.max(0, nDrag - 1); if (!nDrag) $('#soltar').classList.add('oculto'); });
window.addEventListener('dragover', (e) => { if (hayArchivos(e)) e.preventDefault(); });
window.addEventListener('drop', async (e) => {
  e.preventDefault(); nDrag = 0; $('#soltar').classList.add('oculto');
  const todos = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
  const esP = (f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf';
  const esI = (f) => /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|bmp)$/i.test(f.name);
  const imgs = todos.filter(esI);
  const pdfs = todos.filter(esP);
  let modo = S.modo; let files;
  if (MODOS[S.modo].imagenes) files = imgs;
  else if (pdfs.length) files = pdfs;
  else if (imgs.length) { files = imgs; modo = 'imagenes'; }
  else files = [];
  if (!files.length) { toast(MODOS[S.modo].imagenes ? 'Aquí solo se pueden soltar imágenes' : 'Solo se pueden soltar archivos PDF o imágenes'); return; }
  const lista = [];
  for (const f of files) lista.push({ nombre: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
  if (modo !== S.modo) { S.modo = modo; S.res = null; montar(); }
  await agregar(modo, lista);
});

/** Lo llaman el visor (Windows y Android) para precargar archivos y elegir la herramienta. */
window.dvToolsCargar = async (modo, lista) => {
  if (modo && MODOS[modo] && modo !== S.modo) { S.modo = modo; S.res = null; montar(); }
  const out = [];
  for (const f of lista || []) {
    if (f.bytes) out.push({ nombre: f.nombre, bytes: f.bytes });
    else if (f.url) { try { out.push({ nombre: f.nombre, bytes: await host.leerUrl(f.url) }); } catch (_) { toast(`No se pudo leer «${f.nombre}»`); } }
  }
  await agregar(S.modo, out);
};
host.alCargar((modo, lista) => window.dvToolsCargar(modo, lista));
window.dvToolsModo = (m) => { if (MODOS[m]) cambiarModo(m); };

const m0 = new URLSearchParams(location.search).get('modo');
if (m0 && MODOS[m0]) S.modo = m0;
montar();
host.listo();
