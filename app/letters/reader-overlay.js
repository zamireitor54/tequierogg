// Lector inmersivo de Cartas FUERA de `#/cartas` (p. ej. sobre Inicio). Una sola función que se importa con `import()` cuando hace falta:
//
//   const { openLetterReader } = await import('../letters/reader-overlay.js');
//   const handle = await openLetterReader(letter, { backLabel: 'Volver a Inicio', onClose: () => { … } });
//
// Hace por quien llama: carga los estilos de Cartas (`lettersStyles()`), abre el <dialog> modal a pantalla completa (reader.js), marca la carta como
// leída en este dispositivo (read-state.js), le da SU PROPIA entrada de historial (la misma URL, sin tocar el hash ni el router: Atrás y Esc cierran
// el lector y dejan la vista de abajo intacta) y devuelve el foco a quien lo abrió. No usa route-state ni el router de Cartas.
import { lettersStyles } from './styles.js';
import { createReader } from './reader.js';
import { readerModel } from './reader-model.js';
import { readState } from './read-state.js';

const S = { reader: null, open: false, pushed: false, letter: null, opts: null, opener: null, scrollY: 0, timer: 0, onPop: null, onHash: null };

const readLabel = () => { const scope = readState.scope(); return { label: `Leída · ${scope.label.charAt(0).toLowerCase()}${scope.label.slice(1)}` }; };

function modelFor(letter, opts) {
  const nb = typeof opts.neighbours === 'function' ? (opts.neighbours(letter) || {}) : {};
  return readerModel(letter, { prev: nb.prev || null, next: nb.next || null, mode: 'date', backLabel: opts.backLabel || 'Volver' });
}

function step(dir) {
  const nb = typeof S.opts?.neighbours === 'function' ? S.opts.neighbours(S.letter) : null;
  const next = nb?.[dir === 'prev' ? 'prev' : 'next'];
  if (!next) return;
  S.letter = next; // anterior/siguiente reemplazan el contenido: la entrada de historial es la misma
  readState.markRead(next.id);
  S.reader.update(modelFor(next, S.opts), { read: readLabel() });
}

/** Esc, «Cerrar» o «Volver»: retrocede su propia entrada de historial (con respaldo de 700 ms por si el navegador no lo hace). */
function requestClose() {
  if (!S.open) return;
  if (S.pushed) {
    clearTimeout(S.timer);
    S.timer = setTimeout(() => { if (S.open) finish(); }, 700);
    history.back();
  } else finish();
}

/** Cierra el lector (sin tocar el historial), restablece el scroll y el foco y avisa a quien lo abrió. */
function finish() {
  if (!S.open) return;
  clearTimeout(S.timer);
  S.open = false;
  S.pushed = false;
  window.removeEventListener('popstate', S.onPop);
  window.removeEventListener('hashchange', S.onHash);
  S.reader.close();
  window.scrollTo(0, S.scrollY);
  const { opener, letter } = S;       // `letter`: la última carta que se leyó (si se navegó con anterior/siguiente, no es la que se abrió)
  const onClose = S.opts?.onClose;
  S.opener = null; S.opts = null; S.letter = null;
  requestAnimationFrame(() => { // <dialog> ya devuelve el foco; solo se corrige si quedó en el body
    if (opener?.isConnected && (!document.activeElement || document.activeElement === document.body)) opener.focus({ preventScroll: true });
  });
  try { onClose?.(letter); } catch { /* el aviso nunca rompe el cierre */ }
}

/**
 * @param {object} letter  carta de `lettersContent` (con id, title, body, collection, dateKey…); debe ser legible hoy (quien llama lo decide)
 * @param {object} [opts]
 * @param {string} [opts.backLabel]   rótulo del botón de volver (por omisión «Volver»)
 * @param {(letter: object) => ({ prev?: object|null, next?: object|null })} [opts.neighbours]  vecinos para anterior/siguiente; sin esto no hay flechas
 * @param {(lastLetter: object|null) => void} [opts.onClose]  se llama al cerrar (Esc, «Cerrar», Atrás) con la última carta leída (para sincronizar la selección de quien lo abrió)
 * @param {boolean} [opts.animate]  «apertura del sobre» (340 ms; se omite con movimiento reducido). Por omisión sí.
 * @returns {Promise<{ close: () => void, readonly isOpen: boolean }>}
 */
export async function openLetterReader(letter, opts = {}) {
  if (!letter?.id) throw new Error('openLetterReader: falta la carta');
  await lettersStyles();
  if (S.open) { // ya hay un lector abierto: se cambia de carta sin una entrada nueva
    S.letter = letter; S.opts = { ...S.opts, ...opts };
    if (!letter.preview) readState.markRead(letter.id);
    S.reader.update(modelFor(letter, S.opts), { read: readLabel() });
  } else {
    S.reader ??= createReader({ onRequestClose: requestClose, onNavigate: step });
    S.letter = letter; S.opts = opts;
    const a = document.activeElement;
    S.opener = a instanceof HTMLElement && a !== document.body ? a : null;
    S.scrollY = window.scrollY;
    if (!letter.preview) readState.markRead(letter.id);
    S.reader.open(modelFor(letter, opts), { read: readLabel(), animate: opts.animate !== false });
    S.open = true;
    try { history.pushState({ ...(history.state || {}), ztLetterReader: letter.id }, '', location.href); S.pushed = true; } catch { S.pushed = false; }
    S.onPop = () => { if (S.open) finish(); };                   // Atrás (o requestClose → history.back())
    S.onHash = () => { S.pushed = false; if (S.open) finish(); }; // la vista de abajo cambió de ruta: el lector no puede sobrevivir
    window.addEventListener('popstate', S.onPop);
    window.addEventListener('hashchange', S.onHash);
  }
  return { close: requestClose, get isOpen() { return S.open; } };
}

/** Cierra el lector si está abierto (p. ej. al salir de la vista que lo abrió). */
export function closeLetterReader() { requestClose(); }

export const isLetterReaderOpen = () => S.open;
