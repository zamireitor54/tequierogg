// Pruebas de la lógica pura del mapa del visor (app/gallery/viewer-map.js), sin navegador: decisión de estado por recuerdo,
// textos, formato de coordenadas, política de carga/suspensión/liberación, opciones de Leaflet y la entrada propia de historial.
// El comportamiento con DOM, Leaflet, foco, «Atrás» y memoria se prueba en tests/e2e/gallery-viewer-map.mjs.
// Uso:  node --test tests/unit/gallery-viewer-map.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  decideView, viewSignature, placeName, wantsMap, isBurst, tilesVerdict, leafletOptions, a11yText, createHistoryGuard,
  createViewerMap, TEXT, TILE_URL, TILE_OPTIONS, INLINE_ZOOM, NEAR_MARGIN, SETTLE_MS, RELEASE_MS, PIN_HTML,
  movedFromPoint, MOVED_PX, INLINE_MIN_ZOOM, INLINE_MAX_ZOOM, EXPLORE_IDLE_MS,
} from '../../app/gallery/viewer-map.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const withCoords = (extra = {}) => ({ id: 7, place: 'Parque de la 93', map_location: 'Parque de la 93', map_lat: 4.6769, map_lng: -74.0488, ...extra });

/* ── Contrato público ─────────────────────────────────────────────────────────────────────── */
test('API pública: createViewerMap existe y, sin navegador, no se puede construir (el DOM lo pone el visor)', () => {
  assert.equal(typeof createViewerMap, 'function');
});

/* ── Decisión de estado por recuerdo ──────────────────────────────────────────────────────── */
test('sin recuerdo: nada que mostrar', () => {
  assert.deepEqual(decideView(null), { kind: 'none' });
  assert.deepEqual(decideView(undefined), { kind: 'none' });
  assert.deepEqual(decideView('texto'), { kind: 'none' });
});

test('coordenadas válidas en BD → mapa, con lugar, punto y coordenadas formateadas', () => {
  const v = decideView(withCoords(), { getLocation: undefined, canEdit: true });
  assert.equal(v.kind, 'map');
  assert.equal(v.id, '7');
  assert.equal(v.place, 'Parque de la 93');
  assert.deepEqual(v.loc, { label: 'Parque de la 93', lat: 4.6769, lng: -74.0488 });
  assert.equal(v.coords, '4.67690, -74.04880');
  assert.equal(v.canEdit, true);
});

test('coordenadas como texto numérico también son válidas (columnas numeric de Supabase llegan a veces como cadena)', () => {
  const v = decideView(withCoords({ map_lat: '4.7110', map_lng: '-74.0721' }));
  assert.equal(v.kind, 'map');
  assert.equal(v.loc.lat, 4.711);
  assert.equal(v.loc.lng, -74.0721);
});

test('sin coordenadas → tarjeta; con o sin nombre de lugar, y NUNCA se inventa un punto', () => {
  for (const item of [{ id: 1 }, { id: 2, place: 'Mosquera' }, { id: 3, map_location: 'Chía' }, { id: 4, place: 'Funza', map_lat: null, map_lng: null }]) {
    const v = decideView(item);
    assert.equal(v.kind, 'prompt', JSON.stringify(item));
    assert.equal(v.loc, undefined);
  }
  assert.equal(decideView({ id: 2, place: '  Mosquera 🌳 ' }).place, 'Mosquera 🌳');
  assert.equal(decideView({ id: 1 }).place, '');
});

test('coordenadas inválidas → tarjeta (0,0 es «sin dato», fuera de rango, NaN, una sola coordenada)', () => {
  const bad = [[0, 0], [91, 0], [0, 181], [NaN, 1], [1, NaN], ['', ''], [null, 5], [4.7, null], ['abc', 'def'], [Infinity, 1]];
  for (const [lat, lng] of bad) {
    const v = decideView(withCoords({ map_lat: lat, map_lng: lng }), { getLocation: () => ({ label: 'x', lat, lng }) });
    assert.equal(v.kind, 'prompt', `${lat},${lng}`);
  }
});

