// Mapa de «Nuestros lugares»: ciclo de vida de UNA sola instancia de Leaflet (Misión Lugares 2.0).
//
//  · Leaflet se carga bajo demanda (vendor.leaflet(), SRI fijo) y solo cuando hay lugares con ubicación real.
//  · Mismo proveedor, teselas y atribución que el mapa del visor (constantes de viewer-map.js: una sola fuente).
//  · Los marcadores se REUTILIZAN: cada cambio de datos o de zoom compara con lo que ya hay y solo toca lo que cambió.
//  · Los marcadores cercanos se agrupan (cluster.js, puro) y el lugar seleccionado nunca se funde con otros.
//  · Nunca se inventa una coordenada: solo se dibujan los `pins` que recibe (derivados de recuerdos reales).
//  · Recorrido («Recorriendo nuestra historia»): setActive() resalta con un halo el marcador del recuerdo en pantalla y tourTo() lo encuadra con un
//    movimiento suave (panTo si está cerca, flyTo si está lejos) sobre ESTA misma instancia del mapa: nunca se reconstruye ni se precargan teselas.
//  · Sin animaciones permanentes. destroy() libera mapa, observador, temporizadores y referencias (no queda nada activo al salir).
//  · Las peticiones hechas antes de que el mapa exista (setPins, setSelected, focus…) se recuerdan y se aplican al crearlo: nunca se pierden.
import { TILE_URL, TILE_OPTIONS, OSM_COPYRIGHT_URL, LOAD_TIMEOUT_MS, tilesVerdict, leafletOptions } from '../gallery/viewer-map.js';
import { clusterPins } from './cluster.js';
import { pinsSignature, memoriesText, placesText } from './model.js';

export const DEFAULT_FOCUS_ZOOM = 14;      // al elegir un lugar de la lista: como mínimo a nivel de barrio (si ya estás más cerca, se respeta)
export const SPOTLIGHT_ZOOM = 16;          // «Ver en nuestro mapa» desde el visor: a nivel de calle, igual que el mapa del visor
export const FIT_MAX_ZOOM = 16;
export const ALL_SINGLE_ZOOM = 13;         // un único punto en todo el mapa
export const AWAY_PX = 64;                 // a partir de cuántos píxeles del encuadre del lugar se ofrece «Volver al lugar»
export const SETTLE_FALLBACK_MS = 600;     // por si un movimiento no avisa de su fin: se da por asentado pasado este tiempo
export const TOUR_ZOOM = 14;               // nivel de barrio: el recorrido no cambia de escala sin necesidad
export const TOUR_ZOOM_MIN = 13;           // si ya se mira entre estos niveles, el recorrido respeta el zoom actual
export const TOUR_ZOOM_MAX = 15;
export const TOUR_PAN_MIN_S = 0.8;         // duración de un movimiento del recorrido (entre 0,8 y 1,5 s)
export const TOUR_MOVE_MAX_S = 1.5;
const FIT_PAD = 28;

/* ── Marcadores (SVG propio, sin imágenes externas) ─────────────────────────────────────────── */
const HEART_PATH = 'M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z';
const PIN_PATH = 'M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0';
export const PIN_HTML = `<svg class="pl-pin__svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path class="pl-pin__body" d="${PIN_PATH}"/><path class="pl-pin__heart" transform="translate(6.15 4.15) scale(.5)" d="${HEART_PATH}"/></svg>`;
const PIN_SIZE = 38;

const pinClass = (state) => `pl-pin${state === 'selected' ? ' is-selected' : state === 'sibling' ? ' is-sibling' : state === 'active' ? ' is-active' : ''}`;
// El marcador del recuerdo del recorrido lleva un halo suave detrás (estático: sin animaciones infinitas ni brillos exagerados).
const pinIcon = (L, state) => L.divIcon({ className: pinClass(state), html: state === 'active' ? `<span class="pl-pin__halo"></span>${PIN_HTML}` : PIN_HTML, iconSize: [PIN_SIZE, PIN_SIZE], iconAnchor: [PIN_SIZE / 2, PIN_SIZE - 3] });
const clusterIcon = (L, count) => L.divIcon({ className: 'pl-cluster', html: `<span class="pl-cluster__n">${Number(count)}</span>`, iconSize: [46, 46], iconAnchor: [23, 23] });

