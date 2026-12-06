'use strict';
// Aplicación Express: API de notificaciones + sitio publicable. No arranca nada ni lee el entorno (eso lo hace server.js).
const express = require('express');
const { pushRoutes } = require('./http/push-routes');
const { publicSite } = require('./http/site');
const { rinconRoutes } = require('./http/rincon-routes');

function createApp({ config, subscriptions, notifier, authenticator, rincon = null, root, now, log }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '32kb' }));
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && config.allowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.method === 'OPTIONS') return res.status(204).end();
    return next();
  });
  app.use(pushRoutes({ config, subscriptions, notifier, authenticator, rincon, now, log }));
  if (rincon) app.use(rinconRoutes({ rincon, authenticator, log }));
  app.use(publicSite(root, { privateSite: config.privateSite }));
  return app;
}

module.exports = { createApp };
