// Selector de ubicación en el mapa («Añadir ubicación» / «Editar ubicación»). Lo abren el formulario del recuerdo y el visor.
// Es una EDICIÓN: no guarda nada por sí mismo; devuelve { label, lat, lng } o null (cancelar conserva todo como estaba).
//
//  · Leaflet y su hoja de estilos se piden al abrir y el mapa se crea solo con el diálogo abierto; al cerrar se libera todo
//    (map.remove(), observadores, temporizadores, peticiones en curso, historial). Antes de abrir no hay ni una tesela.
//  · Sin punto inicial NO hay marcador ni coordenadas: el mapa se centra en el lugar por defecto de ZAMGE y «Usar esta ubicación»
//    queda desactivado hasta elegir un punto. Con un punto guardado arranca centrado en él, con su marcador.
//  · El nombre del lugar solo se pide al servicio (geocodificación inversa) tras una elección explícita sobre el mapa
//    (tocar, arrastrar el marcador o «Marcar el centro»), con espera corta y un tope por apertura; el servicio ya limita el ritmo.
//  · Apilado sobre otro diálogo (el visor): Esc, el gesto «atrás» del teléfono y el botón Atrás del navegador cierran SOLO el
//    selector, y el foco vuelve a quien lo abrió. Sin red, la búsqueda y los lugares ya usados siguen disponibles.
import { h } from '../utils/dom.js';
import { PATHS } from '../components/icons.js';
import { leaflet } from '../services/vendor.js';
import { TILE_URL, OSM_ATTRIBUTION } from '../utils/map-tiles.js';
import { galleryStyles } from './styles.js';
import { createDialog, actionButton, setButtonLabel, icon, nextId } from './form-dialog.js';
import {
  DEFAULT_CENTER, DEFAULT_ZOOM, POINT_ZOOM, PLACE_ZOOM, SEARCH_VIEW_ZOOM, MAX_RESULTS,
  cleanSearchText, normalizeResult, normalizePlaces, filterPlaces, placeShortcuts, startState, headerCopy, selectionCopy,
  resultsAnnouncement, createBudget, coordsText, round6,
} from './picker-core.js';

const SEARCH_DELAY = 350;       // espera tras dejar de escribir
const SEARCH_TIMEOUT = 10000;   // una búsqueda que no responde se da por fallida (con mensaje amable)
const REVERSE_DELAY = 250;      // espera tras elegir un punto antes de pedir su nombre (ráfagas de toques = una sola petición)
const REVERSE_WAIT = 2500;      // al confirmar, cuánto se espera el nombre antes de usar las coordenadas
const MAP_SLOW_MS = 9000;       // el mapa tarda más de lo normal
const TILES_SLOW_MS = 4000;     // aún no llegó ninguna tesela

// Marcador morado de ZAMGE: gota con un corazón blanco (los iconos salen de components/icons.js).
const PIN_PATH = PATHS.mapPin.replace(/<circle[^>]*\/>/, '');
const PIN_HEART = PATHS.heart.replace('<path ', '<path class="gf-pin__heart" transform="translate(7.44 5.04) scale(0.38)" ');
const PIN_HTML = `<svg class="gf-pin__svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${PIN_PATH}${PIN_HEART}</svg>`;

let active = null;

/** ¿Hay un selector abierto? */
export function isPickerOpen() { return !!active; }

/**
 * @param {{ initial?: {label?: string, lat?: number, lng?: number}|null, initialPlace?: string, deps?: object }} [opts]
 *   deps (solo pruebas): { search, reverse, leaflet, places }  ·  places: lugares ya usados [{label,count,location}] o función que los devuelve
 * @returns {Promise<{label: string, lat: number, lng: number}|null>}
 */
export function pickLocation(opts = {}) {
  if (active) return active;
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null; // antes de cualquier espera
  active = run(opts, opener)
    .catch((e) => { console.warn('No se pudo abrir el selector de ubicación:', e?.message || e); return null; })
    .finally(() => { active = null; });
  return active;
}

