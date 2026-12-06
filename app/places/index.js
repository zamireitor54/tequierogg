// Nuestros lugares 2.0 (Misión Lugares). Vista nativa de la ruta /lugares: el mapa de nuestros recuerdos.
//
// CONTRATO DE MONTAJE (lo que necesita routes.js):
//   export default { native: true, title, layout: 'wide', mount(root, ctx), show(ctx), hide(), unmount(), debugState() }
//   · mount  (una vez)      carga estilos, construye el DOM, registra los eventos `memory-map:*` y arranca el store de Recuerdos.
//   · show   (cada visita)  suscribe el store, crea el mapa si hay lugares con ubicación real y restaura lo que se estaba mirando.
//   · hide   (al salir)     guarda la vista (centro, zoom, lugar, búsqueda, hoja) y DESTRUYE el mapa y todo lo que lo rodea: no queda nada activo.
//   · ctx.params.place      opcional: `#/lugares?place=<nombre>` abre ese lugar.
//
// FUENTE ÚNICA DE DATOS: el store de Recuerdos (app/gallery/store.js). Aquí solo hay una vista derivada (model.js): ni otra caché de fotos ni
// otra tabla; las miniaturas salen de image-service (nunca se cargan originales a propósito) y las ubicaciones se guardan con
// store.updatePhoto (solo map_location / map_lat / map_lng).
//
// EVENTOS (contratos existentes, no se renombra nada):
//   memory-map:focus-place    { place, photoId? }   centra el lugar (o el punto de esa fotografía)
//   memory-map:spotlight-photo { item }             centra el punto real de ese recuerdo («Ver en nuestro mapa» del visor)
//   superGallery:items                              datos cambiados: el store ya avisa por su suscripción, no se escucha aparte
// RECORRIDO («Recorriendo nuestra historia», tour.js): sin nada elegido el mapa enseña solo, uno a uno, recuerdos reales con ubicación real. Es de ESTA vista y
// no toca la selección: cualquier exploración de la persona (arrastrar, acercar, marcador, lista, buscador, visor, añadir ubicación) lo pausa y no vuelve a
// mover el mapa hasta que pulse continuar. Con una petición externa (?place=, «Ver en nuestro mapa») o una selección restaurada NO arranca solo.
// Se registran en mount() y, si llegan antes de que el mapa o los datos estén listos, se conserva SIEMPRE la última petición y se aplica
// cuando se puede (nunca se descarta una petición viva). Las que llegan con la vista oculta caducan a los 10 s.
import { announce } from '../utils/dom.js';
import { SIGN_IN_TO_SEE, store } from '../gallery/store.js';
import { locationOf } from '../gallery/location-service.js';
import { itemLocation } from '../gallery/places.js';
import { buildModel, pinsSignature, searchPlaces, resolveFocus, memoriesText } from './model.js';
import { buildView, TEXT } from './view.js';
import { createMapController, SPOTLIGHT_ZOOM } from './map-controller.js';
import { createSheet } from './sheet.js';
import { COMPACT_PX } from './sheet-core.js';
import { createTour } from './tour.js';
import { createPlaceHistory } from './place-history.js';
import { placesStyles } from './styles.js';

const DESKTOP_QUERY = '(min-width: 900px)';
const FRESH_MS = 10000;          // una petición recibida con la vista oculta solo vale este tiempo
const SEARCH_DEBOUNCE_MS = 80;
const NOTE_MS = 6000;
const TOUR_COMPACT_PX = 212;      // hoja compacta con el recuerdo del recorrido: foto, nombre, fragmento del mensaje y controles
const PLACE_COMPACT_PX = 120;     // hoja compacta con un lugar elegido (si aún no se pudo medir): asa, «Nuestros lugares», nombre y recuerdos
// Lugar elegido en el celular: el intermedio es algo más alto que el de la lista para que quepan más fotografías (y nunca menos que
// cabecera + una fila + la acción); el expandido es el de siempre (≈ 86 % del mapa) con todas las fotos.
const PLACE_MID = { midRatio: 0.62, extra: 190, midMax: 560, midGap: 44 };
const WIDE_STAGE_PX = 760;        // desde este ancho de mapa la tarjeta se coloca a un lado (el punto se centra en la zona libre de su izquierda)

/* ── Estado de la vista (una sola instancia) ─────────────────────────────────────────────────── */
let ui = null;
let ctl = null;                  // controlador del mapa (solo existe mientras la vista está visible y hay lugares con ubicación)
let sheet = null;
let tour = null;                 // recorrido (solo mientras la vista está visible, como el mapa)
let tourModel = null;            // modelo con el que se sincronizó el recorrido
let tourBlocked = false;         // en esta visita ya hubo una petición, una selección o una exploración: el recorrido no arranca solo
let tourBlockReason = '';        // por qué (se enseña «Exploración libre» con «Continuar» en cuanto hay recuerdos con los que recorrer)
let router = null;
let mounted = false;
let visible = false;
let mode = 'desktop';
let mq = null;
let unsub = null;
let stageRo = null;
let stageRaf = 0;
let searchTimer = 0;
let noteTimer = 0;
let noteKind = '';
let busy = false;                // guardando ubicaciones
let muteReframe = 0;             // > 0 mientras se elige un lugar: el encuadre lo pone select() y la hoja no debe mover el mapa antes (contador: hay llamadas anidadas)
let raisedForError = false;      // en el celular la hoja plegada taparía el aviso y su botón: se abre a media altura mientras dure
let placedMode = '';             // modo en el que están colocadas las piezas compartidas (buscador, lista, detalle)
let shownAll = false;            // el detalle pintado incluye «todos los recuerdos del lugar» (hoja móvil expandida)
let cardAll = false;             // escritorio: la tarjeta del lugar enseña todas sus fotografías («Ver todas»)
let hist = null;                 // entrada propia del historial mientras hay un lugar elegido (place-history.js)
let notice = '';                 // texto de estado del detalle (resultado de «Añadir ubicación»)

