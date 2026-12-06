// Servicio de ÁLBUMES de Recuerdos 2.0 (Misión 03.1; docs/albums-migracion.md). Habla con la tabla `albums` y con la columna
// `photos.album_id` — nada más —, con el mismo cliente de Supabase que photo-service (UN solo cliente).
//
// Reglas (las mismas de photo-service):
//   · Las escrituras se rechazan aquí si no hay sesión (nunca basta un candado visual) y NO lanzan por errores esperables: devuelven
//     { ok, data, error, code, status } (error = { message, code, status }).
//   · Verifica filas afectadas: RLS puede filtrar una escritura sin dar error, y eso nunca se da por éxito.
//   · Lista blanca de columnas: solo `name`, `description` y `cover_photo_id` se pueden cambiar en un álbum; `id`, `created_by` y
//     `created_at` no (`updated_at` lo pone el servicio). `movePhotos` solo escribe `photos.album_id` (jamás título, autor, fecha, ubicación
//     ni archivo).
//   · Borrar un álbum NO borra recuerdos: la base de datos pone `album_id` en NULL (FK `on delete set null`).
//   · Mover varios recuerdos es UNA petición por lote (`id=in.(…)`, lotes de MOVE_BATCH_SIZE).
//   · Si la tabla `albums` no existe (base de datos sin migrar) `fetchAlbums` responde { ok:false, missing:true }: es el modo legacy.
import { photoService } from './photo-service.js';
import { validateAlbumName, validateAlbumDescription } from './memory-names.js';

/** Columnas de `albums` que una edición puede escribir. */
export const ALBUM_WRITABLE_COLUMNS = Object.freeze(['name', 'description', 'cover_photo_id']);
/** Columnas que se fijan al crear y no se editan. */
export const ALBUM_PROTECTED_COLUMNS = Object.freeze(['id', 'created_by', 'created_at', 'updated_at']);
/** Máximo de recuerdos por petición al mover en lote. */
export const MOVE_BATCH_SIZE = 100;

const nullish = (v) => v === null || v === undefined || v === '';
const MISSING_TABLE_RE = /could not find the table|relation .* does not exist|schema cache/i;

/** ¿El error dice que la tabla `albums` no existe (esquema sin migrar)? */
export function isMissingTableError(error) {
  const code = String(error?.code ?? '');
  if (code === 'PGRST205' || code === '42P01') return true;
  return MISSING_TABLE_RE.test(String(error?.message || '')) && /albums/i.test(String(error?.message || ''));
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
const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => obj && typeof obj === 'object' && Object.prototype.hasOwnProperty.call(obj, k) && obj[k] !== undefined).map((k) => [k, obj[k]]));

/** Traduce los errores de base de datos que importan (nombre repetido, álbum inexistente) a un código estable. */
function mapDbError(error, status) {
  const e = normErr(error, status);
  if (!e) return e;
  if (String(e.code) === '23505') return { ...problem('Ya existe un álbum con ese nombre.', 'duplicate_name', 409), detail: e.message };
  if (String(e.code) === '23503') return { ...problem('Ese álbum o esa fotografía ya no existe.', 'album_missing', 409), detail: e.message };
  return e;
}

/**
 * @param {object} [deps]
 * @param {object} [deps.photos]  Servicio con getClient() y getSession() (por omisión photo-service: el mismo cliente).
 */