async function run({ initial = null, initialPlace = '', deps = null } = {}, opener = null) {
  // Leaflet empieza a bajar ya, en paralelo con los estilos del diálogo (el mapa en sí se crea con el diálogo abierto).
  const loadLeaflet = deps?.leaflet || (() => leaflet());
  const startLeaflet = () => { const p = Promise.resolve().then(loadLeaflet); p.catch(() => {}); return p; };
  let leafletReady = startLeaflet();

  let search = deps?.search || null;
  let reverse = deps?.reverse || null;
  const svcReady = (!search && !reverse) ? import('./location-service.js').catch(() => null) : null;
  const [svc] = await Promise.all([svcReady, galleryStyles().catch(() => {})]);
  if (svc) { search = svc.search || null; reverse = svc.reverse || null; }

  return new Promise((resolve) => {
    const start = startState({ initial, initialPlace });
    let cur = start.point ? { ...start.point, labelPending: false } : null;
    const isEdit = start.isEdit;
    const startQuery = start.query;
    const copy = headerCopy(isEdit);

    let map = null;
    let marker = null;
    let tiles = null;
    let ro = null;
    let closed = false;
    let done = false;
    let confirming = false;
    let places = [];
    let results = [];       // resultados del buscador (remotos)
    let localHits = [];     // lugares ya usados que coinciden
    let flat = [];          // opciones visibles de la lista, en orden
    let activeIdx = -1;
    let searchState = 'idle'; // idle | loading | done | error
    let searchQ = '';
    let searchToken = 0;
    let searchAbort = null;
    let revToken = 0;
    let revAbort = null;
    let pendingRev = Promise.resolve();
    let wantView = null;    // vista a aplicar cuando el mapa termine de cargar (búsqueda inicial)
    let tilesOk = 0;
    let tilesBad = 0;
    let histPushed = false;
    const histToken = `zgpick-${Date.now().toString(36)}`;
    const budget = createBudget();
    const timers = new Set();
    const later = (fn, ms) => { const id = setTimeout(() => { timers.delete(id); fn(); }, ms); timers.add(id); return id; };
    const cancelTimer = (id) => { if (id) { clearTimeout(id); timers.delete(id); } };
    let debounce = 0;
    let revTimer = 0;
    let rafSize = 0;
    let pendingGo = null;

    const titleId = nextId('gf-map-title');
    const subId = nextId('gf-map-sub');
    const inputId = nextId('gf-map-q');
    const listId = nextId('gf-map-list');
    const keysId = nextId('gf-map-keys');

    const dlg = createDialog({
      cls: `gf-dialog--map${isEdit ? ' is-edit' : ''}`,
      labelledBy: titleId,
      describedBy: subId,
      onRequestClose: () => { if (!list.hidden) { hideResults(); input.focus({ preventScroll: true }); } else settle(null); },
      onViewport: () => {
        const vvh = parseInt(dlg.dialog.style.getPropertyValue('--gf-vvh'), 10);
        const narrow = typeof matchMedia === 'function' && matchMedia('(max-width: 767.98px)').matches;
        dlg.dialog.classList.toggle('is-short', narrow && Number.isFinite(vvh) && vvh < 520); // teclado abierto: solo lo imprescindible
        dlg.dialog.classList.toggle('is-tight', Number.isFinite(vvh) && vvh < 320);
        queueSize();
      },
      onClosed: () => { settle(null); restoreFocus(); },
    });

    /* ── Cierre: libera TODO (mapa, observadores, temporizadores, peticiones, historial) ── */
    function settle(value) {
      if (done) return;
      done = true;
      closed = true;
      timers.forEach((id) => clearTimeout(id));
      timers.clear();
      searchToken++; revToken++;
      searchAbort?.abort();
      revAbort?.abort();
      if (rafSize) cancelAnimationFrame(rafSize);
      ro?.disconnect();
      try { tiles?.off(); marker?.off(); map?.off(); map?.remove(); } catch { /* el mapa ya estaba liberado */ }
      map = null; marker = null; tiles = null; ro = null;
      window.removeEventListener('popstate', onPop);
      if (histPushed) {
        histPushed = false;
        try { if (history.state?.zgPicker === histToken) history.back(); } catch { /* sin historial */ }
      }
      resolve(value);
      dlg.close(); // el cierre dispara onClosed → restoreFocus (después de que el diálogo base devuelva el foco)
    }

    // El foco vuelve a quien abrió el selector; si ese elemento ya no existe (p. ej. el visor repintó su panel), al diálogo que quede debajo.
    function restoreFocus() {
      try {
        if (opener && opener !== document.body && opener.isConnected) { opener.focus({ preventScroll: true }); return; }
        const open = [...document.querySelectorAll('dialog[open]')];
        open[open.length - 1]?.focus({ preventScroll: true });
      } catch { /* sin foco posible */ }
    }

    // Atrás del navegador (escritorio / iOS): cierra solo el selector. Abrir añade una entrada de historial con la MISMA dirección,
    // así que ni el router ni la Vista (que comparan la ruta) notan nada; al cerrar de otra forma esa entrada se consume.
    function onPop() {
      if (!histPushed) return;
      histPushed = false; // el navegador ya la quitó
      settle(null);
    }

    /* ── Cabecera compacta ── */
    const closeBtn = h('button', { type: 'button', class: 'gf-close gf-map__close', 'aria-label': 'Cerrar sin guardar', onClick: () => settle(null) });
    closeBtn.append(icon('x'));
    const head = h('header', { class: 'gf-head gf-head--map' },
      closeBtn,
      h('span', { class: 'gf-head__badge', 'aria-hidden': 'true' }, icon(isEdit ? 'pencil' : 'mapPin')),
      h('div', { class: 'gf-head__text' },
        h('h2', { class: 'gf-title', id: titleId }, copy.title),
        h('p', { class: 'gf-subtitle', id: subId }, copy.subtitle)));

    /* ── Búsqueda (combobox accesible) ── */
    const input = h('input', {
      id: inputId, type: 'text', class: 'gf-input gf-input--search', role: 'combobox', autocomplete: 'off', autocapitalize: 'none', enterkeyhint: 'search',
      inputmode: 'search', 'aria-autocomplete': 'list', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-controls': listId,
      'aria-label': 'Buscar un lugar', placeholder: isEdit ? 'Busca otro lugar…' : 'Busca un lugar…', value: startQuery, spellcheck: 'false',
    });
    const clearBtn = h('button', { type: 'button', class: 'gf-input__action gf-input__action--icon', 'aria-label': 'Borrar búsqueda', hidden: !startQuery });
    clearBtn.append(icon('x'));
    const list = h('ul', { class: 'gf-suggest gf-suggest--map', id: listId, role: 'listbox', 'aria-label': 'Resultados de la búsqueda', hidden: true });
    const searchRow = h('div', { class: 'gf-map-search' },
      h('div', { class: 'gf-input-wrap gf-input-wrap--search' }, icon('search', 'gf-input__lead'), input, clearBtn),
      list);
    const shortcuts = h('div', { class: 'gf-places', role: 'group', 'aria-label': 'Lugares que ya usamos', hidden: true });
    const live = h('p', { class: 'zg-sr-only', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
    const say = (text) => { live.textContent = ''; requestAnimationFrame(() => { if (!closed) live.textContent = text; }); };

    /* ── Mapa ── */
    const canvas = h('div', { class: 'gf-map__canvas', role: 'group', 'aria-roledescription': 'mapa', 'aria-label': 'Mapa para marcar la ubicación', 'aria-describedby': keysId });
    const keysHelp = h('p', { class: 'zg-sr-only', id: keysId }, 'Con el mapa enfocado: flechas para moverlo, más y menos para acercar, Enter para marcar el centro. También puedes buscar un lugar.');
    const hint = h('p', { class: 'gf-map__hint', 'aria-hidden': 'true', hidden: !!cur }, icon('mapPin'), h('span', null, 'Toca el mapa para marcar el lugar'));
    const mapMsg = h('p', { class: 'gf-map__msg', role: 'status' }, 'Cargando el mapa…');
    const mapRetry = actionButton({ label: 'Intentar de nuevo', iconName: 'rotateCcw', kind: 'secondary', onClick: retryMap });
    mapRetry.hidden = true;
    const mapStatus = h('div', { class: 'gf-map__status' }, mapMsg, mapRetry);
    const tileMsg = h('span', null);
    const tileRetry = h('button', { type: 'button', class: 'gf-map__note-btn', onClick: retryTiles }, 'Reintentar');
    const tileNote = h('div', { class: 'gf-map__note', role: 'status', hidden: true }, icon('wifiOff'), tileMsg, tileRetry);
    const mapBox = h('div', { class: 'gf-map', 'aria-busy': 'true' }, canvas, hint, tileNote, mapStatus);

    /* ── Selección ── */
    const selName = h('strong', { class: 'gf-sel__name' });
    const selCoords = h('span', { class: 'gf-sel__coords' });
    const centerBtn = actionButton({ label: 'Marcar el centro', iconName: 'locate', kind: 'secondary', cls: 'gf-sel__center', onClick: markCenter });
    centerBtn.disabled = true;
    centerBtn.setAttribute('aria-label', 'Marcar el centro del mapa como ubicación');
    centerBtn.title = 'Marcar el centro del mapa';
    const sel = h('div', { class: 'gf-sel', role: 'group', 'aria-label': 'Lugar seleccionado' },
      h('span', { class: 'gf-sel__icon', 'aria-hidden': 'true' }, icon('mapPin')),
      h('div', { class: 'gf-sel__text', role: 'status', 'aria-live': 'polite' },
        h('span', { class: 'gf-sel__eyebrow' }, 'Lugar seleccionado'), selName, selCoords),
      centerBtn);

    /* ── Pie ── */
    const cancelBtn = actionButton({ label: 'Cancelar', kind: 'secondary', onClick: () => settle(null) });
    const useBtn = actionButton({ label: 'Usar esta ubicación', iconName: 'check', kind: 'primary', onClick: useSelection });
    useBtn.disabled = true;
    const foot = h('footer', { class: 'gf-foot' }, cancelBtn, useBtn);

    // Móvil: la lista de opciones ocupa el sitio del mapa; este botón (solo visible entonces) la cierra para volver al mapa con el dedo.
    const showMapBtn = h('button', { type: 'button', class: 'gf-map__show', onClick: backToMap }, icon('mapPin'), h('span', null, 'Ver el mapa'));
    const body = h('div', { class: 'gf-map-body' }, searchRow, shortcuts, mapBox, showMapBtn, keysHelp);
    dlg.dialog.append(head, body, h('div', { class: 'gf-map-confirm' }, sel, foot), live);

    /* ── Selección: pintado y marcador ── */
    function paintSel() {
      const c = selectionCopy(cur);
      sel.classList.toggle('is-set', c.set);
      selName.textContent = c.name;
      selCoords.textContent = c.coords;
      useBtn.disabled = !cur || confirming;
      hint.hidden = !!cur || !map;
    }

    function syncMarker() {
      if (!map || !cur || !window.L) return;
      const ll = [cur.lat, cur.lng];
      if (!marker) {
        const pin = window.L.divIcon({ className: 'gf-pin', html: PIN_HTML, iconSize: [40, 48], iconAnchor: [20, 46] });
        marker = window.L.marker(ll, { icon: pin, draggable: true, keyboard: true, title: 'Punto marcado (arrastra para moverlo)', alt: 'Punto marcado' }).addTo(map);
        marker.on('dragend', () => {
          const p = marker.getLatLng().wrap();
          setSel({ lat: p.lat, lng: p.lng, label: '' }, { keepView: true, lookup: true });
        });
      } else {
        marker.setLatLng(ll);
      }
    }

    // Nombre del lugar: SOLO tras una elección explícita sobre el mapa. Espera corta (los toques seguidos hacen una sola petición),
    // tope por apertura y cancelación al elegir otro punto o al cerrar. El servicio añade su caché y el ritmo de Nominatim.
    function resolveLabel(point) {
      const token = ++revToken;
      cancelTimer(revTimer);
      revAbort?.abort();
      if (!reverse || !budget.left) { point.label = coordsText(point); point.labelPending = false; return; }
      point.labelPending = true;
      let release = () => {};
      pendingRev = new Promise((r) => { release = r; });
      const go = async () => {
        revTimer = 0;
        if (token !== revToken || closed) { release(); return; }
        if (!budget.take()) { point.label = coordsText(point); point.labelPending = false; paintSel(); release(); return; }
        revAbort = typeof AbortController === 'function' ? new AbortController() : null;
        let label = '';
        try {
          const r = await reverse(point.lat, point.lng, { signal: revAbort?.signal });
          label = typeof r === 'string' ? r : String(r?.label || r?.name || '');
        } catch { /* sin nombre: se usan las coordenadas */ }
        if (token === revToken && !closed) { // si llegó fuera de orden o ya se cerró, se descarta
          point.label = label.trim() || coordsText(point);
          point.labelPending = false;
          paintSel();
        }
        release();
      };
      pendingGo = go;
      revTimer = later(go, REVERSE_DELAY);
    }
    const flushReverse = () => { if (revTimer) { cancelTimer(revTimer); revTimer = 0; pendingGo?.(); } };

    function setSel(point, { zoom = 0, keepView = false, lookup = false } = {}) {
      cur = { lat: point.lat, lng: point.lng, label: point.label || '', labelPending: false };
      if (lookup && !cur.label) resolveLabel(cur);
      else { revToken++; cancelTimer(revTimer); revTimer = 0; revAbort?.abort(); if (!cur.label) cur.label = coordsText(cur); }
      syncMarker();
      if (map && !keepView) {
        if (zoom) map.setView([cur.lat, cur.lng], Math.max(map.getZoom(), zoom), { animate: false });
        else map.panTo([cur.lat, cur.lng], { animate: false });
      }
      paintSel();
    }

    function markCenter() {
      if (!map) return;
      const c = map.getCenter().wrap();
      hideResults();
      setSel({ lat: c.lat, lng: c.lng, label: '' }, { keepView: true, lookup: true });
      say('Punto marcado en el centro del mapa.');
    }

    async function useSelection() {
      if (!cur || confirming) return;
      confirming = true;
      useBtn.disabled = true;
      setButtonLabel(useBtn, 'Un momento…');
      if (cur.labelPending) { flushReverse(); await Promise.race([pendingRev, new Promise((r) => later(r, REVERSE_WAIT))]); }
      if (done) return;
      const point = cur;
      settle({ label: (!point.labelPending && point.label) || coordsText(point), lat: round6(point.lat), lng: round6(point.lng) });
    }

    /* ── Lista de sugerencias ── */
    const isOpen = () => !list.hidden;

    function hideResults() {
      list.hidden = true;
      body.classList.remove('has-list');
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      activeIdx = -1;
    }

    function showResults() {
      if (!list.children.length) { hideResults(); return; }
      list.hidden = false;
      body.classList.add('has-list');
      input.setAttribute('aria-expanded', 'true');
    }

    /** Cierra la lista y deja el mapa a la vista (sin volver a subir el teclado). */
    function backToMap() {
      hideResults();
      (map ? canvas : (useBtn.disabled ? cancelBtn : useBtn)).focus({ preventScroll: true });
    }

    function optionEl(entry, i) {
      const { kind } = entry;
      const sub = kind === 'place'
        ? (entry.place.location ? `Ubicación ya guardada${entry.place.count ? ` · ${entry.place.count} ${entry.place.count === 1 ? 'recuerdo' : 'recuerdos'}` : ''}` : 'Buscar este lugar en el mapa')
        : entry.result.subtitle;
      const li = h('li', { class: `gf-suggest__item gf-suggest__item--place${kind === 'place' ? ' is-ours' : ''}`, role: 'option', id: `${listId}-${i}`, 'aria-selected': 'false' },
        icon(kind === 'place' ? 'heart' : 'mapPin'),
        h('span', { class: 'gf-suggest__copy' },
          h('strong', null, kind === 'place' ? entry.place.label : entry.result.label),
          sub ? h('small', null, sub) : null));
      li.addEventListener('mousedown', (e) => e.preventDefault()); // el campo conserva el foco
      li.addEventListener('click', () => pickEntry(i));
      return li;
    }

    function groupEl(title, entries) {
      const headId = nextId('gf-map-g');
      const ul = h('ul', { class: 'gf-suggest__group-list', role: 'group', 'aria-labelledby': headId });
      entries.forEach((e) => { e.index = flat.length; flat.push(e); ul.append(optionEl(e, e.index)); });
      return h('li', { class: 'gf-suggest__group', role: 'presentation' }, h('span', { class: 'gf-suggest__head', id: headId }, title), ul);
    }

    function paintList() {
      list.replaceChildren();
      flat = [];
      activeIdx = -1;
      input.removeAttribute('aria-activedescendant');
      if (localHits.length) list.append(groupEl('Lugares que ya usamos', localHits.map((place) => ({ kind: 'place', place }))));
      if (searchState === 'loading') list.append(h('li', { class: 'gf-suggest__note', role: 'presentation' }, 'Buscando…'));
      else if (searchState === 'error') list.append(h('li', { class: 'gf-suggest__note', role: 'presentation' }, 'No pudimos buscar ahora. Toca el mapa para marcar el lugar o intenta de nuevo en un momento.'));
      else if (searchState === 'done') {
        if (results.length) list.append(groupEl('Resultados en el mapa', results.map((result) => ({ kind: 'result', result }))));
        else list.append(h('li', { class: 'gf-suggest__note', role: 'presentation' }, `No encontramos «${searchQ}». Prueba con otro nombre o toca el mapa.`));
      }
      // Sin opciones (solo una nota: buscando, error, sin resultados) la lista es corta y deja el mapa a la vista para tocarlo.
      list.classList.toggle('is-note', !flat.length);
      body.classList.toggle('has-options', flat.length > 0);
    }

    function highlight(i) {
      const items = [...list.querySelectorAll('[role="option"]')];
      if (!items.length) return;
      activeIdx = (i + items.length) % items.length;
      items.forEach((li, k) => li.setAttribute('aria-selected', String(k === activeIdx)));
      input.setAttribute('aria-activedescendant', items[activeIdx].id);
      items[activeIdx].scrollIntoView({ block: 'nearest' });
    }

    function pickEntry(i) {
      const e = flat[i];
      if (!e) return;
      if (e.kind === 'result') pickResult(e.result);
      else pickPlace(e.place);
    }

    function pickResult(r) {
      input.value = r.label;
      clearBtn.hidden = false;
      hideResults();
      setSel({ lat: r.lat, lng: r.lng, label: r.label }, { zoom: PLACE_ZOOM });
      dropKeyboard();
      say(`Ubicación marcada: ${r.label}`);
    }

    // Con el dedo, al elegir un lugar se baja el teclado virtual para ver el mapa y el botón de confirmar.
    function dropKeyboard() {
      if (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && document.activeElement === input) input.blur();
    }

    function pickPlace(p) {
      input.value = p.label;
      clearBtn.hidden = false;
      if (p.location) {
        hideResults();
        setSel({ lat: p.location.lat, lng: p.location.lng, label: p.label }, { zoom: PLACE_ZOOM });
        dropKeyboard();
        say(`Ubicación marcada: ${p.label}`);
      } else {
        // Sin punto guardado: se busca el lugar en el mapa (elección explícita) y la persona escoge el resultado.
        cancelTimer(debounce);
        runSearch(p.label, { silent: false });
        input.focus({ preventScroll: true });
      }
    }

    /** Abre la lista a petición de la persona: resultados vigentes y/o los lugares que ya usamos. */
    function openSuggestions() {
      const q = input.value;
      localHits = filterPlaces(places, q);
      if (cleanSearchText(q).length < 3) { searchState = 'idle'; results = []; }
      paintList();
      showResults();
    }

    /* ── Búsqueda ── */
    async function runSearch(query, { silent = false, panFirst = false } = {}) {
      const q = cleanSearchText(query);
      const token = ++searchToken;
      searchAbort?.abort();
      localHits = filterPlaces(places, query);
      if (q.length < 3) {
        searchState = 'idle'; results = [];
        paintList();
        if (!silent) showResults();
        return;
      }
      if (!search) {
        searchState = 'error'; results = []; searchQ = q;
        paintList();
        if (!silent) showResults();
        return;
      }
      searchQ = q;
      searchState = 'loading';
      results = [];
      paintList();
      if (!silent) showResults();
      const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      searchAbort = ctrl;
      let timedOut = false;
      let timer = 0;
      // Una búsqueda que no responde en 10 s se da por fallida (mensaje amable); el servicio recibe la cancelación.
      const limit = new Promise((_, reject) => { timer = later(() => { timedOut = true; ctrl?.abort(); reject(new Error('La búsqueda tardó demasiado')); }, SEARCH_TIMEOUT); });
      let found = [];
      let failed = false;
      try {
        const raw = await Promise.race([search(q, { signal: ctrl?.signal }), limit]);
        found = (Array.isArray(raw) ? raw : []).map(normalizeResult).filter(Boolean).slice(0, MAX_RESULTS);
      } catch (e) {
        if (e?.name === 'AbortError' && !timedOut) return;
        failed = true;
      } finally { cancelTimer(timer); limit.catch(() => {}); }
      if (token !== searchToken || closed) return; // respuesta vieja: se descarta
      results = found;
      searchState = failed ? 'error' : 'done';
      paintList();
      if (!silent || isOpen()) showResults();
      say(resultsAnnouncement(localHits.length, found.length, { failed }));
      if (panFirst && found[0]) {
        wantView = { lat: found[0].lat, lng: found[0].lng, zoom: SEARCH_VIEW_ZOOM };
        applyWantedView();
      }
    }

    function applyWantedView() {
      if (!map || !wantView || cur) return; // con un punto marcado no se mueve la vista; y la vista inicial nunca marca un punto
      map.setView([wantView.lat, wantView.lng], wantView.zoom, { animate: false });
      wantView = null;
    }

    input.addEventListener('input', () => {
      clearBtn.hidden = !input.value;
      cancelTimer(debounce);
      localHits = filterPlaces(places, input.value);
      if (cleanSearchText(input.value).length < 3) {
        searchToken++; searchAbort?.abort(); searchState = 'idle'; results = [];
        paintList(); showResults();
        return;
      }
      debounce = later(() => runSearch(input.value), SEARCH_DELAY);
    });
    input.addEventListener('click', () => { if (!isOpen()) openSuggestions(); });
    input.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (!isOpen()) openSuggestions();
        highlight(activeIdx + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (isOpen()) highlight(activeIdx - 1);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (isOpen() && activeIdx >= 0) pickEntry(activeIdx);
        else { cancelTimer(debounce); runSearch(input.value); }
      } else if (e.key === 'Tab' && isOpen()) {
        hideResults();
      }
    });
    clearBtn.addEventListener('click', () => {
      input.value = ''; clearBtn.hidden = true; searchToken++; searchAbort?.abort(); searchState = 'idle'; results = [];
      input.focus({ preventScroll: true });
      openSuggestions();
    });

    function renderShortcuts() {
      const chips = placeShortcuts(places);
      shortcuts.replaceChildren(...chips.map((p) => {
        const b = h('button', { type: 'button', class: 'gf-chip', 'aria-label': `Usar ${p.label}`, onClick: () => pickPlace(p) }, icon('mapPin'), h('span', null, p.label));
        return b;
      }));
      shortcuts.hidden = !chips.length;
    }

    async function loadPlaces() {
      try {
        let src = deps?.places;
        if (typeof src === 'function') src = await src();
        if (!Array.isArray(src)) {
          if (deps?.places !== undefined) return; // pruebas: sin lugares
          const [{ store }, loc] = await Promise.all([import('./store.js'), import('./location-service.js')]);
          src = loc.placeOptions(store.getState()?.items || [], { field: 'place', limit: 60 });
        }
        if (closed) return;
        places = normalizePlaces(src).slice(0, 60);
        renderShortcuts();
        if (isOpen()) { localHits = filterPlaces(places, input.value); paintList(); showResults(); }
      } catch { /* sin sugerencias: la búsqueda y el mapa siguen funcionando */ }
    }

    /* ── Leaflet bajo demanda ── */
    const queueSize = () => {
      if (rafSize || !map) return;
      rafSize = requestAnimationFrame(() => { rafSize = 0; map?.invalidateSize(); });
    };

    function showMapStatus(text, { retry = false } = {}) {
      mapMsg.textContent = text;
      mapRetry.hidden = !retry;
      mapStatus.hidden = false;
      mapBox.setAttribute('aria-busy', retry ? 'false' : 'true');
    }

    function retryMap() {
      showMapStatus('Cargando el mapa…');
      leafletReady = startLeaflet();
      loadMap();
    }

    function setTileNote(kind) {
      if (!kind) { tileNote.hidden = true; return; }
      const failed = kind === 'error';
      tileMsg.textContent = failed ? 'No cargó el mapa base. Puedes seguir marcando el punto.' : 'El mapa base está tardando. Puedes seguir marcando el punto.';
      tileRetry.hidden = !failed;
      tileNote.hidden = false;
    }

    function retryTiles() {
      tilesOk = 0; tilesBad = 0;
      setTileNote(null);
      try { tiles?.redraw(); } catch { /* el mapa ya se cerró */ }
      later(checkTilesSlow, TILES_SLOW_MS);
    }
    function checkTilesSlow() { if (!closed && map && !tilesOk && !tilesBad) setTileNote('slow'); }

    async function loadMap() {
      const slow = later(() => { if (!map && !closed) showMapStatus('El mapa está tardando más de lo normal. Mientras tanto puedes buscar un lugar o elegir uno de los que ya usamos.'); }, MAP_SLOW_MS);
      try {
        await leafletReady;
        cancelTimer(slow);
        if (closed) return;
        const L = window.L;
        if (!L || typeof L.map !== 'function') throw new Error('Leaflet no disponible');
        map = L.map(canvas, { zoomControl: false, attributionControl: true, zoomSnap: 1, worldCopyJump: false });
        L.control.zoom({ position: 'bottomright', zoomInTitle: 'Acercar el mapa', zoomOutTitle: 'Alejar el mapa' }).addTo(map);
        tiles = L.tileLayer(TILE_URL, { maxZoom: 19, keepBuffer: 1, attribution: OSM_ATTRIBUTION }).addTo(map);
        tiles.on('tileload', () => { tilesOk++; setTileNote(null); });
        tiles.on('tileerror', () => { tilesBad++; if (tilesBad >= 3 && !tilesOk) setTileNote('error'); });
        if (cur) map.setView([cur.lat, cur.lng], POINT_ZOOM, { animate: false });
        else map.setView(DEFAULT_CENTER, DEFAULT_ZOOM, { animate: false });
        map.on('click', (e) => { hideResults(); const p = e.latlng.wrap(); setSel({ lat: p.lat, lng: p.lng, label: '' }, { keepView: true, lookup: true }); });
        canvas.addEventListener('keydown', onMapKey);
        syncMarker();
        applyWantedView();
        mapStatus.hidden = true;
        mapBox.setAttribute('aria-busy', 'false');
        centerBtn.disabled = false;
        paintSel();
        if (typeof ResizeObserver === 'function') { ro = new ResizeObserver(queueSize); ro.observe(canvas); }
        later(() => map?.invalidateSize(), 280); // tras la animación de apertura del diálogo
        later(checkTilesSlow, TILES_SLOW_MS);
      } catch (e) {
        cancelTimer(slow);
        if (closed) return;
        console.warn('No se pudo cargar el mapa:', e?.message || e);
        showMapStatus('No pudimos cargar el mapa ahora. Puedes intentarlo de nuevo, buscar un lugar por su nombre o elegir uno de los que ya usamos.', { retry: true });
      }
    }

    function onMapKey(e) {
      if (e.target !== canvas || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      markCenter();
    }

    /* ── Apertura ── */
    paintSel();
    dlg.open();
    try { history.pushState({ ...(history.state || {}), zgPicker: histToken }, ''); histPushed = true; } catch { /* sin historial */ }
    window.addEventListener('popstate', onPop);
    loadMap();
    loadPlaces();
    if (cur) say(`Ubicación actual: ${cur.label || coordsText(cur)}. Está marcada en el mapa.`);
    // La búsqueda del lugar del recuerdo solo acerca el mapa y deja los resultados listos (no se abre la lista ni se marca nada).
    if (startQuery && !cur) runSearch(startQuery, { silent: true, panFirst: true });
    // Foco inicial en la búsqueda solo con puntero fino: en el móvil abriría el teclado y taparía el mapa.
    if (typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches) input.focus({ preventScroll: true });
    else closeBtn.focus({ preventScroll: true });
  });
}