let model = null;
let lastItems = null;
let lastStatus = '';
let lastAuthed = null;
let query = '';
let selection = null;            // { key, pinId, itemId, transient } | null
let pendingOpen = false;         // sección «Lugares por ubicar» desplegada
let request = null;              // última petición de los eventos: { kind, detail, at, live }
let saved = null;                // lo que se estaba mirando al salir
const windowOff = [];
const showOff = [];              // escuchas de cada visita (se quitan en hide)

/* ── Datos ───────────────────────────────────────────────────────────────────────────────────── */
const dataReady = () => !!model && store.getState().status === 'ready';

function refreshModel() {
  const st = store.getState();
  const changed = st.items !== lastItems;
  lastStatus = st.status;
  lastAuthed = !!st.session?.authed;
  if (!changed && model) return false;
  lastItems = st.items;
  model = buildModel(st.items, { locationOf });
  return true;
}

const filtered = () => {
  if (!model) return { located: [], pending: [], searching: false };
  const searching = !!query.trim();
  return {
    located: searching ? searchPlaces(model.located, query) : model.located,
    pending: searching ? searchPlaces(model.pending, query) : model.pending,
    searching,
  };
};

/* ── Pintado ─────────────────────────────────────────────────────────────────────────────────── */
function renderAll() {
  if (!ui) return;
  const st = store.getState();
  const hasData = !!model && model.totals.places > 0;
  if (!model || (st.status !== 'ready' && !hasData)) {
    if (st.status === 'error') {
      ui.setState('error');
      ui.setPanelState(st.error === SIGN_IN_TO_SEE ? { title: TEXT.signIn, action: TEXT.signInAction, act: 'sign-in' } : { title: TEXT.storeError, action: TEXT.retry, act: 'retry-store' });
      ui.setVeil('');
      if (mode === 'mobile' && sheet?.state === 'compact') { raisedForError = true; setSheetQuietly('mid'); }
    } else {
      ui.setState('loading');
      ui.setPanelState({ title: TEXT.loading });
      ui.setVeil(TEXT.loading);
    }
    ui.renderTotals(null);
    ui.renderDetail(null);
    return;
  }
  ui.renderTotals(model.totals);
  if (model.totals.places === 0) {
    ui.setState('empty');
    ui.setPanelState({ title: TEXT.emptyTitle, hint: TEXT.emptyHint, action: TEXT.emptyAction, href: '#/recuerdos' });
    ui.setVeil(TEXT.emptyTitle, TEXT.emptyHint);
    ui.renderDetail(null);
    return;
  }
  ui.setState('ready');
  if (raisedForError) { raisedForError = false; if (sheet?.state === 'mid' && !selection) setSheetQuietly('compact'); }
  renderList();
  syncMap();
  renderDetailNow();
  syncTour();
}

function setSheetQuietly(state) {
  muteReframe += 1;
  try { sheet.set(state); } finally { muteReframe -= 1; }
}

function renderList() {
  if (!ui || !model) return;
  const f = filtered();
  const none = f.searching && !f.located.length && !f.pending.length;
  ui.setPanelState(none ? { title: TEXT.noResults, hint: TEXT.noResultsHint } : null);
  ui.renderList({ located: f.located, pending: f.pending, selectedKey: selection?.key || '', pendingOpen, searching: f.searching });
}

const currentPlace = () => (selection?.key && model ? model.byKey.get(selection.key) || null : null);

function detailData() {
  if (!selection) return null;
  if (selection.transient) {
    const t = selection.transient;
    return { kind: 'transient', label: t.item?.map_location || t.item?.place || '', item: t.item };
  }
  const place = currentPlace();
  if (!place) return null;
  const point = selection.pinId ? place.points.find((p) => `${place.key}|${p.key}` === selection.pinId) || null : null;
  return { kind: 'place', place, point, itemId: selection.itemId, scopeable: !!place.scopeName, notice, busy, showAll: mode === 'mobile' ? sheet?.state === 'expanded' : cardAll };
}

function renderDetailNow() {
  if (!ui) return;
  const d = detailData();
  shownAll = !!d?.showAll;
  ui.renderDetail(d);
  applyTourLayout();
}

