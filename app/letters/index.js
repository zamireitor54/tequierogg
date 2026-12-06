// Cartas 2.0 — vista nativa (Misión 04). Portada, biblioteca, calendario del primer capítulo, colecciones, búsqueda y lector inmersivo.
// Ciclo de vida del router: mount (una vez: estilos + contenido) · show (reconcilia la ruta y escucha) · hide (suelta todo) · unmount.
// Todo el estado vive en el hash del router (#/cartas?col=…&d=…&letter=…, ver route-state.js): atrás, recarga y enlaces directos funcionan sin otro router.
// El lector inmersivo tiene su PROPIA entrada de historial; al volver, el calendario sigue en el mismo mes y la página en el mismo punto.
import { h, announce, onIdle } from '../utils/dom.js';
import { hasStoredSession } from '../services/photos.js';
import { loadNewLettersOnce, peekNewLetters } from './new-letters-loader.js';
import { lettersStyles } from './styles.js';
import { lettersContent as content } from './content.js';
import { readState } from './read-state.js';
import { bogotaToday, resolveCalendarDayParam, chapterNumberOfCollection } from './dates.js';
import { parseLettersParams, lettersPath, stateFromDeepLink, isCalendarCollection, calendarCollectionOf } from './route-state.js';
import { renderHome } from './home-view.js';
import { renderCollection } from './collection-view.js';
import { renderResults } from './results-view.js';
import { createReader } from './reader.js';
import { readerModel } from './reader-model.js';
import { initialCalendar, selectionFor } from './calendar-model.js';
import { collectionMeta } from './catalog.js';
import { icon } from './parts.js';

const DESKTOP_QUERY = '(min-width: 960px)';
const today = () => bogotaToday();

/* ── Estado del módulo (el router monta Cartas una sola vez) ─────────────────────────────── */
const S = {
  root: null, router: null, shell: null, headEl: null, bodyEl: null, searchEl: null,
  ready: false, active: false, status: null,
  screen: { name: 'home', collection: null, mode: 'calendario', year: null }, screenKey: '', view: null,
  state: { collection: null, mode: 'calendario', date: null, letter: null, year: null },  // último estado de la ruta aplicado
  query: '', searchTimer: 0,
  caps: null, newView: null, idle: 0, newTried: false,
  reader: null, readerPushed: false, closeTimer: 0, openerKey: '',
  scrollMemo: new Map(), clickScroll: null, intent: null, readerReturnScroll: 0,
  mq: null, readDirty: false, offRead: null, onScroll: null, scrollFrame: 0, onClick: null, onMq: null,
};

const desktop = () => !!S.mq?.matches;

/* ── Historial ────────────────────────────────────────────────────────────────────────── */
/** Cambia la URL sin crear entrada ni disparar el router (seleccionar una fecha, pasar de carta en el lector). */
function replaceUrl(next) {
  try { history.replaceState(history.state, '', `#${lettersPath(next)}`); } catch { /* sin historial */ }
}
/** Navega con una entrada nueva (el router la trata como un enlace de la aplicación). */
function pushUrl(next) {
  S.clickScroll = window.scrollY;
  S.intent = 'push';
  S.router.navigate(lettersPath(next));
}

/* ── Carta y vecinos ──────────────────────────────────────────────────────────────────── */
function isReadable(letter) {
  return !!letter && (!letter.dateKey || letter.collection === 'new-letters' || letter.dateKey <= today());
}
function backLabelFor(st) {
  if (st.date) return 'Volver al calendario';
  if (S.query && S.screen.name === 'home' && !st.collection) return 'Volver a los resultados';
  if (isCalendarCollection(st.collection) && st.mode === 'lista') return 'Volver a la lista';
  if (st.collection) return 'Volver a la colección';
  return 'Volver a Cartas';
}
function navFor(letter, st) {
  if (st.date) {
    const { previous, next } = content.adjacentByDate(letter.id, { today: today() });
    return { prev: previous, next, mode: 'date' };
  }
  const { previous, next, index, total } = content.adjacentInCollection(letter.id, { today: today() });
  return { prev: previous, next, index, total, mode: 'collection' };
}
function readLabel() {
  const scope = readState.scope();
  return { label: `Leída · ${scope.label.charAt(0).toLowerCase()}${scope.label.slice(1)}` };
}

