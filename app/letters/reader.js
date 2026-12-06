// Lector inmersivo de Cartas 2.0: <dialog> modal a pantalla completa (capa superior, foco atrapado, Esc, fondo inerte, foco devuelto).
// No conoce el router: pide cerrar o moverse con callbacks y el índice decide el historial (cada apertura tiene su propia entrada).
// El texto entra con textContent; la «apertura del sobre» dura 340 ms, solo al abrir, y se omite con movimiento reducido.
import { h, prefersReducedMotion } from '../utils/dom.js';
import { icon, prose, staticHtml } from './parts.js';
import { ENVELOPE_FLAP } from './illustrations.js';
import { neighbourText } from './reader-model.js';

const OPEN_MS = 340;
let instances = 0; // cada lector (el de #/cartas y el que abre Inicio) tiene su propio id de título: aria-labelledby nunca apunta al de otro

/**
 * @param {object} o
 * @param {() => void} o.onRequestClose  Esc, «Cerrar» o «Volver»: el índice cierra (historial) y llama a close().
 * @param {(dir: 'prev'|'next') => void} o.onNavigate
 */
export function createReader({ onRequestClose, onNavigate } = {}) {
  let dialog = null;
  let parts = null;
  let openingTimer = 0;
  let opened = false;
  let lastModel = null;
  let scrollHandler = null;
  const titleId = instances++ === 0 ? 'lt-reader-title' : `lt-reader-title-${instances}`;

  function build() {
    const title = h('h2', { class: 'lt-paper__title', id: titleId, tabindex: '-1' });
    parts = {
      back: h('button', { class: 'lt-reader__back', type: 'button', 'data-reader-back': '' }),
      backLabel: h('span'),
      pos: h('span', { class: 'lt-reader__pos', 'aria-hidden': 'true' }),
      close: h('button', { class: 'lt-iconbtn lt-reader__close', type: 'button', 'aria-label': 'Cerrar la carta', 'data-reader-close': '' }, icon('x')),
      eyebrow: h('p', { class: 'lt-paper__eyebrow' }),
      title,
      sub: h('p', { class: 'lt-paper__sub' }),
      body: h('div', { class: 'lt-reader__body' }),
      read: h('span', { class: 'lt-paper__read' }),
      author: h('span', { class: 'lt-paper__author' }),
      status: h('span', { class: 'lt-paper__status' }),
      prev: navButton('prev'),
      next: navButton('next'),
      acts: h('div', { class: 'lt-acts', hidden: true }),
      confirm: h('button', { class: 'lt-act', type: 'button', 'data-act': 'read' }),
      fav: h('button', { class: 'lt-act', type: 'button', 'data-act': 'favorite', 'aria-pressed': 'false' }),
      love: h('button', { class: 'lt-act', type: 'button', 'data-act': 'reaction' }),
      actNote: h('p', { class: 'lt-acts__note', role: 'status' }),
    };
    parts.acts.append(h('div', { class: 'lt-acts__row' }, parts.confirm, parts.fav, parts.love), parts.actNote);
    parts.back.append(icon('arrowLeft'), parts.backLabel);
    const paper = h('article', { class: 'lt-paper' },
      staticHtml('div', 'lt-flap', ENVELOPE_FLAP),
      h('header', { class: 'lt-paper__head' }, parts.eyebrow, title, parts.sub),
      h('div', { class: 'lt-orn', 'aria-hidden': 'true' }, h('i')),
      parts.body,
      h('div', { class: 'lt-orn', 'aria-hidden': 'true' }, h('i')),
      parts.acts,
      h('footer', { class: 'lt-paper__foot' }, parts.read, parts.author, parts.status));
    dialog = h('dialog', { class: 'lt-reader zg-native', 'aria-labelledby': titleId },
      h('div', { class: 'lt-reader__bar' }, parts.back, parts.pos, parts.close),
      h('div', { class: 'lt-reader__stage' }, paper,
        h('nav', { class: 'lt-reader__nav', 'aria-label': 'Cartas anterior y siguiente' }, parts.prev.el, parts.next.el)));
    (document.getElementById('zg-modal-root') || document.body).append(dialog);

    parts.back.addEventListener('click', () => onRequestClose?.());
    parts.close.addEventListener('click', () => onRequestClose?.());
    parts.confirm.addEventListener('click', () => act('read'));
    parts.fav.addEventListener('click', () => act('favorite'));
    parts.love.addEventListener('click', () => act('reaction'));
    parts.prev.el.addEventListener('click', () => onNavigate?.('prev'));
    parts.next.el.addEventListener('click', () => onNavigate?.('next'));
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); onRequestClose?.(); }); // Esc: el índice decide cómo cerrar (historial)
    dialog.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]')) return;
      if (e.key === 'ArrowLeft' && !parts.prev.el.hidden) { e.preventDefault(); onNavigate?.('prev'); }
      if (e.key === 'ArrowRight' && !parts.next.el.hidden) { e.preventDefault(); onNavigate?.('next'); }
    });
    scrollHandler = () => dialog.classList.toggle('is-scrolled', dialog.scrollTop > 8);
    dialog.addEventListener('scroll', scrollHandler, { passive: true });
  }

  function navButton(dir) {
    const next = dir === 'next';
    const dirEl = h('span', { class: 'lt-navbtn__dir' }, next ? ['Siguiente', icon('chevronRight')] : [icon('chevronLeft'), 'Anterior']);
    const what = h('span', { class: 'lt-navbtn__what' });
    const date = h('span', { class: 'lt-navbtn__date' });
    const el = h('button', { class: `lt-navbtn lt-navbtn--${dir}`, type: 'button', 'data-reader-nav': dir }, dirEl, what, date);
    return { el, what, date };
  }

  /* ── «Ya la leí», favorita y «Me encantó» (letter-actions.js; no existen en la vista previa del editor ni sin sesión) ── */
  let actState = { id: null, confirmed: false, favorite: false, busy: false };
  function paintActs() {
    parts.confirm.replaceChildren(icon('check'), actState.confirmed ? 'Lectura confirmada' : 'Ya la leí');
    parts.confirm.setAttribute('aria-disabled', String(actState.confirmed));
    parts.fav.replaceChildren(icon('star'), actState.favorite ? 'En favoritas' : 'Guardar en favoritas');
    parts.fav.setAttribute('aria-pressed', String(actState.favorite));
    parts.love.replaceChildren(icon('heart'), 'Me encantó');
  }
  async function loadActs(model) {
    parts.acts.hidden = true;
    parts.actNote.textContent = '';
    if (model.preview || !model.id) return;
    try {
      const m = await import('./letter-actions.js');
      m.letterOpened(model.id);
      const st = await m.letterState(model.id);
      if (lastModel?.id !== model.id) return;
      actState = { id: model.id, confirmed: st.confirmed, favorite: st.favorite, busy: false };
      paintActs();
      parts.acts.hidden = !st.signedIn;
    } catch { parts.acts.hidden = true; }
  }
  async function act(kind) {
    const id = lastModel?.id;
    if (!id || actState.busy || (kind === 'read' && actState.confirmed)) return;
    actState.busy = true;
    try {
      const m = await import('./letter-actions.js');
      if (kind === 'read') { await m.confirmRead(id); actState.confirmed = true; parts.actNote.textContent = 'Guardado: la confirmaste como leída.'; }
      else if (kind === 'favorite') { actState.favorite = await m.setFavorite(id, !actState.favorite); parts.actNote.textContent = actState.favorite ? 'Guardada en tus favoritas.' : 'Quitada de tus favoritas.'; }
      else parts.actNote.textContent = (await m.react(id)) ? 'Tu corazón ya está en su rincón ♡' : 'Tu corazón se queda aquí: para que lo vea, comparte tus reacciones en Mi pequeño rincón.';
    } catch { parts.actNote.textContent = 'No se pudo guardar ahora. Inténtalo de nuevo.'; } finally {
      actState.busy = false;
      if (lastModel?.id === id) paintActs();
    }
  }

  function fill(model, read) {
    lastModel = model;
    void loadActs(model);
    parts.backLabel.textContent = model.backLabel;
    parts.pos.textContent = model.position;
    parts.eyebrow.textContent = model.eyebrow;
    parts.title.textContent = model.title;
    parts.sub.textContent = model.sub;
    parts.body.replaceChildren(prose(model.paragraphs));
    parts.read.replaceChildren(...(read?.label ? [icon('check'), read.label] : []));
    parts.author.textContent = model.author ? `Escrita por ${model.author}` : '';
    parts.status.textContent = model.isDraft ? 'Borrador: solo la ves tú' : model.isScheduled ? 'Programada: aún no la ve la otra persona' : model.isUnapproved ? 'Borrador para revisión: aún no está aprobado' : '';
    for (const [slot, n] of [[parts.prev, model.prev], [parts.next, model.next]]) {
      slot.el.hidden = !n;
      slot.what.textContent = n ? n.label : '';
      slot.date.textContent = n ? n.dateLabel : '';
      slot.el.setAttribute('aria-label', n ? `${slot === parts.prev ? 'Anterior' : 'Siguiente'}: ${neighbourText(n)}` : '');
    }
    parts.close.setAttribute('aria-label', 'Cerrar la carta');
  }

  return {
    get isOpen() { return opened; },
    get element() { return dialog; },
    get model() { return lastModel; },

    /** Abre el lector con la carta. `animate` solo en la primera apertura (no al pasar de una carta a otra). */
    open(model, { read = null, animate = true } = {}) {
      if (!dialog) build();
      fill(model, read);
      if (opened) return;
      opened = true;
      dialog.classList.remove('is-scrolled', 'is-swapping');
      dialog.scrollTop = 0;
      clearTimeout(openingTimer);
      if (animate && !prefersReducedMotion()) {
        dialog.classList.add('is-opening');
        openingTimer = setTimeout(() => dialog?.classList.remove('is-opening'), OPEN_MS + 80);
      }
      dialog.showModal();
      parts.title.focus({ preventScroll: true });
    },

    /** Cambia de carta con el lector ya abierto (anterior/siguiente): sin sobre, con un fundido breve. */
    update(model, { read = null } = {}) {
      if (!opened) return;
      fill(model, read);
      dialog.scrollTop = 0;
      dialog.classList.remove('is-swapping');
      void dialog.offsetWidth; // reinicia el fundido
      dialog.classList.add('is-swapping');
      parts.title.focus({ preventScroll: true });
    },

    /** Marca de lectura (se actualiza sin repintar el texto). */
    setRead(read) { if (parts) parts.read.replaceChildren(...(read?.label ? [icon('check'), read.label] : [])); },

    close() {
      if (!dialog || !opened) return;
      opened = false;
      clearTimeout(openingTimer);
      dialog.classList.remove('is-opening', 'is-swapping');
      if (dialog.open) dialog.close();
    },

    destroy() {
      clearTimeout(openingTimer);
      if (dialog) {
        if (scrollHandler) dialog.removeEventListener('scroll', scrollHandler);
        if (dialog.open) dialog.close();
        dialog.remove();
      }
      dialog = null; parts = null; opened = false; lastModel = null;
    },
  };
}
