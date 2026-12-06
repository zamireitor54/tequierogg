// Servicio de CARTAS NUEVAS de Cartas 2.0 (Misión 04; docs/cartas-migracion.md). Habla con las tablas `letters`, `letter_photos`,
// `letter_favorites` y `letter_reads` (sql/cartas-nuevas.sql, NO ejecutada todavía) con el MISMO cliente de Supabase que photo-service
// (UN solo cliente), igual que app/gallery/album-service.js.
//
// Reglas:
//  · Sin el esquema (base de datos sin migrar) NADA se simula: cada operación devuelve { ok:false, code:'letters_unavailable' } y no se
//    escribe en ningún sitio (ni localStorage). Publicar sin persistencia real jamás parece haber funcionado.
//  · `capabilities()` es PEREZOSA y se cachea: no hay ninguna petición al arrancar; la primera llamada hace UNA sola lectura de `letters`.
//  · Las escrituras se rechazan aquí si no hay sesión (nunca basta un candado visual) y NO lanzan por errores esperables: devuelven
//    { ok, data, error, code, status } (error = { message, code, status }).
//  · Verifica filas afectadas: RLS puede filtrar una escritura sin dar error, y eso nunca se da por éxito.
//  · Borradores y cartas con publish_at futuro SOLO las ve su autor. Lo decide el RLS de la base de datos; aquí además se filtra del lado del
//    cliente (isVisibleTo) por si las políticas reales fueran más abiertas de lo previsto.
//  · Lista blanca de columnas: id, author_id, created_at y updated_at no se escriben jamás desde aquí (el autor sale de la sesión).
//  · Favoritos y lecturas guardan el id ESTABLE de texto de la carta ('c1-001', 'note-007' o el uuid de una carta nueva): así también valen
//    para los 603 mensajes históricos, que no son filas de `letters`.
import { photoService } from '../gallery/photo-service.js';
import { isDateKey } from './dates.js';

export const LETTER_KINDS = Object.freeze(['single', 'anniversary', 'monthly', 'dated']);
export const LETTER_STATUSES = Object.freeze(['draft', 'published']);
/** Columnas de `letters` que una edición puede escribir (status y publish_at los gobiernan saveDraft/publish). */
export const LETTER_WRITABLE_COLUMNS = Object.freeze(['title', 'body', 'kind', 'letter_date', 'chapter_id']);
/** Columnas que fija la base de datos o la sesión y no se editan. */
export const LETTER_PROTECTED_COLUMNS = Object.freeze(['id', 'author_id', 'created_at', 'updated_at']);
export const TITLE_MAX = 160;
export const BODY_MAX = 20000;
const ACCEPTED_INPUT = new Set(['id', 'title', 'body', 'kind', 'letterDate', 'letter_date', 'chapterId', 'chapter_id', 'photoIds']);
const STABLE_ID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
const MISSING_TABLE_RE = /could not find the table|relation .* does not exist|schema cache/i;

/** ¿El error dice que una tabla de cartas no existe (esquema sin migrar)? */
export function isMissingTableError(error) {
  const code = String(error?.code ?? '');
  if (code === 'PGRST205' || code === '42P01') return true;
  return MISSING_TABLE_RE.test(String(error?.message || '')) && /letter/i.test(String(error?.message || ''));
}

const normErr = (error, httpStatus = null) => {
  if (!error) return null;
  const message = String(error.message || 'Error desconocido');
  const out = { message, code: error.code ?? error.statusCode ?? null, status: Number(httpStatus) || Number(error.status) || Number(error.statusCode) || null };
  Object.defineProperty(out, 'toString', { value: () => message, enumerable: false });
  return out;
};
const failure = (error, extra = {}) => ({ ok: false, data: null, error, code: error?.code ?? null, status: error?.status ?? null, ...extra });
const problem = (message, code, status) => ({ message, code, status, toString() { return this.message; } });
const authRequired = () => problem('Necesitas iniciar sesión.', 'auth_required', 401);
const unavailable = () => problem('Las cartas nuevas todavía no están disponibles: falta preparar la base de datos.', 'letters_unavailable', 503);
const notFound = () => problem('Esa carta ya no está.', 'not_found', 404);
const notAllowed = (message = 'No tienes permiso para hacer eso con esa carta.') => problem(message, 'not_allowed', 403);
const nullish = (v) => v === null || v === undefined || v === '';