/* ── Mapa ────────────────────────────────────────────────────────────────────────────────────── */
function getInsets() {
  const side = 56;                                                    // columna de controles del mapa (móvil)
  if (mode === 'mobile') return { top: ui?.tourBar.hidden === false ? 52 : 12, right: side, bottom: sheet?.height || 0, left: 12 };
  // Escritorio: controles en una fila arriba a la derecha y tarjeta (lugar o recuerdo del recorrido) abajo a la derecha: el punto se centra en lo que queda libre.
  const card = [ui?.tour, ui?.detail].find((el) => el && !el.hidden && el.offsetParent);
  if (!card) return { top: 56, right: 12, bottom: 12, left: 12 };
  if ((ui.stage.clientWidth || 0) >= WIDE_STAGE_PX) return { top: 56, right: card.offsetWidth + 28, bottom: 12, left: 12 };
  return { top: 56, right: 12, bottom: card.offsetHeight + 24, left: 12 };
}

/* ── Recorrido: quién ocupa el sitio de la tarjeta y la hoja ─────────────────────────────────────── */
/** La tarjeta del recorrido se ve cuando hay un recuerdo en marcha y la persona no eligió un lugar (si lo eligió, manda su selección). */
const tourShown = () => !!tour?.current && !selection;
function sheetModeNow() {
  if (selection) return 'place';
  if (mode === 'mobile' && tourShown() && !query.trim() && sheet?.state !== 'expanded') return 'tour';
  return 'browse';
}
/** Coloca la tarjeta del recorrido (o el detalle / la lista) y, en móvil, el alto de la hoja compacta. `step`: se está cambiando de recuerdo. */
function applyTourLayout({ step = false } = {}) {
  if (!ui) return;
  const sm = sheetModeNow();
  ui.setTourVisible(tourShown() && (mode !== 'mobile' || sm === 'tour'));
  if (mode !== 'mobile') return;
  ui.setSheetMode(sm);
  muteReframe += 1;
  try {
    if (step && sm === 'tour' && sheet.state !== 'compact') sheet.set('compact');          // otro recuerdo: la hoja vuelve a su tamaño compacto
    if (sm === 'place') {
      const compact = ui.placeCompactPx() || PLACE_COMPACT_PX;
      sheet.setSizes({ compact, midRatio: PLACE_MID.midRatio, midMin: compact + PLACE_MID.extra, midMax: PLACE_MID.midMax, midGap: PLACE_MID.midGap });
    } else sheet.setCompact(sm === 'tour' ? TOUR_COMPACT_PX : COMPACT_PX);
  } finally { muteReframe -= 1; }
}

/** Cualquier exploración de la persona detiene el recorrido (y en esta visita ya no arranca solo). */
function pauseTour(why, opts) {
  tourBlocked = true;
  tourBlockReason = tourBlockReason || why;
  tour?.pause(why, opts);
}

function syncTour() {
  if (!tour || !model || !ui) return;
  if (tourModel !== model) { tourModel = model; tour.sync(model); }
  if (saved?.tour?.mode === 'paused' && saved.tour.id && !selection && tour.mode === 'idle') { const snap = saved.tour; saved = { ...saved, tour: null }; tour.restore(snap); }
  if (tourBlocked && tour.mode === 'idle') tour.pause(tourBlockReason || 'manual');       // hubo una petición o una selección antes de tener recuerdos: «Exploración libre» + «Continuar»
  maybeStartTour();
}

/** Arranca el recorrido solo cuando todo está a la vista y la persona no ha hecho nada: mapa listo, datos listos, sin selección, petición ni búsqueda. */
function maybeStartTour() {
  if (!tour || !visible || tourBlocked || tour.mode !== 'idle' || !ctl?.ready || !dataReady()) return;
  if (selection || request || busy || query.trim()) return;
  tour.start({ paused: tour.reduced });
}

function onTourChange(info) {
  if (!ui) return;
  ctl && ui.setAway(ctl.away, awayLabel());
  if (info.type === 'pause' || info.type === 'start') applyTourLayout();
}
const awayLabel = () => (selection ? TEXT.back : TEXT.tourBack);

/** Crea el mapa solo cuando hay lugares con ubicación real y la vista está visible; lo mantiene al día sin reconstruirlo. */
function syncMap() {
  if (!ui || !visible || !model) return;
  const pins = model.pins;
  if (!pins.length) {
    if (ctl) { ctl.destroy(); ctl = null; }
    ui.setAway(false);
    ui.setMapPresent(false);
    ui.setNote(null); noteKind = '';
    ui.setVeil(model.totals.places ? TEXT.noMapTitle : '', model.totals.places ? TEXT.noMapHint : '');
    return;
  }
  if (!ctl) {
    ctl = createMapController({
      host: ui.mapHost,
      getInsets,
      on: {
        pin: (pin) => select({ key: pin.placeKey, pinId: pin.id, itemId: '' }, { focus: true, push: true }),
        background: () => { if (selection) select(null, { focus: false }); },
        status: onMapStatus,
        away: (on) => ui.setAway(on, awayLabel()),
      },
    });
    ui.setMapPresent(false);
    if (saved?.view && saved.tour?.mode !== 'playing') ctl.setInitialView(saved.view);     // un recorrido en marcha empieza de nuevo desde el mapa general
    ctl.setPins(pins, pinsSignature(pins));
    applySelectionToMap({ focus: false });
    ui.setVeil(TEXT.loadingMap);
    ctl.start();
    return;
  }
  ctl.setPins(pins, pinsSignature(pins));
}

