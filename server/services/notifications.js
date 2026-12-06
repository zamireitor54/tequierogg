'use strict';
// Mensajito diario: arma la notificación y la envía a las suscripciones. Todas las dependencias llegan por parámetro, así se prueba sin
// enviar nada real.
const { isSendableDay, clampForManualSend, chapterTwoIndex, getTimePartsInTimezone, getCalendarDayNumber } = require('./calendar-day');
const { galleryImageUrl } = require('./gallery-image');

const FIXED_PUSH_HOUR = 6;
const FIXED_PUSH_MINUTE = 0;

const clampTo = (value, max, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(0, Math.floor(n))) : fallback;
};
const isMobileUserAgent = (userAgent = '') => /(android|iphone|ipad|ipod|mobile)/i.test(String(userAgent || '').toLowerCase());

function createNotifier({ config, subscriptions, loadDailyMessages, loadChapterTwoMessage = async () => null, webPush, supabase = null, now = () => new Date(), random = Math.random, log = console }) {
  const partsOf = (date) => getTimePartsInTimezone(date, config.timezone);
  const dayNumber = (date) => getCalendarDayNumber(date, config.timezone);

  /**
   * El día que toca enviar: { chapter, index, text? }. Primer capítulo → texto del repositorio; segundo → el texto APROBADO de esa fecha en la
   * tabla privada (si no hay, no se envía nada). null fuera de los dos capítulos.
   */
  async function dayAt(date) {
    const index = dayNumber(date);
    if (isSendableDay(index)) return { chapter: 1, index };
    const two = chapterTwoIndex(index);
    if (two === null) return null;
    const text = await loadChapterTwoMessage(partsOf(date).dateKey);
    return text ? { chapter: 2, index: two, text } : null;
  }

  /** `day`: { chapter, index, text? } o, como siempre, el índice 0-based del primer capítulo (el mismo que viaja en ?calendarDay=). */
  async function buildPayload(day, { isTest = false, userAgent = '' } = {}) {
    const d = typeof day === 'object' && day ? day : { chapter: 1, index: day };
    const raw = d.chapter === 2 ? d.text : (await loadDailyMessages())[d.index];
    const body = String(raw || '').trim()
      .replace(/^Día\s+\d+:\s*/i, '')
      .replace(/\r\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    const safeDayNum = Number.isFinite(d.index) ? d.index : 0;
    const param = d.chapter === 2 ? `2:${safeDayNum}` : String(safeDayNum);
    const mobile = isMobileUserAgent(userAgent);
    const image = mobile || config.privateSite ? '' : await galleryImageUrl({ supabase, siteUrl: config.siteUrl, assetUrl: config.assetUrl, random, log });
    const icon = `${config.assetUrl}/img/brand/icon-192.png`;
    return {
      title: isTest ? 'Mensajito de prueba' : (mobile ? 'Mensajito de hoy' : `Mensajito del dia ${safeDayNum + 1}`),
      body: body || 'Ya está listo tu mensaje de hoy.',
      tag: d.chapter === 2 ? `zamge-day-2-${safeDayNum}` : `zamge-day-${safeDayNum}`,
      icon,
      badge: `${config.assetUrl}/img/brand/badge-96.png`,
      image: image || undefined,
      data: { url: `${config.siteUrl}/?calendarDay=${param}&openCalendar=1`, dayNum: safeDayNum, chapter: d.chapter === 2 ? 2 : 1, preferTextOnly: mobile },
    };
  }

  /** Entrega con la clave actual; si el servicio la rechaza y hay una anterior (cambio de claves en curso), con aquella. */
  async function push(record, body) {
    try { await webPush.sendNotification(record.subscription, body); return {}; } catch (error) {
      const previous = config.vapidPrevious;
      if (!previous || ![400, 401, 403].includes(error?.statusCode)) throw error;
      await webPush.sendNotification(record.subscription, body, { vapidDetails: { subject: config.vapid.subject, ...previous } });
      return { previousKey: true };   // ese teléfono aún no ha vuelto a activar los avisos
    }
  }

  /**
   * Solo las suscripciones de las dos cuentas autorizadas. Una fila SIN dueño solo recibe durante la transición (ZAMGE_UNOWNED_PUSH_UNTIL):
   * son los dispositivos que ya recibían avisos antes de que cada suscripción tuviera dueño (desde entonces nadie puede crear una fila sin
   * dueño) y cada uno se asigna solo a su cuenta al abrir la aplicación con sesión (/api/push/claim). Pasada esa fecha, nada sin dueño.
   */
  const owners = new Set(config.allowedUserIds);
  const takesUnowned = () => !!config.unownedPushUntil && partsOf(now()).dateKey <= config.unownedPushUntil;
  const ours = async () => (await subscriptions.listActive()).filter((r) => {
    const owner = String(r.user_id || '').toLowerCase();
    return owner ? owners.has(owner) : takesUnowned();
  });

  async function deliver(record, payload) {
    try {
      const how = await push(record, JSON.stringify(payload));
      const stamp = now().toISOString();
      await subscriptions.update(record.endpoint, { last_sent_at: stamp, updated_at: stamp });
      return { endpoint: record.endpoint, status: 'sent', ...how };
    } catch (error) {
      const code = error?.statusCode || 0;
      if (code === 404 || code === 410) {
        await subscriptions.update(record.endpoint, { is_active: false, updated_at: now().toISOString() });
        return { endpoint: record.endpoint, status: 'deactivated' };
      }
      log.error('Falló envío push:', record.endpoint, error);
      return { endpoint: record.endpoint, status: 'failed' };
    }
  }

  const sentToday = (record, todayKey) => !!record.last_sent_at && partsOf(new Date(record.last_sent_at)).dateKey === todayKey;
  const sameEndpoint = (endpoint) => (record) => String(record.endpoint || '').trim() === endpoint;

  /** Justo después de activar los avisos: envía el de hoy a ese dispositivo si ya pasó la hora y aún no lo recibió. */
  async function sendImmediate(endpoint) {
    const target = String(endpoint || '').trim();
    if (!target) return { skipped: true, reason: 'Endpoint inválido.' };
    const record = (await ours()).find(sameEndpoint(target));
    if (!record) return { skipped: true, reason: 'No existe una suscripción activa para este dispositivo.' };
    const date = now();
    const parts = partsOf(date);
    if (sentToday(record, parts.dateKey)) return { skipped: true, reason: 'El mensajito de hoy ya fue enviado a este dispositivo.' };
    if (parts.hour < FIXED_PUSH_HOUR || (parts.hour === FIXED_PUSH_HOUR && parts.minute < FIXED_PUSH_MINUTE)) {
      return { skipped: true, reason: 'Todavía no es la hora del envío diario.' };
    }
    const day = await dayAt(date);
    if (!day) return { skipped: true, reason: 'Fuera del rango del calendario.' };
    const payload = await buildPayload(day, { userAgent: record.user_agent || '' });
    return { dayNum: day.index, chapter: day.chapter, sent: [await deliver(record, payload)] };
  }

  /**
   * Envío del día. Sin `force`: respeta la hora preferida (salvo ignorePreferredTime, el cron de Vercel) y no repite en el mismo día.
   * `force` (pruebas manuales): recorta al rango del capítulo; `targetEndpoint` limita a un dispositivo.
   */
  async function sendDaily({ force = false, isTest = false, ignorePreferredTime = false, targetEndpoint = null } = {}) {
    if (!config.vapid.publicKey || !config.vapid.privateKey) throw new Error('Faltan variables de entorno VAPID para notificaciones push.');
    const date = now();
    let day = await dayAt(date);
    if (!day && force) day = { chapter: 1, index: clampForManualSend(dayNumber(date)) };
    if (!day) return { skipped: true, reason: 'Fuera del rango del calendario.' };

    if (!owners.size) return { skipped: true, reason: 'Falta ZAMGE_ALLOWED_USER_IDS: no se envía a nadie.' };

    const all = await ours();
    if (!all.length) return { skipped: true, reason: 'No hay suscripciones activas.' };
    const target = String(targetEndpoint || '').trim();
    const scoped = target ? all.filter(sameEndpoint(target)) : all;
    if (!scoped.length) return { skipped: true, reason: target ? 'No existe una suscripción activa para este dispositivo.' : 'No hay suscripciones activas.' };

    const parts = partsOf(date);
    const results = [];
    for (const record of scoped) {
      if (!force) {
        if (!ignorePreferredTime && (clampTo(record.preferred_hour, 23, 6) !== parts.hour || clampTo(record.preferred_minute, 59, 0) !== parts.minute)) {
          results.push({ endpoint: record.endpoint, status: 'skipped-time' });
          continue;
        }
        if (sentToday(record, parts.dateKey)) { results.push({ endpoint: record.endpoint, status: 'already-sent-today' }); continue; }
      }
      results.push(await deliver(record, await buildPayload(day, { isTest, userAgent: record.user_agent || '' })));
    }
    return { dayNum: day.index, chapter: day.chapter, sent: results };
  }

  /**
   * Un aviso para UNA cuenta (detalles, una carta nueva): solo a los dispositivos que ya son suyos. Los antiguos sin dueño no reciben esto:
   * podrían ser de la otra persona. Sin VAPID o sin dispositivos: { sent: [] } con el motivo.
   */
  async function sendToUser(userId, payload) {
    if (!config.vapid.publicKey || !config.vapid.privateKey) return { sent: [], reason: 'sin_vapid' };
    const id = String(userId || '').toLowerCase();
    if (!owners.has(id)) return { sent: [], reason: 'cuenta_no_autorizada' };
    const mine = (await subscriptions.listActive()).filter((r) => String(r.user_id || '').toLowerCase() === id);
    if (!mine.length) return { sent: [], reason: 'sin_dispositivo' };
    const body = { icon: `${config.assetUrl}/img/brand/icon-192.png`, badge: `${config.assetUrl}/img/brand/badge-96.png`, ...payload };
    const sent = [];
    for (const record of mine) {
      try { await push(record, JSON.stringify(body)); sent.push({ status: 'sent' }); } catch (error) {
        const code = error?.statusCode || 0;
        if (code === 404 || code === 410) { await subscriptions.update(record.endpoint, { is_active: false, updated_at: now().toISOString() }); sent.push({ status: 'deactivated' }); }
        else { log.error('Falló un aviso para una cuenta:', error?.statusCode || error?.message); sent.push({ status: 'failed' }); }
      }
    }
    return { sent };
  }

  return { buildPayload, sendDaily, sendImmediate, sendToUser };
}

module.exports = { createNotifier, FIXED_PUSH_HOUR, FIXED_PUSH_MINUTE };
