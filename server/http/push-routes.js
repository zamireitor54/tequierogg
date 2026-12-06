'use strict';
// API de notificaciones. Los contratos (rutas, cuerpos y respuestas) son los que usa app/notifications/ y el cron de vercel.json.
//   · Desde la aplicación (suscribir, leer, cambiar, quitar, enviar ahora): sesión validada de una de las dos cuentas, y cada una solo
//     toca LO SUYO (server/services/session.js).
//   · Administración (envío de prueba y cron): CRON_SECRET.
//   · Solo la clave pública VAPID se entrega sin nada.
const express = require('express');
const crypto = require('node:crypto');
const { FIXED_PUSH_HOUR, FIXED_PUSH_MINUTE } = require('../services/notifications');
const { createAuthenticator } = require('../services/session');

const MAX_ENDPOINT = 1000;
const LOCAL_TARGET = /^(localhost|.+\.local|.+\.internal|\d{1,3}(\.\d{1,3}){3}|\[.*\])$/i;
const KEY = /^[A-Za-z0-9_+/=-]{8,200}$/;

/** Una dirección de entrega es siempre https hacia un servicio de avisos con nombre (nunca una IP ni algo de la red interna). */
function validEndpoint(value) {
  if (typeof value !== 'string' || value.length > MAX_ENDPOINT) return false;
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password && !LOCAL_TARGET.test(url.hostname); } catch { return false; }
}
const endpointOf = (req) => String(req.body?.endpoint || '').trim();
const fixedTime = () => ({ preferred_hour: FIXED_PUSH_HOUR, preferred_minute: FIXED_PUSH_MINUTE });