function onMapStatus(name) {
  if (!ui) return;
  if (name === 'loading') { ui.setVeil(TEXT.loadingMap); ui.setMapPresent(false); }
  else if (name === 'ready') { ui.setVeil(''); ui.setMapPresent(true); if (noteKind === 'map') { ui.setNote(null); noteKind = ''; } maybeStartTour(); }
  else if (name === 'error') { ui.setVeil(''); ui.setMapPresent(false); showNote(TEXT.mapError, 'retry-map', 'map'); }
  else if (name === 'tiles-error') showNote(TEXT.tilesError, 'retry-tiles', 'tiles');
  else if (name === 'tiles-ok' && noteKind === 'tiles') { ui.setNote(null); noteKind = ''; }
}

function showNote(text, retry, kind, ms = 0) {
  if (!ui) return;
  clearTimeout(noteTimer); noteTimer = 0;
  noteKind = kind;
  ui.setNote({ text, retry });
  if (ms) noteTimer = setTimeout(() => { noteTimer = 0; if (noteKind === kind) { ui.setNote(null); noteKind = ''; } }, ms);
}

/** Refleja la selección en el mapa (marcador resaltado y, si se pide, encuadre). */
function applySelectionToMap({ focus, animate = true } = {}) {
  if (!ctl) return;
  const place = currentPlace();
  if (selection?.transient) {
    const t = selection.transient;
    ctl.setSelected(null);
    ctl.setTransient({ lat: t.lat, lng: t.lng, label: t.item?.map_location || t.item?.place || '' });
    if (focus) ctl.focusPoint(t.lat, t.lng, { zoom: SPOTLIGHT_ZOOM, animate });
    return;
  }
  ctl.setTransient(null);
  if (!place) { ctl.setSelected(null); ctl.clearTarget(); return; }
  ctl.setSelected({ key: place.key, pinId: selection.pinId });
  if (!place.isLocated) { ctl.clearTarget(); return; }
  const zoom = selection.pinId && selection.exact ? SPOTLIGHT_ZOOM : undefined;
  if (focus) ctl.focusPlace(place, { pinId: selection.pinId, zoom, animate });
  else ctl.setTarget(place, { pinId: selection.pinId, zoom });
}

/* ── Selección ───────────────────────────────────────────────────────────────────────────────── */
/**
 * Elige un lugar (o nada). `sel` = { key, pinId, itemId, transient?, exact? }.
 *  · focus: encuadra el lugar en el mapa (un lugar «por ubicar» no mueve el mapa: no hay dónde).
 *  · En móvil la hoja pasa al estado intermedio (fotografías y acciones) y al compacto si se quita la selección.
 *  · push: la eligió la persona (lista, marcador, buscador) → «Atrás» vuelve al listado. fromHistory: la decidió el propio «Atrás/Adelante».
 */
let galleryWarmed = false;
/** Elegir un lugar es el paso previo a abrir una foto: el módulo de Recuerdos (visor incluido) se descarga en un momento libre y no a mitad del toque. */
function warmGallery() {
  if (galleryWarmed) return;
  galleryWarmed = true;
  const c = navigator.connection;
  if (c?.saveData || /(^|-)2g$/.test(c?.effectiveType || '')) return;
  const run = () => { import('../gallery/index.js').catch(() => {}); };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 4000 }); else setTimeout(run, 1500);
}

function select(sel, { focus = true, animate = true, sheetState, tour: fromTour = false, push = false, fromHistory = false } = {}) {
  if (!fromTour) pauseTour(sel ? 'selection' : 'deselect', { clear: !!sel });          // elegir un lugar es exploración libre: la selección manda y el recorrido espera
  if (sel && !sel.transient) warmGallery();
  const prevKey = selection?.key || '';
  selection = sel ? { key: sel.key || '', pinId: sel.pinId || null, itemId: sel.itemId || '', transient: sel.transient || null, exact: !!sel.exact } : null;
  if ((selection?.key || '') !== prevKey) { notice = ''; cardAll = false; }   // el aviso es del lugar: sigue mientras sea el mismo (p. ej. «Ubicación guardada» y el enfoque que emite el store)
  const place = currentPlace();
  if (selection && !selection.transient && !place) selection = null;
  if (!fromHistory && hist) {
    if (!selection) hist.leave();
    else if (!selection.transient) hist.enter(selection.key, { push });
  }
  if (selection && place && !place.isLocated && !pendingOpen) { pendingOpen = true; renderList(); }
  ui.markSelected(selection?.key || '');
  if (mode === 'mobile') {
    ui.setSheetMode(sheetModeNow());
    muteReframe += 1;
    try { sheet?.set(sheetState || (selection ? 'mid' : 'compact')); } finally { muteReframe -= 1; }
  }
  renderDetailNow();
  applySelectionToMap({ focus, animate });
  if (selection && place) { ui.revealSelected(); announce(`${place.name}, ${memoriesText(place.count)}`); }
}

/**
 * «← Nuestros lugares» (y «Atrás» del navegador): del lugar elegido al listado general. El mapa se queda donde está (mismo centro y
 * zoom, sin reconstruirse), la búsqueda y «Lugares por ubicar» siguen como estaban y la lista no se vuelve a pintar ni a pedir. En el
 * celular la hoja enseña la lista en el estado en que estaba (la intermedia si estaba plegada); la X, en cambio, cierra la hoja.
 */
