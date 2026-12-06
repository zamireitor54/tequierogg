// Vista previa LOCAL y segura de ZAMGE (npm run dev). No es server.js: no carga .env, no programa notificaciones y no escribe nada.
// Además pone una barrera (tools/local-guard.mjs): desde aquí Supabase solo se LEE y los avisos no existen, pase lo que pase en la página.
// Sirve exactamente lo publicable (server/public-files.js) y solo escucha en 127.0.0.1. Nunca uses `python -m http.server` en esta
// carpeta: expondría la grabación, los borradores y los datos privados.
//
//   node tools/dev-static.mjs [puerto]       → http://localhost:4173/
//   --borradores                             además deja leer private/content-drafts/segundo-capitulo/*.json en /content-drafts/… (vista
//                                            previa privada del segundo capítulo para revisarlo; npm run dev:borradores)
//   --privado [carpeta]                      además sirve la carta con voz de private/carta-voz/paquete (npm run dev:carta, que también muestra los
//                                            borradores del segundo capítulo; tools/private-preview.mjs)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { REVIEW_PATH, serveChapterReview } from './capitulo-revision.mjs';
import { serveEditor } from './carta-editor/server.mjs';
import { MANIFEST_NAME, servePrivate } from './private-preview.mjs';
import { PRIVATE_FOLDER, privatePaths } from './lib/private-paths.mjs';
import { PROXY_PREFIX, contentSecurityPolicy, localEnvModule, proxySupabase, supabaseUpstream } from './local-guard.mjs';

const require = createRequire(import.meta.url);
const { MIME, resolvePublic, toRelative } = require('../server/public-files.js');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DRAFT = /^content-drafts\/segundo-capitulo\/[a-z0-9-]+\.json$/;
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const PRIVATE_DIR = privatePaths(ROOT).letterPackage;

function resolveDraft(root, urlPath) {
  const rel = toRelative(urlPath);
  if (!rel || !DRAFT.test(rel)) return null;
  const file = path.join(root, PRIVATE_FOLDER, ...rel.split('/'));
  try { if (fs.lstatSync(file).isSymbolicLink()) return null; } catch { /* no existe: 404 */ }
  return { rel, file };
}

export function createPreviewServer({ root = ROOT, drafts = false, privateDir = null, upstream = supabaseUpstream(ROOT), fetchImpl, log = (line) => console.log(line) } = {}) {
  return http.createServer((req, res) => {
    const deny = (code, text) => { res.writeHead(code, { 'content-type': 'text/plain; charset=utf-8' }); res.end(text); };
    // Una web ajena podría apuntar un dominio suyo a 127.0.0.1 para leer esta vista previa: solo se atiende a nombres locales.
    if (!LOCAL_HOST.test(req.headers.host || '')) return deny(421, 'Solo localhost');
    if (String(req.url || '').startsWith(`${PROXY_PREFIX}/`)) return void proxySupabase(req, res, { upstream, fetchImpl, log });
    if (drafts && serveChapterReview(root, req, res)) return undefined;   // leer de corrido el segundo capítulo (solo lectura)
    if (serveEditor(privateDir, req, res)) return undefined;     // revisar la carta (solo con --privado): lo único que escribe, y en la carpeta privada
    if (req.method !== 'GET' && req.method !== 'HEAD') return deny(405, 'Solo lectura');
    if (servePrivate(privateDir, req, res)) return undefined;
    if (toRelative(req.url) === 'app/env.js') {
      const body = Buffer.from(localEnvModule());
      res.writeHead(200, { 'content-type': MIME['.js'], 'content-length': body.length, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      return res.end(req.method === 'HEAD' ? undefined : body);
    }
    const hit = resolvePublic(root, req.url) || (drafts ? resolveDraft(root, req.url) : null);
    if (!hit) return deny(404, 'No disponible');
    fs.stat(hit.file, (err, st) => {
      if (err || !st.isFile()) return deny(404, 'No encontrado');
      const headers = { 'content-type': MIME[path.extname(hit.file).toLowerCase()] || 'application/octet-stream', 'content-length': st.size, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' };
      if (path.extname(hit.file).toLowerCase() === '.html') headers['content-security-policy'] = contentSecurityPolicy(fs.readFileSync(hit.file, 'utf8'), upstream);
      res.writeHead(200, headers);
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(hit.file).pipe(res);
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const port = Number(args.find((a) => /^\d+$/.test(a))) || 4173;
  const drafts = args.includes('--borradores');
  const at = args.indexOf('--privado');
  const privateDir = at < 0 ? null : path.resolve(args[at + 1] && !args[at + 1].startsWith('--') && !/^\d+$/.test(args[at + 1]) ? args[at + 1] : PRIVATE_DIR);
  if (privateDir && !fs.existsSync(path.join(privateDir, MANIFEST_NAME))) {
    console.error(`No encuentro ${MANIFEST_NAME} en ${privateDir}`);
    process.exit(1);
  }
  createPreviewServer({ drafts, privateDir }).listen(port, '127.0.0.1', () => {
    console.log(`ZAMGE (vista previa estática) en http://localhost:${port}/  — Ctrl+C para parar`);
    console.log('Solo lectura: desde aquí no se guarda ni se borra nada en Supabase y no se envían ni se registran avisos.');
    if (drafts) console.log(`Borradores del segundo capítulo visibles SOLO en este equipo; leerlos de corrido: http://localhost:${port}${REVIEW_PATH}`);
    if (privateDir) {
      console.log(`Tu carta con voz (privada, solo en este equipo): http://localhost:${port}/?previa=carta`);
      console.log(`  empezar como la primera vez:                  http://localhost:${port}/?previa=carta&desde=cero`);
      console.log(`  corregir palabras, fotos, tiempos y escenas:  http://localhost:${port}/__revision/`);
    }
  });
}