export function createAlbumService(deps = {}) {
  const base = deps.photos || photoService;

  async function guard() {
    const s = await base.getSession();
    return s?.authed ? { userId: s.userId || null } : null;
  }

  /** Todos los álbumes (por nombre). { ok, data: rows[] } | { ok:false, missing:true } cuando la tabla no existe. Nunca lanza. */
  async function fetchAlbums() {
    try {
      const client = await base.getClient();
      const rows = [];
      for (let from = 0; from < 100000; from += 1000) {
        const { data, error, status } = await client.from('albums').select('*').order('name', { ascending: true }).range(from, from + 999);
        if (error) {
          const missing = isMissingTableError(error);
          return failure(normErr(error, status), { missing });
        }
        const page = data || [];
        rows.push(...page);
        if (page.length < 1000) break;
      }
      return { ok: true, data: rows, error: null, status: 200, missing: false };
    } catch (e) { return failure(normErr(e), { missing: false }); }
  }

  /** Crea un álbum vacío. { ok, data: fila }. El nombre repetido (sin distinguir mayúsculas) lo rechaza la base de datos como `duplicate_name`. */
  async function createAlbum({ name, description } = {}) {
    const who = await guard();
    if (!who) return failure(authRequired());
    const n = validateAlbumName(name, []);
    if (!n.ok) return failure(problem(n.error, `invalid_${n.code}`, 422));
    const d = validateAlbumDescription(description);
    if (!d.ok) return failure(problem(d.error, 'invalid_description', 422));
    try {
      const client = await base.getClient();
      const payload = { name: n.name, description: d.value, created_by: who.userId };
      const { data, error, status } = await client.from('albums').insert([payload]).select('*').single();
      if (error) return failure(mapDbError(error, status));
      return { ok: true, data, error: null, status: status || 201 };
    } catch (e) { return failure(normErr(e)); }
  }

  /**
   * Cambia nombre, descripción y/o portada de un álbum. { ok, data: fila, ignored, unchanged? }. `cover_photo_id: null` = quitar la portada elegida
   * (se usa la derivada). No toca ninguna fila de `photos`.
   */
  async function updateAlbum(id, patch = {}) {
    const who = await guard();
    if (!who) return failure(authRequired());
    if (nullish(id)) return failure(problem('Ese álbum ya no está.', 'not_found', 404));
    const src = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {};
    const payload = pick(src, ALBUM_WRITABLE_COLUMNS);
    const ignored = Object.keys(src).filter((k) => !ALBUM_WRITABLE_COLUMNS.includes(k) && src[k] !== undefined);
    if (!Object.keys(payload).length) return { ok: true, data: null, unchanged: true, ignored, error: null, status: 200 };
    if ('name' in payload) {
      const n = validateAlbumName(payload.name, []);
      if (!n.ok) return failure(problem(n.error, `invalid_${n.code}`, 422), { ignored });
      payload.name = n.name;
    }
    if ('description' in payload) {
      const d = validateAlbumDescription(payload.description);
      if (!d.ok) return failure(problem(d.error, 'invalid_description', 422), { ignored });
      payload.description = d.value;
    }
    if ('cover_photo_id' in payload && nullish(payload.cover_photo_id)) payload.cover_photo_id = null;
    payload.updated_at = new Date().toISOString();
    try {
      const client = await base.getClient();
      const { data, error, status } = await client.from('albums').update(payload).eq('id', id).select('*');
      if (error) return failure(mapDbError(error, status), { ignored });
      if (!(data || []).length) return failure(problem('No se pudo guardar: no hay permiso o el álbum ya no existe.', 'not_updated', 403), { ignored });
      return { ok: true, data: data[0], ignored, error: null, status: status || 200 };
    } catch (e) { return failure(normErr(e), { ignored }); }
  }

  /** Borra el ÁLBUM (no los recuerdos: quedan sin álbum por la FK `on delete set null`). Verifica filas afectadas. */
  async function deleteAlbum(id) {
    const who = await guard();
    if (!who) return failure(authRequired());
    if (nullish(id)) return failure(problem('Ese álbum ya no está.', 'not_found', 404));
    try {
      const client = await base.getClient();
      const { data, error, status } = await client.from('albums').delete().eq('id', id).select('id');
      if (error) return failure(normErr(error, status));
      if (!(data || []).length) return failure(problem('No se pudo borrar: no hay permiso o el álbum ya no existe.', 'not_deleted', 403));
      return { ok: true, data, error: null, status: status || 200 };
    } catch (e) { return failure(normErr(e)); }
  }

  /**
   * Mueve recuerdos a un álbum (o los deja sin álbum con `albumId = null`). Escribe SOLO `photos.album_id`, una petición por lote de
   * MOVE_BATCH_SIZE. Devuelve { ok, data: { updatedIds, failedIds }, partial?, error? }: `ok` solo si TODOS se actualizaron; si un lote
   * falla, los siguientes no se intentan y quedan en `failedIds` (`partial: true` si alguno sí se guardó).
   */
  async function movePhotos(ids, albumId) {
    const who = await guard();
    if (!who) return failure(authRequired(), { data: { updatedIds: [], failedIds: [] } });
    const list = [...new Map((Array.isArray(ids) ? ids : [ids]).filter((v) => !nullish(v)).map((v) => [String(v), v])).values()];
    const target = nullish(albumId) ? null : String(albumId);
    if (target && /^legacy:/.test(target)) return failure(problem('Ese álbum todavía no se puede usar.', 'albums_unavailable', 400), { data: { updatedIds: [], failedIds: list } });
    if (!list.length) return { ok: true, data: { updatedIds: [], failedIds: [] }, unchanged: true, error: null, status: 200 };
    const updated = new Set();
    let firstError = null;
    try {
      const client = await base.getClient();
      for (let i = 0; i < list.length && !firstError; i += MOVE_BATCH_SIZE) {
        const batch = list.slice(i, i + MOVE_BATCH_SIZE);
        const { data, error, status } = await client.from('photos').update({ album_id: target }).in('id', batch).select('id');
        if (error) { firstError = mapDbError(error, status); break; }
        for (const row of data || []) updated.add(String(row.id));
      }
    } catch (e) { firstError = normErr(e); }
    const updatedIds = list.filter((v) => updated.has(String(v)));
    const failedIds = list.filter((v) => !updated.has(String(v)));
    if (!failedIds.length) return { ok: true, data: { updatedIds, failedIds }, error: null, status: 200 };
    const error = firstError || problem('No se pudo guardar: no hay permiso o algunos recuerdos ya no existen.', 'not_updated', 403);
    return failure(error, { data: { updatedIds, failedIds }, partial: updatedIds.length > 0 });
  }

  return { fetchAlbums, createAlbum, updateAlbum, deleteAlbum, movePhotos };
}

/** Instancia de la aplicación (usa el cliente único de photo-service). */
export const albumService = createAlbumService();
