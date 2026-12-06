// Vista de Cuadernos 2.0: construye el DOM y lo mantiene al día con el estado del controlador. TODO texto de usuario (notas, nombres) entra con
// textContent (la función `h` crea nodos de texto); no hay innerHTML con datos. Cada libreta tiene identidad propia (portada, lomo e ilustración).
//
// Disposición (la elige el CSS con el mismo punto de corte que `env.single`: 820 px):
//   · Escritorio: lista de notas a la izquierda (con las tres libretas arriba) y lector/editor a la derecha.
//   · Móvil: tres etapas a pantalla completa — libretas → lista → nota — con botón atrás en la cabecera (el historial lo lleva overlay.js).
import { h } from '../utils/dom.js';
import { iconSvg } from '../components/icons.js';
import {
  NOTEBOOKS, notebookById, categoryOf, formatShortDate, formatLongDate, formatTime, groupByMonth, latestOf, makeSnippet, authorPillText, sameId,
} from './core.js';
import { coverArt } from './covers.js';
import { visibleNotes, notesInNotebook, selectedNote, counts, stageOf, dirty, authorOf } from './controller.js';

const icon = (name, cls = '') => {
  const t = document.createElement('template');
  t.innerHTML = iconSvg(name, { cls });
  return t.content.firstElementChild;
};
let uid = 0;
const nextId = (p) => `${p}-${++uid}`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** Texto con las coincidencias de la búsqueda resaltadas con <mark> (nodos de texto: nada de HTML). */
function markedText(text, marks) {
  if (!marks?.length) return [text];
  const out = [];
  let at = 0;
  for (const [s, e] of marks) {
    if (s > at) out.push(text.slice(at, s));
    out.push(h('mark', { class: 'nb-mark' }, text.slice(s, e)));
    at = e;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

/**
 * @param {object} o
 * @param {ReturnType<import('./controller.js').createController>} o.controller
 * @param {{ single: boolean }} o.env            ¿pantalla de una columna? (la actualiza overlay.js con setSingle)
 * @param {() => void} o.onClose                 pedir cerrar Cuadernos
 * @param {() => void} o.onSignIn                abrir el diálogo de sesión
 */
export function createView({ controller, env, onClose, onSignIn }) {
  let state = controller.getState();
  let searchTimer = 0;
  let noticeTimer = 0;
  let mainKey = '';
  let lastNb = null;
  let destroyed = false;
  const ids = { title: nextId('nb-title'), editor: nextId('nb-editor'), err: nextId('nb-err') };

  /* ── Armazón ────────────────────────────────────────────────────────────────────────────── */
  const backBtn = h('button', { type: 'button', class: 'nb-iconbtn nb-top__back', 'aria-label': 'Volver', hidden: true, onClick: () => goBack() }, icon('arrowLeft'));
  const title = h('h2', { class: 'nb-top__title', id: ids.title, tabindex: '-1' }, 'Cuadernos');
  const sub = h('p', { class: 'nb-top__sub' }, 'Nuestras tres libretas');
  const closeBtn = h('button', { type: 'button', class: 'nb-iconbtn nb-top__close', 'aria-label': 'Cerrar Cuadernos', onClick: () => onClose() }, icon('x'));
  const top = h('header', { class: 'nb-top' }, backBtn, h('div', { class: 'nb-top__text' }, title, sub), closeBtn);

  const booksNav = h('nav', { class: 'nb-books', 'aria-label': 'Libretas' });
  const gateSlot = h('div', { class: 'nb-gate-slot' });
  booksNav.addEventListener('keydown', onBooksKey);

  const search = h('input', { type: 'search', class: 'nb-search__input', placeholder: 'Buscar en las notas', autocomplete: 'off', enterkeyhint: 'search', spellcheck: 'false', 'aria-label': 'Buscar en las notas' });
  const clearBtn = h('button', { type: 'button', class: 'nb-search__clear', 'aria-label': 'Borrar búsqueda', hidden: true, onClick: () => { search.value = ''; controller.setQuery(''); search.focus(); } }, icon('x'));
  const sortSel = h('select', { class: 'nb-sort__select', 'aria-label': 'Ordenar notas' },
    h('option', { value: 'recent' }, 'Más recientes primero'), h('option', { value: 'old' }, 'Más antiguas primero'));
  const newBtn = h('button', { type: 'button', class: 'nb-new', onClick: () => startNew() }, icon('plus'), h('span', { class: 'nb-new__label' }, 'Nueva nota'));
  const countLine = h('p', { class: 'nb-count', role: 'status' });
  const tools = h('div', { class: 'nb-tools' },
    h('label', { class: 'nb-search' }, icon('search', 'nb-search__icon'), search, clearBtn),
    h('div', { class: 'nb-tools__meta' }, countLine, h('label', { class: 'nb-sort' }, icon('arrowUpDown', 'nb-sort__icon'), sortSel)));
  const banner = h('div', { class: 'nb-banner', hidden: true });
  const listWrap = h('div', { class: 'nb-listwrap' });
  const listPane = h('section', { class: 'nb-listpane', 'aria-label': 'Notas' }, tools, banner, listWrap, newBtn);
  listWrap.addEventListener('keydown', onListKey);

  const main = h('main', { class: 'nb-main', 'aria-label': 'Nota' });
  const toast = h('div', { class: 'nb-toast', 'aria-hidden': 'true', hidden: true });
  const live = h('p', { class: 'nb-sr', role: 'status', 'aria-live': 'polite' });
  const side = h('aside', { class: 'nb-side' }, booksNav, gateSlot, listPane);
  const frame = h('div', { class: 'nb-frame' }, top, h('div', { class: 'nb-body' }, side, main), toast, live);

  search.addEventListener('input', () => {
    clearBtn.hidden = !search.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => controller.setQuery(search.value), 120);
  });
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); clearTimeout(searchTimer); controller.setQuery(search.value); search.blur(); }
    else if (e.key === 'Escape' && search.value) { e.preventDefault(); e.stopPropagation(); search.value = ''; clearBtn.hidden = true; controller.setQuery(''); }
  });
  sortSel.addEventListener('change', () => controller.setSort(sortSel.value));

  /* ── Navegación (acciones con foco) ─────────────────────────────────────────────────────── */
  const focusSoon = (fn) => requestAnimationFrame(() => { if (!destroyed) fn(); });
  const focusTitle = () => { title.focus({ preventScroll: true }); };

  async function pickNotebook(id) {
    const ok = await controller.selectNotebook(id);
    if (!ok) return;
    if (env.single) focusSoon(focusTitle);
  }
  async function openNote(id) {
    const ok = await controller.openNote(id);
    if (ok && env.single) focusSoon(() => main.querySelector('.nb-sheet__date, .nb-editor')?.focus({ preventScroll: true }));
  }
  async function startNew() {
    const r = await controller.startNew();
    if (r.ok) focusSoon(() => document.getElementById(ids.editor)?.focus({ preventScroll: true }));
  }
  /** Botón atrás de la cabecera (móvil): lo resuelve overlay.js con el historial; sin él, un paso de estado. */
  let goBackImpl = null;
  const goBack = () => (goBackImpl ? goBackImpl() : controller.back());

  function onBooksKey(e) {
    if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const list = [...booksNav.querySelectorAll('.nb-book')];
    const i = list.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : (i + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
    list[next].focus();
  }
  function onListKey(e) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = [...listWrap.querySelectorAll('.nb-note')];
    const i = items.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    const next = items[Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    next?.focus();
  }

  /* ── Cabecera ───────────────────────────────────────────────────────────────────────────── */
  function renderTop() {
    const stage = stageOf(state);
    const nb = notebookById(state.notebook);
    frame.dataset.stage = stage;
    frame.dataset.mode = state.mode;
    if (nb) frame.dataset.nb = nb.id; else delete frame.dataset.nb;
    let t = 'Cuadernos'; let s = 'Nuestras tres libretas';
    if (env.single && nb && stage !== 'books') {
      t = nb.name; s = stage === 'note' ? (state.mode === 'new' ? 'Nota nueva' : state.mode === 'edit' ? 'Editando' : nb.tagline) : nb.tagline;
    }
    title.textContent = t;
    sub.textContent = s;
    const showBack = env.single && stage !== 'books';
    backBtn.hidden = !showBack;
    if (showBack) backBtn.setAttribute('aria-label', stage === 'note' ? `Volver a las notas de ${nb?.name || 'la libreta'}` : 'Volver a las libretas');
  }

  /* ── Libretas ───────────────────────────────────────────────────────────────────────────── */
  function coverEl(id, extra = '') {
    return h('span', { class: `nb-cover ${extra}`.trim(), 'data-nb': id, 'aria-hidden': 'true' }, coverArt(id));
  }

  function renderBooks() {
    const ready = state.status === 'ready';
    if (state.notebook) lastNb = state.notebook;
    const c = ready ? counts(state) : null;
    const items = NOTEBOOKS.map((nb) => {
      const last = ready ? latestOf(state.notes, nb.id) : null;
      const meta = !ready ? '' : c[nb.id] === 0 ? 'Aún sin notas' : `${plural(c[nb.id], 'nota', 'notas')}${last ? ` · última, ${formatShortDate(last)}` : ''}`;
      const active = state.notebook === nb.id;
      return h('button', { type: 'button', class: 'nb-book', 'data-nb': nb.id, 'data-count': ready ? String(c[nb.id]) : null, 'aria-current': active ? 'true' : null, onClick: () => pickNotebook(nb.id) },
        h('span', { class: 'nb-book__art', 'aria-hidden': 'true' }, coverArt(nb.id)),
        h('span', { class: 'nb-book__text' },
          h('span', { class: 'nb-book__name' }, nb.name),
          h('span', { class: 'nb-book__tag' }, nb.tagline),
          h('span', { class: 'nb-book__meta' }, meta),
          ready ? h('span', { class: 'nb-book__count' }, String(c[nb.id])) : null));
    });
    const hadFocus = booksNav.contains(document.activeElement) ? document.activeElement.dataset.nb : null;
    booksNav.replaceChildren(...items);
    if (hadFocus) booksNav.querySelector(`.nb-book[data-nb="${hadFocus}"]`)?.focus({ preventScroll: true });
  }

  /* ── Estados (cargando, error, sin sesión, vacío, sin resultados) ───────────────────────── */
  function stateBlock({ kind, iconName, title: t, copy, actions = [], art = null }) {
    return h('div', { class: 'nb-state', 'data-kind': kind, role: kind === 'error' ? 'alert' : null },
      art || h('span', { class: 'nb-state__icon', 'aria-hidden': 'true' }, icon(iconName)),
      h('h3', { class: 'nb-state__title' }, t),
      copy ? h('p', { class: 'nb-state__copy' }, copy) : null,
      actions.length ? h('div', { class: 'nb-state__actions' }, actions) : null);
  }
  const btn = (label, onClick, { primary = true, iconName = null, cls = '' } = {}) =>
    h('button', { type: 'button', class: `nb-btn ${primary ? 'nb-btn--primary' : 'nb-btn--ghost'} ${cls}`.trim(), onClick }, iconName ? icon(iconName) : null, h('span', {}, label));

  function loadingBlock() {
    const row = (w) => h('span', { class: 'nb-skel__card' }, h('span', { class: 'nb-skel__line', style: `width:${w}%` }), h('span', { class: 'nb-skel__line', style: 'width:92%' }), h('span', { class: 'nb-skel__line', style: 'width:64%' }));
    return h('div', { class: 'nb-skel', 'aria-busy': 'true' },
      h('p', { class: 'nb-skel__label', role: 'status' }, 'Abriendo el cuadernito…'), row(38), row(46), row(34));
  }

  /** Bloque para estados que impiden ver notas; null si todo está bien. */
  function gateBlock() {
    if (state.status === 'loading') return loadingBlock();
    if (state.status === 'nosession') {
      return stateBlock({ kind: 'nosession', iconName: 'lock', title: 'Inicia sesión para abrir los cuadernos', copy: 'Nuestras notas son privadas: solo se ven con tu sesión.', actions: [btn('Iniciar sesión', () => onSignIn(), { iconName: 'logIn' })] });
    }
    if (state.status === 'error') {
      const offline = state.error?.kind === 'offline' || !state.online;
      return stateBlock({
        kind: 'error', iconName: offline ? 'wifiOff' : 'alertCircle', title: offline ? 'Sin conexión' : 'No pudimos abrir el cuadernito',
        copy: offline ? 'Revisa tu internet. Cuando vuelva la señal podrás ver y guardar tus notas.' : 'Algo falló al leer las notas. Tus notas siguen a salvo; inténtalo de nuevo en un momento.',
        actions: [btn('Reintentar', () => controller.load(), { iconName: 'rotateCcw' })],
      });
    }
    return null;
  }

  function renderBanner() {
    const ready = state.status === 'ready';
    let text = ''; let tone = 'warn';
    if (ready && (!state.online || state.error?.kind === 'offline')) text = 'Sin conexión: puedes leer lo ya cargado, pero no se verán cambios nuevos.';
    else if (ready && state.error) text = 'No pudimos actualizar las notas. Estás viendo lo último que cargó.';
    banner.hidden = !text;
    banner.dataset.tone = tone;
    if (!text) { banner.replaceChildren(); return; }
    banner.setAttribute('role', 'status');
    banner.replaceChildren(icon(state.error?.kind === 'offline' || !state.online ? 'wifiOff' : 'alertCircle'), h('span', { class: 'nb-banner__text' }, text), h('button', { type: 'button', class: 'nb-banner__retry', onClick: () => controller.load({ silent: true }) }, 'Reintentar'));
  }

  /* ── Lista ──────────────────────────────────────────────────────────────────────────────── */
  function noteItem(note, query) {
    const author = authorOf(state, note);
    const snip = makeSnippet(note.content, query, 190);
    const time = formatTime(note.created_at);
    const pill = authorPillText(author);
    return h('li', { class: 'nb-li' },
      h('button', { type: 'button', class: `nb-note${state.selectedId != null && sameId(state.selectedId, note.id) ? ' is-selected' : ''}`, 'data-id': String(note.id), 'aria-current': state.selectedId != null && sameId(state.selectedId, note.id) && state.mode !== 'new' ? 'true' : null, onClick: () => openNote(note.id) },
        h('span', { class: 'nb-note__top' },
          h('span', { class: 'nb-note__date' }, `${formatShortDate(note.created_at) || 'Sin fecha'}${time ? ` · ${time}` : ''}`),
          pill ? h('span', { class: `nb-pill${author.isMine ? ' is-you' : ''}` }, pill) : null),
        h('span', { class: 'nb-note__text' }, snip.truncatedStart ? '… ' : '', markedText(snip.text, snip.marks), snip.truncatedEnd ? ' …' : '')));
  }

  function renderList() {
    const nb = notebookById(state.notebook);
    const ready = state.status === 'ready';
    const gate = gateBlock();
    const slotGate = !state.notebook ? gateBlock() : null; // en móvil, antes de elegir libreta, el estado se ve bajo las portadas
    gateSlot.replaceChildren(...(slotGate ? [slotGate] : []));
    // Controles de la lista: solo con notas que ver.
    const all = nb && ready ? notesInNotebook(state) : [];
    const visible = nb && ready ? visibleNotes(state) : [];
    tools.hidden = !(nb && ready && all.length);
    newBtn.hidden = !(nb && ready && state.session.authed);
    search.placeholder = nb ? `Buscar en ${nb.name}` : 'Buscar en las notas';
    search.setAttribute('aria-label', nb ? `Buscar en las notas de ${nb.name}` : 'Buscar en las notas');
    if (document.activeElement !== search && search.value !== state.query) search.value = state.query;
    clearBtn.hidden = !search.value;
    if (sortSel.value !== state.sort) sortSel.value = state.sort;
    const q = state.query.trim();
    countLine.textContent = !(nb && ready && all.length) ? '' : q ? `${visible.length} de ${plural(all.length, 'nota', 'notas')}` : plural(all.length, 'nota', 'notas');
    listPane.setAttribute('aria-label', nb ? `Notas de ${nb.name}` : 'Notas');
    renderBanner();

    let content;
    if (!nb) content = [];
    else if (gate) content = [gate];
    else if (!all.length) {
      content = [stateBlock({
        kind: 'empty', title: nb.emptyTitle, copy: nb.emptyCopy, art: coverEl(nb.id, 'nb-cover--md'),
        actions: state.session.authed ? [btn('Escribir la primera nota', () => startNew(), { iconName: 'pencil' })] : [],
      })];
    } else if (!visible.length) {
      content = [stateBlock({
        kind: 'noresults', iconName: 'search', title: `No encontramos notas con «${q}»`, copy: 'Revisa la ortografía o prueba con otra palabra. La búsqueda ignora acentos y mayúsculas.',
        actions: [btn('Borrar búsqueda', () => { search.value = ''; controller.setQuery(''); }, { primary: false })],
      })];
    } else {
      content = groupByMonth(visible).map((g) => h('section', { class: 'nb-month' },
        h('h3', { class: 'nb-month__title' }, g.label),
        h('ul', { class: 'nb-list' }, g.notes.map((n) => noteItem(n, q)))));
    }
    const hadFocusId = listWrap.contains(document.activeElement) ? document.activeElement.dataset?.id : null;
    listWrap.replaceChildren(...content);
    if (hadFocusId) listWrap.querySelector(`.nb-note[data-id="${CSS.escape(hadFocusId)}"]`)?.focus({ preventScroll: true });
  }

  /** Solo la nota marcada cambió: sin reconstruir la lista (no se pierde el scroll ni el foco). */
  function updateSelection() {
    for (const b of listWrap.querySelectorAll('.nb-note')) {
      const on = state.selectedId != null && sameId(state.selectedId, b.dataset.id) && state.mode !== 'new';
      b.classList.toggle('is-selected', on);
      if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
    }
  }

  /* ── Panel principal: bienvenida, lector, editor ────────────────────────────────────────── */
  function welcome(nb) {
    const ready = state.status === 'ready';
    const all = ready ? notesInNotebook(state) : [];
    const last = ready ? latestOf(state.notes, nb.id) : null;
    return h('section', { class: 'nb-welcome', 'data-nb': nb.id },
      coverEl(nb.id, 'nb-cover--lg'),
      h('h3', { class: 'nb-welcome__title' }, nb.name),
      h('p', { class: 'nb-welcome__tag' }, nb.tagline),
      ready ? h('p', { class: 'nb-welcome__meta' }, all.length ? `${plural(all.length, 'nota', 'notas')}${last ? ` · la última, ${formatLongDate(last)}` : ''}` : 'Todavía sin notas') : null,
      ready && all.length ? h('p', { class: 'nb-welcome__hint' }, 'Elige una nota para leerla, o escribe una nueva.') : null,
      ready && state.session.authed ? btn('Escribir una nota', () => startNew(), { iconName: 'pencil', cls: 'nb-welcome__cta' }) : null);
  }

  function sheetHead(nb, { label, note = null }) {
    const author = note ? authorOf(state, note) : null;
    const time = note ? formatTime(note.created_at) : '';
    return h('header', { class: 'nb-sheet__head' },
      h('p', { class: 'nb-sheet__book' }, coverEl(nb.id, 'nb-cover--xs'), h('span', {}, nb.name)),
      h('h3', { class: 'nb-sheet__date', tabindex: '-1' }, label),
      note ? h('p', { class: 'nb-sheet__meta' },
        authorPillText(author) ? h('span', { class: `nb-pill${author.isMine ? ' is-you' : ''}` }, authorPillText(author)) : null,
        time ? h('span', { class: 'nb-sheet__time' }, icon('clock'), time) : null) : null);
  }

  function reader(note, nb) {
    const canWrite = state.session.authed;
    return h('article', { class: 'nb-sheet', 'data-nb': nb.id, 'aria-label': `Nota del ${formatShortDate(note.created_at)}` },
      sheetHead(nb, { label: formatLongDate(note.created_at) || 'Nota sin fecha', note }),
      h('div', { class: 'nb-sheet__scroll' }, h('div', { class: 'nb-text', lang: 'es' }, String(note.content ?? ''))),
      h('div', { class: 'nb-formerr', role: 'alert', id: ids.err, hidden: true }),
      canWrite ? h('footer', { class: 'nb-sheet__actions' },
        btn('Editar', () => doEdit(), { primary: false, iconName: 'pencil', cls: 'nb-act-edit' }),
        btn('Eliminar', () => doDelete(), { primary: false, iconName: 'trash', cls: 'nb-btn--danger nb-act-delete' }))
        : h('footer', { class: 'nb-sheet__actions nb-sheet__actions--note' }, h('p', { class: 'nb-hint' }, 'Inicia sesión para editar o eliminar notas.')));
  }

  async function doEdit() {
    const r = await controller.startEdit();
    if (r.ok) focusSoon(() => { const ta = document.getElementById(ids.editor); ta?.focus({ preventScroll: true }); if (ta) ta.setSelectionRange(ta.value.length, ta.value.length); });
  }
  async function doDelete() {
    const list = visibleNotes(state);
    const idx = list.findIndex((n) => sameId(n.id, state.selectedId));
    const r = await controller.removeSelected();
    if (r.ok) {
      focusSoon(() => {
        const items = [...listWrap.querySelectorAll('.nb-note')];
        const target = items[Math.min(Math.max(idx, 0), items.length - 1)];
        if (target) target.focus({ preventScroll: true });
        else (newBtn.hidden ? title : newBtn).focus({ preventScroll: true });
      });
    } else if (!r.cancelled) focusSoon(() => main.querySelector('.nb-act-delete')?.focus({ preventScroll: true }));
  }

  function editor(nb) {
    const isNew = state.mode === 'new';
    const note = isNew ? null : selectedNote(state);
    const ta = h('textarea', {
      id: ids.editor, class: 'nb-editor', rows: '10', lang: 'es', spellcheck: 'true', autocapitalize: 'sentences', 'aria-describedby': ids.err,
      placeholder: isNew ? 'Escribe algo bonito…' : 'Escribe tu nota…',
    });
    ta.value = state.draft;
    ta.addEventListener('input', () => controller.setDraft(ta.value));
    ta.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); doSave(); }
    });
    const counter = h('span', { class: 'nb-counter' });
    const cancelB = btn('Cancelar', () => doCancel(), { primary: false, cls: 'nb-act-cancel' });
    const saveB = btn(isNew ? 'Guardar nota' : 'Guardar cambios', () => doSave(), { iconName: 'check', cls: 'nb-act-save' });
    const form = h('form', { class: 'nb-sheet nb-sheet--edit', 'data-nb': nb.id, novalidate: true, 'aria-label': isNew ? 'Nota nueva' : 'Editar nota' },
      sheetHead(nb, { label: isNew ? 'Nota nueva' : (formatLongDate(note?.created_at) || 'Editando nota'), note }),
      h('label', { class: 'nb-sr', for: ids.editor }, isNew ? `Texto de la nota nueva en ${nb.name}` : 'Texto de la nota'),
      h('div', { class: 'nb-sheet__scroll nb-sheet__scroll--edit' }, ta),
      h('div', { class: 'nb-formerr', role: 'alert', id: ids.err, hidden: true }),
      h('footer', { class: 'nb-sheet__actions nb-sheet__actions--edit' }, counter, cancelB, saveB));
    form.addEventListener('submit', (e) => { e.preventDefault(); doSave(); });
    return form;
  }
  async function doSave() {
    const r = await controller.save();
    if (r.ok && !r.busy) focusSoon(() => main.querySelector('.nb-sheet__date')?.focus({ preventScroll: true }));
    else if (!r.ok && !r.busy) focusSoon(() => { const e = document.getElementById(ids.err); if (e && !e.hidden) document.getElementById(ids.editor)?.focus({ preventScroll: true }); });
  }
  async function doCancel() {
    const ok = await controller.cancel();
    if (!ok) { focusSoon(() => document.getElementById(ids.editor)?.focus({ preventScroll: true })); return; }
    focusSoon(() => {
      if (state.mode === 'read') main.querySelector('.nb-sheet__date')?.focus({ preventScroll: true });
      else (newBtn.hidden ? title : newBtn).focus({ preventScroll: true });
    });
  }

  function renderMain() {
    const nb = notebookById(state.notebook);
    const note = selectedNote(state);
    const key = `${state.mode}|${state.selectedId}|${state.notebook}|${state.status}|${state.session.authed}`;
    if (key === mainKey) return false;
    mainKey = key;
    if (!nb) { main.replaceChildren(h('section', { class: 'nb-welcome nb-welcome--none' }, h('h3', { class: 'nb-welcome__title' }, 'Cuadernos'), h('p', { class: 'nb-welcome__tag' }, 'Elige una libreta para empezar.'))); return true; }
    if (state.mode === 'new' || state.mode === 'edit') main.replaceChildren(editor(nb));
    else if (state.mode === 'read' && note) main.replaceChildren(reader(note, nb));
    else main.replaceChildren(welcome(nb));
    main.scrollTop = 0;
    return true;
  }

  /** Cambios que no reconstruyen el panel: contador, botón «Guardar», aviso de error y estado ocupado. */
  function updateMainBits() {
    const form = main.querySelector('.nb-sheet--edit');
    if (form) {
      const isDirty = dirty(state);
      const saveB = form.querySelector('.nb-act-save');
      const counter = form.querySelector('.nb-counter');
      if (saveB) { saveB.disabled = !!state.busy || !isDirty; saveB.classList.toggle('is-busy', state.busy === 'saving'); saveB.querySelector('span').textContent = state.busy === 'saving' ? 'Guardando…' : (state.mode === 'new' ? 'Guardar nota' : 'Guardar cambios'); }
      if (counter) counter.textContent = state.draft ? plural(Array.from(state.draft).length, 'carácter', 'caracteres') : '';
      form.querySelector('.nb-act-cancel')?.toggleAttribute('disabled', state.busy === 'saving');
      form.toggleAttribute('data-busy', !!state.busy);
    }
    const err = document.getElementById(ids.err);
    if (err) {
      const msg = state.formError?.message || '';
      err.hidden = !msg;
      if (err.textContent !== msg) err.replaceChildren(...(msg ? [icon('alertCircle'), h('span', {}, msg)] : []));
    }
    const del = main.querySelector('.nb-act-delete');
    const ed = main.querySelector('.nb-act-edit');
    if (del) { del.disabled = state.busy === 'deleting'; del.querySelector('span').textContent = state.busy === 'deleting' ? 'Eliminando…' : 'Eliminar'; }
    if (ed) ed.disabled = state.busy === 'deleting';
  }

  function renderNotice() {
    clearTimeout(noticeTimer);
    const n = state.notice;
    toast.hidden = !n;
    toast.dataset.kind = n?.kind || '';
    toast.replaceChildren(...(n ? [icon(n.kind === 'warn' ? 'alertCircle' : n.kind === 'info' ? 'info' : 'check'), h('span', {}, n.text)] : []));
    if (n) {
      live.textContent = '';
      requestAnimationFrame(() => { live.textContent = n.text; });
      noticeTimer = setTimeout(() => controller.clearNotice(), n.kind === 'warn' ? 6000 : 3200);
    }
  }

  /* ── Sincronía con el estado ────────────────────────────────────────────────────────────── */
  function render(changed = null) {
    const has = (...k) => !changed || k.some((x) => changed.has(x));
    if (has('notebook', 'mode', 'status', 'selectedId', 'draft')) renderTop();
    if (has('notes', 'status', 'notebook', 'session')) renderBooks();
    const listKeys = ['notes', 'status', 'notebook', 'query', 'sort', 'profiles', 'session', 'error', 'online'];
    if (has(...listKeys)) renderList();
    else if (has('selectedId', 'mode')) updateSelection();
    if (has('mode', 'selectedId', 'notebook', 'status', 'session', 'notes', 'profiles')) {
      const rebuilt = renderMain();
      // La misma nota abierta (solo lectura) con datos nuevos: se repinta. Un borrador en curso NUNCA se reconstruye (se perdería el foco).
      if (!rebuilt && state.mode === 'read' && (changed?.has('notes') || changed?.has('profiles'))) { mainKey = ''; renderMain(); }
    }
    updateMainBits();
    if (has('notice')) renderNotice();
  }

  const unsub = controller.subscribe((s, changed) => { state = s; render(changed); });
  render();

  return {
    root: frame,
    titleId: ids.title,
    /** Pantalla de una columna o de dos paneles (la decide overlay.js con el mismo punto de corte del CSS). */
    setSingle() { renderTop(); },
    setGoBack(fn) { goBackImpl = fn; },
    /** Primer foco al abrir: el título (móvil) o la libreta activa (escritorio). */
    focusInitial() {
      if (env.single) { title.focus({ preventScroll: true }); return; }
      (booksNav.querySelector('.nb-book[aria-current="true"]') || booksNav.querySelector('.nb-book') || closeBtn).focus({ preventScroll: true });
    },
    /** Tras volver atrás: foco en un lugar con sentido de la etapa que se muestra. */
    focusStage() {
      const stage = stageOf(state);
      if (stage === 'books') (booksNav.querySelector(`.nb-book[data-nb="${lastNb}"]`) || booksNav.querySelector('.nb-book'))?.focus({ preventScroll: true });
      else if (stage === 'list') {
        const target = listWrap.querySelector('.nb-note.is-selected') || listWrap.querySelector('.nb-note') || (newBtn.hidden ? title : newBtn);
        target.focus({ preventScroll: true });
      } else main.querySelector('.nb-sheet__date, .nb-editor')?.focus({ preventScroll: true });
    },
    focusSearch() { search.focus(); },
    destroy() {
      destroyed = true;
      clearTimeout(searchTimer);
      clearTimeout(noticeTimer);
      unsub();
    },
  };
}