function backToList({ fromHistory = false } = {}) {
  const key = selection?.key || '';
  const hadFocus = !!ui && ui.detail.contains(document.activeElement);
  const st = mode === 'mobile' ? (sheet?.state === 'compact' ? 'mid' : sheet?.state) : undefined;
  select(null, { focus: false, sheetState: st, fromHistory });
  ui.showRow(key, { focus: hadFocus });
  announce(TEXT.backList);
}

/** «Ver todas» / «Ver menos»: en el celular expande o devuelve la hoja; en escritorio amplía la tarjeta. */
function toggleAll() {
  if (!selection) return;
  if (mode === 'mobile') { sheet?.set(sheet.state === 'expanded' ? 'mid' : 'expanded'); return; }
  cardAll = !cardAll;
  renderDetailNow();
  ctl?.reframe({ animate: true });
}

/** «Atrás»/«Adelante» del navegador llegó a una entrada de Lugares: con clave, ese lugar; sin ella, el listado. */
function onHistoryPop(key) {
  if (!ui || !visible) return;
  if (key) {
    if (selection?.key !== key && model?.byKey.has(key)) select({ key, pinId: null, itemId: '' }, { focus: true, fromHistory: true });
    return;
  }
  if (selection) backToList({ fromHistory: true });
}

/* ── Peticiones de otros módulos (visor de Recuerdos) ────────────────────────────────────────── */
function queueRequest(kind, detail) {
  pauseTour('request');                                                 // «Ver en nuestro mapa», ?place=…: se respeta el lugar pedido, el recorrido no arranca
  request = { kind, detail: detail || {}, at: Date.now(), live: visible };
  processRequest();
}

function processRequest() {
  if (!request || !visible || busy || !ui || !dataReady()) return;
  const r = request;
  if (!r.live && Date.now() - r.at > FRESH_MS) { request = null; return; }
  request = null;
  const focus = resolveFocus(model, r.kind === 'photo' ? { item: r.detail.item } : { place: r.detail.place, photoId: r.detail.photoId });
  if (!focus) {
    showNote('No encontramos ese lugar entre los nuestros.', null, 'info', NOTE_MS);
    announce('No encontramos ese lugar entre los nuestros.');
    return;
  }
  if (query) { query = ''; ui.searchInput.value = ''; ui.searchClear.hidden = true; renderList(); }
  const exact = !!focus.pinId && (r.kind === 'photo' || r.detail.photoId != null);
  if (focus.transient) select({ key: '', transient: focus.transient, exact: true }, { focus: true, sheetState: 'mid' });
  else select({ key: focus.key, pinId: focus.pinId, itemId: focus.itemId, exact }, { focus: true, sheetState: 'mid' });
}

/* ── Acciones ────────────────────────────────────────────────────────────────────────────────── */
function openScope(place) {
  if (!place?.scopeName) return;
  store.clearFilters();
  store.openScope({ type: 'place', value: place.scopeName });
  if (router?.navigate) router.navigate('/recuerdos'); else location.hash = '#/recuerdos';
}

const stillMissing = (item) => !itemLocation(item, { locationOf });

/**
 * «Añadir ubicación»: abre el selector cartográfico EXISTENTE y guarda SOLO map_location / map_lat / map_lng en los recuerdos de este lugar que
 * aún no tienen ninguna (nunca pisa una ubicación). Con más de un recuerdo se pide una confirmación que dice cuántos.
 */
async function addLocation(placeKey) {
  if (busy) return;
  const first = model?.byKey.get(placeKey);
  if (!first || !first.unlocated.length) return;
  pauseTour('edit');
  try {
    const { ensureAuthed } = await import('../gallery/auth-ui.js');
    if (!(await ensureAuthed())) { notice = TEXT.noSession; renderDetailNow(); return; }
    const { pickLocation } = await import('../gallery/map-picker.js');
    const anchor = first.points[0];
    const picked = await pickLocation({ initial: anchor ? { label: anchor.label, lat: anchor.lat, lng: anchor.lng } : null, initialPlace: first.name });
    if (!picked) return;
    // Los datos pudieron cambiar mientras se elegía: se vuelve a mirar qué recuerdos siguen sin ubicación.
    const place = model?.byKey.get(placeKey) || first;
    const targets = place.unlocated.filter(stillMissing);
    if (!targets.length) { notice = 'Estos recuerdos ya tienen su ubicación.'; renderDetailNow(); return; }
    if (targets.length > 1) {
      const { confirmDialog } = await import('../gallery/confirm.js');
      const ok = await confirmDialog({
        title: 'Guardar esta ubicación',
        message: `Se guardará en ${targets.length} recuerdos de «${place.name}» que todavía no tienen ubicación. Los que ya tienen una no se tocan.`,
        meta: picked.label, confirmLabel: `Guardar en ${targets.length} recuerdos`, cancelLabel: 'Cancelar',
      });
      if (!ok) return;
    }
    busy = true; notice = 'Guardando la ubicación…'; renderDetailNow();
    let ok = 0; let failed = 0; let reason = '';
    for (const it of targets) {
      const cur = store.get(it.id) || it;
      if (!stillMissing(cur)) continue;                                 // otra pestaña o el visor ya le puso una: no se pisa
      const res = await store.updatePhoto(cur.id, { map_location: picked.label, map_lat: picked.lat, map_lng: picked.lng });
      if (res?.ok) ok += 1; else { failed += 1; reason = res?.error || reason; if (/sesi[oó]n|auth/i.test(String(reason))) break; }
    }
    notice = failed
      ? `Se guardó en ${ok} de ${targets.length} recuerdos. ${reason || 'Los demás no pudieron guardarse.'}`
      : `Ubicación guardada en ${ok === 1 ? '1 recuerdo' : `${ok} recuerdos`}.`;
    announce(notice);
  } catch (e) {
    console.warn('Lugares: no se pudo guardar la ubicación:', e?.message || e);
    notice = 'No pudimos guardar la ubicación. Inténtalo de nuevo.';
  } finally {
    busy = false;
    if (ui) { renderDetailNow(); processRequest(); }
  }
}

