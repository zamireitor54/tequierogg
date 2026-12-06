// La barrera entre las vistas previas y lo real: desde un equipo de desarrollo, Supabase solo se lee y los avisos no existen. Se prueba con
// un Supabase FALSO que anota lo que llega: ninguna escritura debe tocarlo. Nada sale de este equipo.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { defaultEnv } from '../../app/env.js';
import { BLOCKED_MESSAGE, guardedFetch, isReadRequest, throughGuard } from '../../app/services/read-only.js';
import { createPreviewServer } from '../../tools/dev-static.mjs';
import { contentSecurityPolicy, localEnvModule, supabaseUpstream } from '../../tools/local-guard.mjs';
import { SUPABASE } from '../../app/config.js';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const UPSTREAM = 'https://proyecto-de-prueba.supabase.co';
const params = (query = '') => new URLSearchParams(query);

test('entorno: en un equipo de desarrollo, solo lectura y sin avisos; publicado, normal', () => {
  for (const host of ['localhost', '127.0.0.1', '::1', '[::1]', '192.168.1.20', '10.0.0.5', '172.20.1.1', 'portatil.local']) {
    const env = defaultEnv(host);
    assert.deepEqual([env.name, env.readOnly, env.push], ['local', true, false], host);
  }
  for (const host of ['zamirpabon.github.io', 'zamge.vercel.app', '172.32.0.1', 'localhost.ejemplo.com']) {
    const env = defaultEnv(host);
    assert.deepEqual([env.name, env.readOnly, env.push, env.supabaseUrl], ['produccion', false, true, null], host);
  }
});

const READS = [
  ['GET', '/rest/v1/photos'], ['HEAD', '/rest/v1/photos'], ['GET', '/storage/v1/object/public/recuerdos/a.jpg'], ['HEAD', '/storage/v1/object/public/recuerdos/a.jpg'],
  ['GET', '/storage/v1/render/image/public/recuerdos/a%20b.jpg'], ['GET', '/storage/v1/object/authenticated/contenido/x.json'], ['POST', '/storage/v1/object/sign/voz/voz.m4a'],
  ['POST', '/storage/v1/object/list/recuerdos'], ['GET', '/auth/v1/user'], ['POST', '/auth/v1/token', 'grant_type=password'], ['POST', '/auth/v1/token', 'grant_type=refresh_token'],
];
const WRITES = [
  ['POST', '/rest/v1/photos'], ['PATCH', '/rest/v1/photos'], ['PUT', '/rest/v1/profiles'], ['DELETE', '/rest/v1/photos'], ['POST', '/rest/v1/rpc/cualquiera'],
  ['POST', '/storage/v1/object/recuerdos/a.jpg'], ['PUT', '/storage/v1/object/recuerdos/a.jpg'], ['DELETE', '/storage/v1/object/recuerdos'], ['POST', '/storage/v1/object/move'],
  ['POST', '/storage/v1/object/copy'], ['POST', '/storage/v1/bucket'], ['POST', '/storage/v1/object/upload/sign/recuerdos/a.jpg'], ['GET', '/storage/v1/object/upload/sign/recuerdos/a.jpg'],
  ['POST', '/storage/v1/object/sign/'], ['POST', '/storage/v1/object/sign/../recuerdos/a.jpg'], ['POST', '/storage/v1/object/sign/%2e%2e/recuerdos'], ['POST', '/storage/v1/object/list/a%2f..%2fb'],
  ['POST', '/rest/v1//photos'], ['POST', '/auth/v1/signup'], ['POST', '/auth/v1/logout'], ['PUT', '/auth/v1/user'], ['POST', '/auth/v1/recover'],
  ['POST', '/auth/v1/token', 'grant_type=pkce'], ['POST', '/auth/v1/token'], ['GET', '/auth/v1/verify'], ['GET', '/auth/v1/admin/users'], ['POST', '/functions/v1/algo'],
  ['GET', '/functions/v1/algo'], ['GET', '/realtime/v1/websocket'], ['OPTIONS', '/rest/v1/photos'], ['GET', 'rest/v1/photos'],
];

test('qué cuenta como lectura: solo lo que no puede cambiar nada', () => {
  for (const [method, pathname, query] of READS) assert.equal(isReadRequest(method, pathname, params(query)), true, `${method} ${pathname} ${query || ''}`);
  for (const [method, pathname, query] of WRITES) assert.equal(isReadRequest(method, pathname, params(query)), false, `${method} ${pathname} ${query || ''}`);
});