const stateRank = { selected: 3, active: 3, sibling: 2, plain: 1 };

/**
 * @param {object} o
 * @param {HTMLElement} o.host            contenedor del mapa (se vacía al destruir)
 * @param {() => {top:number,right:number,bottom:number,left:number}} [o.getInsets]  zonas del mapa tapadas por tarjeta, hoja o paneles
 * @param {object} [o.on]                 { pin(pin), cluster(cluster), background(), status(name), away(isAway) }
 * @param {object} [o.deps]               (pruebas) { leaflet: () => Promise<L>, now: () => number }
 */
export function createMapController({ host, getInsets = () => ({ top: 0, right: 0, bottom: 0, left: 0 }), on = {}, deps = {} } = {}) {
  const loadLeaflet = deps.leaflet || (async () => { const vendor = await import('../services/vendor.js'); await vendor.leaflet(); return window.L; });

  let destroyed = false;
  let L = null;
  let map = null;
  let tile = null;
  let layer = null;
  let ro = null;
  let roRaf = 0;
  let loadPromise = null;
  let loadFailed = false;
  let status = 'idle';              // idle | loading | ready | error
  let tilesState = 'idle';          // idle | loading | ok | error
  let tileStats = { ok: 0, err: 0 };
  let loadTimer = 0;
  let settleTimer = 0;
  let coarse = false;

  // Lo que se quiere dibujar (se aplica en cuanto el mapa existe).
  let pins = [];
  let pinsSig = '';
  let selected = null;              // { key, pinId } | null
  let active = null;                // { key, pinId } | null: marcador del recuerdo que enseña el recorrido (halo)
  let transient = null;             // { lat, lng, label } | null: punto real de un recuerdo que aún no está en el modelo
  let transientMarker = null;
  let target = null;                // último encuadre pedido: { kind:'point', lat, lng, zoom, minZoom } | { kind:'bounds', bounds }
  let pendingMove = null;           // movimiento pedido antes de que el mapa existiera: { target, animate }
  let initialView = null;           // { lat, lng, zoom } a restaurar al crear el mapa (volver desde el visor)
  let anchor = null;                // { center, zoom } donde terminó el último movimiento programático
  let awaitingAnchor = false;
  let plannedAnchor = null;         // destino previsto de un movimiento del recorrido: si la persona lo interrumpe, «alejarse» se mide desde ahí
  let lastW = 0;                    // tamaño del contenedor que tenía el mapa la última vez que se ajustó (ver resize)
  let lastH = 0;
  let viewSet = false;              // el mapa ya tiene un primer encuadre
  let moved = false;                // la persona se movió respecto del último encuadre programático (se respeta al cambiar el tamaño)
  let away = false;                 // = moved y hay un lugar seleccionado: se ofrece «Volver al lugar»

  const entries = new Map();        // id → { marker, sig }

  const setStatus = (s) => { if (status === s) return; status = s; try { on.status?.(s); } catch (e) { console.warn('Lugares: oyente de estado:', e?.message || e); } };
  const setTiles = (s) => { if (tilesState === s) return; tilesState = s; try { on.status?.(`tiles-${s}`); } catch (e) { console.warn('Lugares: oyente de estado:', e?.message || e); } };
  const hostSized = () => !!host && host.clientWidth > 0 && host.clientHeight > 0;
  const reduced = () => (typeof deps.reduced === 'function' ? deps.reduced() : (document.documentElement.dataset.motion === 'reduce' || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)));
  const MIN_VISIBLE_PX = 140;       // el área libre (sin tarjeta ni hoja encima) nunca baja de esto: con una hoja expandida fitBounds fallaría
  const insets = () => {
    const i = getInsets() || {};
    const w = host?.clientWidth || 0;
    const h = host?.clientHeight || 0;
    const out = { top: Math.max(0, i.top || 0), right: Math.max(0, i.right || 0), bottom: Math.max(0, i.bottom || 0), left: Math.max(0, i.left || 0) };
    if (h) { const room = Math.max(0, h - MIN_VISIBLE_PX); const sum = out.top + out.bottom; if (sum > room) { const k = room / sum; out.top *= k; out.bottom *= k; } }
    if (w) { const room = Math.max(0, w - MIN_VISIBLE_PX); const sum = out.left + out.right; if (sum > room) { const k = room / sum; out.left *= k; out.right *= k; } }
    return out;
  };

  /* ── Carga de Leaflet (una vez; reintentable) ── */
  function ensureLeaflet() {
    if (L) return Promise.resolve(L);
    if (!loadPromise) {
      loadPromise = Promise.resolve().then(loadLeaflet).then((lib) => {
        const lb = lib || window.L;
        if (!lb || typeof lb.map !== 'function') throw new Error('Leaflet no disponible');
        L = lb;
        return lb;
      }).catch((e) => { loadPromise = null; throw e; });
    }
    return loadPromise;
  }

  async function start() {
    if (destroyed || map) return;
    if (status === 'loading') return;
    loadFailed = false;
    setStatus('loading');
    try { await ensureLeaflet(); } catch (e) {
      if (destroyed) return;
      console.warn('Lugares: no se pudo cargar Leaflet:', e?.message || e);
      loadFailed = true;
      setStatus('error');
      return;
    }
    if (destroyed) return;
    if (!hostSized()) { await whenSized(); if (destroyed) return; }
    createMap();
  }

  /** El contenedor puede estar aún sin tamaño (la vista acaba de mostrarse): se espera a que lo tenga. */
  function whenSized() {
    return new Promise((resolve) => {
      if (hostSized() || typeof ResizeObserver !== 'function') { resolve(); return; }
      const probe = new ResizeObserver(() => { if (hostSized()) { probe.disconnect(); resolve(); } });
      probe.observe(host);
      setTimeout(() => { probe.disconnect(); resolve(); }, 2000);   // sin tamaño tras 2 s: se crea igual (invalidateSize lo corrige luego)
    });
  }

  function createMap() {
    if (destroyed || map) return;
    try { coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches; } catch { coarse = false; }
    map = L.map(host, { ...leafletOptions({ reduced: reduced(), kind: 'full', coarse }), zoomControl: false, attributionControl: false, minZoom: 3, tap: true });
    host.dataset.ready = 'true';
    lastW = host.clientWidth; lastH = host.clientHeight;
    try { map.getPane('tilePane')?.setAttribute('aria-hidden', 'true'); } catch { /* sin panel */ }
    host.setAttribute('role', 'region');
    host.setAttribute('aria-label', 'Mapa de nuestros lugares');

    L.control.attribution({ prefix: false, position: 'bottomleft' })
      .addAttribution(`© <a href="${OSM_COPYRIGHT_URL}" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>`)   // texto fijo y de confianza
      .addTo(map);

    tile = L.tileLayer(TILE_URL, { ...TILE_OPTIONS });
    tile.on('tileload', () => { tileStats.ok += 1; if (tilesState !== 'ok') setTiles('ok'); });
    tile.on('tileerror', () => { tileStats.err += 1; });
    tile.on('load', () => {
      clearTimeout(loadTimer); loadTimer = 0;
      setTiles(tilesVerdict({ ok: tileStats.ok, errors: tileStats.err }) === 'failed' ? 'error' : 'ok');
    });
    tile.addTo(map);
    tileStats = { ok: 0, err: 0 };
    setTiles('loading');
    clearTimeout(loadTimer);
    loadTimer = setTimeout(() => { loadTimer = 0; if (tileStats.ok === 0) setTiles('error'); }, LOAD_TIMEOUT_MS);

    layer = L.layerGroup().addTo(map);
    map.on('zoomend', () => { renderMarkers(); evaluateAway(); });
    map.on('moveend', onMoveEnd);
    map.on('click', () => { try { on.background?.(); } catch (e) { console.warn('Lugares: oyente del mapa:', e?.message || e); } });

    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(() => {
        if (roRaf) return;
        roRaf = requestAnimationFrame(() => { roRaf = 0; resize(); });
      });
      ro.observe(host);
    }

    // Primer encuadre (directo, sin vista provisional: así no se piden teselas que no se van a ver): la vista guardada (volver desde el
    // visor), si no la petición pendiente (evento del visor, ?place=) y, si no hay ninguna, todos nuestros lugares.
    if (initialView) {
      map.setView([initialView.lat, initialView.lng], initialView.zoom, { animate: false });
      viewSet = true;
      anchor = { center: map.getCenter(), zoom: map.getZoom() };
      moved = false;
      initialView = null;
      pendingMove = null;
    } else {
      const first = pendingMove ? pendingMove.target : { kind: 'all' };
      pendingMove = null;
      moveTo(first, { animate: false });
    }
    if (!viewSet) { map.setView([15, -30], 2, { animate: false }); viewSet = true; }   // sin ningún punto que encuadrar: mundo entero (no hay marcadores)
    renderMarkers();
    syncTransient();
    setStatus('ready');
  }

  function resize() {
    if (!map || destroyed || !hostSized()) return;
    // ResizeObserver avisa también al empezar a observar: sin un cambio real de tamaño no se toca la vista (así una vista restaurada se respeta).
    if (host.clientWidth === lastW && host.clientHeight === lastH) return;
    lastW = host.clientWidth; lastH = host.clientHeight;
    // Si la persona no ha movido el mapa, se conserva el encuadre; si lo movió, se respeta lo que estaba mirando (p. ej. la barra del
    // navegador móvil que aparece y desaparece cambia el alto sin que nadie haya tocado el mapa).
    const keep = moved ? { c: map.getCenter(), z: map.getZoom() } : null;
    map.invalidateSize({ animate: false, pan: false });
    if (keep) map.setView(keep.c, keep.z, { animate: false });
    else if (target) moveTo(target, { animate: false });
  }

  /* ── Marcadores ── */
  const selectedState = (pin) => (!selected ? 'plain' : (selected.pinId && pin.id === selected.pinId) ? 'selected' : pin.placeKey === selected.key ? (selected.pinId ? 'sibling' : 'selected') : 'plain');
  const stateOf = (pin) => { const s = selectedState(pin); return s === 'plain' && active && active.pinId === pin.id ? 'active' : s; };
  const labelFor = (pin) => `${pin.name} · ${memoriesText(pin.count)}`;

  function renderMarkers() {
    if (!map || !layer || destroyed) return;
    const zoom = map.getZoom();
    const keep = new Set([selected?.key, active?.key].filter(Boolean));            // el lugar elegido y el del recorrido nunca se funden en un grupo
    const groups = clusterPins(pins, { zoom, keep });
    const seen = new Set();
    for (const g of groups) {
      seen.add(g.id);
      const state = g.single ? stateOf(g.single) : 'plain';
      const sig = g.single ? `p|${state}|${g.count}|${g.lat}|${g.lng}` : `c|${g.count}|${g.pins.length}|${g.lat.toFixed(6)}|${g.lng.toFixed(6)}`;
      const had = entries.get(g.id);
      if (had && had.sig === sig) continue;                                                // sin cambios: el mismo marcador
      const zIndexOffset = g.single ? stateRank[state] * 1000 + Math.min(g.count, 99) : 500;
      if (had) {
        had.marker.setLatLng([g.lat, g.lng]);
        had.marker.setIcon(g.single ? pinIcon(L, state) : clusterIcon(L, g.count));
        had.marker.setZIndexOffset(zIndexOffset);
        had.sig = sig;
        had.group = g;
        continue;
      }
      const title = g.single ? labelFor(g.single) : `${placesText(new Set(g.pins.map((p) => p.placeKey)).size)} · ${memoriesText(g.count)}`;
      const marker = L.marker([g.lat, g.lng], {
        icon: g.single ? pinIcon(L, state) : clusterIcon(L, g.count), title, alt: title, keyboard: true, riseOnHover: false, zIndexOffset,
      });
      const entry = { marker, sig, group: g };
      marker.on('click', () => {
        const grp = entry.group;
        try { if (grp.single) on.pin?.(grp.single); else on.cluster ? on.cluster(grp) : zoomToCluster(grp); } catch (e) { console.warn('Lugares: oyente del marcador:', e?.message || e); }
      });
      marker.addTo(layer);
      entries.set(g.id, entry);
    }
    for (const [id, e] of entries) {
      if (seen.has(id)) continue;
      layer.removeLayer(e.marker);
      e.marker.off();
      entries.delete(id);
    }
  }

  function zoomToCluster(group) {
    if (!map) return;
    const lats = group.pins.map((p) => p.lat);
    const lngs = group.pins.map((p) => p.lng);
    const b = [[Math.min(...lats), Math.min(...lngs)], [Math.max(...lats), Math.max(...lngs)]];
    fitBounds(b, { animate: !reduced(), maxZoom: 19, track: false });   // lo hace la persona: no cambia el encuadre «de referencia»
  }

  function syncTransient() {
    if (!map || !layer) return;
    if (transientMarker) { layer.removeLayer(transientMarker); transientMarker.off(); transientMarker = null; }
    if (!transient) return;
    transientMarker = L.marker([transient.lat, transient.lng], { icon: pinIcon(L, 'selected'), title: transient.label || 'Ubicación del recuerdo', alt: transient.label || 'Ubicación del recuerdo', keyboard: true, zIndexOffset: 4000 });
    transientMarker.addTo(layer);
  }

  /* ── Movimiento ── */
  const pad = () => { const i = insets(); return { tl: [i.left + FIT_PAD, i.top + FIT_PAD], br: [i.right + FIT_PAD, i.bottom + FIT_PAD] }; };

  /** Detiene el movimiento en curso ANTES de empezar otro: su aviso de «terminado» no puede contar como la llegada del nuevo. `_stop` es el
   *  freno interno de Leaflet (versión fija, services/vendor.js); el público `stop()` además redondea el zoom de golpe. */
  const halt = () => { map?._stop?.(); };

  function markAnchorPending(ms = SETTLE_FALLBACK_MS, planned = null) {
    awaitingAnchor = true;
    plannedAnchor = planned;
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => { settleTimer = 0; if (awaitingAnchor) settleAnchor(); }, ms);
    setAway(false);                                    // el mapa lo estamos moviendo nosotros
  }
  function settleAnchor() {
    awaitingAnchor = false;
    clearTimeout(settleTimer); settleTimer = 0;
    const planned = plannedAnchor; plannedAnchor = null;
    if (!map) return;
    anchor = planned || { center: map.getCenter(), zoom: map.getZoom() };
    moved = false;
    if (planned) evaluateAway(); else setAway(false);
  }
  function onMoveEnd() {
    if (!map || destroyed) return;
    if (awaitingAnchor) { settleAnchor(); return; }
    evaluateAway();
  }
  function setAway(v) {
    if (away === v) return;
    away = v;
    try { on.away?.(v); } catch (e) { console.warn('Lugares: oyente de alejamiento:', e?.message || e); }
  }
  /** ¿La persona se alejó del encuadre del lugar? Distancia en píxeles al centro del encuadre o un zoom distinto. */
  function evaluateAway() {
    if (!map || !anchor || awaitingAnchor) { setAway(false); return; }
    const zoom = map.getZoom();
    if (zoom !== anchor.zoom) moved = true;
    else {
      const a = map.project(anchor.center, zoom);
      const c = map.project(map.getCenter(), zoom);
      moved = Math.hypot(a.x - c.x, a.y - c.y) > AWAY_PX;
    }
    setAway(moved && !!target && target.kind !== 'all');
  }

  /** Centro del mapa con el que el punto queda en medio de la zona libre (sin la tarjeta, la hoja ni los controles encima). */
  function centerFor(lat, lng, zoom) {
    const i = insets();
    const dx = (i.left - i.right) / 2;
    const dy = (i.top - i.bottom) / 2;
    return map.unproject(map.project([lat, lng], zoom).subtract([dx, dy]), zoom);
  }

  function focusPointNow(lat, lng, zoom, animate) {
    map.setView(centerFor(lat, lng, zoom), zoom, { animate });
  }

  /**
   * Movimiento del recorrido. Devuelve cuánto va a durar (ms; 0 si no hay movimiento animado: mismo punto, sin animación o sin mapa).
   *  · Mismo punto (otro recuerdo del mismo lugar): el mapa no se mueve.
   *  · Cerca y sin cambiar de zoom: panTo suave. Lejos o con otro zoom: flyTo (arco corto), 0,8–1,5 s en todo caso.
   *  · Sin animación (movimiento reducido): salto directo, sin arco.
   * El zoom se mantiene entre 13 y 15 si ya se mira así: nada de cambios de escala constantes.
   */
  function tourMove(lat, lng, { zoom, animate = true } = {}) {
    if (!map || destroyed || !hostSized() || !Number.isFinite(lat) || !Number.isFinite(lng)) return 0;
    const heading = plannedAnchor?.zoom ?? map.getZoom();   // en pleno arco el zoom del momento es intermedio: se conserva aquel al que se iba
    halt();
    const z0 = map.getZoom();
    const z = Number.isFinite(zoom) ? zoom : (heading >= TOUR_ZOOM_MIN && heading <= TOUR_ZOOM_MAX ? heading : TOUR_ZOOM);
    const center = centerFor(lat, lng, z);
    const size = map.getSize();
    const a = map.project(map.getCenter(), z0);
    const b = map.project(center, z0);
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    target = { kind: 'point', lat, lng, zoom: z, minZoom: DEFAULT_FOCUS_ZOOM };
    initialView = null;
    viewSet = true;
    if (dist < 2 && Math.abs(z - z0) < 0.01) { anchor = { center: map.getCenter(), zoom: z0 }; moved = false; awaitingAnchor = false; plannedAnchor = null; setAway(false); return 0; }
    if (!animate || reduced()) { markAnchorPending(undefined, { center, zoom: z }); map.setView(center, z, { animate: false }); return 0; }
    const reach = Math.max(size.x, size.y, 1);
    const near = Math.abs(z - z0) < 0.01 && dist <= reach * 1.6;
    const secs = Math.min(TOUR_MOVE_MAX_S, Math.max(TOUR_PAN_MIN_S, near ? TOUR_PAN_MIN_S + (dist / reach) * 0.45 : 1.1 + Math.min(0.4, Math.log2(1 + dist / reach) * 0.12)));
    markAnchorPending(Math.round(secs * 1000) + 500, { center, zoom: z });
    if (near) map.panTo(center, { animate: true, duration: secs, easeLinearity: 0.25 });
    else map.flyTo(center, z, { animate: true, duration: secs });
    return Math.round(secs * 1000);
  }

  function fitBounds(bounds, { animate = false, maxZoom = FIT_MAX_ZOOM, track = true } = {}) {
    if (!map) return;
    const p = pad();
    if (track) markAnchorPending();
    map.fitBounds(bounds, { paddingTopLeft: p.tl, paddingBottomRight: p.br, maxZoom, animate });
  }

  /** Encuadre de un lugar: el punto pedido, su único punto o todos sus puntos. null si no tiene ubicación real. */
  function targetFor(place, pinId, zoom) {
    if (!place?.points?.length) return null;
    const pt = pinId ? place.points.find((p) => `${place.key}|${p.key}` === pinId) : null;
    if (pt) return { kind: 'point', lat: pt.lat, lng: pt.lng, zoom, minZoom: DEFAULT_FOCUS_ZOOM };
    if (place.points.length === 1) return { kind: 'point', lat: place.points[0].lat, lng: place.points[0].lng, zoom, minZoom: DEFAULT_FOCUS_ZOOM };
    return { kind: 'bounds', bounds: place.bounds };
  }

  /** Aplica un encuadre. `kind`: 'point' (un punto) · 'bounds' (varios puntos de un lugar) · 'all' (todos los lugares con ubicación). */
  function moveTo(t, { animate = false } = {}) {
    if (!t) return;
    target = t;
    initialView = null;                      // un movimiento explícito (evento del visor, lugar elegido…) manda sobre la vista restaurada
    if (!map) { pendingMove = { target: t, animate }; return; }
    if (!hostSized()) { pendingMove = { target: t, animate }; return; }
    halt();                                  // p. ej. elegir un lugar mientras el recorrido aún se desplazaba
    const anim = animate && !reduced();
    if (t.kind === 'point') {
      const zoom = Number.isFinite(t.zoom) ? t.zoom : Math.max(viewSet ? map.getZoom() : 0, t.minZoom || DEFAULT_FOCUS_ZOOM);
      markAnchorPending();
      focusPointNow(t.lat, t.lng, zoom, anim);
      viewSet = true;
    } else if (t.kind === 'bounds') {
      fitBounds(t.bounds, { animate: anim });
      viewSet = true;
    } else {
      const all = pins;
      if (!all.length) return;
      if (all.length === 1) { markAnchorPending(); focusPointNow(all[0].lat, all[0].lng, ALL_SINGLE_ZOOM, anim); viewSet = true; return; }
      const lats = all.map((p) => p.lat);
      const lngs = all.map((p) => p.lng);
      fitBounds([[Math.min(...lats), Math.min(...lngs)], [Math.max(...lats), Math.max(...lngs)]], { animate: anim });
      viewSet = true;
    }
  }

  /* ── API ── */
  return {
    start,
    /** Reintenta tras un fallo de carga de Leaflet o de teselas. */
    retry() {
      if (destroyed) return;
      if (!map) { loadFailed = false; setStatus('idle'); start(); return; }
      tileStats = { ok: 0, err: 0 };
      setTiles('loading');
      clearTimeout(loadTimer);
      loadTimer = setTimeout(() => { loadTimer = 0; if (tileStats.ok === 0) setTiles('error'); }, LOAD_TIMEOUT_MS);
      try { tile.redraw(); } catch { /* sin redibujar */ }
    },
    /** Marcadores reales. Si no cambiaron (misma huella) no se toca nada. */
    setPins(next, signature = pinsSignature(next)) {
      if (signature === pinsSig && next.length === pins.length) return false;
      pins = next; pinsSig = signature;
      renderMarkers();
      return true;
    },
    /** Lugar y punto seleccionados ({ key, pinId } o null). */
    setSelected(sel) {
      const same = (selected?.key || '') === (sel?.key || '') && (selected?.pinId || '') === (sel?.pinId || '');
      if (same) return;
      selected = sel ? { key: sel.key || '', pinId: sel.pinId || null } : null;
      renderMarkers();
    },
    /** Marcador del recuerdo del recorrido ({ key, pinId } o null): halo suave; no cuenta como selección de la persona. */
    setActive(act) {
      const same = (active?.key || '') === (act?.key || '') && (active?.pinId || '') === (act?.pinId || '');
      if (same) return;
      active = act ? { key: act.key || '', pinId: act.pinId || null } : null;
      renderMarkers();
    },
    /** Encuadra suavemente un punto real en el recorrido; devuelve la duración del movimiento en ms (0 si no se mueve). */
    tourTo(lat, lng, opts) { return tourMove(lat, lng, opts); },
    /** ¿Hay mapa con el tamaño ya medido (para empezar el recorrido)? */
    get ready() { return !!map && status === 'ready' && hostSized(); },
    /** Punto real de un recuerdo que todavía no forma parte del modelo (o null para quitarlo). */
    setTransient(pt) {
      transient = pt && Number.isFinite(pt.lat) && Number.isFinite(pt.lng) ? { lat: pt.lat, lng: pt.lng, label: String(pt.label || '') } : null;
      syncTransient();
    },
    focusPoint(lat, lng, { zoom, minZoom, animate = true } = {}) { moveTo({ kind: 'point', lat, lng, zoom, minZoom }, { animate }); },
    focusBounds(bounds, { animate = true } = {}) { moveTo({ kind: 'bounds', bounds }, { animate }); },
    /** Un lugar: un punto → ese punto; varios → todos sus puntos. */
    focusPlace(place, { pinId = null, zoom, animate = true } = {}) {
      const t = targetFor(place, pinId, zoom);
      if (t) moveTo(t, { animate });
    },
    /** Fija el encuadre «de referencia» del lugar SIN mover el mapa (al volver del visor con la vista restaurada): habilita «Volver al lugar». */
    setTarget(place, { pinId = null, zoom } = {}) {
      const t = targetFor(place, pinId, zoom);
      if (!t) return;
      target = t;
      if (map && viewSet) { anchor = { center: map.getCenter(), zoom: map.getZoom() }; moved = false; setAway(false); }
    },
    fitAll({ animate = true } = {}) { moveTo({ kind: 'all' }, { animate }); },
    /** Vuelve al encuadre del lugar seleccionado (o a todos si no hay selección). */
    returnToSelection({ animate = true } = {}) { if (target) moveTo(target, { animate }); },
    /** Reaplica el encuadre actual (p. ej. cuando la hoja cambia de estado y el punto tiene que seguir visible). Respeta si la persona se alejó. */
    reframe({ animate = false } = {}) {
      if (!map || !target) return;
      if (moved) { try { map.invalidateSize({ animate: false, pan: false }); } catch { /* ya destruido */ } return; }
      moveTo(target, { animate });
    },
    /** Olvida el encuadre del lugar (al deseleccionar): el botón «Volver» desaparece y el mapa se queda donde está. */
    clearTarget() { target = null; setAway(false); },
    zoomIn() { if (map) { map.zoomIn(1, { animate: !reduced() }); } },
    zoomOut() { if (map) { map.zoomOut(1, { animate: !reduced() }); } },
    invalidate() { resize(); },
    /** Vista actual para guardarla antes de ir al visor. */
    getView() {
      if (!map) return initialView ? { ...initialView } : null;
      const c = map.getCenter();
      return { lat: c.lat, lng: c.lng, zoom: map.getZoom() };
    },
    /** Vista a restaurar al crear el mapa. */
    setInitialView(view) { initialView = view && Number.isFinite(view.lat) && Number.isFinite(view.lng) && Number.isFinite(view.zoom) ? { lat: view.lat, lng: view.lng, zoom: view.zoom } : null; },
    get map() { return map; },
    get status() { return status; },
    get tiles() { return tilesState; },
    get away() { return away; },
    get hasMap() { return !!map; },
    get failed() { return loadFailed; },
    debug() {
      return {
        status, tiles: tilesState, hasMap: !!map, markers: entries.size,
        pins: [...entries.values()].filter((e) => e.group.single).length,
        clusters: [...entries.values()].filter((e) => !e.group.single).length,
        zoom: map ? map.getZoom() : null, center: map ? (({ lat, lng }) => ({ lat, lng }))(map.getCenter()) : null,
        selected, active, away, moved, awaiting: awaitingAnchor, target: target?.kind || null, anchor: anchor ? { zoom: anchor.zoom, lat: anchor.center.lat, lng: anchor.center.lng } : null, transient: !!transient,
      };
    },
    destroy() {
      destroyed = true;
      clearTimeout(loadTimer); clearTimeout(settleTimer);
      loadTimer = 0; settleTimer = 0;
      if (roRaf) cancelAnimationFrame(roRaf);
      roRaf = 0;
      try { ro?.disconnect(); } catch { /* ya desconectado */ }
      ro = null;
      for (const e of entries.values()) { try { e.marker.off(); } catch { /* sin eventos */ } }
      entries.clear();
      if (transientMarker) { try { transientMarker.off(); } catch { /* sin eventos */ } transientMarker = null; }
      if (map) { try { map.off(); map.remove(); } catch (e) { console.warn('Lugares: al destruir el mapa:', e?.message || e); } }
      map = null; tile = null; layer = null; viewSet = false;
      if (host) {
        for (const c of [...host.classList]) if (c.startsWith('leaflet-')) host.classList.remove(c);   // Leaflet no limpia las clases del contenedor al destruir
        for (const a of ['data-ready', 'role', 'aria-label', 'tabindex']) host.removeAttribute(a);
        host.replaceChildren();
      }
    },
  };
}