/* ── Cartas nuevas (solo con el esquema habilitado) ───────────────────────────────────────── */
const NEW_NOTE = 'Escribir cartas nuevas se activará cuando se prepare la base de datos.';
/** Sondeo de capacidades y lista de cartas nuevas: lo hace new-letters-loader.js (compartido con Inicio, memoizado, sin sesión no pide nada). */
function ensureNew({ refresh = false } = {}) {
  const p = loadNewLettersOnce({ content, refresh });
  p.then((caps) => { S.caps = caps; }, () => {});
  return p;
}

/** En segundo plano (cuando el navegador está ocioso) y sin ninguna petición si no hay sesión guardada: la portada ofrece las cartas nuevas al terminar. */
/** Si Inicio (u otra vista) ya averiguó las cartas nuevas en esta pestaña, se aprovecha sin pedir nada. */
function adoptKnown() {
  if (S.caps) return;
  const known = peekNewLetters();
  if (known && !known.anon) S.caps = known;
}
function scheduleProbe() {
  adoptKnown();
  if (S.idle || S.caps || !hasStoredSession()) return;
  S.idle = onIdle(() => {
    S.idle = 0;
    ensureNew().then(() => { if (S.active && S.screen.name === 'home' && !S.query && !S.reader?.isOpen) paintBody(); }).catch(() => {});
  }, 2500);
}
function cancelProbe() {
  if (!S.idle) return;
  if ('cancelIdleCallback' in window) cancelIdleCallback(S.idle); else clearTimeout(S.idle);
  S.idle = 0;
}
const newInfo = () => (S.caps?.available ? { count: content.lettersOf('new-letters', { includeLocked: true }).length } : null);
const newNote = () => (S.caps && !S.caps.available && S.caps.schema === 'legacy' ? NEW_NOTE : '');

async function mountNew(host) {
  const [{ mountNewLetters }, { letterService }, { photoService }] = await Promise.all([import('./new-letters-view.js'), import('./letter-service.js'), import('../gallery/photo-service.js')]);
  if (!S.active || S.view?.bodyHost !== host) return;
  S.newView = mountNewLetters(host, { content, service: letterService, photos: photoService, ensure: (o) => ensureNew(o), today, onChanged: (n) => { S.readDirty = true; if (Number.isFinite(n)) S.view?.setCount?.(n); } });
}

/* ── Lector ───────────────────────────────────────────────────────────────────────────── */
function ensureReader() {
  S.reader ??= createReader({
    onRequestClose: requestCloseReader,
    onNavigate: (dir) => stepReader(dir),
  });
  return S.reader;
}

function showReader(st) {
  const letter = content.byId(st.letter);
  if (!isReadable(letter)) return false;
  const model = readerModel(letter, { ...navFor(letter, st), backLabel: backLabelFor(st) });
  const reader = ensureReader();
  const wasOpen = reader.isOpen;
  if (!wasOpen) {
    const a = document.activeElement;
    S.openerKey = a instanceof HTMLElement ? (a.dataset.letter || a.dataset.feature || a.dataset.date || '') : '';
  }
  readState.markRead(letter.id);
  if (wasOpen) reader.update(model, { read: readLabel() }); else reader.open(model, { read: readLabel(), animate: true });
  return true;
}

/** Anterior / siguiente: reemplaza la entrada del lector (el historial no acumula una entrada por carta). */
function stepReader(dir) {
  const st = { ...S.state, letter: S.reader?.model?.id || S.state.letter };
  const letter = content.byId(st.letter);
  if (!letter) return;
  const nb = navFor(letter, st)[dir];
  if (!nb) return;
  const next = { ...st, letter: nb.id, date: st.date && nb.dateKey ? nb.dateKey : st.date };
  S.state = { ...S.state, letter: nb.id, date: next.date };
  replaceUrl(next);
  showReader(next);
}

/** Esc, «Cerrar» o «Volver»: con entrada propia se retrocede en el historial; con enlace directo se quita el parámetro y se cierra. */
function requestCloseReader() {
  if (!S.reader?.isOpen) return;
  if (S.readerPushed) {
    clearTimeout(S.closeTimer);
    S.closeTimer = setTimeout(() => { if (S.reader?.isOpen) forceCloseReader(); }, 700); // por si el navegador no retrocede
    history.back();
  } else forceCloseReader();
}

