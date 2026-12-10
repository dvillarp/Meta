// DV PDF Tools — pantalla "Acerca de…" (compartida por Windows y Android).
import { host } from './tools-host.js';
import { PDFJS_VERSION } from './pdfcore.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const gb = (n) => (n ? `${(n / 1073741824).toFixed(1).replace('.', ',')} GB` : '');
if (host.plataforma === 'android') document.body.classList.add('android');
$('#atras').onclick = () => { const t = window.parent; if (t && t.dvCerrarAcerca) t.dvCerrarAcerca(); };

let texto = '';
(async () => {
  let i = {};
  try { i = (await host.info()) || {}; } catch (_) { /* sin datos */ }
  const win = host.plataforma === 'windows';
  const SO = (window.parent && window.parent.dvNative && window.parent.dvNative.aboutInfo && /"plataforma":"ios"/.test(window.parent.dvNative.aboutInfo())) ? 'iOS' : 'Android';
  $('#ver').textContent = `Versión ${i.version || '2.0'}`;
  // Lo esencial, a la vista
  const resumen = win
    ? [['Motor de PDF', `pdf.js ${PDFJS_VERSION}`], ['Sistema', i.so ? i.so.replace(/\s*\(.*\)$/, '') : '']]
    : [['Motor de PDF', `pdf.js ${PDFJS_VERSION}`], [SO, i.android ? `${i.android}` : '']];
  $('#resumen').innerHTML = resumen.filter((f) => f[1]).map(([k, v]) => `<span>${esc(k)}</span><span>${esc(v)}</span>`).join('');
  // El resto, plegado en "Detalles técnicos"
  const filas = [['Aplicación', `${i.nombre || 'DV PDF Tools'} ${i.version || ''}`.trim()], ['Motor de PDF', `pdf.js ${PDFJS_VERSION}`]];
  if (win) {
    filas.push(['Electron', i.electron], ['Chromium', i.chrome], ['Sistema', `${i.so || ''} · ${i.arquitectura || ''}`], ['Idioma', i.idioma]);
  } else {
    filas.push([SO, i.android ? `${i.android} (API ${i.sdk})` : ''], ['Dispositivo', i.dispositivo], ['Visor web (WebView)', i.webview],
      ['Compilación', i.codigo ? String(i.codigo) : ''], ['Idioma', i.idioma]);
  }
  const dat = filas.filter((f) => f[1]);
  $('#datos').innerHTML = dat.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
  texto = ['DV PDF Tools', ...dat.map(([k, v]) => `${k}: ${v}`)].join('\n');
  $('#privacidad').textContent = win
    ? 'Sin publicidad ni analíticas. Tus PDFs se procesan en tu equipo y no se envían a ningún sitio.'
    : 'Sin publicidad ni permiso de Internet: tus PDFs no salen de tu móvil.';
  $('#licencias').innerHTML = `Usa pdf.js (Mozilla, Apache 2.0)${win ? ' y Electron (MIT)' : ''}.<br>Hecho para uso personal.`;
})();

$('#copiar').onclick = async () => {
  const ok = (m) => { $('#copiado').textContent = m; };
  try {
    if (host.plataforma === 'windows' && window.dvTools.copiar) window.dvTools.copiar(texto);
    else if (window.dvNative && window.dvNative.copyText) window.dvNative.copyText(texto);
    else await navigator.clipboard.writeText(texto);
    ok('Información copiada al portapapeles.');
  } catch (_) { ok('No se pudo copiar.'); }
};