/** «Continuar recorrido»: vuelve de la exploración libre (quita la selección y la búsqueda) y retoma el recorrido en el recuerdo que se veía o en otro. */
function resumeTour() {
  if (!tour || tour.mode === 'off') return;
  tourBlocked = false;
  if (query) { query = ''; ui.searchInput.value = ''; ui.searchClear.hidden = true; renderList(); }
  if (selection) select(null, { focus: false, tour: true });
  if (mode === 'mobile' && sheet?.state === 'expanded') { muteReframe += 1; try { sheet.set('compact'); } finally { muteReframe -= 1; } }
  tour.resume();
}

function onTourAction(act) {
  if (!tour) return;
  switch (act) {
    case 'tour-toggle': if (tour.mode === 'playing') pauseTour('toggle'); else resumeTour(); break;
    case 'tour-next': tour.next(); break;
    case 'tour-prev': tour.prev(); break;
    case 'tour-more': {
      if (mode === 'mobile') { sheet.set(sheet.state === 'compact' ? 'mid' : 'compact'); break; }     // el cambio de hoja ya activa la lectura (onSheetChange)
      const open = ui.tour.dataset.open !== 'true';
      ui.setTourOpen(open); ui.fitTourMessage(); tour.hold(open);
      break;
    }
    default: break;
  }
}

function onClick(ev) {
  const t = ev.target instanceof Element ? ev.target : null;
  if (t?.closest('a[href^="#/recuerdos"]') && ui?.root.contains(t)) pauseTour('viewer');                   // abrir una foto en el visor: al volver todo sigue donde estaba
  const el = t ? t.closest('[data-act]') : null;
  if (!el || !ui?.root.contains(el)) return;
  const act = el.dataset.act;
  if (act.startsWith('tour-')) { if (act !== 'tour-open') onTourAction(act); return; }
  switch (act) {
    case 'select': select({ key: el.dataset.key, pinId: null, itemId: '' }, { focus: true, push: true }); break;
    case 'close': select(null, { focus: false }); break;
    case 'back': backToList(); break;
    case 'toggle-all': toggleAll(); break;
    case 'scope': openScope(currentPlace()); break;
    case 'add-location': if (selection?.key) addLocation(selection.key); break;
    case 'toggle-pending': pendingOpen = !pendingOpen; renderList(); break;
    case 'zoom-in': pauseTour('controls'); ctl?.zoomIn(); break;
    case 'zoom-out': pauseTour('controls'); ctl?.zoomOut(); break;
    case 'fit': pauseTour('controls'); ctl?.fitAll({ animate: true }); break;
    case 'return': pauseTour('controls'); ctl?.returnToSelection({ animate: true }); break;
    case 'retry-map': ctl?.retry(); if (ctl && !ctl.hasMap) ui.setVeil(TEXT.loadingMap); break;
    case 'retry-tiles': ctl?.retry(); break;
    case 'retry-store': Promise.resolve(store.refresh()).catch(() => {}); break;
    case 'sign-in': import('../gallery/auth-ui.js').then((m) => m.ensureAuthed()).catch(() => {}); break;
    case 'clear-search': setQuery(''); ui.searchInput.focus(); break;
    default: break;
  }
}

function setQuery(text) {
  if (text.trim()) pauseTour('search');
  query = text;
  ui.searchInput.value = text;
  ui.searchClear.hidden = !text;
  renderList();
  if (mode === 'mobile' && text.trim()) {
    if (selection) select(null, { focus: false, sheetState: 'expanded' });
    else sheet?.set('expanded');
  }
}

function onSearchInput() {
  const text = ui.searchInput.value;
  if (text.trim()) pauseTour('search');
  ui.searchClear.hidden = !text;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { searchTimer = 0; setQuery(text); }, SEARCH_DEBOUNCE_MS);
}

function onKeydown(ev) {
  if (ev.target === ui.searchInput) {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      clearTimeout(searchTimer); searchTimer = 0;
      if (ui.searchInput.value !== query) setQuery(ui.searchInput.value);
      const f = filtered();
      const hit = f.located[0] || f.pending[0];
      if (hit) select({ key: hit.key, pinId: null, itemId: '' }, { focus: true, push: true });
    } else if (ev.key === 'Escape' && (ui.searchInput.value || query)) {
      ev.preventDefault();
      clearTimeout(searchTimer); searchTimer = 0;
      setQuery('');
    }
    return;
  }
  if (ev.key === 'Escape' && selection && !ev.target.closest?.('input, textarea, select, [role="dialog"]')) { ev.preventDefault(); select(null, { focus: false }); }
}