function forceCloseReader() {
  clearTimeout(S.closeTimer);
  const date = S.state.date;
  closeReaderUi();
  S.state = { ...S.state, letter: null };
  replaceUrl(S.state);
  if (date && S.view?.calendar) S.view.calendar.select(date);
}

/** Cierra el lector (sin tocar el historial) y devuelve la página al mismo punto y el foco a quien lo abrió. */
function closeReaderUi() {
  if (!S.reader?.isOpen) return;
  S.reader.close();
  S.readerPushed = false;
  window.scrollTo(0, S.readerReturnScroll);
  if (S.readDirty && S.screen.name === 'home') paintBody(); // las lecturas nuevas se reflejan en la biblioteca; las colecciones no se repintan (conservan su búsqueda)
  S.readDirty = false;
  const key = S.openerKey;
  requestAnimationFrame(() => {
    if (!S.active || (document.activeElement && document.activeElement !== document.body)) return; // <dialog> ya devolvió el foco
    const target = key ? S.root.querySelector(`[data-letter="${CSS.escape(key)}"], [data-feature="${CSS.escape(key)}"], [data-date="${CSS.escape(key)}"]`) : null;
    if (target) target.focus({ preventScroll: true });
    else S.view?.calendar?.focusDay();
  });
}

/* ── Pantallas ────────────────────────────────────────────────────────────────────────── */
const keyOf = (screen) => `${screen.name}|${screen.collection || ''}|${screen.mode || ''}|${screen.year || ''}`;

/** Colección-calendario en la que está la persona (primer o segundo capítulo). Si llegó por una fecha sola, la del capítulo de esa fecha. */
const calendarOf = () => (isCalendarCollection(S.state.collection) ? S.state.collection : isCalendarCollection(S.screen.collection) ? S.screen.collection : calendarCollectionOf(S.state.date));

function calendarHooks() {
  return {
    isDesktop: desktop,
    onSelect: (dateKey) => {
      const cal = S.view?.calendar;
      if (!cal) return;
      cal.select(dateKey);
      S.state = { ...S.state, collection: calendarOf(), mode: 'calendario', date: dateKey };
      replaceUrl(S.state);
      const sel = selectionFor(dateKey, { content, today: today() });
      if (!desktop() && sel.state === 'letters') pushUrl({ ...S.state, letter: sel.letters[0].id });
    },
    onOpenReader: (letter, dateKey) => pushUrl({ collection: calendarOf(), mode: 'calendario', date: dateKey, letter: letter.id }),
    onMonthChange: () => {},
  };
}

function paintBody() {
  if (!S.ready) return;
  S.newView?.destroy();
  S.newView = null;
  S.view?.destroy?.();
  S.view = null;
  const showHead = S.screen.name === 'home';
  S.headEl.hidden = !showHead;
  if (S.screen.name === 'collection') {
    const id = S.screen.collection;
    const view = renderCollection({
      id, mode: S.screen.mode, year: S.screen.year, content, readState, today, calendarHooks: calendarHooks(),
      modeHref: (m) => `#${lettersPath({ collection: id, mode: m })}`,
      onYear: (year) => changeYear(id, year),
    });
    S.view = view;
    S.bodyEl.replaceChildren(view.el);
    if (view.bodyHost) mountNew(view.bodyHost);
    if (view.calendar) {
      const init = initialCalendar({ today: today(), date: S.state.date, content, chapter: chapterNumberOfCollection(id) });
      view.calendar.setMonth(init.month, { silent: true });
      view.calendar.select(init.selected, { month: false });
    }
    return;
  }
  if (S.query) {
    const hits = content.search(S.query, { limit: 100 });
    S.bodyEl.replaceChildren(renderResults({ query: S.query, results: hits, content, readState }));
    return;
  }
  S.view = { el: null, destroy() {} };
  S.bodyEl.replaceChildren(renderHome({ content, readState, newLetters: newInfo(), newNote: newNote() }));
}

/** «Todos / Primer año / Segundo año» de una colección: sin entrada nueva de historial y sin mover la página. */
function changeYear(id, year) {
  const y = year === 1 || year === 2 ? year : null;
  if ((S.screen.year || null) === y) return;
  S.state = { ...S.state, year: y };
  replaceUrl({ ...S.state, collection: id });
  S.screen = { ...S.screen, year: y };
  S.screenKey = keyOf(S.screen);
  const y0 = window.scrollY;
  paintBody();
  window.scrollTo(0, y0);
}

