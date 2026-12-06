'use strict';
// API de «Mi pequeño rincón». Todas las rutas exigen la sesión validada de una de las dos cuentas (server/services/session.js); las del autor
// comprueban además su papel en la base (zamge_roles). Ninguna clave administrativa sale hacia el navegador.
const express = require('express');
const { createAuthenticator } = require('../services/session');
const { RinconError } = require('../services/rincon');

function rinconRoutes({ rincon, authenticator = createAuthenticator({ auth: null }), log = console }) {
  const router = express.Router();
  const mine = (label, handler) => async (req, res) => {
    try {
      const who = await authenticator.identify(req);
      if (!who.ok) return res.status(who.status).json({ error: who.error, code: who.code });
      return await handler(req, res, who.userId);
    } catch (error) {
      if (error instanceof RinconError) return res.status(error.status).json({ error: error.message, code: error.code });
      log.error(label, error?.message || error);
      return res.status(500).json({ error: 'No se pudo completar. Inténtalo de nuevo.' });
    }
  };

  // Un detalle (abracito, besito…) para la otra cuenta.
  router.post('/api/detalles', mine('No se pudo enviar el detalle:', async (req, res, userId) => {
    const result = await rincon.sendDetail(userId, { kind: String(req.body?.kind || ''), note: req.body?.note ?? null });
    return res.json({ ok: true, ...result });
  }));

  // Aviso de una carta recién publicada con «enviar aviso» (solo el autor, una vez).
  router.post('/api/rincon/avisar', mine('No se pudo avisar de la carta:', async (req, res, userId) => {
    const result = await rincon.announceRevision(userId, String(req.body?.revisionId || ''));
    return res.json({ ok: true, ...result });
  }));

  // Nuestro espacio digital (solo el autor). ?fresco=1 ignora la caché de 10 minutos.
  router.get('/api/rincon/espacio', mine('No se pudo medir el espacio:', async (req, res, userId) => {
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json({ ok: true, ...(await rincon.storageUsage(userId, { fresh: req.query?.fresco === '1' })) });
  }));

  return router;
}

module.exports = { rinconRoutes };
