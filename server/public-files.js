'use strict';
// ÚNICA definición de qué archivos del proyecto se pueden publicar. La usan el backend (server/http/site.js), la vista previa local
// (tools/dev-static.mjs), el arnés de pruebas y la construcción del sitio publicable (tools/build-site.mjs).
// Todo lo que no aparezca aquí es PRIVADO por defecto: datos, borradores, grabaciones, documentos, pruebas, configuración.
// Añadir algo a esta lista lo hace público: ver docs/security.md.
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC_ROOT_FILES = Object.freeze(['index.html', 'manifest.webmanifest', 'sw.js']);

// Carpetas publicables y, dentro de cada una, las únicas extensiones permitidas.
const PUBLIC_DIRS = Object.freeze({
  app: Object.freeze(['.js', '.css', '.html', '.woff2', '.svg', '.png', '.jpg', '.jpeg', '.webp']),
  content: Object.freeze(['.js']),
  img: Object.freeze(['.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif', '.ico', '.avif']),
});

// Excepciones puntuales (archivo exacto). El «liberado» del segundo capítulo solo existe cuando el autor aprueba y libera.
const PUBLIC_EXTRA = Object.freeze(['content/segundo-capitulo/liberado.json']);

const FORBIDDEN_SEGMENTS = new Set(['private', 'privado', 'node_modules', 'transcripciones']);

const MIME = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
});

/** Ruta de URL → ruta relativa normalizada (con «/»), o null si es sospechosa (recorridos, puntos, barras invertidas…). */
function toRelative(urlPath) {
  let p = String(urlPath || '').split(/[?#]/)[0];
  try { p = decodeURIComponent(p); } catch { return null; }
  if (p.includes('\\') || p.includes('\0')) return null;
  p = p.replace(/^\/+/, '');
  if (p === '') return 'index.html';
  for (const segment of p.split('/')) {
    // Windows ignora puntos y espacios finales («server.js.») y «:» abre flujos alternativos.
    if (!segment || segment.startsWith('.') || /[. ]$/.test(segment) || segment.includes(':')) return null;
    if (FORBIDDEN_SEGMENTS.has(segment.toLowerCase())) return null;
  }
  return p;
}

/** ¿Es publicable esta ruta relativa (ya normalizada)? */
function isPublicRelative(rel) {
  if (!rel) return false;
  if (PUBLIC_ROOT_FILES.includes(rel) || PUBLIC_EXTRA.includes(rel)) return true;
  const segments = rel.split('/');
  if (segments.length < 2 || !Object.hasOwn(PUBLIC_DIRS, segments[0])) return false;
  return PUBLIC_DIRS[segments[0]].includes(path.posix.extname(rel).toLowerCase());
}

/** Resuelve una petición contra `root`: { rel, file } si es pública y no escapa de la carpeta (ni por enlaces); si no, null. */
function resolvePublic(root, urlPath) {
  const rel = toRelative(urlPath);
  if (!isPublicRelative(rel)) return null;
  const file = path.join(root, ...rel.split('/'));
  try {
    const base = fs.realpathSync(root);
    const real = fs.realpathSync(file);
    if (real !== file && !real.startsWith(base + path.sep)) return null;
    // Un enlace dentro de una carpeta pública no puede apuntar a una zona privada del mismo proyecto.
    const realRel = path.relative(base, real).split(path.sep).join('/');
    if (!isPublicRelative(realRel) && realRel.toLowerCase() !== rel.toLowerCase()) return null;
  } catch { /* no existe: quien sirve responde 404 */ }
  return { rel, file };
}

/** Todas las rutas publicables que existen en `root` (para construir el sitio y para las comprobaciones). */
function listPublicFiles(root) {
  const out = [];
  const walk = (rel) => {
    for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const child = `${rel}/${entry.name}`;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) { if (toRelative(child)) walk(child); }
      else if (toRelative(child) && isPublicRelative(child)) out.push(child);
    }
  };
  for (const name of PUBLIC_ROOT_FILES) if (fs.existsSync(path.join(root, name))) out.push(name);
  for (const dir of Object.keys(PUBLIC_DIRS)) if (fs.existsSync(path.join(root, dir))) walk(dir);
  for (const name of PUBLIC_EXTRA) if (fs.existsSync(path.join(root, name)) && !out.includes(name)) out.push(name);
  return out.sort();
}

module.exports = { PUBLIC_ROOT_FILES, PUBLIC_DIRS, PUBLIC_EXTRA, MIME, toRelative, isPublicRelative, resolvePublic, listPublicFiles };