function switchScreen(screen) {
  const key = keyOf(screen);
  if (key === S.screenKey) return false;
  S.screen = screen;
  S.screenKey = key;
  paintBody();
  return true;
}

/* ── Ruta → pantalla y lector ─────────────────────────────────────────────────────────── */
function applyState(st, { internal = false } = {}) {
  const prevKey = S.screenKey;
  S.state = { collection: st.collection, mode: st.mode, date: st.date, letter: st.letter, year: st.year || null };
  let screen = S.screen;
  if (st.collection) screen = { name: 'collection', collection: st.collection, mode: isCalendarCollection(st.collection) ? st.mode : '', year: isCalendarCollection(st.collection) ? null : st.year || null };
  else if (!st.letter) screen = { name: 'home', collection: null, mode: '', year: null };
  else if (!S.screenKey) screen = { name: 'home', collection: null, mode: '', year: null };
  const changed = switchScreen(screen);
  const cal = S.view?.calendar;
  if (cal && st.date && !changed) cal.select(st.date);
  // El scroll: una pantalla nueva por enlace empieza arriba (el router ya lo hizo); al retroceder recupera su posición.
  if (changed && internal && prevKey && S.intent !== 'push') window.scrollTo(0, S.scrollMemo.get(S.screenKey) || 0);
  if (changed) announce(screen.name === 'home' ? 'Nuestras cartas' : `${collectionMeta(screen.collection)?.title || 'Cartas'}`);

  if (st.letter) {
    if (!S.reader?.isOpen) {
      S.readerReturnScroll = S.clickScroll ?? window.scrollY;
      S.readerPushed = S.intent === 'push';
      window.scrollTo(0, S.readerReturnScroll); // el router volvió arriba al hacer push; la vista de fondo no se mueve
    }
    if (!showReader(st)) {
      if (st.collection === 'new-letters' && !S.newTried) { // enlace directo a una carta nueva: primero se carga la lista (una sola vez)
        S.newTried = true;
        ensureNew().then(() => { if (S.active && !S.reader?.isOpen) applyState(parseLettersParams(currentParams()), { internal: true }); }).catch(() => {});
      } else { // carta que no existe o aún no llega: se quita el parámetro, sin adelantar nada
        replaceUrl({ ...S.state, letter: null });
        S.state = { ...S.state, letter: null };
      }
    }
  } else if (S.reader?.isOpen) {
    clearTimeout(S.closeTimer);
    closeReaderUi();
  }
  S.intent = null;
  S.clickScroll = null;
}

/* ── Búsqueda global (portada) ────────────────────────────────────────────────────────── */
function buildHead() {
  const input = h('input', { class: 'lt-search__input', type: 'search', placeholder: 'Buscar en todas las cartas', 'aria-label': 'Buscar en todas las cartas', autocomplete: 'off', enterkeyhint: 'search', spellcheck: 'false' });
  const clear = h('button', { class: 'lt-search__clear', type: 'button', 'aria-label': 'Borrar búsqueda', hidden: true }, icon('x'));
  const run = () => {
    S.query = input.value.trim();
    clear.hidden = !input.value;
    paintBody();
  };
  input.addEventListener('input', () => { clearTimeout(S.searchTimer); S.searchTimer = setTimeout(run, 120); });
  clear.addEventListener('click', () => { input.value = ''; run(); input.focus(); });
  S.searchEl = input;
  return h('header', { class: 'lt-head' },
    h('div', {}, h('h1', { class: 'lt-title' }, 'Nuestras ', h('em', {}, 'cartas'), '.'), h('p', { class: 'lt-sub' }, 'Todo lo que mi corazón ha querido decirte.')),
    h('div', { class: 'lt-search' }, h('span', { class: 'lt-search__icon' }, icon('search')), input, clear));
}

function errorBlock(onRetry) {
  return h('div', { class: 'lt-state', role: 'alert' },
    h('p', { class: 'lt-state__title' }, 'No pudimos abrir las cartas'),
    h('p', {}, 'Revisa tu conexión e inténtalo de nuevo. Tus cartas siguen guardadas.'),
    h('button', { class: 'zg-btn zg-btn--primary', type: 'button', onClick: onRetry }, 'Reintentar'));
}

async function load() {
  const result = await content.load();
  S.status = content.status();
  const have = content.letters().length > 0;
  return { ok: have, partial: have && !result.ok };
}

