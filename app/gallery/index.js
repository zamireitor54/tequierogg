// Recuerdos 2.0 — vista nativa. Cabecera editorial compacta, barra, modos de exploración y mosaico de ancho completo.
// Esta vista CONTROLA el historial del visor (docs/gallery-architecture.md §7); store.js es la única fuente de datos.
// Ciclo de vida: mount (una vez) · show (suscribe, reconcilia la ruta) · hide (libera todo lo que escucha o vigila).
import { h, announce } from '../utils/dom.js';
import { iconSvg } from '../components/icons.js';
import { getRouter } from '../router/router.js';
import { SIGN_IN_TO_SEE, store } from './store.js';
import { galleryStyles } from './styles.js';
import { createToolbar } from './toolbar.js';
import { createMasonry } from './grid.js';
import { createCard, wirePhoto, placeOf, nameOf, shortDateOf } from './card.js';
import { hasActiveFilters, onThisDay, dateKey, formatDateRange } from './filters-core.js';
import { createModeTabs, createExplorer, createScopeHeader } from './explore.js';
import { yearsOfItems } from './dates-compose.js';
import { cardSources } from './image-service.js';
import { openViewer, closeViewer, isViewerOpen, setViewerItems, hasUnsavedEdits, confirmLeaveEdit } from './viewer.js';
import { openMemoryForm } from './form.js';
import { confirmDialog } from './confirm.js';
import { ensureAuthed } from './auth-ui.js';
import { composeAlbumTiles, isFiltering, albumSig, normalizeName, NO_ALBUM_KEY } from './albums-core.js';

