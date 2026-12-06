'use strict';
// «Mi pequeño rincón» en el servidor: detalles (abracitos…), avisos de una carta publicada y «Nuestro espacio digital».
// Siempre con la sesión ya validada (server/services/session.js): el identificador llega de esa validación, nunca del navegador. El papel de autor
// se lee de la base (zamge_roles), no se deduce del correo. Todo llega por parámetro: las pruebas no envían nada real.

const DETAILS = Object.freeze({
  abracito: { title: 'Un abracito ♡', verb: 'te mandó un abracito' },
  besito: { title: 'Un besito ♡', verb: 'te mandó un besito' },
  pensando: { title: 'Pensando en ti ♡', verb: 'está pensando en ti' },
  extrano: { title: 'Te extraño ♡', verb: 'te extraña' },
  'buenas-noches': { title: 'Buenas noches ♡', verb: 'te desea buenas noches' },
  'buenos-dias': { title: 'Buenos días ♡', verb: 'te desea buenos días' },
  cartita: { title: 'Una cartita para ti ♡', verb: 'te dejó una cartita' },
  sorpresa: { title: 'Una sorpresa ♡', verb: 'tiene una sorpresa para ti' },
});
const MAX_NOTE = 280;
const USAGE_TTL_MS = 10 * 60 * 1000;

// Límites PUBLICADOS de los planes gratuitos (consultados el 6-dic-2026). Son referencias del plan, no mediciones; la transferencia usada no se
// puede leer con los accesos actuales y se muestra como «No disponible».
const PLAN_LIMITS = Object.freeze({
  checkedOn: '2026-12-06',
  supabase: { plan: 'Free', storageBytes: 1024 ** 3, databaseBytes: 500 * 1024 ** 2, egressBytesPerMonth: 5 * 1024 ** 3, cachedEgressBytesPerMonth: 5 * 1024 ** 3, maxUploadBytes: 50 * 1024 ** 2, source: 'https://supabase.com/pricing' },
  vercel: { plan: 'Hobby', fastDataTransferBytesPerMonth: 100 * 1024 ** 3, functionInvocationsPerMonth: 1000000, source: 'https://vercel.com/docs/plans/hobby' },
});

class RinconError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

