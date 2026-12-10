// DV PDF Tools para iPhone (PWA): sustituye al puente Java «dvNative» de Android.
// Los PDFs abiertos viven en la caché del navegador bajo /__open/<id>/<nombre> (los sirve sw.js);
// guardar y compartir pasan por la hoja de compartir de iOS (Guardar en Archivos, AirDrop, Mail…).
(function () {
  'use strict';
  var VERSION = '1.1.0';
  var CACHE = 'dv-open';
  var salidas = {};   // id -> {trozos:[], blob}
  var exports_ = {};  // id -> trozos[]
  var nombres = {};   // id -> nombre

  function url(id, name) { return new URL('__open/' + id + '/' + encodeURIComponent(name), location.href).href; }
  function rid() { var a = crypto.getRandomValues(new Uint8Array(8)), s = ''; for (var i = 0; i < a.length; i++) s += ('0' + a[i].toString(16)).slice(-2); return s; }
  function b64a(b64) { var s = atob(b64), u = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }
  function aviso(m) { try { if (window.dvToast) window.dvToast(m); } catch (e) { /* nada */ } }
  function limpiaNombre(n) { n = String(n || 'documento.pdf').replace(/[\\/:*?"<>|]+/g, '_'); return /\.pdf$/i.test(n) ? n : n + '.pdf'; }
  function guardaAbierto(id, name, blob) {
    nombres[id] = name;
    return caches.open(CACHE).then(function (c) { return c.put(url(id, name), new Response(blob, { headers: { 'Content-Type': blob.type || 'application/octet-stream' } })); });
  }
  function leeAbierto(id) {
    var name = nombres[id];
    if (!name) return Promise.resolve(null);
    return caches.open(CACHE).then(function (c) { return c.match(url(id, name)); }).then(function (r) { return r ? r.blob() : null; });
  }
  function quita(id) {
    var name = nombres[id]; delete nombres[id];
    if (name) caches.open(CACHE).then(function (c) { return c.delete(url(id, name)); });
  }
  try { caches.delete(CACHE); } catch (e) { /* nada */ }

  // ---------- Elegir archivos ----------
  function elegir(accept, multiple, alTerminar) {
    var inp = document.createElement('input');
    inp.type = 'file'; inp.accept = accept; inp.multiple = !!multiple;
    inp.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.appendChild(inp);
    var hecho = false;
    function fin(files) { if (hecho) return; hecho = true; setTimeout(function () { inp.remove(); }, 1000); alTerminar(files); }
    inp.addEventListener('change', function () { fin(Array.prototype.slice.call(inp.files || [])); });
    inp.addEventListener('cancel', function () { fin([]); });
    inp.click();
  }
  function importar(files) {
    var arr = [], fallos = 0;
    return files.reduce(function (p, f) {
      return p.then(function () {
        var id = rid(), nombre = f.name || 'documento.pdf';
        return guardaAbierto(id, nombre, f).then(function () { arr.push({ id: id, name: nombre }); }, function () { fallos++; });
      });
    }, Promise.resolve()).then(function () { return { arr: arr, fallos: fallos }; });
  }

  // ---------- Entregar un archivo: hoja de compartir de iOS ----------
  function hoja(titulo, botones) {
    return new Promise(function (res) {
      var ov = document.createElement('div');
      ov.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.6);display:flex;align-items:flex-end;justify-content:center;padding:12px;padding-bottom:max(12px,env(safe-area-inset-bottom))';
      var h = document.createElement('div');
      h.style.cssText = 'width:100%;max-width:420px;background:#2a2a30;color:#ececf1;border-radius:16px;padding:16px;font:15px system-ui,-apple-system,sans-serif';
      var t = document.createElement('div'); t.textContent = titulo; t.style.cssText = 'font-weight:600;margin-bottom:12px;word-break:break-all'; h.appendChild(t);
      botones.forEach(function (b) {
        var x = document.createElement('button'); x.type = 'button'; x.textContent = b.texto;
        x.style.cssText = 'display:block;width:100%;padding:13px;margin-top:8px;border:0;border-radius:10px;font:600 16px system-ui,-apple-system,sans-serif;color:#fff;background:' + (b.cancelar ? '#3a3a42' : '#2f7de1');
        x.addEventListener('click', function () { ov.remove(); res(b.valor); });
        h.appendChild(x);
      });
      ov.appendChild(h); document.body.appendChild(ov);
    });
  }
  function compartirArchivos(files, titulo) {
    var datos = { files: files, title: titulo };
    if (!(navigator.canShare && navigator.canShare(datos))) return Promise.reject(new Error('sin-compartir'));
    return navigator.share(datos);
  }
  function descargar(blob, name) {
    var a = document.createElement('a'), u = URL.createObjectURL(blob);
    a.href = u; a.download = name; a.style.display = 'none'; document.body.appendChild(a); a.click();
    setTimeout(function () { a.remove(); URL.revokeObjectURL(u); }, 60000);
  }
  // modo: save | share | print. Devuelve Promise<{ok,msg}>
  function entregar(modo, blobs, nombresArch) {
    var files = blobs.map(function (b, i) { return new File([b], limpiaNombre(nombresArch[i]), { type: 'application/pdf' }); });
    var titulo = files.length === 1 ? files[0].name : files.length + ' PDFs';
    var etiqueta = modo === 'print' ? 'Abrir para imprimir' : modo === 'save' ? 'Guardar en Archivos…' : 'Compartir…';
    function ejecutar() {
      if (modo === 'print' && files.length === 1) {
        var u = URL.createObjectURL(files[0]);
        var w = window.open(u, '_blank');
        if (!w) location.href = u;
        setTimeout(function () { URL.revokeObjectURL(u); }, 120000);
        return Promise.resolve({ ok: true, msg: '' });
      }
      return compartirArchivos(files, titulo).then(function () { return { ok: true, msg: '' }; }, function (e) {
        if (e && e.name === 'AbortError') return { ok: false, msg: 'cancelado' };
        if (e && e.name === 'NotAllowedError') return { ok: false, msg: 'permiso', reintentar: true };
        if (files.length === 1) { descargar(files[0], files[0].name); return { ok: true, msg: '' }; }
        files.forEach(function (f, i) { setTimeout(function () { descargar(f, f.name); }, i * 400); });
        return { ok: true, msg: '' };
      });
    }
    // Safari solo deja abrir la hoja de compartir justo tras un toque: si ya pasó el momento, se pide otro toque.
    var activo = navigator.userActivation ? navigator.userActivation.isActive : false;
    var inicio = activo ? ejecutar() : Promise.resolve({ ok: false, reintentar: true });
    return inicio.then(function (r) {
      if (!r.reintentar) return r;
      return hoja(titulo + ' está listo', [{ texto: etiqueta, valor: 'si' }, { texto: 'Cancelar', valor: 'no', cancelar: true }]).then(function (v) {
        return v === 'si' ? ejecutar().then(function (r2) { return r2.reintentar ? { ok: false, msg: 'No se pudo abrir la hoja de compartir' } : r2; }) : { ok: false, msg: 'cancelado' };
      });
    });
  }
  function hecho(r) { try { if (window.dvOutDone) window.dvOutDone(!!r.ok, r.msg || ''); } catch (e) { /* nada */ } }

  var N = {
    getVersion: function () { return VERSION; },
    ready: function () {},
    toast: function (m) { aviso(m); },
    openDialog: function () {
      elegir('application/pdf,.pdf', true, function (files) {
        if (!files.length) return;
        importar(files).then(function (r) { window.dvAddFiles(r.arr, r.fallos); });
      });
    },
    pickPdfs: function (multiple) {
      elegir('application/pdf,.pdf', !!multiple, function (files) {
        importar(files).then(function (r) { window.dvToolsPicked(r.arr); });
      });
    },
    pickImages: function () {
      elegir('image/*', true, function (files) {
        importar(files).then(function (r) { window.dvToolsPicked(r.arr); });
      });
    },
    release: function (id) { quita(id); delete salidas[id]; delete exports_[id]; },

    // Exportar el PDF de una pestaña (con los cambios de formulario si los hay)
    beginExport: function (id) { exports_[id] = []; },
    putChunk: function (id, b64) { if (exports_[id]) exports_[id].push(b64a(b64)); },
    finishExport: function (modo, id, name) {
      var tr = exports_[id]; delete exports_[id];
      var p = tr && tr.length ? Promise.resolve(new Blob(tr, { type: 'application/pdf' })) : leeAbierto(id);
      p.then(function (blob) {
        if (!blob) return aviso('No se pudo preparar el archivo');
        return entregar(modo, [blob], [name]).then(function (r) { if (!r.ok && r.msg && r.msg !== 'cancelado') aviso(r.msg); });
      });
    },

    // Salida de las herramientas y del modo Editar
    outBegin: function (id) { salidas[id] = { trozos: [] }; },
    outChunk: function (id, b64) { if (salidas[id]) salidas[id].trozos.push(b64a(b64)); },
    outEnd: function (id) { var s = salidas[id]; if (s) { s.blob = new Blob(s.trozos, { type: 'application/pdf' }); s.trozos = null; } },
    outAction: function (id, name, accion) {
      var s = salidas[id];
      if (!s || !s.blob || !s.blob.size) { aviso('No se pudo preparar el archivo'); if (accion === 'save') hecho({ ok: false, msg: 'No se pudo preparar el archivo' }); return; }
      if (accion === 'open') {
        var nom = limpiaNombre(name);
        guardaAbierto(id, nom, s.blob).then(function () { window.dvAddFiles([{ id: id, name: nom }], 0); });
        return;
      }
      entregar(accion === 'save' ? 'save' : 'share', [s.blob], [name]).then(function (r) { if (accion === 'save') hecho(r); delete salidas[id]; });
    },
    outFolder: function (idsJson, namesJson) {
      var ids = JSON.parse(idsJson), nom = JSON.parse(namesJson);
      var blobs = ids.map(function (i) { return salidas[i] && salidas[i].blob; });
      if (blobs.some(function (b) { return !b; })) return hecho({ ok: false, msg: 'No se pudo preparar el archivo' });
      entregar('save', blobs, nom).then(function (r) { hecho(r); });
    },
    outShareMany: function (idsJson, namesJson) {
      var ids = JSON.parse(idsJson), nom = JSON.parse(namesJson);
      var blobs = ids.map(function (i) { return salidas[i] && salidas[i].blob; }).filter(Boolean);
      if (!blobs.length) return aviso('No hay archivos para compartir');
      entregar('share', blobs, nom);
    },

    shareText: function (t) { if (navigator.share) navigator.share({ text: t }).catch(function () {}); else N.copyText(t); },
    copyText: function (t) {
      function viejo() { var a = document.createElement('textarea'); a.value = t; a.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(a); a.select(); try { document.execCommand('copy'); } catch (e) { /* nada */ } a.remove(); }
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).catch(viejo); else viejo();
    },
    openExternal: function (u) { window.open(u, '_blank', 'noopener'); },
    aboutInfo: function () {
      var m = /OS (\d+[_\d]*) like Mac OS X/.exec(navigator.userAgent);
      return JSON.stringify({
        plataforma: 'ios', nombre: 'DV PDF Tools', paquete: 'PWA (Safari)', version: VERSION,
        android: m ? m[1].replace(/_/g, '.') : '', sdk: '', dispositivo: /iPad/.test(navigator.userAgent) ? 'iPad' : 'iPhone',
        webview: navigator.userAgent, codigo: '', idioma: navigator.language || 'es',
        permisos: 'Ninguno (todo local; no se sube nada a Internet)'
      });
    }
  };
  window.dvNative = N;
})();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