/* ── Modo (escritorio / móvil) y hoja ────────────────────────────────────────────────────────── */
function applyMode() {
  const next = mq?.matches ? 'desktop' : 'mobile';
  const changed = next !== mode;
  mode = next;
  if (!ui) return;
  if (placedMode !== mode) { ui.place(mode); placedMode = mode; }
  sheet.enable(mode === 'mobile');
  if (mode === 'mobile') sheet.set(selection ? (sheet.state === 'compact' ? 'mid' : sheet.state) : 'compact', { notify: true });
  renderDetailNow();
  if (changed) ctl?.reframe({ animate: false });
}

function onSheetChange(state) {
  if (!ui) return;
  ui.stage.dataset.sheet = state;
  ui.setSheetHandle(state !== 'compact');
  if (selection && (state === 'expanded') !== shownAll) renderDetailNow();   // «todos los recuerdos del lugar» solo con la hoja expandida
  applyTourLayout();                                          // expandida → la lista; compacta o intermedia → el recuerdo del recorrido
  if (mode === 'mobile' && tour?.current && !selection && sheetModeNow() === 'tour') { const open = state !== 'compact'; ui.setTourOpen(open); ui.fitTourMessage(); tour.hold(open); }   // hoja intermedia = leyendo el mensaje completo
  if (!muteReframe) ctl?.reframe({ animate: true });        // el punto sigue visible por encima de la hoja
}

/* ── Guardar y restaurar lo que se miraba ────────────────────────────────────────────────────── */
function saveState() {
  saved = {
    view: ctl?.hasMap ? ctl.getView() : (saved?.view || null),
    selection: selection && !selection.transient ? { ...selection } : null,
    query, pendingOpen,
    sheetState: sheet?.state || 'compact',
    tour: tour ? tour.snapshot() : (saved?.tour || null),
    panelScroll: ui?.panel.querySelector('.pl-panel__list')?.scrollTop || 0,
  };
}

function restoreState() {
  if (!saved) return;
  query = saved.query || '';
  pendingOpen = !!saved.pendingOpen;
  if (ui) { ui.searchInput.value = query; ui.searchClear.hidden = !query; }
}

/** Con los datos ya cargados, devuelve la selección guardada (sin mover el mapa: la vista restaurada manda). */
function restoreSelection() {
  if (!saved?.selection || selection || !model) return;
  const sel = saved.selection;
  if (!model.byKey.has(sel.key)) return;
  selection = { ...sel };
  ui.markSelected(sel.key);
  if (mode === 'mobile') { ui.setSheetMode('place'); sheet?.set(saved.sheetState && saved.sheetState !== 'compact' ? saved.sheetState : 'mid', { notify: true }); }
  renderDetailNow();
  applySelectionToMap({ focus: false });
}

/* ── Store ───────────────────────────────────────────────────────────────────────────────────── */
function onStore(st) {
  if (!visible || !ui) return;
  const dataChanged = st.items !== lastItems || st.status !== lastStatus || !!st.session?.authed !== lastAuthed;
  if (!dataChanged) return;                                // filtros del store, álbumes… no cambian este mapa
  const itemsChanged = refreshModel();
  if (itemsChanged && selection && !selection.transient && !model.byKey.has(selection.key)) { selection = null; notice = ''; }
  renderAll();
  if (itemsChanged && selection) ui.markSelected(selection.key);
  restoreSelection();
  processRequest();
}

function observeStage() {
  if (typeof ResizeObserver !== 'function') return;
  stageRo = new ResizeObserver(() => {
    if (stageRaf) return;
    stageRaf = requestAnimationFrame(() => { stageRaf = 0; sheet?.measure(); });
  });
  stageRo.observe(ui.stage);
}