function createRincon({ supabase = null, config, notifier, now = () => new Date(), log = console }) {
  const need = () => { if (!supabase) throw new RinconError(503, 'sin_configurar', 'El rincón aún no está configurado en el servidor.'); };
  const partnerOf = (userId) => config.allowedUserIds.find((id) => id !== String(userId).toLowerCase()) || null;

  async function isAuthor(userId) {
    need();
    const { data, error } = await supabase.from('zamge_roles').select('role').eq('user_id', userId).eq('role', 'author').maybeSingle();
    if (error) throw error;
    return !!data;
  }

  async function displayName(userId) {
    try {
      const { data } = await supabase.from('profiles').select('display_name').eq('id', userId).maybeSingle();
      return String(data?.display_name || '').trim().split(/\s+/)[0] || 'Tu amor';
    } catch { return 'Tu amor'; }
  }

  async function wantsDetails(userId) {
    const { data, error } = await supabase.from('couple_sharing').select('receive_details').eq('user_id', userId).maybeSingle();
    if (error) throw error;
    return data ? data.receive_details !== false : true;   // sin preferencias guardadas: sí (es lo que espera quien los envía)
  }

  /** Un detalle de quien pide para la otra cuenta. La frecuencia la impone la base (love_details_rate). */
  async function sendDetail(fromId, { kind, note } = {}) {
    need();
    const spec = DETAILS[kind];
    if (!spec) throw new RinconError(400, 'detalle_desconocido', 'Ese detalle no existe.');
    const text = note == null ? null : String(note).trim().slice(0, MAX_NOTE) || null;
    const to = partnerOf(fromId);
    if (!to) throw new RinconError(403, 'sin_pareja', 'No hay a quién enviarlo.');
    const { data, error } = await supabase.from('love_details').insert({ from_user: fromId, to_user: to, kind, note: text }).select('id, created_at').single();
    if (error) {
      if (error.code === 'P0001') throw new RinconError(429, 'muy_seguido', error.message === 'ese detalle ya va en camino' ? 'Ese detalle ya va en camino. Espera un momentico.' : 'Has enviado muchos detalles seguidos. Espera unos minutos.');
      throw error;
    }
    let delivered = { sent: [], reason: 'prefiere_sin_aviso' };
    if (await wantsDetails(to)) {
      const who = await displayName(fromId);
      delivered = await notifier.sendToUser(to, {
        title: spec.title,
        body: `${who} ${spec.verb}. Ábrelo en ZAMGE.`,
        tag: `zamge-detalle-${data.id}`,
        data: { url: `${config.siteUrl}/#/detalle?id=${data.id}`, detail: data.id },
      });
      if (delivered.sent.some((s) => s.status === 'sent')) await supabase.from('love_details').update({ pushed_at: now().toISOString() }).eq('id', data.id);
    }
    return { id: data.id, delivered: delivered.sent.filter((s) => s.status === 'sent').length, reason: delivered.reason || null };
  }

  /** Aviso de una carta YA publicada con «enviar aviso», una sola vez y solo a la otra cuenta. */
  async function announceRevision(authorId, revisionId) {
    need();
    if (!(await isAuthor(authorId))) throw new RinconError(403, 'solo_autor', 'Solo el autor puede enviar este aviso.');
    if (!/^[0-9a-f-]{36}$/i.test(String(revisionId || ''))) throw new RinconError(400, 'revision_invalida', 'Revisión no válida.');
    const { data: rev, error } = await supabase.from('content_revisions').select('id, content_id, collection, title, status, notify, publish_at, published_at, pushed_at, created_by').eq('id', revisionId).maybeSingle();
    if (error) throw error;
    if (!rev || rev.created_by !== authorId) throw new RinconError(404, 'no_existe', 'Esa revisión no existe.');
    if (rev.status !== 'published' || rev.notify !== 'push') throw new RinconError(409, 'sin_aviso', 'Esta carta no está publicada con aviso.');
    if (rev.pushed_at) return { already: true, delivered: 0 };
    if (rev.publish_at && Date.parse(rev.publish_at) > now().getTime()) throw new RinconError(409, 'programada', 'Está programada: el aviso sale con el mensajito de ese día.');
    return deliverRevision(rev);
  }

  async function deliverRevision(rev) {
    const to = partnerOf(rev.created_by);
    const delivered = await notifier.sendToUser(to, {
      title: 'Tienes palabras nuevas ♡',
      body: rev.title ? `«${String(rev.title).slice(0, 80)}» ya está en ZAMGE.` : 'Te dejé algo nuevo en ZAMGE.',
      tag: `zamge-carta-${rev.content_id}`,
      data: { url: `${config.siteUrl}/#/cartas`, content: rev.content_id },
    });
    const ok = delivered.sent.some((s) => s.status === 'sent');
    if (ok) await supabase.from('content_revisions').update({ pushed_at: now().toISOString() }).eq('id', rev.id).is('pushed_at', null);
    return { delivered: delivered.sent.filter((s) => s.status === 'sent').length, reason: delivered.reason || null };
  }

  /** Con el cron diario: las cartas programadas «con aviso» cuya hora ya llegó y aún no avisaron. */
  async function deliverScheduled() {
    if (!supabase) return { skipped: true };
    const { data, error } = await supabase.from('content_revisions').select('id, content_id, collection, title, status, notify, publish_at, published_at, pushed_at, created_by')
      .eq('status', 'published').eq('notify', 'push').is('pushed_at', null).lte('publish_at', now().toISOString()).limit(10);
    if (error) { log.error('No se pudieron leer los avisos programados:', error.message); return { failed: true }; }
    const results = [];
    for (const rev of data || []) results.push(await deliverRevision(rev));
    return { count: results.length, results };
  }

  let usageCache = null;
  /** Cifras reales del proyecto (función de la base solo para el servidor), con una caché de 10 minutos; `fresh` la ignora. */
  async function storageUsage(userId, { fresh = false } = {}) {
    need();
    if (!(await isAuthor(userId))) throw new RinconError(403, 'solo_autor', 'Esta sección es solo para el autor.');
    if (!fresh && usageCache && now().getTime() - usageCache.at < USAGE_TTL_MS) return { ...usageCache.value, cached: true };
    const { data, error } = await supabase.rpc('rincon_storage_usage');
    if (error) throw error;
    const value = { usage: data, limits: PLAN_LIMITS, unavailable: ['egress', 'vercel_usage'] };
    usageCache = { at: now().getTime(), value };
    return { ...value, cached: false };
  }

  return { isAuthor, sendDetail, announceRevision, deliverScheduled, storageUsage, partnerOf };
}

module.exports = { createRincon, RinconError, DETAILS, PLAN_LIMITS };
