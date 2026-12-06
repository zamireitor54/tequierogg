'use strict';
// Sirve ÚNICAMENTE lo publicable (server/public-files.js). Nunca la carpeta del proyecto entera: ahí hay datos, borradores y grabaciones.
const fs = require('node:fs');
const path = require('node:path');
const { resolvePublic, toRelative } = require('../public-files');

// Nombres de zonas privadas: responden 404 existan o no en este equipo (una copia del código no trae «data», por ejemplo).
const PRIVATE_NAMES = new Set(['data', 'docs', 'sql', 'tests', 'tools', 'server', 'originales', 'archive', 'content-drafts', 'private', 'node_modules', 'dist']);

// Sitio privado (ZAMGE_PRIVATE_SITE=1): el backend solo da lo que necesitan los avisos; ni la aplicación, ni textos, ni fotos.
const forNotices = (rel) => rel === 'sw.js' || rel === 'manifest.webmanifest' || rel.startsWith('img/brand/');

function publicSite(root, { privateSite = false } = {}) {
  const send = (res, rel) => res.sendFile(rel, { root, dotfiles: 'deny' }, (error) => { if (error && !res.headersSent) res.status(404).type('text/plain').send('No encontrado'); });
  return (req, res, next) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || req.path === '/api' || req.path.startsWith('/api/')) return next();
    const hit = resolvePublic(root, req.url);
    if (privateSite && !(hit && forNotices(hit.rel))) return res.status(404).type('text/plain').send('No disponible');
    if (hit) {
      if (hit.rel === 'sw.js') res.setHeader('Service-Worker-Allowed', '/');
      return send(res, hit.rel);
    }
    // Una dirección antigua sin extensión que no corresponde a nada del proyecto lleva a Inicio; lo demás no existe.
    const rel = toRelative(req.path);
    const first = rel && rel.split('/')[0];
    if (rel && !path.posix.extname(rel) && !PRIVATE_NAMES.has(first.toLowerCase()) && !fs.existsSync(path.join(root, first))) return send(res, 'index.html');
    return res.status(404).type('text/plain').send('No disponible');
  };
}

module.exports = { publicSite };
