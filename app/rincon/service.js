// Datos de «Mi pequeño rincón» (sql/rincon.sql). Sin DOM. Todo va con la sesión de quien mira y la base decide qué puede ver o escribir (RLS):
// aquí no se confía en nada del navegador para la seguridad (el papel de autor lo responde la propia base con zamge_is_author()).
// Escribe en: couple_sharing (lo que compartes), shared_activity (lo tuyo: borrar), content_revisions (solo el autor) y love_details (marcar
// como visto lo que recibiste). Los detalles, el aviso de una carta y el espacio digital pasan por el servidor (server/http/rincon-routes.js).
import { ENV } from '../env.js';
import { pickApiBase } from '../notifications/push-client.js';

export const SHARE_OPTIONS = Object.freeze([
  { key: 'share_reads', label: 'Mensajes que confirmo como leídos', hint: 'Solo cuando toco «Ya la leí». Abrir no cuenta como leer.' },
  { key: 'share_read_times', label: 'La hora de esas confirmaciones', hint: 'Si está apagado, solo se ve el día.' },
  { key: 'share_opens', label: 'Qué abro y cuántas veces', hint: 'Abrir una carta no demuestra haberla leído.' },
  { key: 'share_favorites', label: 'Mis favoritos', hint: 'Las cartas que guardo con el corazón.' },
  { key: 'share_reactions', label: 'Mis reacciones', hint: 'Los corazones que dejo en un mensaje.' },
  { key: 'share_visits', label: 'Qué días entro a ZAMGE', hint: 'Una marca por día, sin horas ni ubicación.' },
  { key: 'share_experiences', label: 'Cómo voy con nuestra carta narrada', hint: 'Si la empecé, por dónde voy y si la terminé de verdad.' },
]);
export const DEFAULT_SHARING = Object.freeze(Object.fromEntries([...SHARE_OPTIONS.map((o) => [o.key, false]), ['receive_details', true]]));

const nowIso = () => new Date().toISOString();

async function defaultClient() {
  const { photoService } = await import('../gallery/photo-service.js');
  const session = await photoService.getSession();
  if (!session.authed) throw Object.assign(new Error('Entra con tu cuenta para ver tu rincón.'), { code: 'sin_sesion' });
  return { client: await photoService.getClient(), userId: session.userId };
}

/** Dirección del servidor (la misma que usan los avisos). Vacía en un equipo de desarrollo. */
function apiBase() {
  if (!ENV.push) return ENV.pushApiBase || '';
  const meta = globalThis.document?.querySelector('meta[name="push-api-base"]')?.getAttribute('content');
  return pickApiBase([ENV.pushApiBase, meta], globalThis.location);
}