test('getLocation inyectable: coordenadas guardadas en este navegador y errores de la fuente', () => {
  const local = decideView({ id: 9, place: 'Casa' }, { getLocation: () => ({ label: 'Casa', lat: 4.6, lng: -74.1 }) });
  assert.equal(local.kind, 'map');
  assert.equal(local.place, 'Casa');
  const boom = decideView({ id: 9 }, { getLocation: () => { throw new Error('almacenamiento bloqueado'); } });
  assert.equal(boom.kind, 'prompt');
  assert.equal(decideView({ id: 9 }, { getLocation: () => null }).kind, 'prompt');
});

test('permiso: sin sesión no se puede añadir ni editar (solo se enseña)', () => {
  assert.equal(decideView(withCoords(), { canEdit: false }).canEdit, false);
  assert.equal(decideView({ id: 1 }, { canEdit: false }).canAdd, false);
  assert.equal(decideView({ id: 1 }, { canEdit: true }).canAdd, true);
});

test('nombre del lugar: el de la ubicación efectiva, luego place y luego map_location', () => {
  assert.equal(placeName({ place: 'A', map_location: 'B' }, { label: 'C' }), 'C');
  assert.equal(placeName({ place: 'A', map_location: 'B' }, { label: '' }), 'A');
  assert.equal(placeName({ place: '', map_location: 'B' }, null), 'B');
  assert.equal(placeName({}, null), '');
  assert.equal(placeName(null, null), '');
});

test('decideView jamás geocodifica: ninguna petición de red, ni siquiera con un lugar escrito', () => {
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = () => { calls++; return Promise.reject(new Error('sin red en pruebas')); };
  try {
    decideView({ id: 1, place: 'Parque Simón Bolívar, Bogotá' });
    decideView(withCoords());
    decideView({ id: 3, map_location: 'Unicentro' }, { canEdit: true });
  } finally { globalThis.fetch = real; }
  assert.equal(calls, 0);
});

test('la huella cambia con el recuerdo, el punto, el lugar y el permiso, y no con el resto', () => {
  const a = decideView(withCoords(), { canEdit: true });
  assert.equal(viewSignature(a), viewSignature(decideView(withCoords({ caption: 'otro mensaje', date: '2026-01-01' }), { canEdit: true })));
  assert.notEqual(viewSignature(a), viewSignature(decideView(withCoords({ id: 8 }), { canEdit: true })));
  assert.notEqual(viewSignature(a), viewSignature(decideView(withCoords({ map_lat: 4.68 }), { canEdit: true })));
  assert.notEqual(viewSignature(a), viewSignature(decideView(withCoords({ place: 'Otro', map_location: 'Otro' }), { canEdit: true })));
  assert.notEqual(viewSignature(a), viewSignature(decideView(withCoords(), { canEdit: false })));
  assert.equal(viewSignature({ kind: 'none' }), 'none');
  assert.equal(viewSignature(null), 'none');
  assert.notEqual(viewSignature(decideView({ id: 1 }, { canEdit: true })), viewSignature(decideView({ id: 1 }, { canEdit: false })));
});

/* ── Textos ───────────────────────────────────────────────────────────────────────────────── */
test('textos del encargo, exactos', () => {
  assert.equal(TEXT.title, 'Aquí estuvimos juntos');
  assert.equal(TEXT.expand, 'Ampliar mapa');
  assert.equal(TEXT.viewMap, 'Ver en nuestro mapa');
  assert.equal(TEXT.editLocation, 'Editar ubicación');
  assert.equal(TEXT.promptTitle, '¿Dónde fue este momento?');
  assert.equal(TEXT.promptText, 'Guardemos también el lugar de este recuerdo');
  assert.equal(TEXT.addLocation, 'Añadir ubicación');
  assert.equal(TEXT.failed, 'No pudimos cargar el mapa. La foto y su historia siguen aquí.');
  assert.equal(TEXT.retry, 'Reintentar');
  assert.equal(TEXT.back, 'Volver al recuerdo');
  assert.match(TEXT.attribution, /OpenStreetMap/);
});

test('alternativo para lector de pantalla: lugar y coordenadas formateadas (5 decimales)', () => {
  const a = a11yText(decideView(withCoords()));
  assert.equal(a.regionLabel, 'Mapa de la ubicación del recuerdo');
  assert.equal(a.srText, 'Ubicación del recuerdo: Parque de la 93. Coordenadas: 4.67690, -74.04880.');
  assert.equal(a11yText(decideView(withCoords({ place: null, map_location: null }), { getLocation: () => ({ label: '', lat: 4.5, lng: -74.5 }) })).srText, 'Ubicación del recuerdo. Coordenadas: 4.50000, -74.50000.');
  assert.equal(a11yText(decideView({ id: 1 })).srText, '');
  assert.equal(a11yText(null).srText, '');
});

