// «Opciones» de la lectura: un botón en la cabecera y un panel pequeño con lo que no hace falta tener a la vista (volver a empezar, leer sin
// sonido, fotos, volumen). No es un menú de aplicación: son botones normales que se recorren con el tabulador. Se cierra con Esc, tocando
// fuera o al elegir una acción.
import { h } from '../utils/dom.js';
import { svgIcon } from './player.js';

let nextId = 0;

/** @param {{ host: HTMLElement, items: (Node|null)[] }} o  `host`: el diálogo (de ahí salen los toques «fuera») */
export function createOptionsMenu({ host, items }) {
  const id = `nx-opciones-${++nextId}`;
  const button = h('button', { type: 'button', class: 'ex-close nx-more', 'aria-label': 'Opciones', 'aria-expanded': 'false', 'aria-controls': id, title: 'Opciones' }, svgIcon('more'));
  const panel = h('div', { class: 'nx-menu', id, role: 'group', 'aria-label': 'Opciones de la lectura', hidden: true }, items.filter(Boolean));
  let open = false;
  function set(next, { focus = false } = {}) {
    if (next === open) return;
    open = next;
    panel.hidden = !open;
    button.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open && focus) panel.querySelector('button, input')?.focus({ preventScroll: true });
    else if (!open && focus) button.focus({ preventScroll: true });
  }
  const outside = (e) => { if (open && !panel.contains(e.target) && !button.contains(e.target)) set(false); };
  button.addEventListener('click', (e) => set(!open, { focus: e.detail === 0 }));        // con teclado, el foco entra en el panel
  panel.addEventListener('click', (e) => { if (e.target instanceof Element && e.target.closest('[data-closes]')) set(false, { focus: true }); });
  host.addEventListener('pointerdown', outside);
  return {
    button,
    panel,
    get open() { return open; },
    close(o) { set(false, o); },
    destroy() { host.removeEventListener('pointerdown', outside); },
  };
}
