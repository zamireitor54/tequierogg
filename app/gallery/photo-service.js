// Servicio de datos de Recuerdos 2.0 (docs/gallery-architecture.md §5 «photo-service»).
// Único lugar que habla con Supabase para las fotos: carga el SDK, crea UN solo cliente (que comparten los demás servicios), lee y escribe
// `photos` y `profiles` y mueve archivos del bucket `recuerdos`. Reglas (las mismas de 1.0 + las de la Misión 03):
//   · Consultas idénticas a las de la primera versión: photos → select('*') ordenado por created_at desc; profiles → 'id, email, display_name'.
//     (Se pagina de 1000 en 1000 por si algún día hay más: PostgREST corta ahí en silencio. El orden añade `id` solo para desempatar.)
//   · Las escrituras se rechazan aquí si no hay sesión (nunca basta un candado visual) y NO lanzan por errores esperables:
//     devuelven { ok, data, error, ... } (data = fila o filas; error = { message, code, status }).
//   · Esquema antiguo: si PostgREST dice «column … / schema cache», se reintenta con las columnas mínimas y se AVISA con partial:true
//     (nunca se da por completo un guardado que no lo fue). No se cambia el esquema.
//   · Borrar verifica filas afectadas: si RLS filtró el borrado no hay «éxito» falso. El archivo lo borra quien llama, después.
import { photoAccessReady } from '../services/photo-access.js';
import { SUPABASE } from '../config.js';
import { ENV } from '../env.js';
import { guardedFetch } from '../services/read-only.js';
import { supabaseSdk } from '../services/vendor.js';
import { formatProfileLabel } from './authorship.js';

export { formatProfileLabel }; // contrato público heredado: ahora vive en authorship.js (puro) y se reexporta aquí
export const BUCKET = 'recuerdos';
export const LOCATION_STORAGE_KEYS = Object.freeze({ labels: 'zamge-photo-map-locations-v1', points: 'zamge-photo-map-points-v1' });
const PAGE_SIZE = 1000;

/**
 * Columnas que se pueden escribir al CREAR una fila en `photos` (todas las demás se descartan; `id` y `created_at` los pone la base de
 * datos). La autoría (`created_by`, `author_*`) y el archivo (`url`, `path`) se fijan aquí y NUNCA más (ver UPDATABLE_COLUMNS).
 */
export const PERSISTED_COLUMNS = Object.freeze(['url', 'path', 'place', 'map_location', 'map_lat', 'map_lng', 'date', 'caption', 'album', 'title', 'album_id', 'created_by', 'author_email', 'author_name']);
/**
 * Lista BLANCA de columnas que puede cambiar una EDICIÓN. Es la defensa de la capa de datos: aunque algún llamador mande el autor, la
 * fecha de alta, el id o el archivo, `updatePhoto` los descarta (ninguna columna de PROTECTED_FIELDS puede estar aquí; lo vigila una prueba).
 */
export const UPDATABLE_COLUMNS = Object.freeze(['place', 'map_location', 'map_lat', 'map_lng', 'date', 'caption', 'album', 'title', 'album_id']);
/**
 * Misión 03.1 (álbumes independientes). La lista efectiva depende del esquema detectado (ver getSchema):
 *  · v2: `title` (nombre del recuerdo) y `album_id` (álbum); `album` (texto histórico) NO se escribe nunca más (queda como respaldo).
 *  · legacy: solo `album` (nombre y agrupación a la vez); `title` y `album_id` no existen en la base de datos.
 *  · aún desconocido (tabla vacía y sin sondear): la unión (UPDATABLE_COLUMNS).
 */
export const UPDATABLE_COLUMNS_V2 = Object.freeze(UPDATABLE_COLUMNS.filter((c) => c !== 'album'));
export const UPDATABLE_COLUMNS_LEGACY = Object.freeze(UPDATABLE_COLUMNS.filter((c) => c !== 'title' && c !== 'album_id'));
const columnsFor = (schema, list) => (schema === 'v2' ? list.filter((c) => c !== 'album') : schema === 'legacy' ? list.filter((c) => c !== 'title' && c !== 'album_id') : list);
/** Lo único que acepta un esquema antiguo (como en 1.0). */
export const MINIMAL_COLUMNS = Object.freeze(['url', 'path', 'place', 'date', 'caption', 'album']);

