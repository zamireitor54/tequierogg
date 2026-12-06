'use strict';
// Configuración del backend leída de las variables de entorno (ver .env.example). Pura: recibe `env`, no lee .env por sí misma.
const path = require('node:path');
const { TIMEZONE } = require('./services/calendar-day');

const trimSlashes = (value, fallback) => {
  const raw = String(value || fallback || '').trim();
  return raw ? raw.replace(/\/+$/, '') : '';
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Las DOS cuentas autorizadas. Si la lista está mal escrita o tiene más de dos, no vale ninguna (mejor cerrado que de más). */
const accounts = (value) => {
  const ids = String(value || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  return ids.length >= 1 && ids.length <= 2 && ids.every((id) => UUID.test(id)) ? ids : [];
};
const toOrigin = (value) => {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try { return new URL(raw).origin; } catch { return raw.replace(/\/+$/, ''); }
};

function loadConfig(env, root) {
  const port = Number(env.PORT || 3000);
  const appUrl = trimSlashes(env.PUBLIC_APP_URL, `http://localhost:${port}`);
  const siteUrl = trimSlashes(env.PUSH_SITE_URL || env.PUBLIC_SITE_URL, appUrl);
  const assetUrl = trimSlashes(env.PUBLIC_ASSET_URL, siteUrl);
  const defaults = [appUrl, siteUrl, 'http://localhost:3010', 'http://localhost:5503', 'http://127.0.0.1:5503'];
  return Object.freeze({
    port,
    appUrl,
    siteUrl,
    assetUrl,
    timezone: TIMEZONE,
    cronSecret: String(env.CRON_SECRET || '').trim(),
    allowedOrigins: Object.freeze(String(env.PUSH_ALLOWED_ORIGINS || defaults.join(',')).split(',').map(toOrigin).filter(Boolean)),
    vapid: Object.freeze({
      publicKey: env.VAPID_PUBLIC_KEY || '',
      privateKey: env.VAPID_PRIVATE_KEY || '',
      subject: env.VAPID_SUBJECT || 'mailto:no-reply@example.com',
    }),
    // Solo para el cambio de claves: mientras algún teléfono no haya vuelto a activar los avisos, se le sigue entregando con la anterior.
    vapidPrevious: env.VAPID_PREVIOUS_PUBLIC_KEY && env.VAPID_PREVIOUS_PRIVATE_KEY
      ? Object.freeze({ publicKey: env.VAPID_PREVIOUS_PUBLIC_KEY, privateKey: env.VAPID_PREVIOUS_PRIVATE_KEY }) : null,
    supabase: Object.freeze({ url: env.SUPABASE_URL || '', serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY || '', publishableKey: env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY || '' }),
    allowedUserIds: Object.freeze(accounts(env.ZAMGE_ALLOWED_USER_IDS)),
    // Último día (hora de Bogotá, inclusive) en que los dispositivos antiguos SIN dueño siguen recibiendo el mensajito. Vacío = ninguno.
    unownedPushUntil: /^\d{4}-\d{2}-\d{2}$/.test(String(env.ZAMGE_UNOWNED_PUSH_UNTIL || '').trim()) ? String(env.ZAMGE_UNOWNED_PUSH_UNTIL).trim() : '',
    // Sitio privado: el backend no sirve textos ni fotos personales y las notificaciones van sin foto (docs/privacidad.md).
    privateSite: String(env.ZAMGE_PRIVATE_SITE || '') === '1',
    dataDir: path.join(root, 'data'),
    // El cron interno (cada minuto) sigue activo salvo que se pida lo contrario (ZAMGE_LOCAL_CRON=0). En Vercel manda vercel.json.
    localCron: String(env.ZAMGE_LOCAL_CRON ?? '1') !== '0',
  });
}

module.exports = { loadConfig };
