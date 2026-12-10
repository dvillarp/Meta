(function () {
  'use strict';

  const nativo = window.dvNative; // puente con la parte Java
  const $ = (id) => document.getElementById(id);
  const tabsEl = $('tabs');
  const viewsEl = $('views');
  const sheetEl = $('sheet');
  const hojaEl = sheetEl.querySelector('.hoja');
  const toastEl = $('toast');

  // Pantalla de inicio con nombre y versión
  (function () {
    let v = '';
    try { v = nativo && nativo.getVersion ? nativo.getVersion() : ''; } catch (e) { v = ''; }
    const t = v ? 'Versión ' + v : '';
    $('splash-ver').textContent = t;
    const vl = $('ver-linea');
    if (vl) vl.textContent = t;
    setTimeout(() => { $('splash').classList.add('fuera'); setTimeout(() => $('splash').remove(), 500); }, 1500);
  })();

  let tabs = [];
  let activa = null;
  let seq = 0;
  let selSnap = '';
  let toastTimer = null;
  let ignorarClic = false;

  // ---------- Avisos ----------
  function aviso(texto, tipo) {
    toastEl.textContent = texto;
    toastEl.className = tipo === 'aviso' ? 'aviso visible' : 'visible';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.className = tipo === 'aviso' ? 'aviso' : '';
    }, 3500);
  }

  // ---------- Acceso al visor pdf.js de cada pestaña ----------
  function appDe(t) {
    try {
      return t.frame.contentWindow.PDFViewerApplication || null;
    } catch (_) {
      return null;
    }
  }
  function seleccion(t) {
    try {
      return String(t.frame.contentWindow.getSelection()).trim();
    } catch (_) {
      return '';
    }
  }
  function hacer(t, fn) {
    const app = appDe(t);
    if (!app) return aviso('El PDF aún se está cargando', 'aviso');
    try {
      fn(app, t.frame.contentWindow);
    } catch (e) {
      aviso('No se pudo hacer esa acción', 'aviso');
    }
  }

  // Cambios de pdf.js: guardar e imprimir pasan por Android (compartir/guardar/imprimir nativos).
  function parchear(t) {
    try {
      const app = appDe(t);
      if (!app || t.parcheada) return;
      app.initializedPromise.then(() => {
        const guardar = () => exportar('save', t);
        app.downloadOrSave = guardar;
        app.download = guardar;
        app.save = guardar;
        app.triggerPrinting = () => exportar('print', t);
        // El botón Imprimir de pdf.js acaba en window.print(), que un WebView no implementa.
        try {
          t.frame.contentWindow.print = () => exportar('print', t);
        } catch (_) {}
        t.parcheada = true;
      });
    } catch (_) {}
  }

  // ---------- Pestañas ----------
  function crearTab(doc) {
    const frame = document.createElement('iframe');
    frame.className = 'pdf';
    frame.setAttribute('allowfullscreen', '');
    frame.setAttribute('allow', 'fullscreen');
    const fileUrl = new URL('__open/' + doc.id + '/' + encodeURIComponent(doc.name), location.href).href;
    frame.src = 'web/viewer.html?file=' + encodeURIComponent(fileUrl);
    const t = { tid: ++seq, doc, docId: doc.id, name: doc.name, frame, parcheada: false };
    frame.addEventListener('load', () => parchear(t));
    viewsEl.appendChild(frame);
    tabs.push(t);
    activar(t);
    return t;
  }

  function abrirDoc(doc, duplicar) {
    if (!duplicar) {
      const ya = tabs.find((t) => t.docId === doc.id);
      if (ya) return activar(ya);
    }
    crearTab(doc);
  }

  function activar(t) {
    activa = t;
    tabs.forEach((x) => x.frame.classList.toggle('visible', x === t));
    renderTabs();
    try {
      t.frame.contentWindow.focus();
    } catch (_) {}
  }

  function cerrar(t) {
    const i = tabs.indexOf(t);
    if (i < 0) return;
    tabs.splice(i, 1);
    t.frame.remove();
    if (!tabs.some((x) => x.docId === t.docId) && nativo) nativo.release(t.docId);
    if (activa === t) {
      activa = tabs[i] || tabs[i - 1] || null;
      tabs.forEach((x) => x.frame.classList.toggle('visible', x === activa));
    }
    renderTabs();
  }

  function renderTabs() {
    document.body.classList.toggle('vacio', tabs.length === 0);
    tabsEl.textContent = '';
    tabs.forEach((t) => {
      const el = document.createElement('div');
      el.className = 'tab' + (t === activa ? ' activa' : '');
      el.setAttribute('role', 'tab');

      const ico = document.createElement('span');
      ico.className = 'tab-ico';
      ico.textContent = 'PDF';
      const txt = document.createElement('span');
      txt.className = 'tab-txt';
      txt.textContent = t.name;
      const x = document.createElement('button');
      x.className = 'tab-x';
      x.type = 'button';
      x.textContent = '×';
      x.setAttribute('aria-label', 'Cerrar pestaña');
      x.addEventListener('click', (e) => {
        e.stopPropagation();
        cerrar(t);
      });

      // Pulsación larga = menú de la pestaña
      let timer = null;
      let x0 = 0;
      let y0 = 0;
      const cancelar = () => {
        if (timer) clearTimeout(timer);
        timer = null;
      };
      el.addEventListener('pointerdown', (e) => {
        x0 = e.clientX;
        y0 = e.clientY;
        cancelar();
        timer = setTimeout(() => {
          timer = null;
          ignorarClic = true;
          menuPestana(t);
        }, 520);
      });
      el.addEventListener('pointermove', (e) => {
        if (Math.abs(e.clientX - x0) > 10 || Math.abs(e.clientY - y0) > 10) cancelar();
      });
      ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => el.addEventListener(ev, cancelar));
      el.addEventListener('contextmenu', (e) => e.preventDefault());
      el.addEventListener('click', () => {
        if (ignorarClic) {
          ignorarClic = false;
          return;
        }
        if (t !== activa) activar(t);
      });

      el.append(ico, txt, x);
      tabsEl.append(el);
    });
    const act = tabsEl.querySelector('.activa');
    if (act) act.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  // ---------- Menú (hoja inferior) ----------
  function cerrarMenu() {
    sheetEl.classList.add('oculto');
    hojaEl.textContent = '';
  }
  function menu(titulo, items) {
    hojaEl.textContent = '';
    if (titulo) {
      const h = document.createElement('div');
      h.className = 'titulo';
      h.textContent = titulo;
      hojaEl.append(h);
    }
    items.forEach((it) => {
      if (it === '-') return hojaEl.append(document.createElement('hr'));
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = it.texto;
      if (it.off) b.disabled = true;
      b.addEventListener('click', () => {
        cerrarMenu();
        setTimeout(it.accion, 30);
      });
      hojaEl.append(b);
    });
    sheetEl.classList.remove('oculto');
  }
  sheetEl.querySelector('.fondo').addEventListener('click', cerrarMenu);

  function corto(s) {
    return s.length > 26 ? s.slice(0, 26) + '…' : s;
  }

  function menuPrincipal() {
    const t = activa;
    if (!t) return menu('DV PDF Tools', [{ texto: 'Abrir PDF…', accion: abrir }, { texto: 'Utilidades PDF…', accion: menuHerramientas }, { texto: 'Acerca de…', accion: abrirAcerca }]);
    const sel = selSnap;
    const it = [];
    if (sel) {
      it.push({ texto: 'Copiar texto seleccionado', accion: () => { nativo.copyText(sel); aviso('Texto copiado'); } });
      it.push({ texto: 'Buscar «' + corto(sel) + '» en este PDF', accion: () => buscar(t, sel) });
      it.push({ texto: 'Buscar «' + corto(sel) + '» en Google', accion: () => nativo.openExternal('https://www.google.com/search?q=' + encodeURIComponent(sel)) });
      it.push({ texto: 'Compartir texto seleccionado', accion: () => nativo.shareText(sel) });
      it.push('-');
    }
    it.push({ texto: 'Abrir otro PDF…', accion: abrir });
    it.push({ texto: 'Utilidades PDF…', accion: menuHerramientas });
    it.push({ texto: 'Compartir PDF…', accion: () => exportar('share', t) });
    it.push({ texto: 'Imprimir…', accion: () => exportar('print', t) });
    it.push({ texto: 'Guardar una copia…', accion: () => exportar('save', t) });
    it.push('-');
    it.push({ texto: 'Girar a la derecha', accion: () => hacer(t, (a, w) => a.eventBus.dispatch('rotatecw', { source: w })) });
    it.push({ texto: 'Girar a la izquierda', accion: () => hacer(t, (a, w) => a.eventBus.dispatch('rotateccw', { source: w })) });
    it.push({ texto: 'Zoom: ajustar al ancho', accion: () => hacer(t, (a) => { a.pdfViewer.currentScaleValue = 'page-width'; }) });
    it.push({ texto: 'Zoom: ajustar a la página', accion: () => hacer(t, (a) => { a.pdfViewer.currentScaleValue = 'page-fit'; }) });
    it.push({ texto: 'Zoom: tamaño real (100%)', accion: () => hacer(t, (a) => { a.pdfViewer.currentScaleValue = '1'; }) });
    it.push({ texto: 'Modo presentación', accion: () => hacer(t, (a) => a.requestPresentationMode()) });
    it.push('-');
    it.push({ texto: 'Duplicar pestaña', accion: () => abrirDoc(t.doc, true) });
    it.push({ texto: 'Copiar nombre del archivo', accion: () => { nativo.copyText(t.name); aviso('Nombre copiado'); } });
    it.push({ texto: 'Cerrar pestaña', accion: () => cerrar(t) });
    it.push({ texto: 'Cerrar las demás', off: tabs.length < 2, accion: () => tabs.filter((x) => x !== t).forEach(cerrar) });
    it.push({ texto: 'Cerrar todas', accion: () => tabs.slice().forEach(cerrar) });
    it.push('-');
    it.push({ texto: 'Acerca de…', accion: abrirAcerca });
    menu(t.name, it);
  }

  function menuPestana(t) {
    menu(t.name, [
      { texto: 'Compartir PDF…', accion: () => { activar(t); exportar('share', t); } },
      { texto: 'Duplicar pestaña', accion: () => abrirDoc(t.doc, true) },
      { texto: 'Copiar nombre del archivo', accion: () => { nativo.copyText(t.name); aviso('Nombre copiado'); } },
      '-',
      { texto: 'Cerrar pestaña', accion: () => cerrar(t) },
      { texto: 'Cerrar las demás', off: tabs.length < 2, accion: () => tabs.filter((x) => x !== t).forEach(cerrar) },
      { texto: 'Cerrar todas', accion: () => tabs.slice().forEach(cerrar) },
    ]);
  }

  function buscar(t, texto) {
    hacer(t, (a) => {
      a.findBar.open();
      a.findBar.findField.value = texto;
      a.findBar.dispatchEvent('');
    });
  }

  // ---------- Compartir / guardar / imprimir ----------
  function aBase64(u8) {
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  }

  // Si el usuario ha anotado/rellenado el PDF, se exporta la versión con sus cambios; si no, el original.
  async function exportar(modo, t) {
    t = t || activa;
    if (!t || !nativo) return;
    const app = appDe(t);
    let editado = false;
    try {
      editado = !!(app && app.pdfDocument && app.pdfDocument.annotationStorage.size > 0);
    } catch (_) {}
    nativo.beginExport(t.docId);
    if (editado) {
      try {
        aviso('Preparando copia con tus cambios…');
        const bytes = await app.pdfDocument.saveDocument();
        const TROZO = 3 * 131072; // múltiplo de 3: cada trozo se decodifica por separado
        for (let i = 0; i < bytes.length; i += TROZO) nativo.putChunk(t.docId, aBase64(bytes.subarray(i, i + TROZO)));
      } catch (e) {
        nativo.beginExport(t.docId); // descarta lo subido: se usará el original
        aviso('No se pudieron incluir tus cambios; se usa el original', 'aviso');
      }
    }
    nativo.finishExport(modo, t.docId, t.name);
  }

  // ---------- Botones ----------
  function abrir() {
    if (nativo) nativo.openDialog();
  }
  $('abrir').addEventListener('click', abrir);
  $('abrir2').addEventListener('click', abrir);
  $('compartir').addEventListener('click', () => exportar('share', activa));
  // La selección se guarda antes de tocar el botón, por si al pulsar se pierde.
  $('mas').addEventListener('pointerdown', () => {
    selSnap = activa ? seleccion(activa) : '';
  });
  $('mas').addEventListener('click', menuPrincipal);


  // ---------- Utilidades PDF y Acerca de… (pantallas superpuestas) ----------
  const toolsFrame = $('toolsframe');
  const aboutFrame = $('aboutframe');
  let toolsCargado = false;
  let aboutCargado = false;

  function menuHerramientas() {
    const t = activa;
    const con = (modo) => () => abrirHerramientas(modo, modo === 'unir' ? t : t);
    menu('Utilidades PDF', [
      { texto: 'Unir PDFs…', accion: con('unir') },
      { texto: 'Dividir PDF…', accion: con('dividir') },
      { texto: 'Extraer páginas…', accion: con('extraer') },
      { texto: 'Comprimir PDF…', accion: con('comprimir') },
      { texto: 'Imágenes a PDF…', accion: () => abrirHerramientas('imagenes', null) },
      '-',
      { texto: 'Acerca de DV PDF Tools…', accion: abrirAcerca },
    ]);
  }

  function urlDoc(t) {
    return new URL('__open/' + t.docId + '/' + encodeURIComponent(t.name), location.href).href;
  }

  function abrirHerramientas(modo, t) {
    const archivos = t ? [{ nombre: t.name, url: urlDoc(t) }] : [];
    const enviar = () => {
      try { toolsFrame.contentWindow.dvToolsCargar(modo, archivos); } catch (_) {}
    };
    toolsFrame.classList.remove('oculto');
    if (!toolsCargado) {
      toolsCargado = true;
      toolsFrame.addEventListener('load', enviar, { once: true });
      toolsFrame.src = 'tools.html?modo=' + encodeURIComponent(modo);
    } else {
      enviar();
    }
  }

  function abrirAcerca() {
    aboutFrame.classList.remove('oculto');
    if (!aboutCargado) {
      aboutCargado = true;
      aboutFrame.src = 'about.html';
    }
  }

  window.dvHerramientas = menuHerramientas;
  window.dvCerrarHerramientas = () => toolsFrame.classList.add('oculto');
  window.dvCerrarAcerca = () => aboutFrame.classList.add('oculto');
  window.dvAcerca = abrirAcerca;
  // Respuestas de Java hacia la pantalla de herramientas
  // El modo Editar (en el visor) también pide archivos y guarda: si algún visor está esperando, la respuesta es para él.
  const visorEsperando = () => {
    const t = activa && activa.frame;
    try { return t && t.contentWindow && t.contentWindow.dvwEsperando ? t.contentWindow : null; } catch (_) { return null; }
  };
  window.dvToolsPicked = (arr) => {
    const v = visorEsperando();
    try { (v ? v.dvwPicked : toolsFrame.contentWindow.dvToolsPicked)(arr); } catch (_) {}
  };
  window.dvOutDone = (ok, msg) => {
    const v = visorEsperando();
    try { (v ? v.dvwOutDone : toolsFrame.contentWindow.dvOutDone)(ok, msg); } catch (_) {}
  };
  $('herr').addEventListener('click', menuHerramientas);
  $('herr2').addEventListener('click', menuHerramientas);
  $('acerca-link').addEventListener('click', (e) => { e.preventDefault(); abrirAcerca(); });

  // ---------- API que llama Java ----------
  window.dvAddFiles = function (lista, fallos) {
    if (lista && lista.length) window.dvCerrarHerramientas();
    (lista || []).forEach((f) => abrirDoc(f, false));
    if (fallos > 0) aviso('No se pudo abrir ' + fallos + (fallos === 1 ? ' archivo' : ' archivos'), 'aviso');
  };
  window.dvToast = aviso;
  // Botón Atrás: devuelve true si se ha usado para cerrar algo.
  window.dvBack = function () {
    if (!aboutFrame.classList.contains('oculto')) {
      window.dvCerrarAcerca();
      return true;
    }
    if (!toolsFrame.classList.contains('oculto')) {
      window.dvCerrarHerramientas();
      return true;
    }
    if (!sheetEl.classList.contains('oculto')) {
      cerrarMenu();
      return true;
    }
    return false;
  };

  if (nativo) nativo.ready();
  else document.body.insertAdjacentHTML('beforeend', '<p style="padding:20px">Falta el puente nativo.</p>');
})();