async function build(root) {
  const loaded = await load();
  if (!loaded.ok) {
    S.bodyEl.replaceChildren(errorBlock(async () => { S.bodyEl.replaceChildren(h('p', { class: 'lt-state' }, 'Cargando…')); await build(root); if (S.active) applyState(parseLettersParams(S.router ? currentParams() : {})); }));
    S.headEl.hidden = true;
    return;
  }
  S.ready = true;
  S.screenKey = '';
  if (loaded.partial) {
    S.shell.querySelector('.lt-notice')?.remove();
    S.shell.insertBefore(h('p', { class: 'lt-notice', role: 'status' }, 'No pudimos cargar todas las cartas. Lo que ves está completo, pero faltan algunas.'), S.bodyEl);
  }
}

function currentParams() {
  const raw = (location.hash || '').replace(/^#/, '');
  const q = raw.split('?')[1] || '';
  return Object.fromEntries(new URLSearchParams(q));
}

/* ── Escucha mientras la vista es visible ─────────────────────────────────────────────── */
function listen() {
  S.mq = matchMedia(DESKTOP_QUERY);
  S.onMq = () => S.view?.calendar?.refreshPanel();
  S.mq.addEventListener('change', S.onMq);
  S.offRead = readState.subscribe(() => { S.readDirty = true; });
  S.onScroll = () => {
    if (S.scrollFrame || S.reader?.isOpen) return;
    S.scrollFrame = requestAnimationFrame(() => { S.scrollFrame = 0; if (S.active && !S.reader?.isOpen) S.scrollMemo.set(S.screenKey, window.scrollY); });
  };
  window.addEventListener('scroll', S.onScroll, { passive: true });
  // Antes de que el router procese un enlace de la aplicación se guarda dónde estaba la página (el router la lleva arriba).
  S.onClick = (e) => { if (e.target instanceof Element && e.target.closest('a[href^="#/"]')) { S.clickScroll = window.scrollY; S.intent = 'push'; } };
  S.root.addEventListener('click', S.onClick, true);
}
function unlisten() {
  S.mq?.removeEventListener('change', S.onMq);
  S.offRead?.();
  window.removeEventListener('scroll', S.onScroll);
  S.root?.removeEventListener('click', S.onClick, true);
  cancelAnimationFrame(S.scrollFrame);
  S.scrollFrame = 0;
  clearTimeout(S.searchTimer);
  clearTimeout(S.closeTimer);
  S.mq = S.onMq = S.offRead = S.onScroll = S.onClick = null;
}

export default {
  title: 'Cartas',
  layout: 'wide',
  native: true,

  async mount(root, ctx) {
    S.root = root;
    S.router = ctx.router;
    adoptKnown();
    await lettersStyles();
    S.headEl = buildHead();
    S.bodyEl = h('div', { class: 'lt-body' });
    S.shell = h('div', { class: 'zg-container lt' }, S.headEl, S.bodyEl);
    root.append(S.shell);
    await build(root);
  },

  show(ctx) {
    const internal = S.active; // un cambio de hash dentro de Cartas (atrás, enlaces de la vista); al volver de otra vista el router ya colocó el scroll
    if (!internal) { S.active = true; listen(); }
    if (!S.ready) return;
    const deep = ctx.router.consumeDeepLink();
    const fromDeep = stateFromDeepLink(deep, resolveCalendarDayParam);
    if (fromDeep) {
      // Enlace de una notificación: abre ese día del calendario. En móvil, además, directamente la carta (lectura inmersiva).
      replaceUrl(fromDeep);
      const sel = selectionFor(fromDeep.date, { content, today: today() });
      S.intent = null;
      applyState(fromDeep, { internal });
      if (!desktop() && sel.state === 'letters') pushUrl({ ...fromDeep, letter: sel.letters[0].id });
      scheduleProbe();
      return;
    }
    applyState(parseLettersParams(ctx.params && Object.keys(ctx.params).length ? ctx.params : currentParams()), { internal });
    scheduleProbe();
  },

  hide() {
    S.active = false;
    cancelProbe();
    S.newTried = false;
    if (S.reader?.isOpen) { clearTimeout(S.closeTimer); S.reader.close(); S.readerPushed = false; }
    S.intent = null;
    S.clickScroll = null;
    unlisten();
  },

  unmount() {
    S.newView?.destroy();
    S.reader?.destroy();
    S.view?.destroy?.();
  },
};