const COLUMN_ERROR_RE = /column .*title|column .*album_id|column .*created_by|column .*author_email|column .*author_name|column .*map_location|column .*map_lat|column .*map_lng|schema cache|not exist/i;
/** ¿El error es de «columna que no existe» (esquema antiguo)? */
export function isSchemaColumnError(error) {
  return COLUMN_ERROR_RE.test(String(error?.message || ''));
}

/**
 * Error normalizado { message, code, status }. `status` es el HTTP si se conoce (null = no hubo respuesta: red caída o tiempo agotado).
 * String(error) devuelve el mensaje (upload-service compara texto).
 */
const normErr = (error, fallback = 'Error desconocido', httpStatus = null) => {
  if (!error) return null;
  const message = String(error.message || fallback);
  const out = { message, code: error.code ?? error.statusCode ?? null, status: Number(httpStatus) || Number(error.status) || Number(error.statusCode) || null };
  Object.defineProperty(out, 'toString', { value: () => message, enumerable: false });
  return out;
};
/** Resultado de fallo: { ok:false, data:null, error, code, status, ...extra } (code y status también arriba, como espera upload-service). */
const failure = (error, extra = {}) => ({ ok: false, data: null, error, code: error?.code ?? null, status: error?.status ?? null, ...extra });
const authRequired = () => ({ message: 'Necesitas iniciar sesión.', code: 'auth_required', status: 401, toString() { return this.message; } });
const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, k) && obj[k] !== undefined).map((k) => [k, obj[k]]));
const nullish = (v) => v === null || v === undefined || v === '';

/**
 * @param {object} [deps]  Inyectable para pruebas.
 * @param {object} [deps.client]       Cliente de Supabase ya creado (no carga el SDK).
 * @param {Function} [deps.loadSdk]    Carga el SDK (por omisión vendor.supabaseSdk).
 * @param {Function} [deps.createClient] (url, key) → cliente (por omisión window.supabase.createClient).
 * @param {object|null} [deps.win]     Objeto «window» (por omisión el global; null = sin window).
 * @param {object} [deps.storage]      localStorage (por omisión el global, si existe).
 */
