// DV PDF Tools: el botón "Utilidades" de la barra del visor abre el menú de utilidades PDF.
(function () {
  'use strict';
  var b = document.getElementById('dvToolsButton');
  if (!b) return;
  b.addEventListener('click', function () {
    var r = b.getBoundingClientRect();
    try {
      if (window.dv && window.dv.toolsMenu) { // Windows
        window.dv.toolsMenu(Math.round(r.left), Math.round(r.bottom));
      } else if (window.parent && window.parent !== window && window.parent.dvHerramientas) { // Android
        window.parent.dvHerramientas();
      }
    } catch (e) { /* sin puente */ }
  });
})();