/* ── Política de carga, suspensión y liberación ───────────────────────────────────────────── */
test('el mapa pequeño solo trabaja con coordenadas, a la vista, sin suspensión, sin mapa ampliado y sin destruir', () => {
  const map = decideView(withCoords());
  const ok = { view: map, near: true, suspended: false, fullOpen: false, destroyed: false };
  assert.equal(wantsMap(ok), true);
  assert.equal(wantsMap({ ...ok, near: false }), false, 'fuera de pantalla: ni Leaflet ni teselas');
  assert.equal(wantsMap({ ...ok, suspended: true }), false, 'contemplación / Revive / visor oculto');
  assert.equal(wantsMap({ ...ok, fullOpen: true }), false, 'el mapa ampliado está encima');
  assert.equal(wantsMap({ ...ok, destroyed: true }), false);
  assert.equal(wantsMap({ ...ok, view: decideView({ id: 1 }) }), false, 'sin coordenadas no hay mapa');
  assert.equal(wantsMap({ ...ok, view: { kind: 'none' } }), false);
  assert.equal(wantsMap({}), false);
  assert.equal(wantsMap(), false);
});

test('ráfaga de cambios: menos de 180 ms desde el anterior espera; el primero y los espaciados no', () => {
  assert.equal(SETTLE_MS, 180);
  assert.equal(isBurst(1000, null), false);
  assert.equal(isBurst(1000, undefined), false);
  assert.equal(isBurst(1000, 900), true);
  assert.equal(isBurst(1000, 821), true);
  assert.equal(isBurst(1000, 820), false);
  assert.equal(isBurst(1000, 100), false);
});

test('veredicto de teselas: solo falla si hubo errores y ninguna tesela llegó', () => {
  assert.equal(tilesVerdict({ ok: 0, errors: 4 }), 'failed');
  assert.equal(tilesVerdict({ ok: 1, errors: 3 }), 'ready', 'una tesela a medias no es un fallo');
  assert.equal(tilesVerdict({ ok: 6, errors: 0 }), 'ready');
  assert.equal(tilesVerdict({ ok: 0, errors: 0 }), 'ready', 'todo en caché');
  assert.equal(tilesVerdict(), 'ready');
});

test('constantes de la política: 200 px de margen, zoom inicial 15–16, liberación en segundos', () => {
  assert.equal(NEAR_MARGIN, '200px');
  assert.ok(INLINE_ZOOM >= 15 && INLINE_ZOOM <= 16);
  assert.ok(RELEASE_MS >= 5000 && RELEASE_MS <= 60000);
});