/** Traduce los errores de base de datos que importan a un código estable. */
function mapDbError(error, status) {
  const e = normErr(error, status);
  if (!e) return e;
  if (isMissingTableError(e)) return { ...unavailable(), detail: e.message };
  const code = String(e.code);
  if (code === '42501' || e.status === 401 || e.status === 403) return { ...notAllowed(), detail: e.message };
  if (code === '23514' || code === '22007' || code === '22P02') return { ...problem('La carta no cumple las reglas de la base de datos.', 'invalid_letter', 422), detail: e.message };
  if (code === '23503') return { ...problem('Ese capítulo o esa fotografía ya no existe.', 'invalid_reference', 409), detail: e.message };
  return e;
}

/** ¿Puede esta persona ver la fila? Autor: siempre. Los demás: solo publicadas y cuya fecha de publicación ya llegó. */
export function isVisibleTo(row, userId, nowMs = Date.now()) {
  if (!row || typeof row !== 'object') return false;
  if (userId && row.author_id === userId) return true;
  if (row.status !== 'published') return false;
  if (row.publish_at != null) {
    const t = Date.parse(row.publish_at);
    if (!Number.isFinite(t) || t > nowMs) return false;
  }
  return true;
}

/**
 * Fila de `letters` → Letter (la misma forma que content.js, más los campos propios de las cartas nuevas).
 *   { id, collection:'new-letters', title, text, body, dateKey?, order, number, kind, status, authorId, chapterId, publishAt, createdAt, updatedAt,
 *     photoIds, isDraft, isScheduled }
 * El nombre del autor NO viaja: se resuelve con el perfil (photoService.fetchProfileById + authorship.formatProfileLabel).
 */
export function letterFromRow(row, { photoIds = [], nowMs = Date.now(), order = 0 } = {}) {
  const publishMs = row.publish_at ? Date.parse(row.publish_at) : null;
  const out = {
    id: row.id, collection: 'new-letters', title: row.title ?? '', text: row.body ?? '', body: String(row.body ?? '').trim(), order, number: order + 1,
    kind: row.kind, status: row.status, authorId: row.author_id ?? null, chapterId: row.chapter_id ?? null,
    publishAt: row.publish_at ?? null, createdAt: row.created_at ?? null, updatedAt: row.updated_at ?? null,
    photoIds: [...photoIds], isDraft: row.status === 'draft', isScheduled: row.status === 'published' && publishMs !== null && publishMs > nowMs,
  };
  if (row.letter_date) out.dateKey = String(row.letter_date).slice(0, 10);
  return Object.freeze(out);
}

/** Valida y normaliza lo que escribe la persona. { ok, value } | { ok:false, error }. El texto NO se reescribe (solo el título pierde espacios de los extremos). */
export function validateLetterInput(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const title = typeof src.title === 'string' ? src.title.trim() : '';
  if (!title || title.length > TITLE_MAX) return { ok: false, error: problem(`Ponle un título a la carta (hasta ${TITLE_MAX} caracteres).`, 'invalid_title', 422) };
  const body = src.body;
  if (typeof body !== 'string' || body.trim() === '' || body.length > BODY_MAX) return { ok: false, error: problem(`La carta necesita un texto (hasta ${BODY_MAX} caracteres).`, 'invalid_body', 422) };
  const kind = nullish(src.kind) ? 'single' : src.kind;
  if (!LETTER_KINDS.includes(kind)) return { ok: false, error: problem('Ese tipo de carta no existe.', 'invalid_kind', 422) };
  const rawDate = src.letterDate !== undefined ? src.letterDate : src.letter_date;
  const letterDate = nullish(rawDate) ? null : rawDate;
  if (letterDate !== null && !isDateKey(letterDate)) return { ok: false, error: problem('Esa fecha no es válida.', 'invalid_date', 422) };
  if (kind === 'dated' && letterDate === null) return { ok: false, error: problem('Una carta con fecha necesita su fecha.', 'invalid_date', 422) };
  const rawChapter = src.chapterId !== undefined ? src.chapterId : src.chapter_id;
  const chapterId = nullish(rawChapter) ? null : String(rawChapter);
  return { ok: true, value: { title, body, kind, letter_date: letterDate, chapter_id: chapterId } };
}