test('en la propia aplicación local, una escritura ni sale: responde un 403 que se puede enseñar', async () => {
  const sent = [];
  const guarded = guardedFetch(async (input, init) => { sent.push([init?.method || 'GET', String(input)]); return new Response('[]'); }, `${UPSTREAM}`);
  await guarded(`${UPSTREAM}/rest/v1/photos?select=*`);
  const blocked = await guarded(`${UPSTREAM}/rest/v1/photos`, { method: 'POST', body: '{}' });
  assert.equal(blocked.status, 403);
  assert.equal((await blocked.json()).message, BLOCKED_MESSAGE);
  assert.equal((await guarded('https://otra-direccion.test/rest/v1/photos')).status, 403);
  assert.equal(sent.length, 1);
  const proxied = guardedFetch(async (input) => new Response(String(input)), 'http://localhost:4173/__supabase');
  assert.equal(await (await proxied('http://localhost:4173/__supabase/rest/v1/notes')).text(), 'http://localhost:4173/__supabase/rest/v1/notes');
  assert.equal((await proxied('http://localhost:4173/__supabase/rest/v1/notes', { method: 'DELETE' })).status, 403);
  assert.equal(throughGuard(`${UPSTREAM}/storage/v1/object/public/a.jpg`, { supabaseUrl: 'http://x/__supabase' }, UPSTREAM), 'http://x/__supabase/storage/v1/object/public/a.jpg');
  assert.equal(throughGuard(`${UPSTREAM}/a`, { supabaseUrl: null }, UPSTREAM), `${UPSTREAM}/a`);
});

test('la dirección de Supabase se toma de app/config.js', () => {
  assert.equal(supabaseUpstream(ROOT), SUPABASE.projectUrl);
});

function request(port, target, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    // Con DELETE, Node no pone longitud al cuerpo por su cuenta: sin ella la conexión se descuadra.
    const length = body === undefined ? {} : { 'content-length': Buffer.byteLength(body) };
    const req = http.request({ host: '127.0.0.1', port, path: target, method, headers: { host: `localhost:${port}`, ...length, ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end(body);
  });
}
async function serving(fn) {
  const reached = [];
  const logged = [];
  const fetchImpl = async (url, init) => {
    reached.push({ method: init.method, url: String(url), headers: init.headers });
    return new Response('[{"id":1}]', { status: 200, headers: { 'content-type': 'application/json', 'content-range': '0-0/1', 'set-cookie': 'no', 'x-interno': 'no' } });
  };
  const server = createPreviewServer({ upstream: UPSTREAM, fetchImpl, log: (line) => logged.push(line) });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  try { await fn(server.address().port, reached, logged); } finally { server.closeAllConnections?.(); await new Promise((ok) => server.close(ok)); }
}

test('vista previa: las lecturas pasan a Supabase y ninguna escritura llega', async () => {
  await serving(async (port, reached, logged) => {
    const read = await request(port, '/__supabase/rest/v1/photos?select=id', { headers: { apikey: 'k', authorization: 'Bearer t', cookie: 'x=1', 'sec-fetch-site': 'same-origin' } });
    assert.equal(read.status, 200);
    assert.equal(read.headers['content-range'], '0-0/1');
    assert.equal(read.headers['set-cookie'], undefined);
    assert.equal(read.headers['x-interno'], undefined);
    assert.equal(reached[0].url, `${UPSTREAM}/rest/v1/photos?select=id`);
    assert.deepEqual(Object.keys(reached[0].headers).sort(), ['apikey', 'authorization']);
    for (const [method, pathname, query] of WRITES) {
      if (!pathname.startsWith('/')) continue;
      const reply = await request(port, `/__supabase${pathname}${query ? `?${query}` : ''}`, { method, body: method === 'GET' || method === 'OPTIONS' ? undefined : '{}' });
      assert.ok([403, 404].includes(reply.status), `${method} ${pathname} → ${reply.status}`);
    }
    assert.equal(reached.length, 1, JSON.stringify(reached.slice(1)));
    assert.ok(logged.some((line) => line.includes('DELETE /rest/v1/photos')));
    const foreign = await request(port, '/__supabase/rest/v1/photos', { headers: { 'sec-fetch-site': 'cross-site' } });
    assert.equal(foreign.status, 403);
    assert.equal((await request(port, '/__supabase/rest/v1/photos', { headers: { host: 'atacante.test' } })).status, 421);
    assert.equal(reached.length, 1);
  });
});

test('vista previa: la página recibe el entorno de solo lectura y una política que no deja hablar con Supabase ni con los avisos', async () => {
  await serving(async (port) => {
    const env = await request(port, '/app/env.js');
    assert.equal(env.body, localEnvModule());
    assert.match(env.body, /readOnly: true, push: false/);
    const page = await request(port, '/');
    const csp = page.headers['content-security-policy'];
    const connect = /connect-src ([^;]+)/.exec(csp)[1];
    assert.doesNotMatch(connect, /supabase|vercel|\*/);
    assert.match(csp, /form-action 'self'/);
    const inline = [...page.body.replace(/\r\n?/g, '\n').matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)];
    assert.ok(inline.length >= 1);
    for (const [, code] of inline) assert.ok(csp.includes(crypto.createHash('sha256').update(code, 'utf8').digest('base64')), 'huella del script en línea');
    assert.doesNotMatch(csp, /'unsafe-inline'[^;]*;?\s*script-src|script-src[^;]*'unsafe-(inline|eval)'/);
  });
  const published = fs.readFileSync(path.join(ROOT, 'app', 'env.js'), 'utf8');
  assert.match(published, /name: 'produccion'/);
  assert.doesNotMatch(contentSecurityPolicy('<script src="a.js"></script>', UPSTREAM), /sha256/);
});