export function createPhotoService(deps = {}) {
  const win = deps.win !== undefined ? deps.win : (typeof window !== 'undefined' ? window : null);
  const store = () => { try { return deps.storage || globalThis.localStorage || null; } catch { return null; } };
  let clientPromise = null;
  let activeClient = null;
  const profileCache = new Map();
  const authListeners = new Set();
  const insertListeners = new Set();
  let authSubscribed = false;
  // 'v2' | 'legacy' | null (aún desconocido). Se deduce de la primera página de `photos` (select('*') trae title y album_id si existen):
  // cero peticiones extra. El almacén también puede fijarlo (setSchema) cuando sondea la tabla `albums`.
  let schema = null;

  /* ── Cliente y sesión ────────────────────────────────────────────────────────────────────── */
  function attach(client) {
    activeClient = client;
    if (!authSubscribed && client?.auth?.onAuthStateChange) {
      authSubscribed = true;
      // Sin llamar a Supabase dentro del callback (puede bloquearse): se reparte fuera del turno actual.
      client.auth.onAuthStateChange((event, session) => {
        announceSession(session);
        for (const fn of [...authListeners]) setTimeout(() => { try { fn(event, session); } catch (e) { console.error('Error en un oyente de sesión:', e?.message); } }, 0);
      });
    }
  }

  /** La cabecera sigue la sesión sin cargar el SDK: escucha `zg:session`. */
  function announceSession(session) {
    if (typeof win?.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      win.dispatchEvent(new CustomEvent('zg:session', { detail: { signedIn: !!session } }));
    }
  }

  /** Un solo cliente para toda la aplicación. Rechaza si el SDK no se puede cargar (y permite reintentar). */
  function getClient() {
    if (!clientPromise) {
      clientPromise = (async () => {
        if (deps.client) { attach(deps.client); return deps.client; } // cliente inyectado (pruebas)
        if (!deps.createClient) await (deps.loadSdk ? deps.loadSdk() : supabaseSdk());
        const create = deps.createClient || (win?.supabase?.createClient ? (u, k, o) => win.supabase.createClient(u, k, o) : null);
        if (!create) throw new Error('El SDK de Supabase no está disponible.');
        const options = { auth: { storageKey: SUPABASE.storageKey } };
        // En un equipo de desarrollo no sale ninguna escritura, la pida quien la pida.
        if ((deps.env || ENV).readOnly) options.global = { fetch: guardedFetch((...a) => globalThis.fetch(...a), SUPABASE.url) };
        const client = create(SUPABASE.url, SUPABASE.publishableKey, options);
        attach(client);
        return client;
      })();
      clientPromise.catch(() => { clientPromise = null; });
    }
    return clientPromise;
  }

  /** { authed, userId, email } de la sesión actual (leída del almacenamiento del SDK). */
  async function getSession() {
    const none = { authed: false, userId: null, email: null };
    try {
      const client = await getClient();
      const { data } = await client.auth.getSession();
      const s = data?.session;
      return s ? { authed: true, userId: s.user?.id || null, email: s.user?.email || null } : none;
    } catch { return none; }
  }

  /** Se llama como fn(event, session) cuando cambia la sesión. Devuelve la función para dejar de escuchar. */
  function onAuthChange(fn) { authListeners.add(fn); return () => authListeners.delete(fn); }
  /** Se llama como fn(row, { partial }) tras CADA fila insertada con insertPhoto (el almacén la incorpora al estado). */
  function onInserted(fn) { insertListeners.add(fn); return () => insertListeners.delete(fn); }

  async function guard() {
    const s = await getSession();
    return s.authed ? null : failure(authRequired());
  }

  async function signIn(email, password) {
    try {
      const client = await getClient();
      const { data, error } = await client.auth.signInWithPassword({ email, password });
      if (error) return failure(normErr(error), { session: null });
      return { ok: true, session: data?.session || null, error: null };
    } catch (e) { return failure(normErr(e, 'No se pudo iniciar sesión'), { session: null }); }
  }

  async function signOut() {
    try {
      const client = await getClient();
      const { error } = await client.auth.signOut();
      return { ok: !error, error: normErr(error) };
    } catch (e) { return { ok: false, error: normErr(e, 'No se pudo cerrar la sesión') }; }
  }

  /* ── Lectura ────────────────────────────────────────────────────────────────────────────── */
  /** Todas las filas de `photos` (más nuevas primero). Lanza si la consulta falla: quien llama decide el estado de error. */
  async function fetchPhotos() {
    const client = await getClient();
    const rows = [];
    const seen = new Set();
    for (let from = 0; from < 1_000_000; from += PAGE_SIZE) {
      const { data, error } = await client.from('photos').select('*').order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, from + PAGE_SIZE - 1);
      if (error) throw Object.assign(new Error(error.message || 'Error cargando fotos'), normErr(error));
      const page = data || [];
      if (from === 0 && page.length) schema = ('title' in page[0] && 'album_id' in page[0]) ? 'v2' : 'legacy';
      for (const row of page) { const k = String(row.id); if (!seen.has(k)) { seen.add(k); rows.push(row); } }
      if (page.length < PAGE_SIZE) break;
    }
    if (!deps.client) await photoAccessReady();   // las fotos son privadas: no se entrega ninguna antes de poder firmarla (sw.js)
    return rows;
  }

  function cacheProfiles(list) {
    for (const p of list || []) if (p?.id) profileCache.set(String(p.id).trim(), p);
  }

  /** Perfiles (id, email, display_name). Nunca lanza: si falla devuelve [] (los autores se resuelven con lo que traiga cada foto). */
  async function fetchProfiles() {
    try {
      const client = await getClient();
      const { data, error } = await client.from('profiles').select('id, email, display_name').order('display_name', { ascending: true });
      if (error) { console.error('Error consultando profiles:', error.message || error); return []; }
      cacheProfiles(data);
      return data || [];
    } catch (e) { console.error('Error consultando profiles:', e?.message || e); return []; }
  }

  /** Un perfil por id (con caché en memoria: notes.js lo pide por cada nota). Nunca lanza. */
  async function fetchProfileById(userId) {
    const id = String(userId ?? '').trim();
    if (!id) return null;
    if (profileCache.has(id)) return profileCache.get(id);
    try {
      const client = await getClient();
      const { data, error } = await client.from('profiles').select('id, email, display_name').eq('id', id).maybeSingle();
      if (error) { console.error('Error consultando profile:', error.message || error); return null; }
      if (data) profileCache.set(id, data);
      return data || null;
    } catch (e) { console.error('Error consultando profile:', e?.message || e); return null; }
  }

  /** Crea o actualiza el nombre del perfil propio (upsert por id, como en 1.0). */
  async function upsertProfile({ id, email, display_name }) {
    const blocked = await guard();
    if (blocked) return blocked;
    try {
      const client = await getClient();
      const { error, status } = await client.from('profiles').upsert({ id, email, display_name }, { onConflict: 'id' });
      if (error) return failure(normErr(error, undefined, status));
      profileCache.set(String(id).trim(), { id, email, display_name });
      return { ok: true, data: { id, email, display_name }, error: null };
    } catch (e) { return failure(normErr(e)); }
  }

  /** Una fila por su ruta en Storage (para no duplicar tras una respuesta perdida). { ok, row|null }. */
  async function findByPath(path) {
    try {
      const client = await getClient();
      const { data, error } = await client.from('photos').select('*').eq('path', path).limit(1);
      if (error) return failure(normErr(error), { row: null });
      const row = (data || [])[0] || null;
      return { ok: true, row, data: row, error: null };
    } catch (e) { return failure(normErr(e), { row: null }); }
  }

  /* ── Ubicaciones guardadas en este navegador (claves heredadas de 1.0) ──────────────────────── */
  function readJson(key) {
    try { const raw = store()?.getItem(key); const v = raw ? JSON.parse(raw) : {}; return v && typeof v === 'object' ? v : {}; } catch { return {}; }
  }
  /** { labels: {id: texto}, points: {id: {lat, lng}} } — se lee UNA vez por carga (1.0 lo leía por cada foto). */
  function readStoredMap() { return { labels: readJson(LOCATION_STORAGE_KEYS.labels), points: readJson(LOCATION_STORAGE_KEYS.points) }; }

  /**
   * Guarda (o borra, si `loc` es null) la ubicación de UNA foto en este navegador. Solo debe llamarse cuando la persona la cambió:
   * nunca se pierden las ubicaciones existentes de otras fotos.
   */
  function saveStoredMap(id, loc) {
    const s = store();
    if (!s || nullish(id)) return false;
    const k = String(id);
    const labels = readJson(LOCATION_STORAGE_KEYS.labels);
    const points = readJson(LOCATION_STORAGE_KEYS.points);
    const label = String(loc?.label ?? '').trim();
    const lat = Number(loc?.lat); const lng = Number(loc?.lng);
    const okPoint = !!loc && !nullish(loc.lat) && !nullish(loc.lng) && Number.isFinite(lat) && Number.isFinite(lng);
    if (label) labels[k] = label; else delete labels[k];
    if (okPoint) points[k] = { lat, lng }; else delete points[k];
    try {
      s.setItem(LOCATION_STORAGE_KEYS.labels, JSON.stringify(labels));
      s.setItem(LOCATION_STORAGE_KEYS.points, JSON.stringify(points));
      return true;
    } catch { return false; }
  }

  /**
   * Resuelve autor y ubicación de cada fila igual que 1.0: el perfil manda sobre el nombre/correo guardados en la foto, y la ubicación
   * del mapa se completa desde este navegador solo si la base de datos no la trae y hay un punto guardado.
   */
  function normalizeRows(rows, profiles = []) {
    const byId = new Map();
    for (const p of profiles || []) byId.set(String(p?.id || '').trim(), p);
    const stored = readStoredMap();
    return (rows || []).map((row) => {
      const authorId = String(row.created_by || row.author_id || row.user_id || '').trim();
      const profile = byId.get(authorId);
      const key = String(row.id);
      const sp = stored.points[key];
      const spLat = sp ? Number(sp.lat) : NaN; const spLng = sp ? Number(sp.lng) : NaN;
      const point = Number.isFinite(spLat) && Number.isFinite(spLng) ? { lat: spLat, lng: spLng } : null;
      const location = point ? (String(stored.labels[key] || '').trim() || null) : null;
      return {
        ...row,
        author_name: profile?.display_name || row.author_name || row.uploaded_by_name || null,
        author_email: profile?.email || row.author_email || row.uploaded_by_email || null,
        map_location: row.map_location || location || null,
        map_lat: row.map_lat ?? point?.lat ?? null,
        map_lng: row.map_lng ?? point?.lng ?? null,
      };
    });
  }

  /* ── Escritura de `photos` ──────────────────────────────────────────────────────────────── */
  const clean = (obj) => pick(obj, PERSISTED_COLUMNS);

  /**
   * Inserta una foto. Devuelve { ok, row, data, partial?, dropped?, error, code, status }. Requiere sesión.
   * Con `fallback:true` y esquema antiguo reintenta con las columnas mínimas y marca partial:true (dropped = columnas con valor que
   * NO se guardaron). Por omisión NO reintenta: upload-service decide y lo anota él mismo, para no dar por completo un guardado parcial.
   */
  async function insertPhoto(row, { fallback = false } = {}) {
    const blocked = await guard();
    if (blocked) return { ...blocked, row: null };
    try {
      const client = await getClient();
      const payload = pick(clean(row), columnsFor(schema, PERSISTED_COLUMNS));
      let { data, error, status } = await client.from('photos').insert([payload]).select('*').single();
      let partial = false; let dropped = [];
      if (error && fallback && isSchemaColumnError(error)) {
        const minimal = pick(payload, MINIMAL_COLUMNS);
        dropped = Object.keys(payload).filter((k) => !(k in minimal) && !nullish(payload[k]));
        ({ data, error, status } = await client.from('photos').insert([minimal]).select('*').single());
        partial = true;
      }
      if (error) return failure(normErr(error, undefined, status), { row: null });
      for (const fn of [...insertListeners]) { try { fn(data, { partial }); } catch (e) { console.error('Error en un oyente de inserción:', e?.message); } }
      return { ok: true, row: data, data, partial, dropped, error: null };
    } catch (e) { return failure(normErr(e), { row: null }); }
  }

  /**
   * Actualiza columnas de UNA foto y comprueba filas afectadas (RLS puede filtrar sin dar error). Devuelve
   * { ok, row, data, partial?, dropped?, ignored, error }. Con esquema antiguo solo guarda place/date/album/caption y avisa con partial:true.
   * Solo escribe las columnas de UPDATABLE_COLUMNS: el autor, la fecha de alta, el id y el archivo (url, path) se descartan aquí aunque
   * el llamador los envíe (`ignored` lista lo descartado). Si no queda nada que escribir no sale ninguna petición (`unchanged:true`).
   */
  async function updatePhoto(id, patch, { fallback = true } = {}) {
    const blocked = await guard();
    if (blocked) return { ...blocked, row: null };
    try {
      const client = await getClient();
      const allowed = columnsFor(schema, UPDATABLE_COLUMNS);
      const payload = pick(patch, allowed);
      const ignored = patch && typeof patch === 'object' ? Object.keys(patch).filter((k) => !allowed.includes(k) && patch[k] !== undefined) : [];
      if (!Object.keys(payload).length) return { ok: true, row: null, data: null, unchanged: true, ignored, error: null };
      let { data, error, status } = await client.from('photos').update(payload).eq('id', id).select('*');
      let partial = false; let dropped = [];
      if (error && fallback && isSchemaColumnError(error)) {
        const minimal = pick(payload, ['place', 'date', 'album', 'caption']);
        dropped = Object.keys(payload).filter((k) => !(k in minimal) && !nullish(payload[k]));
        partial = true;
        if (Object.keys(minimal).length) ({ data, error, status } = await client.from('photos').update(minimal).eq('id', id).select('*'));
        else { data = null; error = null; }
      }
      if (error) return failure(normErr(error, undefined, status), { row: null });
      if (data !== null && (data || []).length === 0) return failure({ message: 'No se pudo guardar: no hay permiso o el recuerdo ya no existe.', code: 'not_updated', status: 403 }, { row: null });
      const row = data ? data[0] : null;
      return { ok: true, row, data: row, partial, dropped, ignored, error: null };
    } catch (e) { return failure(normErr(e), { row: null }); }
  }

  /** Borra la FILA de una foto y verifica filas afectadas. { ok, deleted, data } — ok:false si no se borró nada (RLS o ya no existe). No toca el archivo. */
  async function deletePhoto(id) {
    const blocked = await guard();
    if (blocked) return { ...blocked, deleted: 0 };
    try {
      const client = await getClient();
      const { data, error, status } = await client.from('photos').delete().eq('id', id).select('id');
      if (error) return failure(normErr(error, undefined, status), { deleted: 0 });
      const deleted = (data || []).length;
      if (!deleted) return failure({ message: 'No se pudo borrar: no hay permiso o el recuerdo ya no existe.', code: 'not_deleted', status: 403 }, { deleted: 0 });
      return { ok: true, deleted, data, error: null };
    } catch (e) { return failure(normErr(e), { deleted: 0 }); }
  }

  /* ── Storage ────────────────────────────────────────────────────────────────────────────── */
  /** URL pública de un objeto del bucket (síncrona: usa el cliente si ya existe; si no, la arma con la misma regla). */
  function publicUrl(path) {
    const client = activeClient || deps.client;
    try {
      const url = client?.storage?.from(BUCKET)?.getPublicUrl(path)?.data?.publicUrl;
      if (url) return url;
    } catch { /* se arma a mano */ }
    return `${SUPABASE.url}/storage/v1/object/public/${BUCKET}/${String(path).split('/').map(encodeURIComponent).join('/')}`;
  }

  /**
   * Sube un archivo al bucket. { ok, path, url, exists?, status?, error }. Si ya existe y no hay upsert → ok:false, exists:true, status:409:
   * quien llama decide si cuenta como subido (reintento idempotente). Requiere sesión.
   * Opciones: { contentType, upsert=false, cacheControl='3600' }. `signal` y `onProgress` se aceptan y se ignoran (supabase-js no los
   * soporta): el progreso real lo informa quien llama a partir de archivos confirmados.
   */
  async function uploadFile(path, blob, { contentType, upsert = false, cacheControl = '3600' } = {}) {
    const blocked = await guard();
    if (blocked) return { ...blocked, path };
    try {
      const client = await getClient();
      const body = contentType && blob && blob.type !== contentType && typeof Blob !== 'undefined' ? new Blob([blob], { type: contentType }) : blob;
      const { error } = await client.storage.from(BUCKET).upload(path, body, { upsert, cacheControl });
      if (error) {
        const status = Number(error.statusCode || error.status) || null;
        const exists = status === 409 || /already exists|duplicate/i.test(String(error.message || ''));
        return failure(normErr(error, undefined, exists ? 409 : status), { path, exists });
      }
      return { ok: true, path, url: publicUrl(path), exists: false, error: null };
    } catch (e) { return failure(normErr(e), { path, exists: false }); }
  }

  /** Borra uno o varios archivos del bucket. { ok, removed: string[] } (solo los que existían). Requiere sesión. */
  async function removeFile(paths) {
    const list = [].concat(paths || []).filter(Boolean);
    if (!list.length) return { ok: true, removed: [], error: null };
    const blocked = await guard();
    if (blocked) return { ...blocked, removed: [] };
    try {
      const client = await getClient();
      const { data, error } = await client.storage.from(BUCKET).remove(list);
      if (error) return failure(normErr(error), { removed: [] });
      return { ok: true, removed: (data || []).map((o) => o.name).filter(Boolean), error: null };
    } catch (e) { return failure(normErr(e), { removed: [] }); }
  }

  /** 'v2' | 'legacy' | null. */
  const getSchema = () => schema;
  const setSchema = (value) => { if (value === 'v2' || value === 'legacy' || value === null) schema = value; };

  return {
    getSchema, setSchema,
    getClient, getSession, onAuthChange, onInserted, signIn, signOut,
    fetchPhotos, fetchProfiles, fetchProfileById, upsertProfile, findByPath, normalizeRows, readStoredMap, saveStoredMap,
    insertPhoto, updatePhoto, deletePhoto, uploadFile, removeFile, publicUrl,
  };
}

/** Instancia de la aplicación. */
export const photoService = createPhotoService();
export const {
  getSchema, setSchema, getClient, getSession, onAuthChange, onInserted, signIn, signOut, fetchPhotos, fetchProfiles, fetchProfileById, upsertProfile,
  findByPath, normalizeRows, readStoredMap, saveStoredMap, insertPhoto, updatePhoto, deletePhoto, uploadFile, removeFile, publicUrl,
} = photoService;
