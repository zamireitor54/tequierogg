// Estado único de Recuerdos 2.0 (docs/gallery-architecture.md §4 y §6).
// Dueño de: fotos, perfiles, sesión, filtros y preferencias. Inicio, Recuerdos y Lugares leen de aquí (importando `store`).
//
//   import { store } from './store.js';
//   await store.init();                       // idempotente; resuelve aunque falle (status:'error')
//   const off = store.subscribe((state, changed) => {...}, { immediate: true });
//
// Diseño:
//  · Cada acción (síncrona) calcula el estado nuevo, lo congela superficialmente y notifica UNA vez con el conjunto de claves cambiadas.
//  · Memoización: facetas por lista de recuerdos; filtrado por (lista, filtros, alcance); orden por (orden, semilla). Cambiar solo el
//    orden o la semilla no vuelve a filtrar; si el resultado queda idéntico se conserva el mismo arreglo (`results` no cambia).
//  · Aviso público de cambio de DATOS: `superGallery:items` (y `superGallery:albums` para álbumes), una vez por cambio (carga, crear,
//    editar, borrar), nunca por filtros ni por sesión. La aplicación usa `subscribe`; los avisos son el contrato que fijan las pruebas.
//  · Sin borrado optimista: nada local cambia hasta confirmar en la base de datos. Las mutaciones devuelven { ok, error?, item? }.
//  · Los objetos recuerdo (items) son mutables a propósito (image-service guarda en ellos `_ratio`); el resto del estado es de solo lectura.
import { photoService, UPDATABLE_COLUMNS, UPDATABLE_COLUMNS_V2, UPDATABLE_COLUMNS_LEGACY } from './photo-service.js';
import { albumService, createAlbumService } from './album-service.js';
import { PROTECTED_FIELDS } from './authorship.js';
import {
  prepareItem, filterItems, sortItems, buildFacets, groupAlbums, groupDates, groupPlaces, normalize, sanitizeSearchText,
  parseLocalDate, dateKey, SORTS,
} from './filters-core.js';
import {
  titleOf, albumKeyOf, isV2Row, isLegacyId, validateAlbumName, validateAlbumDescription, validateTitle, resolveCover, NO_ALBUM_KEY,
} from './memory-names.js';
import { buildPlaceCatalog, matchPlaces, resolvePlaceInput, suggestLocation as suggestPlaceLocation } from './places.js';

export { NO_ALBUM_KEY };

export const PREFS_KEY = 'zamge.gallery.prefs.v1';
const MODES = ['all', 'albums', 'dates', 'places'];
const DENSITIES = ['clean', 'detailed'];
const SCOPE_TYPES = ['album', 'place', 'date'];
const TRACKED = ['status', 'items', 'session', 'query', 'mode', 'scope', 'density', 'results', 'albums', 'capabilities'];
// Lo único que una EDICIÓN puede escribir (la misma lista blanca de photo-service). El autor (`created_by`, `author_*`), la fecha de alta,
// el id y el archivo son inmutables al editar: se fijan solo al crear (authorship.js: PROTECTED_FIELDS).
const EDITABLE = UPDATABLE_COLUMNS;
const TEXT_FIELDS = EDITABLE.filter((k) => k !== 'map_lat' && k !== 'map_lng');
const SIG_FIELDS = ['id', 'url', 'path', 'place', 'map_location', 'map_lat', 'map_lng', 'date', 'caption', 'album', 'title', 'album_id', 'created_at', 'created_by', 'author_name', 'author_email'];

export const SIGN_IN_TO_SEE = 'Inicia sesión para ver nuestros recuerdos.';
/** La base no deja leer sin permiso (sin sesión, con la privacidad cerrada): no es un fallo de conexión. */
const isDenied = (e) => e?.code === '42501' || e?.status === 401 || e?.status === 403 || /permission denied/i.test(String(e?.message || ''));

export const MESSAGES = Object.freeze({
  loadFailed: 'No pudimos cargar los recuerdos. Revisa tu conexión e inténtalo de nuevo.',
  signInToSee: SIGN_IN_TO_SEE,
  authRequired: 'Inicia sesión para guardar cambios.',
  notFound: 'Ese recuerdo ya no está.',
  saveFailed: 'No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.',
  deleteFailed: 'No se pudo borrar. Inténtalo de nuevo.',
  invalidDate: 'La fecha no es válida.',
  signInFailed: 'No se pudo iniciar sesión. Inténtalo de nuevo.',
  badCredentials: 'El correo o la contraseña no son correctos.',
  nameRequired: 'Escribe el nombre con el que quieres aparecer.',
  uploadUnavailable: 'El servicio de guardado no está disponible.',
  albumsUnavailable: 'Los álbumes todavía no están activados en la base de datos.',
  albumsLoadFailed: 'No pudimos cargar los álbumes. Inténtalo de nuevo.',
  albumSaveFailed: 'No se pudo guardar el álbum. Revisa tu conexión e inténtalo de nuevo.',
  albumDeleteFailed: 'No se pudo eliminar el álbum. Inténtalo de nuevo.',
  albumNotFound: 'Ese álbum ya no está.',
  moveFailed: 'No se pudieron mover los recuerdos. Inténtalo de nuevo.',
  coverNotInAlbum: 'La portada debe ser una fotografía de este álbum.',
});

const frozen = (o) => Object.freeze(o);
const nullish = (v) => v === null || v === undefined || v === '';
const sameList = (a, b) => a === b || (!!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]));
/** Fallo de una mutación: { ok:false, error (texto), code }. `error` es una frase en español lista para mostrar (salvo en signIn, ver allí). */
const fail = (error, code, extra = {}) => ({ ok: false, error, code, ...extra });
const errCode = (e) => e?.code || null;

/** Firma de los datos persistidos de un recuerdo (para saber si una recarga trajo algo distinto). */
const signature = (item) => SIG_FIELDS.map((k) => (item[k] === null || item[k] === undefined ? '' : String(item[k]))).join('\u0001');