const PANEL_ID = 'gv-panel';
const hashFor = (id) => `#/recuerdos?photo=${encodeURIComponent(String(id))}`;
const icon = (name, cls = '') => { const s = document.createElement('span'); s.className = `gv-ico ${cls}`.trim(); s.setAttribute('aria-hidden', 'true'); s.innerHTML = iconSvg(name); return s; };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function photoFromHash() {
  if (!/^#\/recuerdos(\?|$)/.test(location.hash)) return '';
  const m = /[?&]photo=([^&]*)/.exec(location.hash);
  if (!m) return '';
  try { return decodeURIComponent(m[1]); } catch { return m[1]; }
}

/* ── Estado de la vista (singleton: el router monta Recuerdos una sola vez) ───────────────── */
let root = null;
let ui = null;                    // referencias al DOM de la vista
let off = null;                   // baja de la suscripción al store (solo mientras la vista está visible)
let active = false;
let toolbar = null;
let tabs = null;
let counts = { sig: '', byName: new Map(), byId: new Map(), indep: false };
let lastItemsRef = null;
let announceTimer = 0;
let noteTimer = 0;
let missingId = '';
let pendingId = '';
let routeOrigin = '';
const scopeScrolls = [];          // posiciones de scroll al abrir un álbum/lugar, para volver al mismo punto
let admin = null;                 // administración de álbumes (albums-admin.js, cargado bajo demanda; solo con el esquema nuevo)
let asking = false;               // «Atrás» con cambios sin guardar en el visor: se está preguntando si salir
const body = { screen: '', stateKey: '', masonry: null, explorer: null, wrap: null, key: '', results: null, density: '', countsSig: '', scopeKey: '' };
// Abrir una foto por enlace (desde Lugares, Inicio, una notificación…): la rejilla NO se monta detrás del visor (cientos de nodos, decenas de
// miniaturas y módulos que nadie va a ver mientras la foto está a pantalla completa); se monta al cerrarlo si la vista se queda.
let deferBody = false;
// De dónde se llegó con el visor (vista de origen y texto del «Volver»): lo que se abre desde él (lugar, álbum) vuelve allí, no a la rejilla.
let backTo = null;
let backToArmed = false;
const ORIGIN_BACK = { lugares: 'Volver a Lugares', home: 'Volver a Inicio', tiempo: 'Volver a Nuestro tiempo juntos' };
const nav = { open: false, via: 'direct', id: '', openedId: '', index: 0, scroll: 0, kind: 'results', label: '', target: null, afterBack: null };

const originBack = () => (ORIGIN_BACK[routeOrigin] ? { origin: routeOrigin, label: ORIGIN_BACK[routeOrigin] } : null);
/** «Volver» de un lugar/álbum abierto desde otra vista: regresa a ella con el historial real (la entrada previa), sin ruta fija a Recuerdos. */
function backToOrigin() { backTo = null; history.back(); }

/** Monta la rejilla que se aplazó mientras la foto estaba abierta (y reanuda sus observadores). */
function undefer() {
  if (!deferBody) return;
  deferBody = false;
  if (!ui || !active) return;
  render(store.getState(), new Set());
  body.masonry?.resume(); body.explorer?.resume();
}
/** Tras cerrar el visor: si la vista se queda, se monta la rejilla; si se vuelve a la vista de origen (`leaving`), la oculta el router y no se monta. */
function settleBody({ leaving = false } = {}) {
  if (!deferBody) return;
  if (!leaving) { undefer(); return; }
  setTimeout(() => { if (active && deferBody) undefer(); }, 450);     // red de seguridad: «Atrás» no salió de Recuerdos
}

/* ── Utilidades de datos ──────────────────────────────────────────────────────────────────── */
function buildCounts(st) {
  // Esquema nuevo: el tamaño de un álbum sale del `album_id` de cada recuerdo (sin pedir la lista de álbumes: no hace falta para las insignias).
  if (st.capabilities?.independentAlbums) {
    const byId = new Map();
    for (const it of st.items) { const k = store.albumIdOf(it); if (k) byId.set(k, (byId.get(k) || 0) + 1); }
    return { indep: true, sig: `v2|${[...byId].map(([k, v]) => `${k}:${v}`).join('|')}`, byName: new Map(), byId };
  }
  const byName = new Map();
  const list = st.facets?.albums;
  if (Array.isArray(list) && list.length) for (const a of list) byName.set(String(a.name), Number(a.count) || 0);
  else for (const it of st.items) { const n = nameOf(it); if (n) byName.set(n, (byName.get(n) || 0) + 1); }
  return { indep: false, sig: [...byName].map(([k, v]) => `${k}:${v}`).join('|'), byName, byId: new Map() };
}
const albumCountOf = (item) => {
  if (counts.indep) { const k = store.albumIdOf(item); return k ? (counts.byId.get(k) || 0) : 0; }
  const n = nameOf(item);
  return n ? (counts.byName.get(n) || 0) : 0;
};

/** Recuerdos SIN fecha (`date` vacío o inválido; jamás se usa la fecha de subida): su propia agrupación «Sin fecha». */
const undatedMemo = { list: null, group: null };
function undatedGroup(st) {
  if (undatedMemo.list !== st.results) {
    undatedMemo.list = st.results;
    const items = st.results.filter((x) => !dateKey(x.date));
    undatedMemo.group = items.length ? { key: '', label: 'Sin fecha', year: 0, month: 0, items, count: items.length } : null;
  }
  return undatedMemo.group;
}

function groupsFor(st) {
  // Un álbum son varias fotos con el mismo nombre; una foto sola con nombre propio es un recuerdo individual (no forma álbum).
  if (st.mode === 'albums') return store.groups.albums().filter((g) => (counts.byName.get(g.label) || g.count) > 1);
  if (st.mode === 'dates') return store.groups.dates();
  if (st.mode === 'places') return store.groups.places();
  return [];
}

/* ── Avisos breves en línea (nada flotante) ───────────────────────────────────────────────── */
function notify(text, { retry } = {}) {
  if (!ui) return;
  clearTimeout(noteTimer);
  ui.note.replaceChildren(...[
    h('span', { class: 'gv-note__text' }, text),
    retry ? h('button', { class: 'gv-linkbtn', type: 'button', onClick: retry }, 'Intentar nuevamente') : null,
    h('button', { class: 'gv-note__x', type: 'button', 'aria-label': 'Cerrar aviso', onClick: () => { ui.note.hidden = true; } }, icon('x')),
  ].filter(Boolean));
  ui.note.hidden = false;
  noteTimer = setTimeout(() => { if (ui) ui.note.hidden = true; }, 8000);
}

/* ── Cabecera: contador real (total vs. resultados) ───────────────────────────────────────── */
function paintHead(st) {
  const total = st.counts?.total ?? st.items.length;
  const shown = st.counts?.results ?? st.results.length;
  let text = '';
  if (!st.items.length) text = '';
  else if (hasActiveFilters(st.query) || st.scope) text = `${shown} de ${plural(total, 'recuerdo', 'recuerdos')}`;
  else text = plural(total, 'recuerdo', 'recuerdos');
  if (ui.count.textContent !== text) ui.count.textContent = text;
  ui.sub.classList.toggle('has-count', !!text);
}

/* ── «Un día como hoy» (datos ya cargados: filters-core.onThisDay, sin consultas extra) ──────────────── */
const agoLabel = (months) => { const y = Math.max(1, Math.round(months / 12)); return `${y} ${y === 1 ? 'año' : 'años'}`; };
let todayMemo = { items: null, day: '', hits: [], list: [] };
function paintToday(st) {
  const slot = ui.today;
  // Se queda mientras se busca o filtra (si desapareciera, la barra subiría bajo el dedo justo al escribir).
  const show = st.status === 'ready' && st.mode === 'all' && !st.scope && !missingId;
  const day = new Date().toDateString();
  if (todayMemo.items !== st.items || todayMemo.day !== day) {
    const hits = onThisDay(st.items, new Date()).filter((x) => x.anniversary);   // misma fecha en años anteriores (no solo mismo día de otro mes)
    todayMemo = { items: st.items, day, hits, list: hits.map((x) => x.item) };
  }
  const { hits, list } = todayMemo;
  if (!show || !list.length) { if (!slot.hidden) { slot.hidden = true; slot.replaceChildren(); slot.dataset.sig = ''; } return; }
  const sig = list.map((i) => String(i.id)).join(',');
  if (slot.dataset.sig === sig && !slot.hidden) return;
  const ago = [...new Set(hits.map((x) => x.monthsAgo))].slice(0, 2).map(agoLabel);
  const agoText = `hace ${ago.join(' y hace ')}`;
  const thumbs = h('span', { class: 'gv-today__thumbs', 'aria-hidden': 'true' });
  for (const it of list.slice(0, 4)) {
    const img = h('img', { class: 'gv-today__thumb', alt: '', width: 36, height: 36 });
    wirePhoto(img, it, 72, { measureRatio: false });
    thumbs.append(img);
  }
  const btn = h('button', { class: 'gv-today__btn', type: 'button', 'aria-label': `Un día como hoy: ${plural(list.length, 'recuerdo', 'recuerdos')}, ${agoText}. Abrir.` },
    h('span', { class: 'gv-today__icon' }, icon('sparkles')),
    h('span', { class: 'gv-today__text' }, h('strong', {}, 'Un día como hoy'), h('span', {}, `${plural(list.length, 'recuerdo', 'recuerdos')} · ${agoText}`)),
    thumbs, icon('chevronRight', 'gv-today__chev'));
  btn.addEventListener('click', () => { openFromList(list[0], list, 'today', 'Un día como hoy'); });
  slot.replaceChildren(btn);
  slot.dataset.sig = sig;
  slot.hidden = false;
}

/* ── Álbumes independientes (esquema nuevo; docs/gallery-architecture.md §14) ────────────────────────────────────── */
const isV2 = (st) => !!st.capabilities?.independentAlbums;
let AU = null;                    // { view, admin }: albums-view.js y albums-admin.js (con sus diálogos); se cargan SOLO con el esquema nuevo y al hacer falta
let auPromise = null;
let auFailed = false;
let albumsSeen = false;           // la lista de álbumes ya llegó alguna vez: una relectura no vuelve a pintar el esqueleto
const useAlbumsUi = (st) => isV2(st) && !auFailed;
const v2Album = (st) => !!st.scope && st.scope.type === 'album' && useAlbumsUi(st);
const isFree = (st) => useAlbumsUi(st) && !st.scope && st.query.album === NO_ALBUM_KEY;
/** Mientras dura una selección solo vale el mismo contexto: el álbum abierto o «Sin álbum». */
const selectionKey = (st) => (v2Album(st) ? `album:${st.scope.value}` : isFree(st) ? 'free' : '');

function repaintAfterLoad() {
  if (!ui || !active) return;
  body.stateKey = '\0'; body.scopeKey = '\0';
  render(store.getState(), new Set(['albums']));
}
/** ¿Está lista la interfaz de álbumes? Si no, empieza a cargarla y repinta al llegar; si no pudo cargarse, la vista sigue como antes. */
function albumsUiReady() {
  if (AU) return true;
  if (!auPromise && !auFailed) {
    auPromise = Promise.all([import('./albums-view.js'), import('./albums-admin.js')])
      .then(([view, adm]) => { AU = { view, admin: adm }; repaintAfterLoad(); })
      .catch((e) => { auFailed = true; console.error('No se pudo cargar la administración de álbumes:', e?.message || e); repaintAfterLoad(); });
  }
  return false;
}

const adminHost = {
  openAlbum: (id) => openGroup('album', { key: String(id) }),
  closeAlbumScope: (id) => { const sc = store.getState().scope; if (sc?.type === 'album' && String(sc.value) === String(id)) closeScope(); },
  cards: () => (ui ? ui.body.querySelectorAll('a.gg-card[data-id]:not(.gg-card--skeleton)') : []),
  cardFor: (id) => body.masonry?.getCard(id) || null,
  mountBar: (el) => { const slot = ui?.body.querySelector('.gv-scope-slot'); if (!slot) return false; slot.after(el); return true; },
  focusAlbumControl: (id) => requestAnimationFrame(() => {
    if (!ui) return;
    const a = document.activeElement;
    if (a && a !== document.body && ui.root.contains(a) && a.isConnected) return;
    (ui.body.querySelector(`[data-album-menu="${CSS.escape(String(id))}"]`) || ui.body.querySelector('.gv-back, .ga-new, .gv-body'))?.focus({ preventScroll: true });
  }),
};
function getAdmin() {
  if (!AU || !ui) return null;
  if (!admin) admin = AU.admin.createAlbumsAdmin({ root: ui.root, host: adminHost });
  return admin;
}

/** Pide la lista de álbumes (una sola petición) solo cuando la pantalla la necesita; nunca al arrancar, en Inicio ni al ver «Todos» sin buscar. */
function lazyAlbums(st) {
  if (!useAlbumsUi(st) || st.albums.status !== 'idle') return;
  const q = st.query;
  const needs = (st.mode === 'albums' && !st.scope) || st.scope?.type === 'album' || !!(q.text || '').trim() || (!!q.album && q.album !== NO_ALBUM_KEY);
  if (needs) queueMicrotask(() => { store.ensureAlbums().catch(() => {}); });
}
function lazyAlbumsFor(item) {
  const st = store.getState();
  if (isV2(st) && st.albums.status === 'idle' && store.albumIdOf(item)) queueMicrotask(() => { store.ensureAlbums().catch(() => {}); });
}

/** Tarjetas de la vista Álbumes (v2) y estado de carga; memoizado por (resultados, álbumes, grupos, sin álbum). */
const albumsMemo = { results: null, albums: null, groups: null, unal: null, status: '', model: null };
function albumsModel(st) {
  const albums = store.albums();
  const groups = store.groups.albums();
  const unal = store.unalbumed();
  const status = st.albums.status;
  if (status === 'ready') albumsSeen = true;
  const m = albumsMemo;
  if (m.model && m.results === st.results && m.albums === albums && m.groups === groups && m.unal === unal && m.status === status) return m.model;
  const filtering = isFiltering(st.query);
  const state = albumsSeen ? 'ready' : status === 'error' ? 'error' : 'loading';
  const tiles = state === 'ready' ? composeAlbumTiles({ albums, groups, query: st.query }) : [];
  const unalbumed = filtering ? 0 : unal.length;
  const sig = JSON.stringify([state, filtering, unalbumed, tiles.map((t) => [t.id, t.label, t.description || '', t.count, t.total, t.cover ? String(t.cover.id) : '', t.from || '', t.to || ''])]);
  Object.assign(m, { results: st.results, albums, groups, unal, status, model: { state, tiles, unalbumed, filtering, sig } });
  return m.model;
}

const albumsSkeleton = () => h('div', { class: 'ga-albums' },
  h('p', { class: 'zg-sr-only', role: 'status' }, 'Cargando álbumes…'),
  h('div', { class: 'gg-tiles gg-tiles--albums ga-skeleton', 'aria-hidden': 'true' },
    Array.from({ length: 6 }, () => h('div', { class: 'ga-skeleton__tile' }, h('span', { class: 'ga-skeleton__cover' }), h('span', { class: 'ga-skeleton__line' })))));

async function retryAlbums(btn) {
  btn.disabled = true;
  try { await store.ensureAlbums({ force: true }); } catch { /* el almacén informa el estado */ }
  if (btn.isConnected) btn.disabled = false;
}

const albumsHandlers = {
  open: (t) => openGroup('album', { key: String(t.key) }),
  menu: (btn, id) => getAdmin()?.openMenu(btn, id),
  add: (id) => getAdmin()?.addMemories(id),
  create: () => getAdmin()?.newAlbum({ origin: document.activeElement }),
  openUnalbumed: () => { store.setQuery({ album: NO_ALBUM_KEY }); focusBody(); },
};

function updateAlbumsV2(st) {
  const m = albumsModel(st);
  const key = `v2|${AU ? 1 : 0}|${m.sig}`;
  if (key === body.key) return;
  body.key = key; body.results = st.results;
  const ex = body.explorer;
  if (!AU) { albumsUiReady(); ex.show(albumsSkeleton()); return; }
  if (m.state === 'loading') { ex.show(albumsSkeleton()); return; }
  if (m.state === 'error') { ex.show(AU.view.albumsError({ onRetry: retryAlbums })); return; }
  ex.show(AU.view.buildAlbumsView({ tiles: m.tiles, unalbumed: m.unalbumed, filtering: m.filtering, handlers: albumsHandlers }));
}

/** Etiqueta LEGIBLE del contexto del visor (subtítulo de su barra): nombre del álbum, «Sin álbum», lugar… nunca un identificador ni una clave normalizada. */
function viewerLabel(st) {
  const sc = st.scope;
  if (sc && sc.type !== 'date') {
    if (sc.type === 'album' && isV2(st)) return store.albumById(sc.value)?.name || '';
    return store.groups[sc.type === 'album' ? 'albums' : 'places'](st.results)[0]?.label || String(sc.value);
  }
  if (isV2(st) && st.query.album) return store.albumLabel(st.query.album) || '';                // NO_ALBUM_KEY → «Sin álbum»
  return '';
}
/** `openAlbum` del visor recibe el identificador (esquema nuevo) o el nombre (anterior); aquí se resuelve a lo que entiende el almacén. */
function albumRef(ref) {
  if (!isV2(store.getState())) return ref;
  if (store.albumById(ref)) return String(ref);
  const n = normalizeName(ref);
  const hit = n ? store.albums().find((a) => normalizeName(a.name) === n) : null;
  return hit ? hit.id : String(ref);
}

/** Rango de fechas reales (YYYY-MM-DD) de una lista de recuerdos, ya formateado. */
function rangeOf(results) {
  let lo = ''; let hi = '';
  for (const it of results) { const k = dateKey(it.date); if (!k) continue; if (!lo || k < lo) lo = k; if (!hi || k > hi) hi = k; }
  return formatDateRange(lo, hi);
}

function albumHeader(st) {
  const id = String(st.scope.value);
  const album = store.albumById(id);
  const ad = getAdmin();
  const back = backTo?.label || { albums: 'Volver a Álbumes', places: 'Volver a Lugares', dates: 'Volver a Fechas' }[st.mode] || 'Volver a todos';
  return AU.view.createAlbumHeader({
    kind: 'album', title: album?.name || 'Álbum', description: album?.description || null,
    shown: st.results.length, total: album ? album.count : st.results.length, range: rangeOf(st.results),
    backLabel: back, onBack: backTo ? backToOrigin : closeScope,
    actions: album
      ? { albumId: id, onAdd: () => ad.addMemories(id), onSelect: () => ad.toggleSelectMode({ albumId: id, key: `album:${id}` }), onMenu: (btn) => ad.openMenu(btn, id) }
      : { onSelect: () => ad.toggleSelectMode({ albumId: id, key: `album:${id}` }) },
  }).el;
}
function freeHeader(st) {
  const ad = getAdmin();
  return AU.view.createAlbumHeader({
    kind: 'free', title: 'Recuerdos sin álbum', shown: st.results.length, total: store.unalbumed().length, range: rangeOf(st.results),
    backLabel: st.mode === 'albums' ? 'Volver a Álbumes' : 'Volver a todos', onBack: () => { store.setQuery({ album: '' }); focusBody(); },
    actions: { onSelect: () => ad.toggleSelectMode({ albumId: null, key: 'free' }) },
  }).el;
}
/** Cabecera del mosaico: la de un álbum (v2), «Sin álbum», o la de siempre (lugar / fecha / álbum sin migrar). */
function headerFor(st) {
  if (v2Album(st)) { if (!AU) { albumsUiReady(); return null; } return albumHeader(st); }
  if (st.scope) return scopeHeader(st);
  if (isFree(st)) { if (!AU) { albumsUiReady(); return null; } return freeHeader(st); }
  return null;
}
function headerKey(st) {
  const ready = AU ? 1 : 0;
  const o = backTo ? `:${backTo.origin}` : '';
  if (v2Album(st)) return `album:${st.scope.value}:${st.results.length}:${albumSig(store.albumById(st.scope.value))}:${ready}${o}`;
  if (st.scope) return `${st.scope.type}:${st.scope.value}:${st.results.length}${o}`;
  if (isFree(st)) return `free:${st.results.length}:${store.unalbumed().length}:${st.mode}:${ready}`;
  return '';
}
const albumEmptyKey = (st) => `albumempty|${albumSig(store.albumById(st.scope.value))}|${st.albums.status}|${AU ? 1 : 0}|${JSON.stringify(st.query)}`;

/* ── Pantallas del cuerpo ─────────────────────────────────────────────────────────────────── */
function pickScreen(st) {
  if (missingId) return 'missing';
  if (!st.items.length) {
    if (st.status === 'error') return 'error';
    return st.status === 'ready' ? 'empty' : 'loading';
  }
  if (v2Album(st)) return st.results.length ? 'grid' : 'albumempty';          // un álbum vacío (o sin coincidencias) conserva su cabecera
  if (st.scope) return st.results.length ? 'grid' : 'noresults';
  if (isFree(st)) return st.results.length ? 'grid' : 'noresults';              // «Sin álbum»: los recuerdos sin álbum, en mosaico
  if (st.mode === 'all') return st.results.length ? 'grid' : 'noresults';
  if (st.mode === 'albums' && useAlbumsUi(st)) {
    const m = albumsModel(st);
    return m.state === 'ready' && m.filtering && !m.tiles.length ? 'noresults' : 'albums';
  }
  return groupsFor(st).length ? st.mode : 'noresults';
}

function stateBlock({ ic, title, text, actions = [], tone = '' }) {
  return h('div', { class: `gv-state ${tone}`.trim() },
    h('span', { class: 'gv-state__icon' }, icon(ic)),
    h('h2', { class: 'gv-state__title' }, title),
    text ? h('p', { class: 'gv-state__text' }, text) : null,
    actions.length ? h('div', { class: 'gv-state__actions' }, actions) : null);
}

/** «Sin resultados» según lo que se esté buscando (los botones cambian con los filtros activos). */
function noResultsBlock(st) {
  const q = st.query;
  const actions = [];
  const filtering = hasActiveFilters(q);
  let title = 'No encontramos recuerdos con esta búsqueda.';
  let text = 'Prueba con otras palabras o quita algún filtro.';
  if (!filtering && st.mode !== 'all' && !st.scope) {
    // No es una búsqueda sin resultados: ese modo todavía no tiene nada que mostrar (p. ej. aún no hay álbumes de varias fotos).
    title = { albums: 'Todavía no hay álbumes.', places: 'Todavía no hay lugares.', dates: 'Todavía no hay recuerdos con fecha.' }[st.mode];
    text = { albums: 'Un álbum aparece cuando guardamos varias fotos con el mismo nombre.', places: 'Los lugares aparecen cuando le ponemos uno a un recuerdo.', dates: 'Las fechas aparecen cuando un recuerdo tiene su día.' }[st.mode];
    actions.push(h('button', { class: 'zg-btn zg-btn--primary', type: 'button', onClick: () => { store.setMode('all'); focusBody(); } }, 'Ver todos los recuerdos'));
  }
  if (q.album === NO_ALBUM_KEY && !(q.text || '').trim() && !hasActiveFilters({ ...q, album: '' })) { title = 'Todos tus recuerdos ya tienen álbum.'; text = 'No queda ninguno sin álbum.'; }
  if ((q.text || '').trim()) actions.push(h('button', { class: 'zg-btn zg-btn--primary', type: 'button', onClick: () => { store.setQuery({ text: '' }); focusBody(); } }, 'Limpiar búsqueda'));
  if (hasActiveFilters({ ...q, text: '' })) actions.push(h('button', { class: `zg-btn ${actions.length ? 'zg-btn--secondary' : 'zg-btn--primary'}`, type: 'button', onClick: () => { store.clearFilters(); focusBody(); } }, 'Limpiar filtros'));
  return stateBlock({ ic: filtering ? 'search' : 'images', title, text, actions });
}

const SKELETON_RATIOS = [0.8, 1.33, 0.75, 1, 0.6, 1.33, 0.8, 0.75, 1, 1.5, 0.6, 0.8, 1.33, 0.75, 1, 0.6, 0.8, 1.33, 0.75, 1, 1.5, 0.6, 0.8, 1.33];

/* Esqueleto de carga (estado «cargando»): superficies estáticas de proporciones estables, sin brillos. Con el mosaico ya montado,
 * lo que aún espera su proporción real lo rellena grid.js por columna (`.gg-fill`): nunca una foto con una forma inventada. */
const skeletonCard = () => h('div', { class: 'gg-card gg-card--skeleton' }, h('span', { class: 'gg-card__media' }));
const SKELETON_ITEMS = SKELETON_RATIOS.map((r, i) => ({ id: `sk-${i}`, _ratio: r }));
function teardownScreen() {
  body.wrap = null;
  body.masonry?.destroy(); body.masonry = null;
  body.explorer?.destroy(); body.explorer = null;
  body.results = null; body.key = ''; body.scopeKey = ''; body.density = ''; body.countsSig = '';
}

function cardFactory(item, _index, ctx) {
  // Dentro de un álbum abierto la insignia sobraría (todas dirían lo mismo).
  const inAlbum = store.getState().scope?.type === 'album';
  const card = createCard(item, { width: ctx.width, count: inAlbum ? 0 : albumCountOf(item), onMeasured: ctx.onMeasured, onSource: ctx.onSource });
  admin?.decorate(card, item);                               // con la selección activa, las tarjetas nuevas nacen marcadas o no
  return card;
}

function focusBody() { ui.body.focus({ preventScroll: true }); }

function enterScreen(screen, st) {
  teardownScreen();
  body.screen = screen;
  const host = ui.body;
  host.setAttribute('aria-busy', screen === 'loading' ? 'true' : 'false');
  host.dataset.screen = screen;

  if (screen === 'loading') {
    const grid = h('div', { class: 'gg-skeleton', 'aria-hidden': 'true' });
    host.replaceChildren(grid, h('p', { class: 'zg-sr-only' }, 'Cargando recuerdos…'));
    body.masonry = createMasonry(grid, { progressive: false, density: 'clean', adaptive: false, renderCard: skeletonCard });
    body.masonry.setItems(SKELETON_ITEMS);
    return;
  }
  if (screen === 'error' && st.error === SIGN_IN_TO_SEE) {
    const enter = h('button', { class: 'zg-btn zg-btn--primary', type: 'button', onClick: () => { void ensureAuthed(); } }, icon('lock'), h('span', {}, 'Iniciar sesión'));
    host.replaceChildren(stateBlock({ ic: 'lock', title: 'Nuestros recuerdos son privados.', text: 'Inicia sesión para verlos.', actions: [enter], tone: 'is-soft' }));
    return;
  }
  if (screen === 'error') {
    const retry = h('button', { class: 'zg-btn zg-btn--primary', type: 'button' }, icon('rotateCcw'), h('span', {}, 'Intentar nuevamente'));
    retry.addEventListener('click', async () => {
      retry.disabled = true; retry.lastElementChild.textContent = 'Intentando…';
      try { await store.refresh(); } catch { /* el store informa el estado */ }
      if (retry.isConnected) { retry.disabled = false; retry.lastElementChild.textContent = 'Intentar nuevamente'; }
    });
    host.replaceChildren(stateBlock({ ic: 'wifiOff', title: 'No pudimos cargar nuestros recuerdos.', text: 'Tus fotos siguen guardadas. Revisa tu conexión e inténtalo de nuevo.', actions: [retry], tone: 'is-soft' }));
    return;
  }
  if (screen === 'empty') {
    const add = h('button', { class: 'zg-btn zg-btn--primary', type: 'button', onClick: addMemory }, icon('plus'), h('span', {}, 'Añadir recuerdo'));
    host.replaceChildren(stateBlock({ ic: 'imagePlus', title: 'Cada historia comienza con un pequeño recuerdo.', text: 'Cuando guardemos nuestra primera foto, aparecerá aquí.', actions: [add] }));
    return;
  }
  if (screen === 'missing') {
    const back = h('button', { class: 'zg-btn zg-btn--primary', type: 'button', onClick: () => { missingId = ''; history.replaceState(null, '', '#/recuerdos'); render(store.getState(), new Set(['status'])); focusBody(); } }, 'Volver a la galería');
    host.replaceChildren(stateBlock({ ic: 'imageOff', title: 'Ese recuerdo ya no está.', text: 'Puede que el enlace no sea correcto. Tus demás recuerdos siguen aquí.', actions: [back] }));
    return;
  }
  if (screen === 'noresults') {
    host.replaceChildren(noResultsBlock(st));
    return;
  }
  if (screen === 'albumempty') {
    const slot = h('div', { class: 'gv-scope-slot' });
    host.replaceChildren(slot);
    const album = store.albumById(st.scope.value);
    const loaded = st.albums.status === 'ready' || albumsSeen;
    if (!AU) { albumsUiReady(); host.append(albumsSkeleton()); return; }
    if (!album && !loaded) { host.append(albumsSkeleton()); return; }          // lazyAlbums() ya pidió la lista
    if (!album) {
      const back = h('button', { class: 'zg-btn zg-btn--primary', type: 'button', onClick: closeScope }, 'Volver');
      host.append(stateBlock({ ic: 'folder', title: 'Ese álbum ya no está.', text: 'Tus recuerdos siguen en la galería.', actions: [back] }));
      return;
    }
    slot.append(albumHeader(st));
    const id = String(album.id);
    host.append(album.count === 0 ? AU.view.albumEmptyState({ onAdd: () => getAdmin()?.addMemories(id), canAdd: true }) : noResultsBlock(st));
    return;
  }
  if (screen === 'grid') {
    const head = h('div', { class: 'gv-scope-slot' });
    const grid = h('div', { class: 'gg-grid' });
    const wrap = h('div', { class: 'gg-gridwrap' }, grid);
    host.replaceChildren(head, wrap);
    body.wrap = wrap;
    body.masonry = createMasonry(grid, {
      renderCard: cardFactory, density: st.density,
      // Alto que la vista deja al mosaico (lo usa la composición adaptable de pocos resultados). Escritorio: lo que se ve sin desplazar (ventana − lo que hay encima del mosaico:
      // cabecera, título, barra, chips, título del alcance), para que una foto sola no quede cortada por el borde. Móvil: con la barra ya arriba (la página se desplaza con naturalidad).
      availHeight: () => {
        const top = grid.getBoundingClientRect().top;
        if (window.innerWidth < 480) return Math.max(320, window.innerHeight - Math.max(0, headerBottom()) - 8 - Math.max(0, top - ui.bar.getBoundingClientRect().top));
        return Math.max(320, window.innerHeight - (top + window.scrollY) - 16);
      },
    });
    return;
  }
  // álbumes · fechas · lugares
  const holder = h('div', { class: 'gg-explore' });
  host.replaceChildren(holder);
  body.explorer = createExplorer({
    host: holder, density: st.density, renderCard: cardFactory,
    onOpenGroup: openGroup, onMap: openMap,
  });
}

function scopeHeader(st) {
  const sc = st.scope;
  // El valor del alcance es la clave normalizada (sin acentos ni mayúsculas): el título es el nombre real del grupo.
  const kind = { album: 'albums', place: 'places', date: 'dates' }[sc.type];
  const title = (store.groups[kind](st.results)[0]?.label) || sc.value;
  const back = backTo?.label || { albums: 'Volver a Álbumes', places: 'Volver a Lugares', dates: 'Volver a Fechas' }[st.mode] || 'Volver a todos';
  return createScopeHeader({ type: sc.type, title, count: st.results.length, range: rangeOf(st.results), backLabel: back, onBack: backTo ? backToOrigin : closeScope });
}

function updateScreen(screen, st) {
  if (screen === 'grid') {
    const m = body.masonry;
    const scopeKey = headerKey(st);
    if (scopeKey !== body.scopeKey) {
      body.scopeKey = scopeKey;
      const slot = ui.body.querySelector('.gv-scope-slot');
      const head = scopeKey ? headerFor(st) : null;
      slot?.replaceChildren(...(head ? [head] : []));
    }
    const badgeSig = `${st.scope?.type === 'album' ? 'album|' : ''}${counts.sig}`;     // las insignias dependen de los tamaños de álbum y del alcance
    if (badgeSig !== body.countsSig) { body.countsSig = badgeSig; m.invalidate(); }
    if (st.density !== body.density) { body.density = st.density; m.setDensity(st.density); }
    if (st.results !== body.results) { body.results = st.results; m.setItems(st.results); }
    return;
  }
  if (screen === 'albums' && useAlbumsUi(st)) { updateAlbumsV2(st); return; }
  if (screen === 'albums' || screen === 'places' || screen === 'dates') {
    const key = `${screen}|${st.density}`;
    if (st.results === body.results && key === body.key && counts.sig === body.countsSig) return;
    body.results = st.results; body.key = key; body.countsSig = counts.sig;
    const groups = groupsFor(st);
    body.explorer.setDensity(st.density);
    if (screen === 'dates') body.explorer.dates(groups, { undated: undatedGroup(st), years: yearsOfItems(st.items), year: st.query.year, onYear: (y) => store.setQuery({ year: y }) });
    else if (screen === 'albums') body.explorer.albums(groups, { note: !isV2(st) });      // sin migrar: la nota honesta de que administrar álbumes se activa al actualizar la base
    else body.explorer[screen](groups);
  }
}

function paintBody(st) {
  const screen = pickScreen(st);
  // «Sin resultados» depende de qué se esté buscando (los botones cambian); el resto se reconstruye solo al cambiar de pantalla.
  const stateKey = screen === 'noresults' ? `${JSON.stringify(st.query)}|${st.mode}` : screen === 'albumempty' ? albumEmptyKey(st) : screen;
  if (screen !== body.screen || stateKey !== body.stateKey) {
    enterScreen(screen, st);
    body.stateKey = stateKey;
  }
  updateScreen(screen, st);
  const labelledBy = `gv-tab-${st.mode}`;
  if (ui.body.getAttribute('aria-labelledby') !== labelledBy) ui.body.setAttribute('aria-labelledby', labelledBy);
}

/* ── Desplazamiento ───────────────────────────────────────────────────────────────────────── */
function headerBottom() { return document.querySelector('.zg-header')?.getBoundingClientRect().bottom || 0; }

/** Tras un cambio de filtros/modo, la barra queda a la vista para que el resultado no empiece fuera de pantalla. */
function scrollToBar() {
  const top = ui.bar.getBoundingClientRect().top + window.scrollY;
  const target = Math.max(0, top - headerBottom() - 8);
  if (window.scrollY > target + 2) window.scrollTo(0, target);
}

function restoreScroll(y) {
  body.masonry?.fillTo?.(y + window.innerHeight);
  window.scrollTo(0, y);
  // Fechas monta por tandas: la página aún es más corta que el punto guardado; se completa y se vuelve a él mientras la persona no haya movido el scroll
  const ex = body.explorer;
  if (ex?.fillTo && window.scrollY < y - 2) {
    const mine = window.scrollY;
    ex.fillTo(y + window.innerHeight, () => { if (Math.abs(window.scrollY - mine) <= 2) window.scrollTo(0, y); });
  }
}

/* ── Alcances (álbum / lugar / fecha) ─────────────────────────────────────────────────────── */
function openGroup(type, group) {
  scopeScrolls.push(window.scrollY);
  store.openScope({ type, value: group.key });
  scrollToBar();
  focusBody();
}
function closeScope() {
  const y = scopeScrolls.pop();
  store.closeScope();
  if (y != null) restoreScroll(y);
  focusBody();
}

/**
 * Abre el mapa interno de ZAMGE. Con `item` + `loc` (coordenadas REALES del recuerdo) lo centra en ese recuerdo con el contrato existente
 * `memory-map:spotlight-photo`; solo con un nombre de lugar usa `memory-map:focus-place`. Nunca abre Google Maps.
 */
function openMap(place, item = null, loc = null, { back = false } = {}) {
  const onShown = (e) => {
    if (e.detail?.id !== 'lugares') return;
    cleanup();
    let fire = null;
    if (item && loc && Number.isFinite(loc.lat) && Number.isFinite(loc.lng)) {
      const spot = { ...item, map_lat: loc.lat, map_lng: loc.lng, map_location: String(loc.label || item.map_location || '').trim() };
      fire = () => window.dispatchEvent(new CustomEvent('memory-map:spotlight-photo', { detail: { item: spot } }));
    } else if (place) {
      fire = () => window.dispatchEvent(new CustomEvent('memory-map:focus-place', { detail: { place } }));
    }
    // Lugares 2.0 (app/places) conserva la última petición hasta tener datos y mapa (y caduca a los 10 s con la vista oculta): basta un disparo.
    fire?.();
  };
  const timer = setTimeout(() => cleanup(), 20000);
  function cleanup() { window.removeEventListener('zg:view-shown', onShown); clearTimeout(timer); }
  window.addEventListener('zg:view-shown', onShown);
  if (back) { history.back(); return; }                 // se llegó desde Lugares: se vuelve a SU entrada del historial (no se apila otra)
  try { getRouter().navigate('/lugares'); } catch { cleanup(); location.hash = '#/lugares'; }
}

/* ── Visor: historial, foco y scroll ──────────────────────────────────────────────────────── */
/** Recuerdos de un mes (clave 'YYYY-MM') o, con '-', los que no tienen fecha: el contexto del visor al abrir una foto desde Fechas. */
const monthList = (key, results) => results.filter((x) => (key === '-' ? !dateKey(x.date) : dateKey(x.date).startsWith(key)));
const listFor = (kind, st) => (kind === 'today' ? todayMemo.list : kind === 'items' ? st.items : kind.startsWith('month:') ? monthList(kind.slice(6), st.results) : st.results);

function openFromList(item, list, kind, label) {
  if (!item || nav.open) return;
  nav.via = 'push';
  nav.scroll = window.scrollY;
  nav.kind = kind;
  nav.label = label || '';
  history.pushState({ zgViewer: true }, '', hashFor(item.id));
  launch(item, list);
}

function launch(item, list) {
  const index = Math.max(0, list.findIndex((x) => String(x.id) === String(item.id)));
  nav.open = true;
  nav.id = nav.openedId = String(item.id);
  nav.index = index;
  openViewer({
    items: list, index, label: nav.label || undefined, actions,
    // El nombre del recuerdo y su álbum salen del almacén (título propio ≠ álbum); sin esto el visor mezclaría ambos con el esquema nuevo.
    titleOf: (it) => store.titleOf(it),
    albumOf: (it) => store.albumOf(it),
    onChange: (it, i) => {
      nav.id = String(it.id); nav.index = i;
      history.replaceState(history.state, '', hashFor(it.id));
      lazyAlbumsFor(it);
    },
    onClose: () => closedByUi(),
  });
  lazyAlbumsFor(item);                                        // el nombre del álbum se pide solo si este recuerdo está en uno (y solo una vez)
}

/** Qué hacer con el scroll al cerrar: volver donde estábamos; si se navegó a otro recuerdo, mostrar su tarjeta. */
function closeTarget() {
  return nav.id === nav.openedId ? { y: nav.scroll } : { id: nav.id };
}
function applyTarget(t) {
  if (!t) return;
  if (typeof t === 'function') { t(); return; }
  if (t.id != null) {
    const el = body.masonry?.revealItem(t.id) || body.explorer?.revealItem(t.id);
    if (el) {
      const r = el.getBoundingClientRect();
      if (r.top < headerBottom() || r.bottom > window.innerHeight) el.scrollIntoView({ block: 'center' });
      el.focus({ preventScroll: true });
    }
  } else if (t.y != null) {
    restoreScroll(t.y);
    const el = body.masonry?.getCard(nav.id) || body.explorer?.getCard(nav.id);
    if (el && document.activeElement === document.body) el.focus({ preventScroll: true });
  }
}

function closedByUi() {
  nav.open = false;
  const t = closeTarget();
  if (nav.via === 'push') { nav.target = t; settleBody(); history.back(); applyTarget(t); }
  else if (nav.via === 'link') { settleBody({ leaving: true }); history.back(); }
  else { history.replaceState(null, '', '#/recuerdos'); settleBody(); applyTarget(t); }
}

/** Cierre desde una acción del visor (ver álbum / lugar): vuelve a la galería y luego ejecuta la acción. */
function leaveViewerThen(fn) {
  closeViewer();
  nav.open = false;
  if (nav.via === 'push') { nav.afterBack = fn; history.back(); return; }
  history.replaceState(null, '', '#/recuerdos');
  undefer();
  backTo = nav.via === 'link' ? originBack() : null;
  backToArmed = true;
  try { fn(); } finally { backToArmed = false; }
}

async function onPopState() {
  if (!active) return;
  const id = photoFromHash();
  if (nav.afterBack) {
    const fn = nav.afterBack;
    nav.afterBack = null;
    nav.target = () => scrollToBar();                       // el router puede restaurar un scroll antiguo después: se vuelve a aplicar en show()
    fn();
    return;
  }
  if (!nav.open) return;
  if (!id) {
    if (asking) { history.pushState({ zgViewer: true }, '', hashFor(nav.id)); return; }       // otro «Atrás» mientras se pregunta: la entrada se vuelve a poner
    if (hasUnsavedEdits()) {
      // Cambios sin guardar en el visor: se repone YA la entrada del visor (el router lee la URL en su propio hashchange y así no lo cierra)
      // y se pregunta. Si la persona se queda, todo sigue igual; si sale, se retrocede de verdad (llega otro popstate, ya sin cambios pendientes).
      asking = true;
      history.pushState({ zgViewer: true }, '', hashFor(nav.id));
      let leave = false;
      try { leave = await confirmLeaveEdit(); } catch { leave = false; }
      asking = false;
      if (leave && nav.open && isViewerOpen()) history.back();
      return;
    }
    const t = closeTarget();
    const leaving = nav.via === 'link';
    closeViewer();
    nav.open = false;
    nav.target = t;
    settleBody({ leaving });
    applyTarget(t);
  } else if (id !== nav.id) {
    const st = store.getState();
    const list = listFor(nav.kind, st);
    const idx = list.findIndex((x) => String(x.id) === id);
    if (idx >= 0) { nav.id = id; nav.index = idx; setViewerItems(list, idx); }
  }
}

/** Reconcilia la ruta (#/recuerdos?photo=ID) con el visor. Se llama desde show() y al llegar los datos. */
function reconcileRoute(photo) {
  if (!photo) {
    pendingId = '';
    if (missingId) { missingId = ''; render(store.getState(), new Set(['status'])); }
    if (nav.open && !asking) { closeViewer(); nav.open = false; }
    undefer();
    return;
  }
  if (nav.open && nav.id === String(photo)) return;
  pendingId = String(photo);
  tryOpenPending();
}

function tryOpenPending() {
  if (!pendingId) return;
  const st = store.getState();
  if (!st.items.length && st.status !== 'ready' && st.status !== 'error') return;   // aún cargando
  const id = pendingId;
  pendingId = '';
  if (!st.items.length) { if (st.status === 'ready') { missingId = id; deferBody = false; render(st, new Set(['status'])); } return; }
  const item = store.get(id) || st.items.find((x) => String(x.id) === id);
  if (!item) { missingId = id; deferBody = false; render(st, new Set(['status'])); announce('Ese recuerdo ya no está.'); return; }
  const inResults = st.results.some((x) => String(x.id) === id);
  if (nav.open && isViewerOpen()) {                        // el enlace cambió con el visor abierto: solo cambia de recuerdo
    const list = inResults ? st.results : st.items;
    nav.id = id; nav.index = list.findIndex((x) => String(x.id) === id);
    setViewerItems(list, nav.index);
    return;
  }
  nav.kind = inResults ? 'results' : 'items';
  nav.label = '';
  nav.scroll = window.scrollY;
  nav.via = history.state?.zgViewer ? 'push' : (routeOrigin && routeOrigin !== 'recuerdos' ? 'link' : 'direct');
  launch(item, inResults ? st.results : st.items);
}

/** Si cambian los datos con el visor abierto (editar/borrar), el visor recibe la lista nueva sin perder el sitio. */
function syncViewer(st, changed) {
  if (!nav.open || !isViewerOpen() || !(changed.has('results') || changed.has('items'))) return;
  const list = listFor(nav.kind, st);
  if (!list.length) { closeViewer(); closedByUi(); return; }
  let idx = list.findIndex((x) => String(x.id) === nav.id);
  if (idx < 0) idx = Math.min(nav.index, list.length - 1);            // el recuerdo se eliminó: queda el vecino
  nav.id = String(list[idx].id); nav.index = idx;
  history.replaceState(history.state, '', hashFor(nav.id));
  setViewerItems(list, idx);
}

/* ── Acciones del visor (las implementa la vista) ─────────────────────────────────────────── */
async function removeItem(item) {
  if (!(await ensureAuthed())) return;
  const title = nameOf(item);                                             // el nombre propio del recuerdo (con el esquema nuevo ya no es el álbum)
  const album = counts.indep ? (store.albumOf(item)?.name || '') : title;
  const n = albumCountOf(item);
  const label = [title || placeOf(item) || 'este recuerdo', shortDateOf(item)].filter(Boolean).join(' · ');
  const inAlbum = !!album && n > 1;
  const message = inAlbum
    ? `Vas a eliminar solo esta fotografía («${label}»). El álbum «${album}» conservará ${n - 1 === 1 ? 'la otra foto' : `sus otras ${n - 1} fotos`}. No se puede deshacer.`
    : `Vas a eliminar esta fotografía («${label}»). No se puede deshacer.`;
  let thumb = '';
  try { thumb = cardSources(item, 96).src || ''; } catch { thumb = ''; }
  const ok = await confirmDialog({ title: inAlbum ? 'Eliminar esta fotografía' : 'Eliminar este recuerdo', message, confirmLabel: 'Eliminar', cancelLabel: 'Cancelar', tone: 'danger', thumb });
  if (!ok) return;
  const res = await store.deletePhoto(item.id);
  if (res?.ok) announce('Recuerdo eliminado.');
  else notify(res?.error ? `No pudimos eliminar el recuerdo: ${res.error}` : 'No pudimos eliminar el recuerdo. Sigue guardado.');
}

/**
 * «Añadir/Editar ubicación» desde el visor: abre el selector cartográfico existente y guarda SOLO la ubicación (map_location, map_lat,
 * map_lng). Nombre, mensaje, fecha, álbum y autor no se tocan (store.updatePhoto escribe únicamente lo indicado). Requiere sesión.
 */
async function changeLocation(item) {
  if (!item || !(await ensureAuthed())) return { ok: false, cancelled: true };
  const [{ pickLocation }, { locationOf }] = await Promise.all([import('./map-picker.js'), import('./location-service.js')]);
  const cur = locationOf(item);
  const picked = await pickLocation({ initial: cur ? { label: cur.label, lat: cur.lat, lng: cur.lng } : null, initialPlace: String(item.map_location || item.place || '') });
  if (!picked) return { ok: false, cancelled: true };
  const res = await store.updatePhoto(item.id, { map_location: picked.label, map_lat: picked.lat, map_lng: picked.lng });
  announce(res?.ok ? (res.partial ? 'Ubicación guardada en este navegador.' : 'Ubicación guardada.') : (res?.error || 'No pudimos guardar la ubicación. Inténtalo de nuevo.'));
  return res;
}

const actions = {
  edit: async (item) => {
    if (!(await ensureAuthed())) return;
    await openMemoryForm({ mode: 'edit', item });
  },
  remove: removeItem,
  openAlbum: (ref) => leaveViewerThen(() => { store.clearFilters(); store.openScope({ type: 'album', value: albumRef(ref) }); scrollToBar(); }),
  openPlace: (place) => leaveViewerThen(() => { store.clearFilters(); store.openScope({ type: 'place', value: place }); scrollToBar(); }),
  // «Ver en nuestro mapa»: el mapa interno centrado en el recuerdo (coordenadas reales). Distinto de openPlace («Ver recuerdos de este lugar»).
  viewMap: (item, loc) => {
    const place = String(loc?.label || item?.map_location || item?.place || '').trim();
    // Se llegó desde Lugares: «Ver en nuestro mapa» vuelve a esa misma entrada (Atrás no pasa por la rejilla de Recuerdos)
    if (nav.via === 'link' && routeOrigin === 'lugares') { closeViewer(); nav.open = false; openMap(place, item, loc, { back: true }); return; }
    leaveViewerThen(() => openMap(place, item, loc));
  },
  addLocation: (item) => changeLocation(item),
  editLocation: (item) => changeLocation(item),
};

async function addMemory() {
  if (!(await ensureAuthed())) return;
  const res = await openMemoryForm({ mode: 'create' });
  if (res?.saved?.length) announce(res.saved.length === 1 ? 'Recuerdo guardado.' : `${res.saved.length} recuerdos guardados.`);
}

/* ── Pintado principal ────────────────────────────────────────────────────────────────────── */
function render(st, changed) {
  if (!ui) return;
  if (st.items !== lastItemsRef) { lastItemsRef = st.items; counts = buildCounts(st); }
  paintHead(st);
  toolbar.update(st);
  tabs.update(st.mode);
  lazyAlbums(st);
  if (backTo && !backToArmed && !st.scope) backTo = null;
  if (!deferBody) {
    paintBody(st);
    paintToday(st);
    if (admin) admin.sync(st, { onGrid: body.screen === 'grid', key: selectionKey(st) });
  }
  syncViewer(st, changed);
  tryOpenPending();
  ui.root.dataset.status = st.status;
  ui.root.toggleAttribute('data-empty', !st.items.length && (st.status === 'ready' || st.status === 'error'));   // sin recuerdos no hay nada que buscar ni filtrar

  if (changed.has('mode') || changed.has('query')) scopeScrolls.length = 0;
  if (changed.has('query') || changed.has('mode') || (changed.has('scope') && st.scope)) {
    scrollToBar();
    clearTimeout(announceTimer);
    announceTimer = setTimeout(() => announce(plural(store.getState().counts?.results ?? 0, 'recuerdo', 'recuerdos')), 500);
  }
}

/** Un solo listener para todas las tarjetas: abre el recuerdo con la lista ACTUAL (resultados o alcance abierto). */
function onBodyClick(e) {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target instanceof Element ? e.target.closest('a.gg-card[data-id], a.gd-photo[data-id]') : null;
  if (!a || a.classList.contains('gg-card--skeleton')) return;
  e.preventDefault();                                       // la ruta ya no se resuelve por hashchange: la vista controla el historial
  if (admin?.selecting) { admin.toggle(a.dataset.id); return; }       // en modo selección el toque elige, no abre el visor
  const st = store.getState();
  const id = a.dataset.id;
  const item = store.get(id) || st.items.find((x) => String(x.id) === id);
  if (!item) return;
  const inResults = st.results.some((x) => String(x.id) === id);
  const label = viewerLabel(st);
  // Desde Fechas el visor recorre los recuerdos del MISMO mes (el contexto de la foto que se tocó)
  const ctx = a.closest('[data-ctx]')?.dataset.ctx;
  const sub = ctx && inResults ? monthList(ctx, st.results) : null;
  if (sub && sub.some((x) => String(x.id) === id)) { openFromList(item, sub, `month:${ctx}`, label); return; }
  openFromList(item, inResults ? st.results : st.items, inResults ? 'results' : 'items', label);
}

/* ── Vista ────────────────────────────────────────────────────────────────────────────────── */
export default {
  id: 'recuerdos',
  native: true,
  title: 'Recuerdos',

  async mount(host, ctx) {
    deferBody = !!ctx?.params?.photo;                   // una foto abierta por enlace: ni el primer pintado monta la rejilla detrás del visor
    await galleryStyles();
    root = host;

    toolbar = createToolbar({ store });
    tabs = createModeTabs({ panelId: PANEL_ID, onSelect: (mode) => { if (mode !== store.getState().mode) store.setMode(mode); } });
    const count = h('span', { class: 'gv-count', 'aria-live': 'off' });
    const sub = h('p', { class: 'gv-sub' }, h('span', { class: 'gv-sub__text' }, 'Pequeños momentos que se quedaron para siempre.'), count);
    const addBtn = h('button', { class: 'zg-btn zg-btn--primary gv-add', type: 'button', 'aria-label': 'Añadir recuerdo', onClick: addMemory },
      icon('plus'), h('span', { class: 'gv-add__long', 'aria-hidden': 'true' }, 'Añadir recuerdo'), h('span', { class: 'gv-add__short', 'aria-hidden': 'true' }, 'Añadir'));
    const today = h('div', { class: 'gv-today', hidden: true });
    const note = h('div', { class: 'gv-note', role: 'status', hidden: true });
    const bodyEl = h('div', { class: 'gv-body', id: PANEL_ID, tabindex: '-1' });
    const gv = h('div', { class: 'gv' },
      h('div', { class: 'gv-top' },
        h('header', { class: 'gv-head' },
          h('h1', { class: 'gv-title' }, 'Nuestros ', h('em', {}, 'recuerdos.')),
          sub, tabs.el, addBtn),
        today, toolbar.bar, toolbar.chips),
      note, bodyEl);
    bodyEl.setAttribute('role', 'tabpanel');
    bodyEl.addEventListener('click', onBodyClick);
    host.classList.add('gv-root');
    host.replaceChildren(gv);
    ui = { root: gv, sub, count, today, note, bar: toolbar.bar, body: bodyEl };
    // Primer pintado con lo que haya (esqueleto hasta que lleguen los datos).
    render(store.getState(), new Set(['items', 'status']));
  },

  show(ctx) {
    if (!ui) return;
    active = true;
    routeOrigin = document.documentElement.dataset.view || '';
    deferBody = !!ctx?.params?.photo;
    if (!off) {
      off = store.subscribe((st, changed) => render(st, changed || new Set()));
      render(store.getState(), new Set());              // pintado inicial sin tratarlo como un cambio del usuario (no mueve el scroll)
    }
    window.removeEventListener('popstate', onPopState);
    window.addEventListener('popstate', onPopState);
    if (!deferBody) { body.masonry?.resume(); body.explorer?.resume(); }
    store.init().catch(() => {});                     // idempotente: SDK + sesión + fotos + perfiles
    reconcileRoute(ctx?.params?.photo ? String(ctx.params.photo) : '');
    if (nav.target) { const t = nav.target; nav.target = null; applyTarget(t); }   // después del scroll del router
  },

  hide() {
    active = false;
    off?.(); off = null;
    window.removeEventListener('popstate', onPopState);
    toolbar?.closeAll();
    admin?.closeAll();
    clearTimeout(announceTimer); clearTimeout(noteTimer);
    pendingId = ''; nav.target = null; nav.afterBack = null; asking = false; deferBody = false; backTo = null;
    if (nav.open) { closeViewer(); nav.open = false; }      // p. ej. «Atrás» hacia Inicio con el visor abierto
    body.masonry?.pause(); body.explorer?.pause();
  },

  destroy() {
    this.hide();
    teardownScreen();
    admin?.destroy(); admin = null; albumsSeen = false;
    toolbar?.destroy();
    root?.replaceChildren();
    ui = null; toolbar = null; tabs = null; body.screen = '';
  },
};
