// La barrera de las vistas previas locales (tools/dev-static.mjs). No confía en que nadie «no pulse el botón»:
//   · la página recibe un app/env.js de solo lectura y sin avisos;
//   · una política de contenido (CSP) impide que el navegador hable con Supabase o con el servidor de avisos publicado;
//   · la única salida hacia Supabase es este intermediario, que solo deja pasar lecturas (app/services/read-only.js).
// Las imágenes se siguen leyendo directamente de Supabase (una imagen no puede escribir nada).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { BLOCKED_MESSAGE, isReadRequest } from '../app/services/read-only.js';

export const PROXY_PREFIX = '/__supabase';
const FORWARD = ['apikey', 'authorization', 'content-type', 'accept', 'prefer', 'range', 'range-unit', 'x-client-info', 'accept-profile', 'content-profile', 'x-supabase-api-version'];
const RETURN = ['content-type', 'content-range', 'range-unit', 'content-profile', 'x-supabase-api-version', 'accept-ranges'];
const MAX_BODY = 64 * 1024;

/** El app/env.js que sirven las vistas previas en lugar del publicado. */
export function localEnvModule() {
  return `// Generado por la vista previa local (tools/local-guard.mjs): solo lectura y sin avisos.
export const ENV = Object.freeze({ name: 'vista-previa', readOnly: true, push: false, supabaseUrl: location.origin + '${PROXY_PREFIX}', pushApiBase: '' });
`;
}

/** Dirección del proyecto de Supabase, tomada de app/config.js (una sola fuente). */
export function supabaseUpstream(root) {
  const found = /https:\/\/[a-z0-9]+\.supabase\.co/.exec(fs.readFileSync(path.join(root, 'app', 'config.js'), 'utf8'));
  if (!found) throw new Error('No encuentro la dirección de Supabase en app/config.js');
  return found[0];
}

/** CSP para el documento. Los <script> sin `src` de index.html se autorizan por la huella de su contenido. */
export function contentSecurityPolicy(html, upstream) {
  const text = String(html).replace(/\r\n?/g, '\n');
  const inline = [...text.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
    .map((m) => `'sha256-${crypto.createHash('sha256').update(m[1], 'utf8').digest('base64')}'`);
  const cdn = 'https://unpkg.com https://cdn.jsdelivr.net';
  return [
    "default-src 'self'",
    `script-src 'self' ${cdn} ${inline.join(' ')}`.trim(),
    "style-src 'self' 'unsafe-inline' https://unpkg.com",
    `img-src 'self' data: blob: ${upstream} https://tile.openstreetmap.org https://*.tile.openstreetmap.org https://unpkg.com`,
    `media-src 'self' blob: ${upstream}`,
    "font-src 'self' data:",
    "connect-src 'self' https://nominatim.openstreetmap.org",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { reject(new Error('cuerpo demasiado grande')); req.destroy(); return; } chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/**
 * Atiende /__supabase/…: lecturas sí; cualquier otra cosa recibe un 403 y NO llega a Supabase.
 * @param {{ upstream: string, fetchImpl?: Function, log?: (line: string) => void }} o
 */
export async function proxySupabase(req, res, { upstream, fetchImpl = (...a) => fetch(...a), log = () => {} }) {
  const answer = (code, body) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return answer(403, { message: 'Solo desde esta vista previa' });
  const url = new URL(req.url, 'http://localhost');
  if (!url.pathname.startsWith(`${PROXY_PREFIX}/`)) return answer(404, { message: 'No disponible' });
  const inside = url.pathname.slice(PROXY_PREFIX.length);
  if (!isReadRequest(req.method, inside, url.searchParams)) {
    log(`Bloqueado (solo lectura): ${req.method} ${inside}`);
    return answer(403, { message: BLOCKED_MESSAGE, error: BLOCKED_MESSAGE, code: 'solo_lectura', statusCode: '403' });
  }
  const target = new URL(`${upstream}${inside}${url.search}`);
  if (target.origin !== new URL(upstream).origin) return answer(404, { message: 'No disponible' });
  try {
    const headers = Object.fromEntries(FORWARD.filter((h) => req.headers[h] !== undefined).map((h) => [h, req.headers[h]]));
    const body = req.method === 'POST' ? await readBody(req) : undefined;
    const reply = await fetchImpl(target, { method: req.method, headers, body, redirect: 'manual' });
    const out = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
    for (const h of RETURN) { const v = reply.headers.get(h); if (v) out[h] = v; }
    res.writeHead(reply.status, out);
    if (req.method === 'HEAD' || !reply.body) return res.end();
    const stream = Readable.fromWeb(reply.body);
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
    return undefined;
  } catch {
    if (res.headersSent) return res.destroy();
    return answer(502, { message: 'No se pudo leer de Supabase (¿hay conexión?)' });
  }
}