/* ── Vista ───────────────────────────────────────────────────────────────────────────────────── */
export default {
  native: true,
  title: 'Lugares',
  layout: 'wide',

  async mount(root, ctx) {
    await placesStyles();
    router = ctx?.router || router;
    ui = buildView();
    root.replaceChildren(ui.root);
    sheet = createSheet({ stage: ui.stage, sheet: ui.sheet, handle: ui.handle, drag: [ui.bHead, ui.dHead], onChange: onSheetChange });
    hist = createPlaceHistory({ onPop: onHistoryPop });
    ui.root.addEventListener('click', onClick);
    ui.root.addEventListener('keydown', onKeydown);
    ui.searchInput.addEventListener('input', onSearchInput);
    ui.searchInput.addEventListener('focus', () => { pauseTour('search'); if (mode === 'mobile' && !selection) sheet.set('expanded'); });
    // Tocar el asa o la cabecera de la hoja es manipular la hoja: el recorrido se pausa (sus propios botones no cuentan: no son zona de arrastre).
    for (const el of [ui.handle, ui.bHead, ui.dHead]) el.addEventListener('pointerdown', () => { if (visible && mode === 'mobile') pauseTour('sheet'); });
    // Los eventos existentes de «Ver en nuestro mapa»: se registran una vez y viven mientras la vista esté montada.
    const onFocusPlace = (e) => queueRequest('place', e.detail);
    const onSpotlight = (e) => queueRequest('photo', e.detail);
    window.addEventListener('memory-map:focus-place', onFocusPlace);
    window.addEventListener('memory-map:spotlight-photo', onSpotlight);
    windowOff.push(() => window.removeEventListener('memory-map:focus-place', onFocusPlace), () => window.removeEventListener('memory-map:spotlight-photo', onSpotlight));
    store.init().catch(() => {});
    mounted = true;
  },

  show(ctx) {
    if (!mounted || !ui) return;
    router = ctx?.router || router;
    visible = true;
    mq = typeof matchMedia === 'function' ? matchMedia(DESKTOP_QUERY) : null;
    mq?.addEventListener?.('change', applyMode);
    mode = mq?.matches === false ? 'mobile' : 'desktop';
    hist.attach();
    // Una recarga sobre la entrada de un lugar elegido (ver place-history.js) lo vuelve a abrir: «Atrás» sigue llevando al listado.
    if (!saved && !ctx?.params?.place && hist.key) saved = { selection: { key: hist.key, pinId: null, itemId: '', transient: null, exact: false }, sheetState: 'mid' };
    // Recorrido de esta visita: arranca solo únicamente si la persona no llegó pidiendo un lugar ni dejó una selección, una búsqueda o un recorrido en pausa.
    tour = createTour({ ui, getCtl: () => ctl, getModel: () => model, getCaps: () => store.getState().capabilities, on: { layout: applyTourLayout, change: onTourChange } });
    tourModel = null;
    tourBlocked = !!(saved?.selection || saved?.query?.trim() || saved?.tour?.mode === 'paused' || ctx?.params?.place || request);
    tourBlockReason = !tourBlocked ? '' : saved?.selection ? 'selection' : saved?.query?.trim() ? 'search' : (ctx?.params?.place || request) ? 'request' : 'restored';
    ui.setTourState({ mode: 'off' });
    ui.setTourVisible(false);
    const onMapUser = () => pauseTour('map');                    // arrastrar, rueda, teclado o toque sobre el mapa = exploración libre
    for (const type of ['pointerdown', 'wheel', 'keydown', 'touchstart']) {
      ui.mapHost.addEventListener(type, onMapUser, { capture: true, passive: true });
      showOff.push(() => ui.mapHost.removeEventListener(type, onMapUser, { capture: true }));
    }
    applyMode();
    observeStage();
    ui.observePhotos(true);
    restoreState();
    refreshModel();
    if (selection && !selection.transient && !currentPlace()) { selection = null; notice = ''; }   // el lugar ya no existe (datos cambiados mientras estaba oculta)
    unsub = store.subscribe(onStore);
    // Una petición recibida con la vista oculta (p. ej. el visor la lanzó antes de navegar) sigue viva 10 s; pasado ese tiempo se descarta.
    if (request) { if (Date.now() - request.at > FRESH_MS) request = null; else request.live = true; }
    const param = ctx?.params?.place;
    if (param && !saved) queueRequest('place', { place: String(param) });
    renderAll();
    restoreSelection();
    processRequest();
    const scroller = ui.panel.querySelector('.pl-panel__list');
    if (scroller && saved?.panelScroll) scroller.scrollTop = saved.panelScroll;
  },

  hide() {
    if (!visible) return;
    saveState();
    if (selection?.transient) selection = null;                 // un punto transitorio no sobrevive a la salida
    visible = false;
    clearTimeout(searchTimer); searchTimer = 0;
    clearTimeout(noteTimer); noteTimer = 0;
    if (stageRaf) cancelAnimationFrame(stageRaf);
    stageRaf = 0;
    stageRo?.disconnect(); stageRo = null;
    ui?.observePhotos(false);
    hist?.detach();
    unsub?.(); unsub = null;
    mq?.removeEventListener?.('change', applyMode); mq = null;
    tour?.dispose(); tour = null; tourModel = null;
    for (const off of showOff.splice(0)) off();
    ui?.renderTour(null); ui?.setTourVisible(false); ui?.setTourState({ mode: 'off' });
    ctl?.destroy(); ctl = null;
    sheet?.enable(false);
    ui?.setAway(false);
    ui?.setMapPresent(false);
    ui?.setNote(null); noteKind = '';
  },

  unmount() {
    this.hide();
    for (const off of windowOff.splice(0)) off();
    sheet?.destroy(); sheet = null;
    ui?.root.remove(); ui = null;
    mounted = false; placedMode = '';
    model = null; lastItems = null; selection = null; saved = null; request = null;
  },

  /** Estado interno para las pruebas (no lo usa la aplicación). */
  debugState() {
    return {
      visible, mounted, mode, query, busy, notice, pendingOpen,
      selection: selection ? { ...selection, transient: !!selection.transient } : null,
      request: request ? { kind: request.kind, live: request.live } : null,
      saved: saved ? { view: saved.view, key: saved.selection?.key || '', sheetState: saved.sheetState } : null,
      sheet: sheet ? { state: sheet.state, height: sheet.height, heights: sheet.heights } : null,
      cardAll, history: hist?.key || '',
      totals: model?.totals || null,
      pins: model?.pins.length || 0,
      map: ctl ? ctl.debug() : null,
      tour: tour ? { ...tour.debug(), shown: tourShown(), blocked: tourBlocked, open: ui?.tour.dataset.open === 'true' } : null,
    };
  },
};