/* ── Leaflet ──────────────────────────────────────────────────────────────────────────────── */
test('teselas: una sola definición compartida con el selector y Lugares, sin biblioteca nueva', () => {
  assert.equal(TILE_URL, 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png');
  assert.equal(TILE_OPTIONS.maxZoom, 19);
  const picker = fs.readFileSync(path.join(REPO, 'app', 'gallery', 'map-picker.js'), 'utf8');
  assert.ok(picker.includes("from '../utils/map-tiles.js'") && !picker.includes('tile.openstreetmap'), 'map-picker.js usa la definición compartida');
  const source = fs.readFileSync(path.join(REPO, 'app', 'gallery', 'viewer-map.js'), 'utf8');
  assert.ok(source.includes("import('../services/vendor.js')"), 'Leaflet se pide con vendor.leaflet() (carga perezosa)');
  assert.ok(!/<script|unpkg|jsdelivr|cdn\./i.test(source), 'no añade ninguna biblioteca ni URL de CDN propia');
});

test('mapa pequeño con ratón: se arrastra y hace zoom con doble clic, pero la rueda NO secuestra el desplazamiento del panel ni hay teclado propio', () => {
  const o = leafletOptions({ reduced: false, kind: 'inline', coarse: false });
  assert.equal(o.dragging, true);
  assert.equal(o.doubleClickZoom, true);
  assert.equal(o.touchZoom, false);
  for (const k of ['scrollWheelZoom', 'boxZoom', 'keyboard']) assert.equal(o[k], false, k);
  assert.equal(o.zoomControl, false, 'los +/− se añaden aparte (L.control.zoom) con nombre accesible');
  assert.equal(o.attributionControl, false, 'la atribución es un enlace propio, visible y fuera del mapa');
  assert.equal(o.trackResize, false, 'sin listener de window.resize: lo cubre un ResizeObserver que se libera');
  assert.ok(o.minZoom === INLINE_MIN_ZOOM && o.maxZoom === INLINE_MAX_ZOOM && INLINE_ZOOM > o.minZoom && INLINE_ZOOM < o.maxZoom, 'el zoom inicial queda entre los límites');
});

test('mapa pequeño táctil: un dedo NO arrastra (sigue desplazando el panel), dos dedos sí (pan + pellizco); el arrastre con un dedo es solo del modo exploración', () => {
  const o = leafletOptions({ reduced: false, kind: 'inline', coarse: true });
  assert.equal(o.dragging, false, 'en reposo un dedo desplaza el panel');
  assert.equal(o.touchZoom, true, 'dos dedos: pellizco y desplazamiento del mapa');
  assert.equal(o.doubleClickZoom, false);
  for (const k of ['scrollWheelZoom', 'boxZoom', 'keyboard']) assert.equal(o[k], false, k);
  assert.ok(EXPLORE_IDLE_MS >= 5000 && EXPLORE_IDLE_MS <= 20000, 'el modo exploración se apaga solo en unos segundos');
});

test('«Volver al punto del recuerdo»: solo cuando el mapa se movió más de unos píxeles o el zoom no es el inicial', () => {
  assert.equal(movedFromPoint({ zoom: INLINE_ZOOM, offsetPx: 0 }), false);
  assert.equal(movedFromPoint({ zoom: INLINE_ZOOM, offsetPx: MOVED_PX }), false, 'un temblor de unos píxeles no cuenta');
  assert.equal(movedFromPoint({ zoom: INLINE_ZOOM, offsetPx: MOVED_PX + 1 }), true);
  assert.equal(movedFromPoint({ zoom: INLINE_ZOOM + 1, offsetPx: 0 }), true);
  assert.equal(movedFromPoint({ zoom: INLINE_ZOOM - 2, offsetPx: 0 }), true);
});

test('mapa ampliado: interactivo (arrastrar, zoom, teclado) con límites de zoom razonables', () => {
  const o = leafletOptions({ reduced: false, kind: 'full' });
  for (const k of ['dragging', 'touchZoom', 'scrollWheelZoom', 'keyboard']) assert.equal(o[k], true, k);
  assert.ok(o.minZoom >= 2 && o.maxZoom === 19);
});

test('movimiento reducido: sin animaciones de zoom, de fundido ni de inercia (en ambos mapas)', () => {
  for (const kind of ['inline', 'full']) {
    const r = leafletOptions({ reduced: true, kind });
    assert.equal(r.zoomAnimation, false);
    assert.equal(r.fadeAnimation, false);
    assert.equal(r.markerZoomAnimation, false);
    assert.equal(r.inertia, false);
    const n = leafletOptions({ reduced: false, kind });
    assert.equal(n.zoomAnimation, true);
    assert.equal(n.fadeAnimation, true);
  }
});

test('marcador: SVG propio morado con corazón blanco, sin imágenes externas', () => {
  assert.match(PIN_HTML, /^<svg /);
  assert.match(PIN_HTML, /gm-pin__body/);
  assert.match(PIN_HTML, /gm-pin__heart/);
  assert.ok(!/<img|https?:\/\//i.test(PIN_HTML.replace('xmlns', '')), 'sin imágenes ni URL');
  const css = fs.readFileSync(path.join(REPO, 'app', 'design-system', 'gallery', 'viewer-map.css'), 'utf8');
  assert.match(css, /\.gm-pin__body\s*\{[^}]*var\(--zg-purple\)/);
  assert.match(css, /\.gm-pin__heart\s*\{[^}]*var\(--zg-white\)/);
});

/* ── Entrada propia del historial («Atrás» cierra solo el mapa ampliado) ───────────────────── */
function fakeWin(initialState = { zgViewer: true }) {
  const handlers = new Set();
  const entries = [{ state: initialState }];
  let cursor = 0;
  const pending = [];
  const win = {
    history: {
      get state() { return entries[cursor].state; },
      get length() { return entries.length; },
      pushState(state) { entries.splice(cursor + 1); entries.push({ state }); cursor++; },
      back() { if (cursor > 0) { cursor--; pending.push(() => handlers.forEach((fn) => fn({ state: entries[cursor].state }))); } },
    },
    addEventListener(type, fn) { if (type === 'popstate') handlers.add(fn); },
    removeEventListener(type, fn) { if (type === 'popstate') handlers.delete(fn); },
  };
  return { win, handlers, entries, get cursor() { return cursor; }, flush() { while (pending.length) pending.shift()(); }, userBack() { win.history.back(); } };
}

test('historial: abrir empuja UNA entrada con estado propio, conserva el del visor y escucha popstate solo mientras está abierto', () => {
  const f = fakeWin({ zgViewer: true });
  const g = createHistoryGuard(f.win);
  assert.equal(f.handlers.size, 0);
  assert.equal(g.open(() => {}), true);
  assert.equal(f.entries.length, 2);
  assert.deepEqual(f.win.history.state, { zgViewer: true, zgViewerMap: true });
  assert.equal(f.handlers.size, 1);
  assert.equal(g.active, true);
  assert.equal(g.open(() => {}), false, 'no se empuja una segunda entrada');
  assert.equal(f.entries.length, 2);
});

test('historial: «Atrás» consume la entrada, avisa una sola vez y deja de escuchar', () => {
  const f = fakeWin();
  const g = createHistoryGuard(f.win);
  let backs = 0;
  g.open(() => { backs++; });
  f.userBack();
  f.flush();
  assert.equal(backs, 1);
  assert.equal(g.active, false);
  assert.equal(f.handlers.size, 0, 'sin listeners después de cerrar');
  assert.equal(f.cursor, 0);
  f.userBack(); f.flush();
  assert.equal(backs, 1, 'un segundo «Atrás» ya no es cosa del mapa');
});

test('historial: cierre por interfaz retira nuestra entrada, espera su popstate y no avisa como si fuera «Atrás»', async () => {
  const f = fakeWin();
  const g = createHistoryGuard(f.win);
  let backs = 0;
  g.open(() => { backs++; });
  const p = g.release();
  assert.equal(g.active, false);
  f.flush();
  assert.equal(await p, true);
  assert.equal(backs, 0);
  assert.equal(f.cursor, 0);
  assert.equal(f.handlers.size, 0);
});

test('historial: si el popstate nunca llega, release() resuelve por tiempo y no deja listeners', async () => {
  const f = fakeWin();
  const g = createHistoryGuard(f.win, 'zgViewerMap', 20);
  g.open(() => {});
  assert.equal(await g.release(), true); // nadie ejecuta flush(): gana el temporizador
  assert.equal(f.handlers.size, 0);
});

test('historial: release() sin entrada abierta es inofensivo y repetirlo también', async () => {
  const f = fakeWin();
  const g = createHistoryGuard(f.win);
  assert.equal(await g.release(), false);
  g.open(() => {});
  const p1 = g.release();
  const p2 = g.release();
  f.flush();
  assert.equal(await p1, true);
  assert.equal(await p2, false);
  assert.equal(f.entries.length, 2); // la pila no se acorta: back() solo mueve el cursor
  assert.equal(f.cursor, 0);
});

test('historial: pushState que falla (sin historial) no deja nada a medias', () => {
  const f = fakeWin();
  f.win.history.pushState = () => { throw new Error('SecurityError'); };
  const g = createHistoryGuard(f.win);
  assert.equal(g.open(() => {}), false);
  assert.equal(g.active, false);
  assert.equal(f.handlers.size, 0);
});

/* ── Archivos del paquete ─────────────────────────────────────────────────────────────────── */
test('viewer-map.css está en el paquete gallery.css, después de viewer.css y antes de form.css', () => {
  const build = fs.readFileSync(path.join(REPO, 'tools', 'build-css.mjs'), 'utf8');
  const list = /gallery\.css', sources: \[([^\]]+)\]/.exec(build)?.[1] || '';
  const files = [...list.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(files.indexOf('gallery/viewer-map.css') > files.indexOf('gallery/viewer.css'));
  assert.ok(files.indexOf('gallery/viewer-map.css') < files.indexOf('gallery/form.css'));
  const css = fs.readFileSync(path.join(REPO, 'app', 'design-system', 'gallery.css'), 'utf8');
  assert.ok(css.includes('.gw__loc-frame'), 'gallery.css generado incluye el mapa del visor');
  assert.ok(!/!important/.test(fs.readFileSync(path.join(REPO, 'app', 'design-system', 'gallery', 'viewer-map.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')), 'sin !important');
});

test('diseño del bloque: una fila 55/45 con 8 px, etiqueta corta por container query, lienzo aislado y alturas táctiles', () => {
  const css = fs.readFileSync(path.join(REPO, 'app', 'design-system', 'gallery', 'viewer-map.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /grid-template-columns:\s*minmax\(max-content,\s*55fr\)\s*minmax\(0,\s*45fr\)/, 'fila de acciones 55/45 (el primero nunca baja de lo que mide su texto)');
  assert.match(css, /@container gwloc \(max-width: 334px\)/, 'etiqueta corta solo por debajo de lo que mide el texto completo');
  assert.match(css, /@container gwloc \(max-width: 360px\)/, '«Editar ubicación» pierde el icono antes de acortar «Ver en nuestro mapa»');
  assert.match(css, /\.gw__loc-actions\s*\{[^}]*gap:\s*8px/, 'separación de 8 px entre botones');
  assert.match(css, /container:\s*gwloc\s*\/\s*inline-size/, 'el ancho del bloque (no el de la ventana) decide la etiqueta corta');
  assert.match(css, /@container gwloc \(max-width: \d+px\)/);
  assert.match(css, /\.gw__loc-canvas\s*\{[^}]*z-index:\s*0/, 'los paneles de Leaflet (z-index 400) quedan aislados y no tapan ampliar ni la atribución');
  assert.match(css, /\.gm__canvas\s*\{[^}]*z-index:\s*0/);
  assert.match(css, /@media \(pointer: coarse\)\s*\{\s*\.gw__loc-act,\s*\.gw__loc-add\s*\{\s*min-height:\s*44px/, '44 px con puntero grueso (40 px con ratón)');
  assert.equal(TEXT.viewMapShort, 'Ver mapa');
  assert.equal(TEXT.viewMap, 'Ver en nuestro mapa');
});

test('bloque compacto: mapa de 170 px, «Ver recuerdos de este lugar» NO está en el componente (lo pone la Vista) y el borde es el del sistema', () => {
  const src = fs.readFileSync(path.join(REPO, 'app', 'gallery', 'viewer-map.js'), 'utf8');
  const css = fs.readFileSync(path.join(REPO, 'app', 'design-system', 'gallery', 'viewer-map.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.gw__loc-frame\s*\{[^}]*height:\s*170px/, 'mapa de 170 px');
  assert.doesNotMatch(css, /max-height:\s*520px\)\s*\{\s*\.gw__loc-frame/, 'sin segunda altura del mapa pequeño en pantallas bajas: 170 px siempre');
  assert.ok(!('viewPlace' in TEXT), 'sin texto «Ver recuerdos de este lugar» en el componente');
  assert.doesNotMatch(src, /call\(\s*'viewPlace'/, 'el componente nunca llama a actions.viewPlace');
  assert.doesNotMatch(css, /gw__loc-link|gw__loc-placebox/, 'sin enlace de lugar ni su contenedor');
  assert.match(css, /\.gw__loc-actions\s*\{[^}]*margin-top:\s*12px/, 'fila de botones a 12 px del lugar o del mapa');
  // Un solo botón «Editar ubicación» blanco con el borde del sistema (--zg-border #EDE6F1) y «Ver en nuestro mapa» morado (zg-btn--primary).
  assert.match(src, /zg-btn zg-btn--primary gw__loc-act gw__loc-act--map/);
  assert.match(src, /zg-btn zg-btn--secondary gw__loc-act gw__loc-act--edit/);
});

test('historial: si otra navegación se interpuso, release() NO hace history.back() (no retira una entrada ajena)', async () => {
  const f = fakeWin({ zgViewer: true });
  const g = createHistoryGuard(f.win);
  g.open(() => {});
  f.win.history.pushState({ otraPantalla: true }, ''); // la aplicación navegó a otra ruta con el mapa abierto
  const before = f.cursor;
  const r = await g.release();
  assert.equal(r, false);
  assert.equal(f.cursor, before, 'el historial no se tocó');
  assert.equal(g.active, false);
  assert.equal(f.handlers.size, 0, 'sin listeners de más');
});