export function createRinconService(deps = {}) {
  const connect = deps.connect || defaultClient;
  const fetchImpl = deps.fetch || ((...a) => globalThis.fetch(...a));
  let memo = null;
  const ready = () => (memo ??= connect().catch((e) => { memo = null; throw e; }));
  const fail = (error, fallback) => { throw Object.assign(new Error(error?.message || fallback), { code: error?.code || 'error' }); };

  async function server(path, { method = 'GET', body } = {}) {
    const base = deps.apiBase ?? apiBase();
    if (!base) throw Object.assign(new Error('Esto funciona en el sitio publicado (aquí no hay servidor).'), { code: 'sin_servidor' });
    const { client } = await ready();
    const { data } = await client.auth.getSession();
    const token = data?.session?.access_token;
    if (!token) throw Object.assign(new Error('Tu sesión caducó. Vuelve a entrar.'), { code: 'sin_sesion' });
    let res;
    try { res = await fetchImpl(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined }); } catch {
      throw Object.assign(new Error('Sin conexión con el servidor. Inténtalo de nuevo.'), { code: 'sin_red' });
    }
    const json = await res.json().catch(() => null);
    if (!res.ok) throw Object.assign(new Error(json?.error || 'No se pudo completar.'), { code: json?.code || `http_${res.status}`, status: res.status });
    return json;
  }

  return {
    ready,
    /** Al cerrar sesión: la próxima llamada vuelve a preguntar quién es. */
    forget() { memo = null; },
    async me() { const { userId } = await ready(); return userId; },

    /** ¿Es el autor? Lo responde la base (no el correo ni nada del navegador). */
    async isAuthor() {
      const { client } = await ready();
      const { data, error } = await client.rpc('zamge_is_author');
      if (error) return false;
      return data === true;
    },

    /** Nombres de las dos cuentas (perfil) y quién es la otra. */
    async people() {
      const { client, userId } = await ready();
      const { data, error } = await client.from('profiles').select('id, display_name');
      if (error) fail(error, 'No se pudieron leer los perfiles.');
      const first = (s) => String(s || '').trim().split(/\s+/)[0] || '';
      const me = (data || []).find((p) => p.id === userId);
      const other = (data || []).find((p) => p.id !== userId);
      return { me: { id: userId, name: first(me?.display_name) || 'Tú' }, partner: other ? { id: other.id, name: first(other.display_name) || 'Tu amor' } : null };
    },

    /** Opciones de las dos personas (transparencia: cada una ve lo que comparte la otra). */
    async sharing() {
      const { client, userId } = await ready();
      const { data, error } = await client.from('couple_sharing').select('*');
      if (error) fail(error, 'No se pudieron leer las opciones.');
      const mine = (data || []).find((r) => r.user_id === userId);
      const theirs = (data || []).find((r) => r.user_id !== userId);
      return { mine: { ...DEFAULT_SHARING, ...(mine || {}) }, theirs: { ...DEFAULT_SHARING, ...(theirs || {}) }, saved: !!mine };
    },

    async saveSharing(values) {
      const { client, userId } = await ready();
      const row = { user_id: userId, updated_at: nowIso() };
      for (const k of Object.keys(DEFAULT_SHARING)) if (typeof values?.[k] === 'boolean') row[k] = values[k];
      const { error } = await client.from('couple_sharing').upsert(row, { onConflict: 'user_id' });
      if (error) fail(error, 'No se pudo guardar.');
      return true;
    },

    /** Lo que la otra persona comparte HOY contigo (la base aplica sus opciones actuales). */
    async partnerActivity() {
      const { client } = await ready();
      const { data, error } = await client.rpc('rincon_partner_activity');
      if (error) fail(error, 'No se pudo leer lo compartido.');
      return data || [];
    },

    /** Lo que TÚ has compartido (para verlo y borrarlo). */
    async myActivity() {
      const { client, userId } = await ready();
      const { data, error } = await client.from('shared_activity').select('id, kind, ref, detail, occurred_at').eq('user_id', userId).order('occurred_at', { ascending: false }).limit(500);
      if (error) fail(error, 'No se pudo leer lo que compartes.');
      return data || [];
    },

    async deleteMyActivity({ kind = null } = {}) {
      const { client, userId } = await ready();
      let q = client.from('shared_activity').delete().eq('user_id', userId);
      if (kind) q = q.eq('kind', kind);
      const { error } = await q;
      if (error) fail(error, 'No se pudo borrar.');
      return true;
    },

    /* ── Mis palabras (solo el autor: la base lo exige) ── */
    async revisions(contentId = null) {
      const { client } = await ready();
      let q = client.from('content_revisions').select('id, content_id, collection, date_key, title, body, status, publish_at, notify, is_new, restored_from, created_at, published_at, pushed_at').order('created_at', { ascending: false }).limit(2000);
      if (contentId) q = q.eq('content_id', contentId);
      const { data, error } = await q;
      if (error) fail(error, 'No se pudo leer el historial.');
      return data || [];
    },

    /** Varias revisiones en una sola transacción (publicar, mover, intercambiar). Devuelve los ids creados. */
    async publishBatch(items) {
      const { client } = await ready();
      const { data, error } = await client.rpc('content_publish_batch', { items });
      if (error) fail(error, 'No se pudo guardar.');
      return Array.isArray(data) ? data : [];
    },

    async updateDraft(id, patch) {
      const { client } = await ready();
      const { data, error } = await client.from('content_revisions').update(patch).eq('id', id).eq('status', 'draft').select('id');
      if (error) fail(error, 'No se pudo guardar el borrador.');
      if (!data?.length) fail(null, 'Ese borrador ya no existe.');
      return true;
    },

    async deleteDraft(id) {
      const { client } = await ready();
      const { error } = await client.from('content_revisions').delete().eq('id', id).eq('status', 'draft');
      if (error) fail(error, 'No se pudo borrar el borrador.');
      return true;
    },

    announce: (revisionId) => server('/api/rincon/avisar', { method: 'POST', body: { revisionId } }),

    /* ── Detalles ── */
    sendDetail: (kind, note = null) => server('/api/detalles', { method: 'POST', body: { kind, note } }),

    async details({ limit = 60 } = {}) {
      const { client } = await ready();
      const { data, error } = await client.from('love_details').select('id, from_user, to_user, kind, note, created_at, seen_at').order('created_at', { ascending: false }).limit(limit);
      if (error) fail(error, 'No se pudieron leer los detalles.');
      return data || [];
    },

    async detail(id) {
      const { client } = await ready();
      const { data, error } = await client.from('love_details').select('id, from_user, to_user, kind, note, created_at, seen_at').eq('id', id).maybeSingle();
      if (error) fail(error, 'No se pudo abrir el detalle.');
      return data || null;
    },

    async markDetailSeen(id) {
      const { client, userId } = await ready();
      const { error } = await client.from('love_details').update({ seen_at: nowIso() }).eq('id', id).eq('to_user', userId).is('seen_at', null);
      return !error;
    },

    /* ── Nuestro espacio digital ── */
    storage: ({ fresh = false } = {}) => server(`/api/rincon/espacio${fresh ? '?fresco=1' : ''}`),
  };
}

export const rinconService = createRinconService();