function hasSecret(req, secret) {
  const given = Buffer.from(String(req.headers.authorization || '').trim());
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

function pushRoutes({ config, subscriptions, notifier, authenticator = createAuthenticator({ auth: null }), rincon = null, now = () => new Date(), log = console }) {
  const router = express.Router();
  const guard = (label, message, handler) => async (req, res) => {
    try { await handler(req, res); } catch (error) {
      log.error(label, error);
      res.status(500).json({ error: message });
    }
  };
  /** Ruta de la aplicación: primero se comprueba quién pide; el identificador sale de esa comprobación, nunca del cuerpo. */
  const mine = (label, message, handler) => guard(label, message, async (req, res) => {
    const who = await authenticator.identify(req);
    if (!who.ok) return res.status(who.status).json({ error: who.error, code: who.code });
    return handler(req, res, who.userId);
  });
  const notYours = (res) => res.status(404).json({ error: 'Este dispositivo no está registrado con tu cuenta.', code: 'no_registrado' });
  const badEndpoint = (res) => res.status(400).json({ error: 'Endpoint inválido.' });

  router.get('/api/push/public-key', (_req, res) => {
    if (!config.vapid.publicKey) return res.status(503).json({ error: 'VAPID_PUBLIC_KEY no configurada.' });
    return res.json({ publicKey: config.vapid.publicKey });
  });

  router.post('/api/push/subscribe', mine('No se pudo guardar la suscripción push:', 'No se pudo guardar la suscripción.', async (req, res, userId) => {
    const given = req.body?.subscription;
    if (!validEndpoint(given?.endpoint) || !KEY.test(given?.keys?.p256dh || '') || !KEY.test(given?.keys?.auth || '')) return res.status(400).json({ error: 'Suscripción push inválida.' });
    const owner = await subscriptions.ownerOf(given.endpoint);
    if (owner && owner !== userId) return res.status(409).json({ error: 'Este dispositivo está registrado con la otra cuenta.', code: 'otro_usuario' });
    const keys = { p256dh: given.keys.p256dh, auth: given.keys.auth };
    await subscriptions.upsert({
      endpoint: given.endpoint,
      user_id: userId,
      subscription: { endpoint: given.endpoint, expirationTime: given.expirationTime ?? null, keys },
      keys,
      user_agent: String(req.headers['user-agent'] || '').slice(0, 500) || null,
      is_active: req.body?.enabled !== false,
      ...fixedTime(),
      updated_at: now().toISOString(),
    });
    return res.json({ ok: true });
  }));

  // Dispositivos que ya recibían avisos antes de que cada suscripción tuviera dueño (sql/avisos-propietario.sql): quien lo usa, con su sesión,
  // se lo queda. Solo si no tiene dueño (nunca se quita a la otra cuenta) y sin tocar nada más (activo, hora, claves). Lo pide la aplicación sola.
  router.post('/api/push/claim', mine('No se pudo asignar la suscripción push:', 'No se pudo asignar este dispositivo.', async (req, res, userId) => {
    const endpoint = endpointOf(req);
    if (!validEndpoint(endpoint)) return badEndpoint(res);
    const owner = await subscriptions.ownerOf(endpoint);
    if (owner === null) return res.json({ ok: true, claimed: false, registered: false });
    if (owner === '') return res.json({ ok: true, claimed: await subscriptions.claim(endpoint, userId), registered: true });
    return res.json({ ok: true, claimed: false, registered: owner === userId });
  }));

  router.post('/api/push/settings/read', mine('No se pudieron leer ajustes push:', 'No se pudieron leer los ajustes.', async (req, res, userId) => {
    const endpoint = endpointOf(req);
    if (!validEndpoint(endpoint)) return badEndpoint(res);
    return res.json({ ok: true, settings: await subscriptions.settingsOf(endpoint, userId) });
  }));

  router.post('/api/push/settings', mine('No se pudieron guardar ajustes push:', 'No se pudieron guardar los ajustes.', async (req, res, userId) => {
    const endpoint = endpointOf(req);
    if (!validEndpoint(endpoint)) return badEndpoint(res);
    const changed = await subscriptions.update(endpoint, { is_active: req.body?.enabled !== false, ...fixedTime(), updated_at: now().toISOString() }, { userId });
    return changed ? res.json({ ok: true }) : notYours(res);
  }));

  router.post('/api/push/unsubscribe', mine('No se pudo desactivar la suscripción push:', 'No se pudo desactivar la suscripción.', async (req, res, userId) => {
    const endpoint = endpointOf(req);
    if (!validEndpoint(endpoint)) return badEndpoint(res);
    const changed = await subscriptions.update(endpoint, { is_active: false, updated_at: now().toISOString() }, { userId });
    return changed ? res.json({ ok: true }) : notYours(res);
  }));

  router.post('/api/push/send-now', mine('Error enviando push inmediato:', 'No se pudo enviar el mensajito inmediato.', async (req, res, userId) => {
    const endpoint = endpointOf(req);
    if (!validEndpoint(endpoint)) return badEndpoint(res);
    if ((await subscriptions.ownerOf(endpoint)) !== userId) return notYours(res);
    return res.json({ ok: true, result: await notifier.sendImmediate(endpoint) });
  }));

  // Envío de prueba: puede llegar a los dos dispositivos, así que exige el secreto (la aplicación no lo usa).
  router.post('/api/push/send-test', guard('Error enviando push de prueba:', 'No se pudo enviar el push de prueba.', async (req, res) => {
    if (!config.cronSecret) return res.status(403).json({ error: 'Envío de prueba desactivado: configura CRON_SECRET.' });
    if (!hasSecret(req, config.cronSecret)) return res.status(401).json({ error: 'No autorizado.' });
    return res.json({ ok: true, result: await notifier.sendDaily({ force: true, isTest: true, targetEndpoint: endpointOf(req) || null }) });
  }));

  // Cron de Vercel (vercel.json): Vercel envía CRON_SECRET como Bearer. Sin secreto configurado no se envía nada a nadie.
  router.get('/api/cron/send-daily', guard('Error en cron diario push:', 'No se pudo ejecutar el cron diario.', async (req, res) => {
    if (!config.cronSecret) return res.status(403).json({ error: 'Cron desactivado: configura CRON_SECRET.' });
    if (!hasSecret(req, config.cronSecret)) return res.status(401).json({ error: 'No autorizado.' });
    const result = await notifier.sendDaily({ ignorePreferredTime: true });
    // Las cartas programadas «con aviso» salen con el mensajito del día (el cron de Vercel corre una vez al día).
    const scheduled = rincon ? await rincon.deliverScheduled().catch((error) => { log.error('Avisos programados:', error?.message || error); return { failed: true }; }) : null;
    return res.json({ ok: true, result, scheduled });
  }));

  return router;
}

module.exports = { pushRoutes, validEndpoint };