function readPrefs(storage) {
  try { const v = JSON.parse(storage?.getItem(PREFS_KEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}

/**
 * Convierte el parche de edición en columnas para la base de datos. Solo se escribe lo que se pidió: lo demás se conserva
 * (incluidas las coordenadas al cambiar solo el texto). Devuelve { db, mapTouched, ignored, error? }.
 * Solo entran las columnas de EDITABLE: el autor, la fecha de alta, el id y el archivo (PROTECTED_FIELDS) jamás llegan a `db`, mande lo que
 * mande el llamador. `ignored` lista las claves recibidas que se descartaron (con valor definido), para diagnóstico y pruebas.
 */
export function buildUpdate(patch, current, mode) {
  const raw = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {};
  // Modo: 'v2' (title + album_id; `album` ya no se escribe), 'legacy' (solo `album`) o, sin indicarlo, el de la forma del recuerdo.
  const v2 = mode === 'v2' || (mode !== 'legacy' && isV2Row(current));
  const editable = v2 ? UPDATABLE_COLUMNS_V2 : UPDATABLE_COLUMNS_LEGACY;
  // En legacy el nombre del recuerdo ES `album`: un parche con `title` se guarda ahí (y `album_id` no existe: se descarta).
  const mapTitle = !v2 && raw.title !== undefined && raw.album === undefined;
  const src = mapTitle ? { ...raw, album: raw.title } : raw;
  const own = (key) => Object.prototype.hasOwnProperty.call(src, key) && src[key] !== undefined;
  const ignored = Object.keys(raw).filter((key) => !editable.includes(key) && !(mapTitle && key === 'title') && raw[key] !== undefined);
  const db = {};
  for (const key of editable) {
    if (!own(key) || !TEXT_FIELDS.includes(key)) continue;
    const v = src[key] === null ? '' : String(src[key]).trim();
    if (key === 'date' && v && !parseLocalDate(v)) return { db: {}, mapTouched: false, ignored, error: fail(MESSAGES.invalidDate, 'invalid_date') };
    if (key === 'title') {
      const t = validateTitle(v);
      if (!t.ok) return { db: {}, mapTouched: false, ignored, error: fail(t.error, 'invalid_title') };
      db.title = v; // vacío = '' (sin nombre A PROPÓSITO; null significaría «nunca se asignó» y mostraría el álbum histórico)
      continue;
    }
    if (key === 'album_id') {
      if (v !== '' && isLegacyId(v)) return { db: {}, mapTouched: false, ignored, error: fail(MESSAGES.albumsUnavailable, 'albums_unavailable') };
      db.album_id = v === '' ? null : v;
      continue;
    }
    db[key] = v === '' ? null : (key === 'date' ? dateKey(v) : v);
  }
  const mapTouched = own('map_lat') || own('map_lng') || own('map_location');
  if (own('map_lat') || own('map_lng')) {
    // Las coordenadas van siempre en pareja: lo que no venga se toma del recuerdo actual; si algo no es un número, se borran las dos.
    const lat = own('map_lat') ? src.map_lat : current?.map_lat;
    const lng = own('map_lng') ? src.map_lng : current?.map_lng;
    const a = nullish(lat) ? NaN : Number(lat); const b = nullish(lng) ? NaN : Number(lng);
    if (Number.isFinite(a) && Number.isFinite(b)) { db.map_lat = a; db.map_lng = b; } else { db.map_lat = null; db.map_lng = null; }
  }
  return { db, mapTouched, ignored };
}

/** Alcance de fecha válido: 'YYYY', 'YYYY-MM' (mes 1-12) o 'YYYY-MM-DD' (día que existe). */
function validDateScope(value) {
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(value);
  if (!m) return false;
  if (Number(m[1]) < 1000) return false;
  if (m[2] !== undefined && (Number(m[2]) < 1 || Number(m[2]) > 12)) return false;
  return m[3] === undefined || !!parseLocalDate(value);
}

/** Columnas que un esquema antiguo sí guarda (las demás solo se conservan en este navegador). */
const LEGACY_COLUMNS = ['place', 'date', 'album', 'caption'];

/**
 * Crea un almacén. En la aplicación se usa el singleton `store` (abajo); las pruebas crean uno con servicio, almacenamiento y
 * `window` de mentira.
 * @param {object} [deps]
 * @param {object} [deps.service]  Servicio de datos (por omisión photo-service).
 * @param {object|null} [deps.win] Objeto window (eventos). null = sin window.
 * @param {object} [deps.storage]  localStorage.
 * @param {Function} [deps.loadUpload] () => import('./upload-service.js')
 * @param {Function} [deps.random] () => número en [0,1) (semilla del orden «al azar»).
 */
export function createStore(deps = {}) {
  const service = deps.service || photoService;
  const win = deps.win !== undefined ? deps.win : (typeof window !== 'undefined' ? window : null);
  const storage = (() => { try { return deps.storage || globalThis.localStorage || null; } catch { return null; } })();
  const random = deps.random || Math.random;
  const loadUpload = deps.loadUpload || (() => import('./upload-service.js'));
  let locationResolver = typeof deps.locationOf === 'function' ? deps.locationOf : null; // opcional: ubicación guardada en este navegador (location-service.locationOf)
  let placesRev = 0;           // sube cuando cambia el resolutor de ubicaciones: invalida el catálogo de lugares
  let placesMemo = null;       // { items, rev, value }: catálogo derivado de los recuerdos cargados

  const prefs = readPrefs(storage);
  const seed0 = Math.floor(random() * 2147483646) + 1;

  let state = frozen({
    status: 'idle', error: null,
    items: [], byId: new Map(),
    session: frozen({ authed: false, userId: null, email: null, displayName: null }),
    query: frozen({ text: '', place: '', album: '', year: '', month: '', from: '', to: '', sort: 'recent', seed: seed0 }),
    mode: 'all', scope: null,
    density: DENSITIES.includes(prefs.density) ? prefs.density : 'clean',
    results: [], counts: frozen({ total: 0, results: 0 }),
    facets: frozen({ places: [], albums: [], years: [], months: [] }),
    capabilities: frozen({ independentAlbums: false }),
    albums: frozen({ status: 'idle', error: null, raw: Object.freeze([]) }),
  });
  let albumsTable = 'unknown'; // 'unknown' | 'ok' | 'missing': ¿existe la tabla `albums`? (solo se sabe al sondearla con ensureAlbums)
  let albumsRev = 0;           // sube con cada cambio de álbumes: invalida las memorias de grupos y de filtros
  let albumsPromise = null; let albumsSeq = 0;
  /** Capacidades según lo que ya se vio: v2 si `photos` trajo title y album_id (o se sondeó la tabla `albums`) y la tabla no falta. */
  const currentCaps = () => ({ independentAlbums: service.getSchema?.() === 'v2' && albumsTable !== 'missing' });
  const capsObject = () => (currentCaps().independentAlbums === state.capabilities.independentAlbums ? state.capabilities : frozen(currentCaps()));

  const listeners = new Set();
  let profiles = [];
  let inited = false; let initPromise = null;
  let refreshSeq = 0; let loadedOnce = false;
  let dataVersion = 0; // sube con cada cambio local de datos: una recarga que empezó antes no puede deshacerlo
  let creating = 0; // subidas en curso con createPhotos (su resultado entra al estado de una sola vez)

  /* ── Derivados memoizados ─────────────────────────────────────────────────────────────── */
  const cache = { itemsRef: null, facets: state.facets, filterSig: null, filtered: [], sortSig: null, sorted: [] };
  const groupMemo = new WeakMap(); // lista de recuerdos → Map('tipo:orden' → grupos)

  const filterSignature = (q, scope, rev = 0) => JSON.stringify([normalize(sanitizeSearchText(q.text)), normalize(q.place), normalize(q.album), String(q.year), String(q.month), q.from, q.to, scope ? [scope.type, scope.type === 'date' ? scope.value : normalize(scope.value)] : null, rev]);
  const namesMemo = { raw: null, names: new Map() };
  /** Contexto de filtros para el esquema v2: el nombre (normalizado) del álbum de un recuerdo, para buscar por él y filtrar por nombre. */
  const filterCtx = (s) => {
    if (namesMemo.raw !== s.albums.raw) { namesMemo.raw = s.albums.raw; namesMemo.names = new Map(s.albums.raw.map((a) => [a.id, normalize(a.name)])); }
    const names = namesMemo.names;
    return { albumNameOf: (item) => names.get(item?._ak) || '' };
  };

  function derive(next, prev) {
    let { facets, results, counts } = prev;
    const indep = next.capabilities.independentAlbums;
    if (cache.itemsRef !== next.items || cache.albumsRef !== next.albums.raw || cache.indep !== indep) {
      cache.itemsRef = next.items; cache.albumsRef = next.albums.raw; cache.indep = indep;
      cache.facets = frozen(buildFacets(next.items, indep ? { independent: true, albums: albumListFor(next).list } : {}));
      cache.filterSig = null;
    }
    facets = cache.facets;
    const fsig = filterSignature(next.query, next.scope, albumsRev);
    if (fsig !== cache.filterSig) { cache.filtered = filterItems(next.items, next.query, next.scope, indep ? filterCtx(next) : null); cache.filterSig = fsig; cache.sortSig = null; }
    const ssig = `${next.query.sort}:${next.query.seed}`;
    if (ssig !== cache.sortSig) { cache.sorted = sortItems(cache.filtered, next.query); cache.sortSig = ssig; }
    results = sameList(prev.results, cache.sorted) ? prev.results : cache.sorted;
    counts = prev.counts.total === next.items.length && prev.counts.results === results.length ? prev.counts : frozen({ total: next.items.length, results: results.length });
    return { facets, results, counts };
  }

  /* ── Notificación (en orden, sin reentrada) ───────────────────────────────────────────── */
  const queue = []; let flushing = false;
  function notify(snapshot, changed) {
    queue.push([snapshot, changed]);
    if (flushing) return;
    flushing = true;
    try {
      while (queue.length) {
        const [s, c] = queue.shift();
        for (const fn of [...listeners]) { try { fn(s, new Set(c)); } catch (e) { console.error('Error en un oyente del almacén:', e?.message); } }
      }
    } finally { flushing = false; }
  }

  /** Aplica un parche, recalcula lo derivado y notifica UNA vez. Devuelve el conjunto de claves cambiadas (vacío = nada cambió). */
  function commit(patch) {
    const prev = state;
    const next = { ...prev, ...patch };
    if ('items' in patch || 'query' in patch || 'scope' in patch || 'albums' in patch || 'capabilities' in patch) Object.assign(next, derive(next, prev));
    const changed = new Set(TRACKED.filter((k) => next[k] !== prev[k]));
    if (next.error !== prev.error) changed.add('status');
    if (!changed.size) return changed;
    state = frozen(next);
    notify(state, changed);
    return changed;
  }

  /* ── Datos ────────────────────────────────────────────────────────────────────────────── */
  const prepareRows = (rows, prevById) => {
    const normalized = service.normalizeRows(rows, profiles);
    const caps = currentCaps();
    return normalized.map((row) => {
      const prev = prevById?.get(String(row.id));
      const candidate = prepareItem(prev && prev.url === row.url ? { ...row, _ratio: prev._ratio } : row, caps);
      if (prev && signature(prev) === signature(candidate)) return prev; // sin cambios: se conserva el mismo objeto
      return candidate;
    });
  };

  const indexById = (items) => new Map(items.map((it) => [String(it.id), it]));

  function emitItems() {
    if (!win?.dispatchEvent) return;
    const detail = { items: state.items };
    const ev = typeof CustomEvent === 'function' ? new CustomEvent('superGallery:items', { detail }) : { type: 'superGallery:items', detail };
    try { win.dispatchEvent(ev); } catch (e) { console.error('Error en un oyente de superGallery:items:', e?.message); }
  }

  function emitFocusPlace(item) {
    const place = String(item?.map_location || '').trim();
    if (!place || !win?.dispatchEvent) return;
    const detail = { place, photoId: item.id };
    try { win.dispatchEvent(typeof CustomEvent === 'function' ? new CustomEvent('memory-map:focus-place', { detail }) : { type: 'memory-map:focus-place', detail }); } catch { /* sin oyentes */ }
  }

  /** Trae fotos y perfiles. { ok, items } | { ok:false, error }. No toca el estado. */
  async function loadAll() {
    try {
      const [rows, profs] = await Promise.all([service.fetchPhotos(), service.fetchProfiles()]);
      if (profs && profs.length) profiles = profs; // si los perfiles no respondieron, se conservan los que ya había
      return { ok: true, items: prepareRows(rows, state.byId) };
    } catch (e) {
      console.warn('No se pudieron cargar los recuerdos:', e?.message || e);
      return { ok: false, error: MESSAGES.loadFailed, denied: isDenied(e) };
    }
  }

  /** Aplica una lista cargada. Emite superGallery:items solo si los datos cambiaron (o en la primera carga). */
  function applyLoaded(items) {
    const same = sameList(state.items, items);
    const first = !loadedOnce;
    loadedOnce = true;
    if (same && state.status === 'ready' && !first) return { ok: true, changed: false };
    const changed = commit({ status: 'ready', error: null, items, byId: indexById(items), capabilities: capsObject() });
    if (!same || first) emitItems();
    return { ok: true, changed: !same || changed.size > 0 };
  }

  /* ── Sesión ───────────────────────────────────────────────────────────────────────────── */
  const profileName = (userId) => {
    const p = profiles.find((x) => String(x.id) === String(userId));
    return String(p?.display_name || '').trim() || null;
  };

  function setSession(s) {
    const cur = state.session;
    const next = { authed: !!s.authed, userId: s.userId || null, email: s.email || null, displayName: s.displayName ?? (s.userId === cur.userId ? cur.displayName : null) };
    if (next.authed === cur.authed && next.userId === cur.userId && next.email === cur.email && next.displayName === cur.displayName) return false;
    commit({ session: frozen(next) });
    return true;
  }

  const sameUser = (a, b) => !!a.authed === !!b.authed && (a.userId || null) === (b.userId || null);

  async function resolveDisplayName(userId) {
    if (!userId) return;
    let name = profileName(userId);
    if (!name) { const p = await service.fetchProfileById(userId); name = String(p?.display_name || '').trim() || null; }
    if (state.session.userId === userId && state.session.displayName !== name) setSession({ ...state.session, displayName: name });
  }

  function onAuthEvent(_event, session) {
    if (!inited) return;
    const userId = session?.user?.id || null;
    if (sameUser({ authed: !!session, userId }, state.session)) return; // renovación del token o ya registrada: nada que hacer
    setSession({ authed: !!session, userId, email: session?.user?.email || null, displayName: profileName(userId) });
    resolveDisplayName(userId).catch(() => {});
    if (loadedOnce || state.status === 'error') refresh().catch(() => {}); // lo que se puede leer depende de la sesión (RLS)
  }

  /* ── Inicio ───────────────────────────────────────────────────────────────────────────── */
  function init() {
    if (!initPromise) initPromise = doInit();
    return initPromise;
  }

  const noSession = { authed: false, userId: null, email: null };
  const readSession = () => Promise.resolve().then(() => service.getSession()).catch(() => noSession);

  /**
   * Lee sesión y recuerdos. Se repite (hasta 3 veces) si mientras se leía cambió la persona que inició sesión o se modificó algo
   * en local (crear, editar, borrar): una respuesta vieja nunca debe deshacer eso.
   */
  async function loadFresh() {
    let out = null;
    for (let i = 0; i < 3; i++) {
      const version = dataVersion;
      const [sess, loaded] = await Promise.all([readSession(), loadAll()]);
      out = { sess, loaded };
      if (!loaded.ok) break;
      const again = await readSession();
      const moved = !sameUser(sess, again);
      if (moved) out.sess = again;
      if (version === dataVersion && !moved) break;
    }
    return out;
  }

  /** Aplica el resultado de loadFresh al estado (sesión + recuerdos). */
  function applyFresh({ sess, loaded }) {
    setSession({ authed: !!sess.authed, userId: sess.userId, email: sess.email, displayName: profileName(sess.userId) });
    if (!loaded.ok) {
      // Sin sesión y con la base cerrada a desconocidos (sql/privacidad-par.sql): se retira lo que hubiera en pantalla y se pide entrar.
      if (loaded.denied && !sess.authed) {
        const had = state.items.length > 0;
        commit({ status: 'error', error: MESSAGES.signInToSee, items: [], byId: indexById([]) });
        if (had) emitItems();
        return { ok: false, error: MESSAGES.signInToSee };
      }
      if (state.status !== 'ready') commit({ status: 'error', error: loaded.error });
      return { ok: false, error: loaded.error };
    }
    return applyLoaded(loaded.items);
  }

  async function doInit() {
    // Las suscripciones al servicio no necesitan cliente: se hacen primero para no perder ningún aviso.
    service.onAuthChange?.(onAuthEvent);
    service.onInserted?.(onRowInserted);
    commit({ status: 'loading', error: null });
    try { await service.getClient(); } catch (e) {
      console.warn('No se pudo preparar Supabase:', e?.message || e);
      inited = true;
      commit({ status: 'error', error: MESSAGES.loadFailed });
      return state;
    }
    inited = true;
    applyFresh(await loadFresh());
    resolveDisplayName(state.session.userId).catch(() => {});
    return state;
  }

  /**
   * Vuelve a leer los recuerdos. Si algo cambió → una sola notificación y un solo superGallery:items; si no, nada se emite.
   * Devuelve { ok, changed?, stale?, error? }. Si la lectura falla pero ya había datos, se conservan (status 'ready').
   */
  async function refresh() {
    if (!inited) { await init(); return { ok: state.status === 'ready', changed: true }; }
    const seq = ++refreshSeq;
    if (state.status === 'error') commit({ status: 'loading', error: null });
    const fresh = await loadFresh();
    if (seq !== refreshSeq) return { ok: fresh.loaded.ok, stale: true }; // llegó una recarga más nueva: esta respuesta ya no vale
    const out = applyFresh(fresh);
    if (state.albums.status === 'ready') await ensureAlbums({ force: true }); // otro dispositivo pudo crear/renombrar álbumes (solo si ya estaban cargados)
    return out;
  }

  /* ── Consulta, modo, alcance y densidad (acciones síncronas) ─────────────────────────── */
  function normQuery(patch, base) {
    const q = { ...base };
    for (const key of ['text', 'place', 'album']) if (key in patch) q[key] = key === 'text' ? sanitizeSearchText(patch.text) : String(patch[key] ?? '').trim();
    if ('year' in patch) { const n = Number(patch.year); q.year = Number.isInteger(n) && n >= 1000 && n <= 9999 ? String(n) : ''; }
    if ('month' in patch) { const n = Number(patch.month); q.month = Number.isInteger(n) && n >= 1 && n <= 12 ? String(n) : ''; }
    for (const key of ['from', 'to']) if (key in patch) q[key] = dateKey(patch[key]);
    if (q.from && q.to && q.from > q.to) [q.from, q.to] = [q.to, q.from];
    if ('sort' in patch && SORTS.includes(patch.sort)) q.sort = patch.sort;
    if ('seed' in patch && Number.isFinite(Number(patch.seed))) q.seed = Number(patch.seed) | 0 || 1;
    return q;
  }

  const sameQuery = (a, b) => ['text', 'place', 'album', 'year', 'month', 'from', 'to', 'sort', 'seed'].every((k) => a[k] === b[k]);

  function setQuery(patch = {}) {
    const q = normQuery(patch || {}, state.query);
    if (sameQuery(q, state.query)) return;
    commit({ query: frozen(q) });
  }

  function clearFilters() {
    const q = { ...state.query, text: '', place: '', album: '', year: '', month: '', from: '', to: '' };
    if (sameQuery(q, state.query)) return;
    commit({ query: frozen(q) });
  }

  function setMode(mode) {
    if (!MODES.includes(mode)) return;
    if (mode === state.mode && !state.scope) return;
    commit({ mode, scope: null });
  }

  function openScope(scope) {
    if (!scope || !SCOPE_TYPES.includes(scope.type)) return;
    const value = String(scope.value ?? '').trim();
    if (!value) return;
    if (scope.type === 'date' && !validDateScope(value)) return;
    const cur = state.scope;
    if (cur && cur.type === scope.type && cur.value === value) return;
    commit({ scope: frozen({ type: scope.type, value }) });
  }

  function closeScope() {
    if (!state.scope) return;
    commit({ scope: null });
  }

  function setDensity(density) {
    if (!DENSITIES.includes(density) || density === state.density) return;
    try { if (storage) storage.setItem(PREFS_KEY, JSON.stringify({ ...readPrefs(storage), density })); } catch { /* sin almacenamiento: vale solo para esta visita */ }
    commit({ density });
  }

  function reshuffle() {
    let seed;
    do { seed = Math.floor(random() * 2147483646) + 1; } while (seed === state.query.seed);
    commit({ query: frozen({ ...state.query, seed }) });
  }

  /* ── Selectores ───────────────────────────────────────────────────────────────────────── */
  const get = (id) => state.byId.get(String(id)) || null;

  function groupsOf(kind, items) {
    const list = Array.isArray(items) ? items : state.results;
    const sort = state.query.sort;
    // Fechas: cronológico (más reciente primero salvo «más antiguos»). Álbumes y lugares: por su foto más reciente/antigua; «al azar» → orden de aparición.
    const order = kind === 'dates' ? (sort === 'oldest' ? 'oldest' : 'recent') : sort === 'oldest' ? 'oldest' : sort === 'random' ? 'appearance' : 'recent';
    let perList = groupMemo.get(list);
    if (!perList) { perList = new Map(); groupMemo.set(list, perList); }
    const key = `${kind}:${order}:${kind === 'albums' ? albumsRev : 0}`;
    if (perList.has(key)) return perList.get(key);
    const value = kind === 'albums' ? groupAlbums(list, state.capabilities.independentAlbums ? { order, independent: true, albums: albumListFor(state).list } : { order }) : kind === 'dates' ? groupDates(list, { order }) : groupPlaces(list, { order });
    for (const g of value) { Object.freeze(g.items); Object.freeze(g); }
    Object.freeze(value);
    perList.set(key, value);
    return value;
  }
  const groups = { albums: (items) => groupsOf('albums', items), dates: (items) => groupsOf('dates', items), places: (items) => groupsOf('places', items) };

  /* ── Mutaciones de datos ──────────────────────────────────────────────────────────────── */
  /** Incorpora filas ya guardadas en la base de datos (nuevas o ya presentes). Una sola notificación y un solo superGallery:items. */
  function ingest(rows, { focus = true } = {}) {
    const list = [].concat(rows || []).filter((r) => r && !nullish(r.id));
    if (!list.length) return { ok: true, items: [] };
    const prepared = prepareRows(list, state.byId);
    const known = new Map(state.items.map((it, i) => [String(it.id), i]));
    const items = state.items.slice();
    const fresh = [];
    let changed = false;
    for (const item of prepared) {
      const i = known.get(String(item.id));
      if (i === undefined) { fresh.push(item); changed = true; } else if (items[i] !== item) { items[i] = item; changed = true; }
    }
    if (!changed) return { ok: true, items: prepared };
    fresh.sort((a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0) || Number(b.id) - Number(a.id));
    const next = fresh.length ? [...fresh, ...items] : items;
    loadedOnce = true;
    dataVersion++;
    commit({ status: 'ready', error: null, items: next, byId: indexById(next) });
    emitItems();
    if (focus) emitFocusPlace(prepared.find((it) => it.map_location));
    return { ok: true, items: prepared };
  }

  /** Fila insertada por photo-service (p. ej. desde upload-service usado directamente). Dentro de createPhotos no hace nada: el lote entra al final. */
  function onRowInserted(row) {
    if (creating) return;
    try { ingest([row]); } catch (e) { console.warn('No se pudo incorporar el recuerdo nuevo:', e?.message); }
  }

  /**
   * Crea recuerdos subiendo fotos (delegado en upload-service, que sube cada archivo, evita duplicados y reintenta). `spec` puede ser:
   *  · un controlador ya creado (tiene start());  · { files, fields, author? } (los argumentos de createUpload);  · File[] + opts.fields.
   * opts: { onProgress(snapshot), onController(ctrl) }. Devuelve { ok, done, failed, total, partial, items, controller }.
   * Los recuerdos guardados entran al estado con UN solo superGallery:items (los que ya hubiera insertado photo-service no se repiten).
   */
  async function createPhotos(spec, opts = {}) {
    creating++;
    try {
      let ctrl = spec && typeof spec.start === 'function' ? spec : null;
      if (!ctrl) {
        const mod = await loadUpload().catch(() => null);
        if (!mod || typeof mod.createUpload !== 'function') return fail(MESSAGES.uploadUnavailable, 'unavailable');
        const args = Array.isArray(spec) ? { files: spec, fields: opts.fields || {} } : { ...(spec || {}) };
        args.fields = creationFields(args.fields);
        const s = state.session;
        if (!args.author && s.authed) args.author = { id: s.userId, name: s.displayName, email: s.email };
        ctrl = mod.createUpload(args);
      }
      opts.onController?.(ctrl);
      const off = opts.onProgress && ctrl.subscribe ? ctrl.subscribe(opts.onProgress) : null;
      let result;
      try { result = await ctrl.start(); } finally { try { off?.(); } catch { /* ya desuscrito */ } }
      const items = (result?.items || []).filter(Boolean);
      const ing = ingest(items);
      return { ...(result || {}), ok: !!result?.ok, items: ing.items, controller: ctrl };
    } catch (e) {
      console.warn('No se pudo crear el recuerdo:', e?.message || e);
      return fail(MESSAGES.saveFailed, errCode(e) || 'create_failed');
    } finally { creating--; }
  }

  /**
   * Edita un recuerdo. Solo se escribe lo indicado (el resto, coordenadas incluidas, se conserva). Devuelve { ok, item, partial?, ignored? }.
   * El autor, la fecha de alta, el id y el archivo NO se pueden cambiar por aquí: se descartan al armar la actualización (`ignored` los
   * lista si venían en el parche) y, aunque el servicio devolviera otra cosa, el recuerdo en memoria los conserva como estaban.
   */
  async function updatePhoto(id, patch = {}) {
    try {
      const cur = get(id);
      if (!cur) return fail(MESSAGES.notFound, 'not_found');
      const built = buildUpdate(patch, cur, state.capabilities.independentAlbums ? 'v2' : 'legacy');
      if (built.error) return built.error;
      if (state.capabilities.independentAlbums && built.db.album_id && state.albums.status === 'ready' && !rawAlbum(built.db.album_id)) return fail(MESSAGES.albumNotFound, 'not_found');
      const ignoredOut = built.ignored.length ? { ignored: built.ignored } : {};
      if (!Object.keys(built.db).length) return { ok: true, item: cur, unchanged: true, ...ignoredOut };
      const res = await service.updatePhoto(cur.id, built.db);
      if (!res.ok) return fail(res.error?.code === 'auth_required' ? MESSAGES.authRequired : (res.error?.code === 'not_updated' ? res.error.message : MESSAGES.saveFailed), res.error?.code || 'update_failed');
      const latest = get(cur.id) || cur;
      // Base: lo que ya teníamos + lo que devolvió la base de datos. Con esquema antiguo (partial) la base solo guardó place/fecha/álbum/
      // texto; el resto del parche se aplica solo en memoria y en este navegador, y se avisa con partial:true.
      const rest = res.partial ? Object.fromEntries(Object.entries(built.db).filter(([k]) => !LEGACY_COLUMNS.includes(k))) : {};
      const fromDb = res.row ? { ...res.row } : Object.fromEntries(Object.entries(built.db).filter(([k]) => LEGACY_COLUMNS.includes(k)));
      const merged = { ...latest, ...fromDb, ...rest };
      // Identidad, alta, autoría y archivo no cambian al editar: se conservan tal como estaban (el autor de pantalla se resuelve con los
      // perfiles al cargar, no con lo que devuelva la fila). La ubicación de pantalla se resuelve con lo guardado en este navegador.
      for (const key of PROTECTED_FIELDS) { if (key in latest) merged[key] = latest[key]; else delete merged[key]; }
      if (built.mapTouched) {
        // Solo cuando la persona tocó la ubicación se escribe en este navegador (y nunca se pierden las de otras fotos).
        service.saveStoredMap(cur.id, { label: merged.map_location, lat: merged.map_lat, lng: merged.map_lng });
      } else {
        merged.map_location = latest.map_location; merged.map_lat = latest.map_lat; merged.map_lng = latest.map_lng;
      }
      const [item] = prepareRows([merged], new Map([[String(cur.id), latest]]));
      if (item === latest) return { ok: true, item, partial: !!res.partial, unchanged: true, ...ignoredOut };
      const items = state.items.map((it) => (String(it.id) === String(cur.id) ? item : it));
      dataVersion++;
      commit({ items, byId: indexById(items) });
      emitItems();
      if (built.mapTouched || 'place' in built.db) emitFocusPlace(item);
      return { ok: true, item, partial: !!res.partial, ...ignoredOut };
    } catch (e) {
      console.warn('No se pudo actualizar el recuerdo:', e?.message || e);
      return fail(MESSAGES.saveFailed, errCode(e) || 'update_failed');
    }
  }

  /**
   * Borra un recuerdo (sin borrado optimista). 1) borra la fila y comprueba filas afectadas; si no se borró nada → ok:false y NO se
   * toca el archivo. 2) solo entonces quita el archivo (y sus derivados v2) si ningún otro recuerdo lo usa. 3) actualiza el estado.
   */
  async function deletePhoto(id) {
    try {
      const cur = get(id);
      if (!cur) return fail(MESSAGES.notFound, 'not_found');
      const res = await service.deletePhoto(cur.id);
      if (!res.ok) return fail(res.error?.code === 'auth_required' ? MESSAGES.authRequired : (res.error?.code === 'not_deleted' ? res.error.message : MESSAGES.deleteFailed), res.error?.code || 'delete_failed');
      // La fila ya no existe: se actualiza el estado ANTES de tocar el archivo, para que un fallo de Storage no deje un recuerdo fantasma.
      const path = String(cur.path || '').trim();
      const shared = !!path && state.items.some((it) => it !== cur && String(it.path || '').trim() === path);
      const items = state.items.filter((it) => String(it.id) !== String(cur.id));
      dataVersion++;
      commit({ items, byId: indexById(items) });
      emitItems();
      let fileRemoved = false; let warning;
      if (path && !shared) {
        const stem = path.replace(/\.[a-z0-9]+$/i, '');
        const files = cur._v2 ? [path, `${stem}-1440.webp`, `${stem}-480.webp`] : [path];
        const rm = await service.removeFile(files);
        fileRemoved = !!rm.ok && (rm.removed || []).includes(path);
        if (!rm.ok) {
          warning = 'El recuerdo se borró, pero su archivo no pudo quitarse del almacenamiento.';
          console.warn('El recuerdo se borró, pero su archivo quedó en Storage.');
        }
      }
      return { ok: true, fileRemoved, ...(warning ? { warning } : {}) };
    } catch (e) {
      console.warn('No se pudo borrar el recuerdo:', e?.message || e);
      return fail(MESSAGES.deleteFailed, errCode(e) || 'delete_failed');
    }
  }

  /* ── Álbumes independientes (Misión 03.1; docs/albums-migracion.md, docs/gallery-architecture.md §13) ───────────────────────────
   * Dos modos, según la base de datos (se deduce de la primera página de `photos`, sin peticiones extra):
   *  · v2 (migrada): `photos.title` + `photos.album_id` + tabla `albums` (se carga PEREZOSAMENTE con ensureAlbums, una sola petición).
   *  · legacy (sin migrar): `album` es nombre y agrupación a la vez, como siempre; los álbumes se derivan de los valores distintos
   *    (id `legacy:<nombre normalizado>`, `legacy: true`) y no se puede crear/renombrar/mover nada (independentAlbums = false).
   * Las mutaciones de álbumes son OPTIMISTAS con reversión si el servidor las rechaza; `superGallery:items` y `superGallery:albums` se
   * emiten solo con datos CONFIRMADOS. Renombrar un álbum solo escribe en `albums` (jamás en `photos`). */
  const albumSvc = deps.albumService || (deps.service ? createAlbumService({ photos: deps.service }) : albumService);
  const collator = new Intl.Collator('es', { sensitivity: 'base', numeric: true });
  const normAlbum = (row) => frozen({
    id: String(row.id), name: String(row.name ?? '').trim(), description: nullish(row.description) ? null : String(row.description),
    coverPhotoId: nullish(row.cover_photo_id) ? null : row.cover_photo_id, createdAt: row.created_at ?? null, updatedAt: row.updated_at ?? null, createdBy: row.created_by ?? null,
  });
  const sameVal = (a, b) => String(a ?? '') === String(b ?? '');
  const rawAlbum = (id) => state.albums.raw.find((a) => a.id === String(id)) || null;

  const albumMemo = { items: null, raw: null, indep: null, value: null };
  /** { list, byId } de los álbumes con su cantidad real y su portada resuelta. Memoizado por (recuerdos, álbumes, modo). */
  function albumListFor(s) {
    const indep = s.capabilities.independentAlbums;
    if (albumMemo.items === s.items && albumMemo.raw === s.albums.raw && albumMemo.indep === indep) return albumMemo.value;
    const members = new Map();
    for (const it of s.items) {
      const k = typeof it._ak === 'string' ? it._ak : albumKeyOf(it, { independentAlbums: indep });
      if (!k) continue;
      let m = members.get(k);
      if (!m) { m = []; members.set(k, m); }
      m.push(it);
    }
    let list;
    if (indep) {
      list = s.albums.raw.map((a) => {
        const m = members.get(a.id) || [];
        const cov = resolveCover(a.coverPhotoId, m);
        return frozen({ id: a.id, name: a.name, description: a.description, coverPhotoId: cov.id, coverExplicit: cov.explicit, count: m.length, createdAt: a.createdAt, legacy: false });
      });
    } else {
      list = [...members.entries()].map(([k, m]) => {
        const spell = new Map();
        for (const it of m) { const t = String(it.album ?? '').trim(); spell.set(t, (spell.get(t) || 0) + 1); }
        let name = ''; let n = 0;
        for (const [t, c] of spell) if (c > n || (c === n && t < name)) { name = t; n = c; }
        const cov = resolveCover(null, m);
        return frozen({ id: k, name, description: null, coverPhotoId: cov.id, coverExplicit: false, count: m.length, createdAt: null, legacy: true });
      });
    }
    list.sort((a, b) => collator.compare(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const value = { list: Object.freeze(list), byId: new Map(list.map((a) => [a.id, a])) };
    Object.assign(albumMemo, { items: s.items, raw: s.albums.raw, indep, value });
    return value;
  }

  const albums = () => albumListFor(state).list;
  const albumById = (id) => (nullish(id) ? null : albumListFor(state).byId.get(String(id)) || null);
  const albumIdOf = (item) => {
    if (!item) return null;
    const k = typeof item._ak === 'string' ? item._ak : albumKeyOf(item, state.capabilities);
    return k || null;
  };
  const albumOf = (item) => { const id = albumIdOf(item); return id ? albumById(id) : null; };
  const titleOfItem = (item) => (typeof item?._title === 'string' ? item._title : titleOf(item, state.capabilities));
  const capabilities = () => state.capabilities;
  const albumLabel = (value) => (value === NO_ALBUM_KEY ? 'Sin álbum' : (albumById(value)?.name || ''));
  const unalbumedMemo = { items: null, value: null };
  /** Recuerdos SIN álbum (todos, sin filtros). La vista Álbumes no los agrupa: decide cómo mostrarlos (o filtra con query.album = NO_ALBUM_KEY). */
  function unalbumed() {
    if (unalbumedMemo.items !== state.items) {
      unalbumedMemo.items = state.items;
      unalbumedMemo.value = Object.freeze(state.items.filter((it) => !albumIdOf(it)));
    }
    return unalbumedMemo.value;
  }

  function emitAlbums() {
    if (!win?.dispatchEvent) return;
    const detail = { albums: albums() };
    try { win.dispatchEvent(typeof CustomEvent === 'function' ? new CustomEvent('superGallery:albums', { detail }) : { type: 'superGallery:albums', detail }); } catch (e) { console.error('Error en un oyente de superGallery:albums:', e?.message); }
  }

  /** Reemplaza la lista de álbumes (y opcionalmente el estado de carga) con UNA notificación. */
  function setRaw(raw, extra = {}) {
    albumsRev++;
    return commit({ albums: frozen({ ...state.albums, ...extra, raw: Object.freeze(raw) }) });
  }

  /** Recalcula los campos derivados de todos los recuerdos (el modo cambió después de cargar). */
  function reprepareItems() {
    const caps = currentCaps();
    const items = state.items.map((it) => prepareItem(it, caps));
    commit({ items, byId: indexById(items), capabilities: capsObject() });
  }

  const albumUnsupported = () => ({ ok: true, supported: false, status: 'unsupported', albums: albums() });

  async function loadAlbums() {
    await init();
    if (service.getSchema?.() === 'legacy' || albumsTable === 'missing') {
      if (state.albums.status !== 'unsupported') setRaw([], { status: 'unsupported', error: null });
      return albumUnsupported();
    }
    const seq = ++albumsSeq;
    if (state.albums.status !== 'loading') commit({ albums: frozen({ ...state.albums, status: 'loading', error: null }) });
    const res = await albumSvc.fetchAlbums();
    if (seq !== albumsSeq) return { ok: true, stale: true, supported: state.capabilities.independentAlbums, status: state.albums.status, albums: albums() };
    if (res.missing) {
      albumsTable = 'missing';
      service.setSchema?.('legacy');
      setRaw([], { status: 'unsupported', error: null });
      reprepareItems();
      return albumUnsupported();
    }
    if (!res.ok) {
      console.warn('No se pudieron cargar los álbumes:', res.error?.message || res.error);
      commit({ albums: frozen({ ...state.albums, status: 'error', error: MESSAGES.albumsLoadFailed }) });
      albumsPromise = null; // permite reintentar
      return { ok: false, supported: state.capabilities.independentAlbums, status: 'error', error: MESSAGES.albumsLoadFailed, code: res.code || 'albums_load_failed' };
    }
    albumsTable = 'ok';
    const before = state.capabilities;
    if (service.getSchema?.() === null) service.setSchema?.('v2');
    setRaw((res.data || []).map(normAlbum), { status: 'ready', error: null });
    if (capsObject() !== before) reprepareItems();
    emitAlbums();
    return { ok: true, supported: true, status: 'ready', albums: albums() };
  }

  /**
   * Carga los álbumes UNA vez (petición cacheada; nunca se llama en el arranque ni en Inicio: solo al abrir Álbumes, el editor o un selector).
   * Devuelve { ok, supported, status, albums }. En legacy no hace ninguna petición (supported:false). Con { force:true } vuelve a leer.
   */
  function ensureAlbums({ force = false } = {}) {
    if (force || !albumsPromise) albumsPromise = loadAlbums().catch((e) => { albumsPromise = null; console.warn('No se pudieron cargar los álbumes:', e?.message || e); return { ok: false, supported: state.capabilities.independentAlbums, status: 'error', error: MESSAGES.albumsLoadFailed, code: 'albums_load_failed' }; });
    return albumsPromise;
  }

  /** Antes de escribir álbumes: sesión, álbumes cargados y esquema v2. null = adelante; si no, el fallo ya armado. */
  async function albumsWriteReady() {
    if (!state.session.authed) return fail(MESSAGES.authRequired, 'auth_required');
    const r = await ensureAlbums();
    if (!r.ok) return fail(r.error || MESSAGES.albumsLoadFailed, r.code || 'albums_load_failed');
    if (!state.capabilities.independentAlbums) return fail(MESSAGES.albumsUnavailable, 'albums_unavailable');
    return null;
  }

  const albumError = (res) => {
    const code = res.error?.code || res.code;
    if (code === 'auth_required') return MESSAGES.authRequired;
    if (['duplicate_name', 'album_missing', 'not_updated', 'not_deleted', 'invalid_cover', 'invalid_empty', 'invalid_too_long', 'invalid_description'].includes(code)) return res.error?.message || MESSAGES.albumSaveFailed;
    return MESSAGES.albumSaveFailed;
  };

  /** Crea un álbum vacío { name, description? }. No es optimista (el identificador lo pone la base de datos). → { ok, album } | { ok:false, error, code }. */
  async function createAlbum({ name, description } = {}) {
    const pre = await albumsWriteReady();
    if (pre) return pre;
    const n = validateAlbumName(name, state.albums.raw);
    if (!n.ok) return fail(n.error, n.code === 'duplicate' ? 'duplicate_name' : 'invalid_name', n.duplicateId ? { duplicateId: n.duplicateId } : {});
    const d = validateAlbumDescription(description);
    if (!d.ok) return fail(d.error, 'invalid_description');
    try {
      const res = await albumSvc.createAlbum({ name: n.name, description: d.value });
      if (!res.ok) return fail(albumError(res), res.code || 'create_failed');
      const row = normAlbum(res.data);
      setRaw([...state.albums.raw.filter((a) => a.id !== row.id), row]);
      emitAlbums();
      return { ok: true, album: albumById(row.id) };
    } catch (e) {
      console.warn('No se pudo crear el álbum:', e?.message || e);
      return fail(MESSAGES.albumSaveFailed, errCode(e) || 'create_failed');
    }
  }

  /**
   * Cambia nombre, descripción y/o portada de un álbum ({ name, description, cover_photo_id|coverPhotoId }). Optimista, con reversión.
   * NO escribe nada en `photos`: los nombres de los recuerdos (title) no se tocan al renombrar. → { ok, album, unchanged? } | { ok:false, error, code }.
   */
  async function updateAlbum(id, patch = {}) {
    const pre = await albumsWriteReady();
    if (pre) return pre;
    const cur = rawAlbum(id);
    if (!cur) return fail(MESSAGES.albumNotFound, 'not_found');
    const src = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {};
    const next = {}; const db = {};
    if (src.name !== undefined) {
      const n = validateAlbumName(src.name, state.albums.raw, { exceptId: cur.id });
      if (!n.ok) return fail(n.error, n.code === 'duplicate' ? 'duplicate_name' : 'invalid_name', n.duplicateId ? { duplicateId: n.duplicateId } : {});
      if (n.name !== cur.name) { next.name = n.name; db.name = n.name; }
    }
    if (src.description !== undefined) {
      const d = validateAlbumDescription(src.description);
      if (!d.ok) return fail(d.error, 'invalid_description');
      if (d.value !== cur.description) { next.description = d.value; db.description = d.value; }
    }
    const coverKey = src.cover_photo_id !== undefined ? 'cover_photo_id' : (src.coverPhotoId !== undefined ? 'coverPhotoId' : null);
    if (coverKey) {
      const c = nullish(src[coverKey]) ? null : src[coverKey];
      if (c !== null) {
        const it = get(c);
        if (!it || albumIdOf(it) !== cur.id || !it.url) return fail(MESSAGES.coverNotInAlbum, 'invalid_cover');
      }
      if (!sameVal(c, cur.coverPhotoId)) { next.coverPhotoId = c; db.cover_photo_id = c; }
    }
    if (!Object.keys(db).length) return { ok: true, unchanged: true, album: albumById(cur.id) };
    const swap = (row) => state.albums.raw.map((a) => (a.id === cur.id ? row : a));
    setRaw(swap(frozen({ ...cur, ...next }))); // optimista
    try {
      const res = await albumSvc.updateAlbum(cur.id, db);
      if (!res.ok) {
        const now = rawAlbum(cur.id);
        if (now) { // reversión: solo lo que sigue valiendo lo optimista (un cambio posterior no se pisa)
          const back = { ...now };
          for (const k of Object.keys(next)) if (sameVal(now[k], next[k])) back[k] = cur[k];
          setRaw(swap(frozen(back)));
        }
        return fail(albumError(res), res.code || 'update_failed');
      }
      const now = rawAlbum(cur.id);
      if (now && res.data?.updated_at && now.updatedAt !== res.data.updated_at) setRaw(swap(frozen({ ...now, updatedAt: res.data.updated_at })));
      emitAlbums();
      return { ok: true, album: albumById(cur.id) };
    } catch (e) {
      console.warn('No se pudo actualizar el álbum:', e?.message || e);
      return fail(MESSAGES.albumSaveFailed, errCode(e) || 'update_failed');
    }
  }

  /** Portada elegida de un álbum (debe ser un recuerdo de ese álbum). `null` = volver a la portada derivada. Una petición a `albums`. */
  function setAlbumCover(albumId, photoId) { return updateAlbum(albumId, { cover_photo_id: nullish(photoId) ? null : photoId }); }

  /**
   * Elimina el ÁLBUM, nunca sus recuerdos: quedan sin álbum (la base de datos pone album_id en NULL) y conservan su nombre. Optimista con reversión.
   * → { ok, unassigned } | { ok:false, error, code }.
   */
  async function deleteAlbum(id) {
    const pre = await albumsWriteReady();
    if (pre) return pre;
    const cur = rawAlbum(id);
    if (!cur) return fail(MESSAGES.albumNotFound, 'not_found');
    const caps = currentCaps();
    const ids = new Set(state.items.filter((it) => albumIdOf(it) === cur.id).map((it) => String(it.id)));
    const items = ids.size ? state.items.map((it) => (ids.has(String(it.id)) ? prepareItem({ ...it, album_id: null }, caps) : it)) : state.items;
    if (ids.size) dataVersion++;
    albumsRev++;
    commit({ albums: frozen({ ...state.albums, raw: Object.freeze(state.albums.raw.filter((a) => a.id !== cur.id)) }), ...(ids.size ? { items, byId: indexById(items) } : {}) });
    try {
      const res = await albumSvc.deleteAlbum(cur.id);
      if (!res.ok) {
        const back = state.items.map((it) => (ids.has(String(it.id)) && albumIdOf(it) === null ? prepareItem({ ...it, album_id: cur.id }, caps) : it));
        if (ids.size) dataVersion++;
        albumsRev++;
        commit({ albums: frozen({ ...state.albums, raw: Object.freeze([...state.albums.raw, cur]) }), ...(ids.size ? { items: back, byId: indexById(back) } : {}) });
        return fail(res.error?.code === 'auth_required' ? MESSAGES.authRequired : (res.code === 'not_deleted' ? res.error.message : MESSAGES.albumDeleteFailed), res.code || 'delete_failed');
      }
      if (ids.size) emitItems();
      emitAlbums();
      return { ok: true, unassigned: ids.size };
    } catch (e) {
      console.warn('No se pudo eliminar el álbum:', e?.message || e);
      return fail(MESSAGES.albumDeleteFailed, errCode(e) || 'delete_failed');
    }
  }

  /**
   * Mueve recuerdos a un álbum (o los deja sin álbum con albumId = null). Escribe SOLO photos.album_id (el nombre del recuerdo no cambia), una
   * petición por lote. Optimista; si algún recuerdo no se guarda vuelve a su álbum anterior. Los que ya estaban en ese álbum se omiten.
   * → { ok, moved, skipped } | { ok:false, error, code, moved, failed, partial? }.
   */
  async function movePhotos(ids, albumId = null) {
    const pre = await albumsWriteReady();
    if (pre) return pre;
    const target = nullish(albumId) ? null : String(albumId);
    if (target !== null && !rawAlbum(target)) return fail(MESSAGES.albumNotFound, 'not_found');
    const wanted = [...new Set((Array.isArray(ids) ? ids : [ids]).filter((v) => !nullish(v)).map(String))];
    const todo = []; const prev = new Map(); let skipped = 0;
    for (const key of wanted) {
      const it = get(key);
      if (!it || albumIdOf(it) === target) { skipped++; continue; }
      todo.push(it.id); prev.set(String(it.id), it.album_id ?? null);
    }
    if (!todo.length) return { ok: true, moved: 0, skipped, unchanged: true };
    const caps = currentCaps();
    const apply = (list, pick, value) => list.map((it) => (pick.has(String(it.id)) ? prepareItem({ ...it, album_id: value(it) }, caps) : it));
    const all = new Set(todo.map(String));
    const first = apply(state.items, all, () => target);
    dataVersion++;
    commit({ items: first, byId: indexById(first) }); // optimista
    try {
      const res = await albumSvc.movePhotos(todo, target);
      const failedIds = new Set((res.data?.failedIds || (res.ok ? [] : todo)).map(String));
      if (failedIds.size) {
        const items = state.items.map((it) => (failedIds.has(String(it.id)) && sameVal(it.album_id, target) ? prepareItem({ ...it, album_id: prev.get(String(it.id)) ?? null }, caps) : it));
        dataVersion++;
        commit({ items, byId: indexById(items) });
      }
      const moved = todo.length - failedIds.size;
      if (moved > 0) emitItems();
      if (!failedIds.size) return { ok: true, moved, skipped };
      return fail(res.code === 'album_missing' ? res.error.message : (res.code === 'auth_required' ? MESSAGES.authRequired : MESSAGES.moveFailed), res.code || 'move_failed', { moved, failed: failedIds.size, skipped, partial: moved > 0 });
    } catch (e) {
      console.warn('No se pudieron mover los recuerdos:', e?.message || e);
      const items = state.items.map((it) => (all.has(String(it.id)) && sameVal(it.album_id, target) ? prepareItem({ ...it, album_id: prev.get(String(it.id)) ?? null }, caps) : it));
      dataVersion++;
      commit({ items, byId: indexById(items) });
      return fail(MESSAGES.moveFailed, errCode(e) || 'move_failed', { moved: 0, failed: todo.length, skipped });
    }
  }

  /** Campos de un recuerdo NUEVO según el modo: v2 → title y album_id; legacy → el nombre va a `album` (como siempre) y no hay álbum aparte. */
  function creationFields(fields) {
    const f = { ...(fields || {}) };
    if (state.capabilities.independentAlbums) {
      const id = f.album_id === undefined || f.album_id === null || f.album_id === '' ? null : String(f.album_id);
      delete f.album;
      return { ...f, title: f.title === undefined ? null : f.title, album_id: id && !isLegacyId(id) ? id : null };
    }
    const name = f.album !== undefined ? f.album : f.title;
    delete f.title; delete f.album_id;
    return { ...f, album: name };
  }

  /* ── Autenticación ────────────────────────────────────────────────────────────────────── */
  async function signIn(email, password) {
    const mail = String(email ?? '').trim();
    const secret = String(password ?? '');
    if (!mail || !secret) return fail('Escribe tu correo y tu contraseña.', 'missing');
    const res = await service.signIn(mail, secret);
    if (!res.ok) {
      // `error` lleva el texto técnico del servicio (la interfaz de sesión lo traduce a una frase clara): nunca se muestra tal cual.
      const bad = /invalid login|invalid_credentials|credentials/i.test(`${res.error?.message} ${res.error?.code}`);
      return fail(res.error?.message || MESSAGES.signInFailed, bad ? 'invalid_credentials' : (res.error?.code || 'sign_in_failed'), { message: bad ? MESSAGES.badCredentials : MESSAGES.signInFailed });
    }
    const s = await service.getSession();
    const changed = !sameUser(s, state.session);
    setSession({ authed: s.authed, userId: s.userId, email: s.email, displayName: profileName(s.userId) });
    await resolveDisplayName(s.userId).catch(() => {});
    if (changed && loadedOnce) refresh().catch(() => {}); // lo que se puede leer depende de la sesión (RLS)
    return { ok: true, session: state.session };
  }

  async function signOut() {
    const res = await service.signOut();
    if (!res.ok) return fail('No se pudo cerrar la sesión. Inténtalo de nuevo.', res.error?.code || 'sign_out_failed');
    const changed = state.session.authed;
    setSession({ authed: false, userId: null, email: null, displayName: null });
    if (changed && loadedOnce) refresh().catch(() => {});
    return { ok: true };
  }

  /**
   * Guarda el nombre con el que aparece la persona (perfil propio). Actualiza la sesión y los recuerdos suyos y avisa a Notas.
   * Solo escribe en `profiles`: el nombre se actualiza en la VISUALIZACIÓN en memoria de los recuerdos que esa persona subió (el perfil manda
   * sobre `photos.author_name`), pero no se escribe nada en `photos` y el autor original (`created_by`) no cambia.
   */
  async function saveDisplayName(name) {
    const value = String(name ?? '').trim();
    if (!value) return fail(MESSAGES.nameRequired, 'missing');
    const s = state.session;
    if (!s.authed || !s.userId) return fail(MESSAGES.authRequired, 'auth_required');
    const res = await service.upsertProfile({ id: s.userId, email: s.email, display_name: value });
    if (!res.ok) return fail(res.error?.code === 'auth_required' ? MESSAGES.authRequired : 'No se pudo guardar el nombre. Inténtalo de nuevo.', res.error?.code || 'save_failed');
    profiles = [...profiles.filter((p) => String(p.id) !== String(s.userId)), { id: s.userId, email: s.email, display_name: value }];
    setSession({ ...state.session, displayName: value });
    const mine = (it) => String(it.created_by || it.author_id || it.user_id || '').trim() === String(s.userId);
    if (state.items.some((it) => mine(it) && it.author_name !== value)) {
      const items = state.items.map((it) => (mine(it) && it.author_name !== value ? prepareItem({ ...it, author_name: value }) : it));
      dataVersion++;
      commit({ items, byId: indexById(items) });
      emitItems();
    }
    if (win?.dispatchEvent) {
      const detail = { userId: s.userId, email: s.email, displayName: value };
      try { win.dispatchEvent(typeof CustomEvent === 'function' ? new CustomEvent('profile:name-updated', { detail }) : { type: 'profile:name-updated', detail }); } catch { /* sin oyentes */ }
    }
    return { ok: true, displayName: value };
  }

  /* ── Lugares (Misión 03.1 ampliada): catálogo DERIVADO de los recuerdos, sin tabla ni peticiones ─────────────── */
  /**
   * Catálogo de lugares (ver places.js): [{ key, name, variants, spellings, count, location }] ordenado por nombre.
   * Se deriva de `state.items`, se memoiza por esa lista (se recalcula solo cuando cambian los recuerdos) y NO hace peticiones.
   * Un lugar nuevo aparece aquí solo cuando un recuerdo guardado lo usa como `place`: crear un lugar en un formulario no escribe nada.
   */
  function places() {
    if (placesMemo && placesMemo.items === state.items && placesMemo.rev === placesRev) return placesMemo.value;
    const value = buildPlaceCatalog(state.items, { locationOf: locationResolver });
    placesMemo = { items: state.items, rev: placesRev, value };
    return value;
  }
  /** Qué hacer con lo escrito en Lugar: { kind:'existing'|'new'|'empty', ... } (ver places.resolvePlaceInput). No escribe nada. */
  const resolvePlace = (typed) => resolvePlaceInput(places(), typed);
  /** Coincidencias del catálogo mientras se escribe (ver places.matchPlaces). */
  const matchPlacesFor = (query, opts) => matchPlaces(places(), query, opts);
  /**
   * ¿Se pueden reutilizar las coordenadas del lugar elegido en este recuerdo? → { reusable, location, current, reason } (ver places.suggestLocation).
   * `item`: el recuerdo (objeto o id) o un borrador sin id (null/{} = sin ubicación). Nunca sugiere pisar una ubicación ya asignada.
   */
  function suggestLocationFor(item, placeName) {
    const it = item !== null && typeof item === 'object' ? item : (item === undefined || item === null || item === '' ? null : get(item));
    return suggestPlaceLocation(places(), it, placeName, { locationOf: locationResolver });
  }
  /** Registra (o quita, con null) el resolutor de ubicaciones guardadas en este navegador. Llamarlo otra vez invalida el catálogo. */
  function setLocationResolver(fn) {
    locationResolver = typeof fn === 'function' ? fn : null;
    placesRev++;
  }

  /* ── Suscripción ──────────────────────────────────────────────────────────────────────── */
  function subscribe(fn, { immediate = false } = {}) {
    listeners.add(fn);
    if (immediate) { try { fn(state, new Set(TRACKED)); } catch (e) { console.error('Error en un oyente del almacén:', e?.message); } }
    return () => listeners.delete(fn);
  }

  const api = {
    init, getState: () => state, subscribe, get,
    setQuery, clearFilters, setMode, openScope, closeScope, setDensity, reshuffle,
    groups,
    createPhotos, ingest, updatePhoto, deletePhoto, refresh,
    signIn, signOut, saveDisplayName,
    // Álbumes independientes (Misión 03.1)
    capabilities, ensureAlbums, albums, albumById, albumOf, albumIdOf, titleOf: titleOfItem, unalbumed, albumLabel,
    createAlbum, updateAlbum, deleteAlbum, movePhotos, setAlbumCover,
    NO_ALBUM_KEY,
    // Catálogo de lugares (Misión 03.1 ampliada)
    places, resolvePlace, matchPlaces: matchPlacesFor, suggestLocationFor, setLocationResolver,
  };

  return api;
}

/** Almacén de la aplicación. */
export const store = createStore();