/**
 * @param {object} [deps]
 * @param {object} [deps.photos]  Servicio con getClient() y getSession() (por omisión photo-service: el mismo cliente).
 * @param {() => number} [deps.now]  Reloj en milisegundos (las pruebas lo fijan).
 */
export function createLetterService(deps = {}) {
  const base = deps.photos || photoService;
  const clock = deps.now || (() => Date.now());
  let probe = null; // promesa de capabilities (solo se guarda una respuesta DEFINITIVA)

  async function session() {
    const s = await base.getSession();
    return s?.authed ? { userId: s.userId || null } : null;
  }

  /**
   * ¿Existe el esquema de cartas nuevas? UNA lectura de `letters` la primera vez (nunca al arrancar) y se cachea.
   *   { available, schema: 'v2'|'legacy'|'unknown', error? }
   *   · tabla ausente (PGRST205/42P01) → legacy, available:false.   · lectura permitida o rechazada por permisos → v2 (la tabla existe).
   *   · fallo de red u otro error → unknown, available:false y NO se cachea (se reintenta en la siguiente llamada).
   */
  function capabilities({ refresh = false } = {}) {
    if (probe && !refresh) return probe;
    const run = (async () => {
      try {
        const client = await base.getClient();
        const { error, status } = await client.from('letters').select('id').limit(1);
        if (!error) return { available: true, schema: 'v2', definitive: true };
        if (isMissingTableError(error)) return { available: false, schema: 'legacy', definitive: true };
        const e = normErr(error, status);
        if (String(e.code) === '42501' || e.status === 401 || e.status === 403) return { available: true, schema: 'v2', definitive: true, needsAuth: true };
        return { available: false, schema: 'unknown', definitive: false, error: e };
      } catch (e) {
        return { available: false, schema: 'unknown', definitive: false, error: normErr(e) };
      }
    })();
    probe = run;
    run.then((r) => { if (!r.definitive && probe === run) probe = null; });
    return run;
  }

  /** Sesión + esquema. { who } o { fail }. Sin sesión no se hace ninguna petición. */
  async function gate() {
    const who = await session();
    if (!who) return { fail: failure(authRequired()) };
    const caps = await capabilities();
    if (!caps.available) return { fail: failure(caps.schema === 'unknown' ? { ...unavailable(), detail: caps.error?.message } : unavailable(), { capabilities: caps }) };
    return { who };
  }

  async function photoIdsFor(client, ids) {
    const map = new Map(ids.map((id) => [id, []]));
    if (!ids.length) return map;
    const { data, error } = await client.from('letter_photos').select('letter_id,photo_id,position').in('letter_id', ids).order('position', { ascending: true });
    if (error) return map; // las fotos asociadas son accesorias: sin ellas la carta se lee igual
    for (const row of data || []) map.get(row.letter_id)?.push(row.photo_id);
    return map;
  }

  /** Sincroniza las fotos asociadas (diferencias: quita las que sobran, añade las nuevas). { ok } | { ok:false, error } */
  async function syncPhotos(client, letterId, photoIds) {
    const wanted = [...new Map((Array.isArray(photoIds) ? photoIds : []).filter((v) => !nullish(v)).map((v) => [String(v), v])).values()];
    const { data, error, status } = await client.from('letter_photos').select('photo_id').eq('letter_id', letterId);
    if (error) return { ok: false, error: mapDbError(error, status) };
    const current = new Set((data || []).map((r) => String(r.photo_id)));
    const keep = new Set(wanted.map(String));
    const drop = [...current].filter((id) => !keep.has(id));
    const add = wanted.filter((id) => !current.has(String(id)));
    if (drop.length) {
      const res = await client.from('letter_photos').delete().eq('letter_id', letterId).in('photo_id', drop).select('photo_id');
      if (res.error) return { ok: false, error: mapDbError(res.error, res.status) };
    }
    if (add.length) {
      const res = await client.from('letter_photos').insert(add.map((photo_id, i) => ({ letter_id: letterId, photo_id, position: current.size - drop.length + i }))).select('photo_id');
      if (res.error) return { ok: false, error: mapDbError(res.error, res.status) };
      if ((res.data || []).length !== add.length) return { ok: false, error: problem('No se pudieron asociar todas las fotografías.', 'not_saved', 403) };
    }
    return { ok: true };
  }

  /** Lee una carta por id tal como la ve esta persona (RLS + filtro del cliente). { row } | { fail } */
  async function readRow(client, id, who) {
    const { data, error, status } = await client.from('letters').select('*').eq('id', id).limit(1);
    if (error) return { fail: failure(mapDbError(error, status)) };
    const row = (data || [])[0];
    if (!row || !isVisibleTo(row, who.userId, clock())) return { fail: failure(notFound()) };
    return { row };
  }

  /**
   * Cartas visibles para esta persona, de la más reciente a la más antigua (por fecha de la carta y luego de creación).
   * @param {{ status?, kind?, chapterId?, from?, to?, mine?, limit?, withPhotos? }} [opts]  from/to: 'YYYY-MM-DD'.
   * @returns {{ ok, data: Letter[], truncated }}
   */
  async function list(opts = {}) {
    const g = await gate();
    if (g.fail) return g.fail;
    const o = opts && typeof opts === 'object' ? opts : {};
    const limit = Math.min(Math.max(Number(o.limit) || 500, 1), 1000);
    try {
      const client = await base.getClient();
      let q = client.from('letters').select('*').order('letter_date', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }).range(0, limit - 1);
      if (o.status) q = q.eq('status', o.status);
      if (o.kind) q = q.eq('kind', o.kind);
      if (o.chapterId) q = q.eq('chapter_id', o.chapterId);
      if (o.from) q = q.gte('letter_date', o.from);
      if (o.to) q = q.lte('letter_date', o.to);
      if (o.mine) q = q.eq('author_id', g.who.userId);
      const { data, error, status } = await q;
      if (error) return failure(mapDbError(error, status));
      const rows = (data || []).filter((r) => isVisibleTo(r, g.who.userId, clock()));
      const photos = o.withPhotos ? await photoIdsFor(client, rows.map((r) => r.id)) : new Map();
      const nowMs = clock();
      return { ok: true, data: rows.map((r, i) => letterFromRow(r, { photoIds: photos.get(r.id) || [], nowMs, order: i })), truncated: (data || []).length >= limit, error: null, status: 200 };
    } catch (e) { return failure(normErr(e)); }
  }

  /** Una carta (con sus fotos asociadas). not_found también cuando existe pero esta persona no puede verla (borrador ajeno, carta programada). */
  async function get(id) {
    const g = await gate();
    if (g.fail) return g.fail;
    if (nullish(id)) return failure(notFound());
    try {
      const client = await base.getClient();
      const r = await readRow(client, id, g.who);
      if (r.fail) return r.fail;
      const photos = await photoIdsFor(client, [r.row.id]);
      return { ok: true, data: letterFromRow(r.row, { photoIds: photos.get(r.row.id) || [], nowMs: clock() }), error: null, status: 200 };
    } catch (e) { return failure(normErr(e)); }
  }

  /** Escribe (crea o edita) la carta con el estado pedido. Interno de saveDraft y publish. */
  async function write(input, { publish, publishAt }) {
    const g = await gate();
    if (g.fail) return g.fail;
    const v = validateLetterInput(input);
    if (!v.ok) return failure(v.error);
    const nowMs = clock();
    let when = null; // publish_at: null = visible ya
    if (publish && publishAt !== undefined && publishAt !== null && publishAt !== '') {
      const t = publishAt instanceof Date ? publishAt.getTime() : Date.parse(publishAt);
      if (!Number.isFinite(t)) return failure(problem('Esa fecha de publicación no es válida.', 'invalid_publish_at', 422));
      if (t > nowMs) when = new Date(t).toISOString();
    }
    const id = nullish(input?.id) ? null : input.id;
    try {
      const client = await base.getClient();
      let row;
      let created = false;
      if (!id) {
        const payload = { ...v.value, status: publish ? 'published' : 'draft', publish_at: publish ? when : null, author_id: g.who.userId };
        const { data, error, status } = await client.from('letters').insert([payload]).select('*').single();
        if (error) return failure(mapDbError(error, status));
        if (!data) return failure(problem('No se pudo guardar la carta.', 'not_saved', 500));
        row = data; created = true;
      } else {
        const current = await readRow(client, id, g.who);
        if (current.fail) return current.fail;
        if (current.row.author_id !== g.who.userId) return failure(notAllowed('Solo quien escribió la carta puede cambiarla.'));
        if (!publish && current.row.status === 'published') return failure(notAllowed('Esa carta ya está publicada: edítala y vuelve a publicarla.'));
        const payload = { ...v.value, status: publish ? 'published' : 'draft', publish_at: publish ? when : null };
        const { data, error, status } = await client.from('letters').update(payload).eq('id', id).eq('author_id', g.who.userId).select('*');
        if (error) return failure(mapDbError(error, status));
        if (!(data || []).length) return failure(problem('No se pudo guardar: no hay permiso o la carta ya no existe.', 'not_updated', 403));
        row = data[0];
      }
      let photoIds = [];
      if (Array.isArray(input?.photoIds)) {
        const synced = await syncPhotos(client, row.id, input.photoIds);
        if (!synced.ok) return failure(synced.error, { data: letterFromRow(row, { nowMs }), partial: true });
        photoIds = input.photoIds;
      } else {
        photoIds = (await photoIdsFor(client, [row.id])).get(row.id) || [];
      }
      const ignored = Object.keys(input || {}).filter((k) => !ACCEPTED_INPUT.has(k)); // p. ej. author_id o created_at: jamás se escriben
      return { ok: true, data: letterFromRow(row, { photoIds, nowMs }), created, scheduled: publish && when !== null, ignored, error: null, status: created ? 201 : 200 };
    } catch (e) { return failure(normErr(e)); }
  }

  /**
   * Guarda un BORRADOR (solo su autor lo ve). Sin `id` lo crea; con `id` lo edita (solo si es suyo y sigue siendo borrador).
   * @param {{ id?, title, body, kind?, letterDate?, chapterId?, photoIds? }} input
   */
  const saveDraft = (input) => write(input, { publish: false });

  /**
   * Publica. `publish(id)` publica un borrador propio; `publish({ id?, title, body, … }, { publishAt })` guarda y publica (o corrige y vuelve a
   * publicar una carta propia). `publishAt` en el futuro la PROGRAMA: queda publicada pero invisible para la otra persona hasta esa hora.
   * Sin esquema → letters_unavailable (nunca un éxito simulado).
   */
  async function publish(target, { publishAt } = {}) {
    if (typeof target === 'string' || typeof target === 'number') {
      const g = await gate();
      if (g.fail) return g.fail;
      try {
        const client = await base.getClient();
        const r = await readRow(client, target, g.who);
        if (r.fail) return r.fail;
        const row = r.row;
        return write({ id: row.id, title: row.title, body: row.body, kind: row.kind, letter_date: row.letter_date, chapter_id: row.chapter_id }, { publish: true, publishAt });
      } catch (e) { return failure(normErr(e)); }
    }
    return write(target, { publish: true, publishAt });
  }

  /** Borra una carta PROPIA (acción explícita; la interfaz debe pedir confirmación). Sus favoritos y lecturas se limpian en la base de datos. */
  async function remove(id) {
    const g = await gate();
    if (g.fail) return g.fail;
    if (nullish(id)) return failure(notFound());
    try {
      const client = await base.getClient();
      const r = await readRow(client, id, g.who);
      if (r.fail) return r.fail;
      if (r.row.author_id !== g.who.userId) return failure(notAllowed('Solo quien escribió la carta puede borrarla.'));
      const { data, error, status } = await client.from('letters').delete().eq('id', id).eq('author_id', g.who.userId).select('id');
      if (error) return failure(mapDbError(error, status));
      if (!(data || []).length) return failure(problem('No se pudo borrar: no hay permiso o la carta ya no existe.', 'not_deleted', 403));
      return { ok: true, data: { id }, error: null, status: 200 };
    } catch (e) { return failure(normErr(e)); }
  }

  /** Favoritos y lecturas: sesión + esquema + id estable válido. */
  async function withStableId(letterId, push) {
    const g = await gate();
    if (g.fail) return g.fail;
    if (typeof letterId !== 'string' || !STABLE_ID_RE.test(letterId)) return failure(notFound());
    try {
      const client = await base.getClient();
      return await push(client, g.who);
    } catch (e) { return failure(normErr(e)); }
  }

  /**
   * Favorita / quita de favoritas una carta (histórica o nueva) para esta persona. `want` fuerza el estado (true/false); sin él alterna.
   * @returns {{ ok, data: { id, favorite } }}
   */
  function toggleFavorite(letterId, want) {
    return withStableId(letterId, async (client, who) => {
      const found = await client.from('letter_favorites').select('letter_id').eq('user_id', who.userId).eq('letter_id', letterId).limit(1);
      if (found.error) return failure(mapDbError(found.error, found.status));
      const isFav = (found.data || []).length > 0;
      const desired = typeof want === 'boolean' ? want : !isFav;
      if (desired === isFav) return { ok: true, data: { id: letterId, favorite: isFav }, unchanged: true, error: null, status: 200 };
      if (desired) {
        const { error, status } = await client.from('letter_favorites').insert([{ user_id: who.userId, letter_id: letterId }]).select('letter_id');
        if (error && String(error.code) !== '23505') return failure(mapDbError(error, status)); // 23505: ya era favorita (otro dispositivo)
        return { ok: true, data: { id: letterId, favorite: true }, error: null, status: 200 };
      }
      const { data, error, status } = await client.from('letter_favorites').delete().eq('user_id', who.userId).eq('letter_id', letterId).select('letter_id');
      if (error) return failure(mapDbError(error, status));
      if (!(data || []).length) return failure(problem('No se pudo quitar de favoritas: no hay permiso.', 'not_updated', 403));
      return { ok: true, data: { id: letterId, favorite: false }, error: null, status: 200 };
    });
  }

  /** Marca una carta como leída para esta persona (idempotente: conserva la primera fecha). { ok, data: { id, read: true }, already? } */
  function markRead(letterId) {
    return withStableId(letterId, async (client, who) => {
      const { error, status } = await client.from('letter_reads').insert([{ user_id: who.userId, letter_id: letterId }]).select('letter_id');
      if (error && String(error.code) !== '23505') return failure(mapDbError(error, status));
      return { ok: true, data: { id: letterId, read: true }, already: !!error, error: null, status: 200 };
    });
  }

  async function ownList(table, dateCol) {
    const g = await gate();
    if (g.fail) return g.fail;
    try {
      const client = await base.getClient();
      const { data, error, status } = await client.from(table).select(`letter_id,${dateCol}`).eq('user_id', g.who.userId).order(dateCol, { ascending: false });
      if (error) return failure(mapDbError(error, status));
      return { ok: true, data: (data || []).map((r) => ({ id: r.letter_id, at: r[dateCol], atMs: Date.parse(r[dateCol]) || null })), error: null, status: 200 };
    } catch (e) { return failure(normErr(e)); }
  }
  /** Ids de las cartas favoritas de esta persona: { ok, data: [{ id, at, atMs }] }. */
  const listFavorites = () => ownList('letter_favorites', 'created_at');
  /** Ids de las cartas leídas de esta persona: { ok, data: [{ id, at, atMs }] }. */
  const listReads = () => ownList('letter_reads', 'read_at');

  /** Adaptador para app/letters/read-state.js (attachRemote): el estado de lectura por usuario cuando exista la tabla. */
  function readRemote() {
    const raise = (r) => { throw Object.assign(new Error(r.error?.message || 'No se pudo sincronizar la lectura'), { code: r.code }); };
    return {
      async list() { const r = await listReads(); if (!r.ok) raise(r); return r.data.map((x) => ({ id: x.id, readAt: x.atMs ?? undefined })); },
      async mark(id) { const r = await markRead(id); if (!r.ok) raise(r); return r; },
    };
  }

  return { capabilities, list, get, saveDraft, publish, remove, toggleFavorite, markRead, listFavorites, listReads, readRemote };
}

/** Instancia de la aplicación (usa el cliente único de photo-service). Crearla NO hace ninguna petición. */
export const letterService = createLetterService();
