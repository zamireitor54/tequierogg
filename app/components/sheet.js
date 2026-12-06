// Hoja inferior (móvil) / diálogo centrado (escritorio) sobre el elemento <dialog> nativo.
// Ventajas: capa superior del navegador (nada flota por encima), foco atrapado, fondo inerte, Esc y restauración de foco gratis.
// Además integra el botón "atrás" del móvil: abrir una hoja añade una entrada de historial que se consume al cerrarla.
import { h } from '../utils/dom.js';
import { iconSvg } from './icons.js';

let active = null; // { dialog, viaHistory }
let reuseHistoryEntry = false; // al sustituir una hoja por otra se reutiliza la misma entrada de historial

function root() {
  return document.getElementById('zg-modal-root') || document.body;
}

/**
 * @param {object} opts
 * @param {string} opts.title
 * @param {Node|Node[]} opts.body  contenido (construido con nodos, no con HTML de usuario)
 * @param {Node|Node[]} [opts.footer]
 * @param {string} [opts.id]
 * @param {() => void} [opts.onClose]
 * @returns {{ dialog: HTMLDialogElement, close: () => void, setBody: (n: Node|Node[]) => void }}
 */
export function openSheet({ title, body, footer, id, onClose } = {}) {
  closeSheet({ silent: true });

  const closeBtn = h('button', { class: 'zg-iconbtn', type: 'button', 'aria-label': 'Cerrar', 'data-sheet-close': '' });
  closeBtn.innerHTML = iconSvg('x');

  const titleId = `zg-sheet-title-${Date.now().toString(36)}`;
  const bodyEl = h('div', { class: 'zg-sheet__body' }, body);
  const dialog = h(
    'dialog',
    { class: 'zg-sheet zg-native', id: id || null, 'aria-labelledby': titleId },
    h('div', { class: 'zg-sheet__head' }, h('h2', { class: 'zg-sheet__title', id: titleId }, title), closeBtn),
    bodyEl,
    footer ? h('div', { class: 'zg-sheet__foot' }, footer) : null,
  );
  root().append(dialog);

  const state = { dialog, viaHistory: false, onClose };

  const finish = () => {
    if (active === state) active = null;
    dialog.remove();
    try { state.onClose?.(); } catch (e) { console.error(e); }
  };

  dialog.addEventListener('close', () => {
    if (state.viaHistory && history.state && history.state.zgSheet) {
      state.viaHistory = false;
      history.back(); // consume la entrada que añadimos al abrir
    }
    finish();
  });
  // Clic en el fondo (el <dialog> ocupa el viewport; el contenido es un hijo)
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
  closeBtn.addEventListener('click', () => dialog.close());

  active = state;
  dialog.showModal();

  // Botón "atrás" del teléfono: cierra la hoja en vez de salir de la vista.
  if (reuseHistoryEntry) {
    reuseHistoryEntry = false;
    state.viaHistory = true;
  } else {
    try {
      history.pushState({ ...(history.state || {}), zgSheet: true }, '');
      state.viaHistory = true;
    } catch { /* historial no disponible */ }
  }

  return {
    dialog,
    close: () => dialog.close(),
    setBody: (node) => { bodyEl.replaceChildren(...[].concat(node)); },
  };
}

export function closeSheet({ silent = false } = {}) {
  if (!active) return;
  const { dialog, viaHistory } = active;
  if (silent) {
    reuseHistoryEntry = viaHistory; // la hoja que se abra a continuación hereda la entrada de historial
    active.viaHistory = false;
  }
  if (dialog.open) dialog.close();
  else dialog.remove();
}

export function isSheetOpen() {
  return !!active && active.dialog.open;
}

// Atrás del navegador con una hoja abierta → cerrarla (sin volver a llamar a history.back()).
window.addEventListener('popstate', () => {
  if (active && active.viaHistory && active.dialog.open) {
    active.viaHistory = false;
    active.dialog.close();
  }
});
