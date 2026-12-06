// Servicio de datos de Cuadernos 2.0. Habla SOLO con la tabla `notes` (y lee `profiles` para los nombres) usando el ÚNICO cliente de Supabase de la
// aplicación (el de photo-service: nada de crear otro ni de cargar el almacén completo de fotos, como hacía notes.js).
//
// Contrato de datos (el de notes.js, intacto):
//   · leer:    notes → select('*') ordenado por created_at desc (se pagina de 1000 en 1000; PostgREST corta ahí en silencio).
//   · crear:   insert { content, category, author_email, author_id, author_name }. Con un esquema antiguo («column … / schema cache») reintenta
//              con { content, category } y lo AVISA (partial:true). No pide la fila de vuelta: es la misma petición de siempre.
//   · editar:  update { content } where id. NUNCA se escribe otra columna: el autor y la fecha de creación no se tocan.
//   · borrar:  delete where id.
//   Editar y borrar verifican las filas afectadas (RLS puede filtrar sin dar error): si no cambió nada, no hay «éxito» falso.
//   Todo lo que escribe exige sesión (un candado visual nunca basta). Ninguna función lanza: devuelven { ok, data, error }.
import { photoService } from '../gallery/photo-service.js';

const PAGE_SIZE = 1000;
/** Única lista de columnas que puede cambiar una edición (lo vigila una prueba). */
export const UPDATABLE_COLUMNS = Object.freeze(['content']);
const COLUMN_ERROR_RE = /column .*author_email|column .*author_id|column .*author_name|schema cache|not exist/i;

/**
 * Error normalizado { message, code, status, kind }. kind: 'offline' (sin respuesta), 'auth' (sin sesión), 'denied' (permiso), 'notfound', 'unknown'.
 * `message` es técnico: la interfaz muestra su propia frase.
 */
export function normalizeError(error, { status = null, fallback = 'Error desconocido' } = {}) {
  if (!error) return null;
  const message = String(error.message || fallback);
  const http = Number(status) || Number(error.status) || Number(error.statusCode) || null;
  const code = error.code ?? null;
  let kind = 'unknown';
  if (code === 'auth_required' || http === 401 || /jwt|not authenticated/i.test(message)) kind = 'auth';
  else if (http === 403 || String(code) === '42501' || /row-level security|permission denied/i.test(message)) kind = 'denied';
  else if (code === 'not_found') kind = 'notfound';
  else if (!http && (/failed to fetch|networkerror|network request failed|load failed|fetch failed|internet|offline|timeout|abort/i.test(message) || error.name === 'TypeError')) kind = 'offline';
  else if (http === 0) kind = 'offline';
  const out = { message, code, status: http, kind };
  Object.defineProperty(out, 'toString', { value: () => message, enumerable: false });
  return out;
}

const failure = (error, extra = {}) => ({ ok: false, data: null, error, ...extra });
const authRequired = () => normalizeError({ message: 'Necesitas iniciar sesión.', code: 'auth_required', status: 401 });

/**
 * @param {object} [deps]  Inyectable para pruebas.
 * @param {object} [deps.base]  Servicio de fotos del que se toma cliente, sesión y perfiles (por omisión photoService).
 */
export function createNotesService(deps = {}) {
  const base = deps.base || photoService;

  const getSession = () => base.getSession();
  const onAuthChange = (fn) => base.onAuthChange(fn);

  async function guard() {
    const s = await getSession();
    return s.authed ? null : failure(authRequired());
  }

  /** Todas las notas, de las tres libretas (más nuevas primero). */
  async function list() {
    try {
      const client = await base.getClient();
      const rows = [];
      const seen = new Set();
      for (let from = 0; from < 1_000_000; from += PAGE_SIZE) {
        const { data, error, status } = await client.from('notes').select('*').order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, from + PAGE_SIZE - 1);
        if (error) return failure(normalizeError(error, { status }));
        const page = data || [];
        for (const row of page) { const k = String(row.id); if (!seen.has(k)) { seen.add(k); rows.push(row); } }
        if (page.length < PAGE_SIZE) break;
      }
      return { ok: true, data: rows, error: null };
    } catch (e) { return failure(normalizeError(e)); }
  }

  /** Perfiles para resolver nombres: { byId, byEmail }. Nunca falla (sin perfiles, los nombres salen del correo o de la propia nota). */
  async function profiles() {
    const out = { byId: {}, byEmail: {} };
    try {
      for (const p of (await base.fetchProfiles()) || []) {
        if (p?.id) out.byId[String(p.id)] = p.display_name || '';
        if (p?.email) out.byEmail[String(p.email).trim().toLowerCase()] = p.display_name || '';
      }
    } catch { /* sin nombres */ }
    return out;
  }

  /**
   * Crea una nota en una libreta. { ok, partial?, error }. La fila nueva NO se pide de vuelta (como 1.0): quien llama relee la lista.
   * El autor sale de la sesión y del perfil propio, nunca de lo que escriba la persona.
   */
  async function create({ content, category }) {
    const blocked = await guard();
    if (blocked) return blocked;
    try {
      const client = await base.getClient();
      const s = await getSession();
      let authorName = null;
      try { authorName = (await base.fetchProfileById(s.userId))?.display_name || null; } catch { authorName = null; }
      const full = { content, category, author_email: s.email || null, author_id: s.userId || null, author_name: authorName };
      let { error, status } = await client.from('notes').insert([full]);
      let partial = false;
      if (error && COLUMN_ERROR_RE.test(String(error.message || ''))) {
        partial = true;
        ({ error, status } = await client.from('notes').insert([{ content, category }]));
      }
      if (error) return failure(normalizeError(error, { status }));
      return { ok: true, data: null, partial, error: null };
    } catch (e) { return failure(normalizeError(e)); }
  }

  /** Cambia SOLO el texto de una nota y comprueba que se cambió una fila. { ok, data: fila|null, error }. */
  async function update(id, content) {
    const blocked = await guard();
    if (blocked) return blocked;
    try {
      const client = await base.getClient();
      const { data, error, status } = await client.from('notes').update({ content }).eq('id', id).select('*');
      if (error) return failure(normalizeError(error, { status }));
      if (!data || data.length === 0) return failure(normalizeError({ message: 'No se pudo guardar: no hay permiso o la nota ya no existe.', code: 'not_updated', status: 403 }));
      return { ok: true, data: data[0], error: null };
    } catch (e) { return failure(normalizeError(e)); }
  }

  /** Borra una nota y verifica filas afectadas. { ok, error }. */
  async function remove(id) {
    const blocked = await guard();
    if (blocked) return blocked;
    try {
      const client = await base.getClient();
      const { data, error, status } = await client.from('notes').delete().eq('id', id).select('id');
      if (error) return failure(normalizeError(error, { status }));
      if (!data || data.length === 0) return failure(normalizeError({ message: 'No se pudo borrar: no hay permiso o la nota ya no existe.', code: 'not_deleted', status: 403 }));
      return { ok: true, data, error: null };
    } catch (e) { return failure(normalizeError(e)); }
  }

  return { list, profiles, create, update, remove, getSession, onAuthChange, getClient: () => base.getClient() };
}

/** Instancia de la aplicación. */
export const notesService = createNotesService();
