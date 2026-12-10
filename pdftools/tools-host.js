// DV PDF Tools — adaptador entre las pantallas compartidas (Herramientas PDF, Acerca de…)
// y cada plataforma: Windows (Electron, window.dvTools) o Android (WebView, window.dvNative).

const b64 = (u8) => {
  let s = '';
  for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(u8.length, i + 8192)));
  return btoa(s);
};
const rid = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (x) => x.toString(16).padStart(2, '0')).join('');
const leerUrl = async (url) => new Uint8Array(await (await fetch(url)).arrayBuffer());

function hostWindows() {
  const T = window.dvTools;
  return {
    plataforma: 'windows',
    async elegirPdfs(multiple) {
      const r = await T.elegir(!!multiple, 'pdf');
      const out = [];
      for (const f of r) out.push({ nombre: f.nombre, bytes: await leerUrl(f.url) });
      return out;
    },
    async elegirImagenes() {
      const r = await T.elegir(true, 'imagenes');
      const out = [];
      for (const f of r) out.push({ nombre: f.nombre, bytes: await leerUrl(f.url) });
      return out;
    },
    guardar: (r) => T.guardar(r.nombre, r.bytes),
    guardarVarios: (lista) => T.guardarVarios(lista.map((r) => ({ nombre: r.nombre, bytes: r.bytes }))),
    abrirEnVisor: (r) => T.abrir(r.nombre, r.bytes),
    mostrar: (ruta) => T.mostrar(ruta),
    cerrar: () => T.cerrar(),
    acerca: () => T.acerca(),
    info: () => T.info(),
    alCargar: (cb) => T.alCargar(async (modo, lista) => {
      const out = [];
      for (const f of lista) out.push({ nombre: f.nombre, bytes: await leerUrl(f.url) });
      cb(modo, out);
    }),
    listo: () => T.listo(),
    leerUrl,
  };
}

function hostAndroid() {
  const N = window.dvNative || (window.parent && window.parent.dvNative);
  const top = window.parent !== window ? window.parent : window;
  let esperando = null;
  window.dvToolsPicked = async (arr) => {
    const cb = esperando; esperando = null;
    if (!cb) return;
    const out = [];
    for (const f of arr || []) {
      try { out.push({ nombre: f.name, bytes: await leerUrl('__open/' + f.id + '/' + encodeURIComponent(f.name)) }); } catch (_) { /* se omite */ }
      try { N.release(f.id); } catch (_) { /* nada */ }
    }
    cb(out);
  };
  window.dvOutDone = (ok, msg) => {
    const cb = esperandoSalida; esperandoSalida = null;
    if (cb) cb({ ok: !!ok, msg: msg || '' });
  };
  let esperandoSalida = null;
  const salida = (fn) => new Promise((res) => { esperandoSalida = res; fn(); });
  async function subir(r) {
    const id = rid();
    N.outBegin(id);
    const TAM = 196608; // 192 KB por bloque
    for (let o = 0; o < r.bytes.length; o += TAM) {
      N.outChunk(id, b64(r.bytes.subarray(o, Math.min(r.bytes.length, o + TAM))));
      if ((o / TAM) % 8 === 7) await new Promise((x) => setTimeout(x, 0));
    }
    N.outEnd(id);
    return id;
  }
  return {
    plataforma: 'android',
    elegirPdfs: (multiple) => new Promise((res) => { esperando = res; N.pickPdfs(!!multiple); }),
    elegirImagenes: () => new Promise((res) => { esperando = res; N.pickImages(); }),
    async guardar(r) { const id = await subir(r); return salida(() => N.outAction(id, r.nombre, 'save')); },
    async guardarVarios(lista) {
      const ids = [];
      for (const r of lista) ids.push(await subir(r));
      return salida(() => N.outFolder(JSON.stringify(ids), JSON.stringify(lista.map((r) => r.nombre))));
    },
    async abrirEnVisor(r) { const id = await subir(r); N.outAction(id, r.nombre, 'open'); return { ok: true }; },
    async compartir(r) { const id = await subir(r); N.outAction(id, r.nombre, 'share'); return { ok: true }; },
    async compartirVarios(lista) {
      const ids = [];
      for (const r of lista) ids.push(await subir(r));
      N.outShareMany(JSON.stringify(ids), JSON.stringify(lista.map((r) => r.nombre)));
      return { ok: true };
    },
    mostrar: () => {},
    cerrar: () => { if (top.dvCerrarHerramientas) top.dvCerrarHerramientas(); },
    acerca: () => { if (top.dvAcerca) top.dvAcerca(); },
    info: async () => JSON.parse(N.aboutInfo()),
    alCargar: () => {},
    listo: () => {},
    leerUrl,
  };
}

export const host = window.dvTools ? hostWindows() : hostAndroid();
