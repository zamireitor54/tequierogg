'use strict';
// Entrada del backend (npm start y Vercel). Reúne configuración, servicios y rutas; la lógica vive en server/.
// OJO: arrancarlo con un .env real programa el envío diario y puede mandar notificaciones push reales. Las pruebas no lo ejecutan.
require('dotenv').config();

// El preset Express de Vercel busca la entrada que importa express: sin esta línea no crea la función del servidor.
require('express');
const cron = require('node-cron');
const webPush = require('web-push');
const { createClient } = require('@supabase/supabase-js');
const { loadConfig } = require('./server/config');
const { createApp } = require('./server/app');
const { createSubscriptionStore } = require('./server/repositories/subscriptions');
const { loadDailyMessages, createChapterTwoMessages } = require('./server/repositories/messages');
const { createNotifier } = require('./server/services/notifications');
const { createAuthenticator } = require('./server/services/session');
const { createRincon } = require('./server/services/rincon');
const { scheduleDailyPush } = require('./server/jobs/daily-push');

const config = loadConfig(process.env, __dirname);
const { vapid, supabase: supabaseConfig } = config;
if (vapid.publicKey && vapid.privateKey) webPush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);
else console.warn('Web Push no configurado: faltan VAPID_PUBLIC_KEY y/o VAPID_PRIVATE_KEY.');

const supabase = supabaseConfig.url && supabaseConfig.serviceRoleKey
  ? createClient(supabaseConfig.url, supabaseConfig.serviceRoleKey, { auth: { persistSession: false } })
  : null;
// Para validar sesiones basta la clave pública; si hay clave de servicio se usa el mismo cliente.
const verifier = supabase || (supabaseConfig.url && supabaseConfig.publishableKey
  ? createClient(supabaseConfig.url, supabaseConfig.publishableKey, { auth: { persistSession: false } })
  : null);
const authenticator = createAuthenticator({ auth: verifier?.auth || null, allowedUserIds: config.allowedUserIds });
if (!authenticator.ready) console.warn('Avisos protegidos sin configurar: faltan SUPABASE_URL con su clave y ZAMGE_ALLOWED_USER_IDS (las dos cuentas). No se aceptan suscripciones ni se envía nada.');
const subscriptions = createSubscriptionStore({ supabase, dataDir: config.dataDir });
const notifier = createNotifier({ config, subscriptions, loadDailyMessages, loadChapterTwoMessage: createChapterTwoMessages({ supabase }), webPush, supabase });
const rincon = createRincon({ supabase, config, notifier });
const app = createApp({ config, subscriptions, notifier, authenticator, rincon, root: __dirname });

if (config.localCron) scheduleDailyPush({ cron, notifier, timezone: config.timezone });
app.listen(config.port, () => {
  console.log(`Zamge backend corriendo en ${config.appUrl}`);
  console.log(`Sitio configurado para notificaciones en ${config.siteUrl}`);
});

module.exports = app;
