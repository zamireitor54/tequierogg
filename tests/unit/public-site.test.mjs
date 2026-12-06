// Nada privado sale por HTTP: ni por el backend (server/app.js, con dependencias falsas: no se envía nada) ni por la vista previa local.
// Se usan peticiones crudas (http.request) para que los recorridos «..», %2e y barras invertidas lleguen tal cual al servidor.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createPreviewServer } from '../../tools/dev-static.mjs';

const require = createRequire(import.meta.url);
const { createApp } = require('../../server/app.js');
const { loadConfig } = require('../../server/config.js');
const { listPublicFiles, isPublicRelative, toRelative } = require('../../server/public-files.js');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const PRIVATE = [
  '/VOZ%20CARTA%20VOZ.mp3', '/voz%20carta%20voz.mp3', '/server.js', '/server.js.', '/server/config.js', '/server', '/package.json',
  '/package-lock.json', '/.env', '/.env.example', '/.gitignore', '/.git/config', '/data/push-subscriptions.json', '/data',
  '/docs/architecture.md', '/docs/private/RIESGOS-Y-PLAN-DE-CORRECCION.md', '/content-drafts/segundo-capitulo/manifiesto.json',
  '/private/voz/original/VOZ%20CARTA%20VOZ.mp3', '/private/carta-voz/paquete/guion.json', '/private/content-drafts/segundo-capitulo/diarios.json', '/private',
  '/content/package.json', '/tests/unit/public-site.test.mjs', '/tools/dev-static.mjs', '/la%20linda.jpeg', '/RECOVERY.local.md',
  '/CLAUDE.md', '/README.md', '/vercel.json', '/sql', '/node_modules/express/package.json', '/.artifacts/LEEME.txt', '/.claude/settings.json',
  '/app/../server.js', '/app/%2e%2e/server.js', '/app/%2E%2E%2Fserver.js', '/img/..%2f..%2fserver.js', '/app/..%5Cserver.js',
  '/app/main.js::$DATA', '/%00', '/app/%ZZ',
];
const PUBLIC = ['/', '/index.html', '/?calendarDay=5&openCalendar=1', '/sw.js', '/manifest.webmanifest', '/app/main.js', '/content/historico/diarios.js', '/img/brand/icon-192.png'];

function request(port, target, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: target, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end(body);
  });
}
async function listening(server, run) {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try { return await run(server.address().port); } finally { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); }
}

function fakeBackend(env = {}, root = ROOT) {
  const calls = [];
  const subscriptions = {
    upsert: async (r) => calls.push(['upsert', r]),
    update: async (...a) => { calls.push(['update', ...a]); return true; },
    ownerOf: async () => null,
    settingsOf: async (endpoint) => ({ endpoint, is_active: false, preferred_hour: 6, preferred_minute: 0 }),
  };
  // Sesión de mentira: solo «Bearer sesion» es una de las dos cuentas (las reglas completas, en push-security.test.mjs).
  const authenticator = { identify: async (req) => (req.headers.authorization === 'Bearer sesion' ? { ok: true, userId: 'yo' } : { ok: false, status: 401, error: 'Necesitas iniciar sesión.', code: 'sin_sesion' }) };
  const notifier = {
    sendDaily: async (o) => { calls.push(['sendDaily', o]); return { sent: [] }; },
    sendImmediate: async (e) => { calls.push(['sendImmediate', e]); return { sent: [] }; },
  };
  const config = loadConfig({ PUBLIC_APP_URL: 'https://app.test', ...env }, root);
  const app = createApp({ config, subscriptions, notifier, authenticator, root, log: { error() {}, log() {}, warn() {} } });
  return { server: http.createServer(app), calls };
}
const json = (value, headers = {}) => ({ method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(value) });
const mine = (value) => json(value, { authorization: 'Bearer sesion' });

test('backend: nada privado se puede descargar', async () => {
  await listening(fakeBackend().server, async (port) => {
    for (const target of PRIVATE) {
      const res = await request(port, target);
      assert.ok(res.status === 404 || res.status === 400, `${target} → ${res.status}`);
      assert.doesNotMatch(res.body, /VAPID|require\(|"dependencies"|p256dh/, target);
    }
  });
});

test('backend: el sitio publicable sí se sirve (y las direcciones antiguas sin extensión llevan a Inicio)', async () => {
  await listening(fakeBackend().server, async (port) => {
    for (const target of PUBLIC) assert.equal((await request(port, target)).status, 200, target);
    assert.equal((await request(port, '/sw.js')).headers['service-worker-allowed'], '/');
    const old = await request(port, '/una-pagina-antigua');
    assert.equal(old.status, 200);
    assert.match(old.body, /<!doctype html>/i);
    assert.equal((await request(port, '/no-existe.png')).status, 404);
  });
});

test('backend: aunque aparezca un archivo privado dentro de una carpeta pública, no se sirve', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zamge-site-'));
  const put = (rel, text = 'SECRETO') => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  for (const rel of ['img/voz.mp3', 'img/voz.mkv', 'app/transcripciones/voz.js', 'app/private/x.js', 'app/privado/x.js', 'content/segundo-capitulo/borrador.json', 'app/notas.md', 'app/.secreto.js', 'content/x.json']) put(rel);
  put('app/publico.js', 'ok');
  put('index.html', '<!doctype html>');
  try {
    await listening(fakeBackend({}, dir).server, async (port) => {
      for (const target of ['/img/voz.mp3', '/img/voz.mkv', '/app/transcripciones/voz.js', '/app/private/x.js', '/app/privado/x.js', '/content/segundo-capitulo/borrador.json', '/app/notas.md', '/app/.secreto.js', '/content/x.json']) {
        const res = await request(port, target);
        assert.equal(res.status, 404, target);
        assert.doesNotMatch(res.body, /SECRETO/);
      }
      assert.equal((await request(port, '/app/publico.js')).status, 200);
    });
    assert.deepEqual(listPublicFiles(dir), ['app/publico.js', 'index.html']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('lista publicable: sin audios, borradores, datos, documentos ni configuración', () => {
  const files = listPublicFiles(ROOT);
  assert.ok(files.length > 100);
  for (const f of files) {
    assert.ok(isPublicRelative(f) && toRelative(`/${f}`) === f, f);
    assert.doesNotMatch(f, /\.(mp3|mkv|m4a|wav|ogg|mp4|md|sql|env|bak|old)$|^(data|docs|tests|tools|server|content-drafts|sql)\/|package(-lock)?\.json$/i, f);
  }
});

test('API: contratos, CORS y envíos protegidos', async () => {
  const open = fakeBackend();
  await listening(open.server, async (port) => {
    assert.equal((await request(port, '/api/push/public-key')).status, 503);
    assert.equal((await request(port, '/api/push/send-test', json({}))).status, 403);
    // Sin CRON_SECRET el cron no envía nada, ni siquiera con una cabecera inventada o un «Bearer» vacío.
    for (const headers of [{}, { authorization: 'Bearer ' }, { authorization: 'Bearer undefined' }, { authorization: 'Bearer cualquiera' }]) {
      assert.equal((await request(port, '/api/cron/send-daily', { headers })).status, 403);
    }
    assert.equal((await request(port, '/api/claude', json({ prompt: 'x' }))).status, 404);
    assert.equal((await request(port, '/api/push/subscribe', json({ subscription: { endpoint: 'https://p.test/1' } }))).status, 401);
    assert.equal((await request(port, '/api/push/subscribe', mine({ subscription: { endpoint: 'https://p.test/1' } }))).status, 400);
    const sub = { endpoint: 'https://p.test/1', keys: { p256dh: 'a'.repeat(40), auth: 'b'.repeat(22) } };
    assert.equal((await request(port, '/api/push/subscribe', mine({ subscription: sub }))).status, 200);
    assert.equal(open.calls.at(-1)[1].preferred_hour, 6);
    const read = await request(port, '/api/push/settings/read', mine({ endpoint: sub.endpoint }));
    assert.equal(JSON.parse(read.body).settings.is_active, false);
    assert.equal((await request(port, '/api/push/unsubscribe', mine({ endpoint: sub.endpoint }))).status, 200);
    assert.equal(open.calls.at(-1)[2].is_active, false);
    const allowed = await request(port, '/api/push/public-key', { headers: { origin: 'https://app.test' } });
    assert.equal(allowed.headers['access-control-allow-origin'], 'https://app.test');
    const foreign = await request(port, '/api/push/public-key', { headers: { origin: 'https://otra.test' } });
    assert.equal(foreign.headers['access-control-allow-origin'], undefined);
    assert.equal((await request(port, '/api/push/subscribe', { method: 'OPTIONS' })).status, 204);
    assert.equal(allowed.headers['x-powered-by'], undefined);
    assert.equal(open.calls.filter((c) => c[0] === 'sendDaily').length, 0);
  });

  const secured = fakeBackend({ CRON_SECRET: 'secreto-de-prueba', VAPID_PUBLIC_KEY: 'clave' });
  await listening(secured.server, async (port) => {
    assert.equal(JSON.parse((await request(port, '/api/push/public-key')).body).publicKey, 'clave');
    const auth = { authorization: 'Bearer secreto-de-prueba' };
    for (const headers of [{}, { authorization: 'Bearer otro' }, { authorization: 'secreto-de-prueba' }, { authorization: 'Bearer secreto-de-prueba2' }]) {
      assert.equal((await request(port, '/api/push/send-test', json({}, headers))).status, 401);
      assert.equal((await request(port, '/api/cron/send-daily', { headers })).status, 401);
    }
    assert.equal(secured.calls.length, 0);
    assert.equal((await request(port, '/api/cron/send-daily', { headers: auth })).status, 200);
    assert.deepEqual(secured.calls.at(-1), ['sendDaily', { ignorePreferredTime: true }]);
    assert.equal((await request(port, '/api/push/send-test', json({}, auth))).status, 200);
    assert.equal(secured.calls.at(-1)[1].force, true);
  });
});

test('vista previa local: solo lo publicable, solo lectura y solo para nombres locales', async () => {
  await listening(createPreviewServer(), async (port) => {
    const host = { host: `localhost:${port}` };
    for (const target of PRIVATE) {
      const res = await request(port, target, { headers: host });
      assert.ok(res.status === 404 || res.status === 400, `${target} → ${res.status}`);
    }
    assert.equal((await request(port, '/', { headers: host })).status, 200);
    assert.equal((await request(port, '/', { headers: { host: 'atacante.test' } })).status, 421);
    assert.equal((await request(port, '/', { method: 'POST', headers: host })).status, 405);
  });
});

test('vista previa con --borradores: solo los JSON del segundo capítulo', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zamge-draft-'));
  const put = (rel) => { const f = path.join(dir, 'private', rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, '{}'); };
  put('content-drafts/segundo-capitulo/mes-01.json');
  put('content-drafts/notas.json');
  put('content-drafts/segundo-capitulo/audio.mp3');
  try {
    await listening(createPreviewServer({ root: dir, drafts: true }), async (port) => {
      const headers = { host: `127.0.0.1:${port}` };
      assert.equal((await request(port, '/content-drafts/segundo-capitulo/mes-01.json', { headers })).status, 200);
      assert.equal((await request(port, '/content-drafts/notas.json', { headers })).status, 404);
      assert.equal((await request(port, '/content-drafts/segundo-capitulo/audio.mp3', { headers })).status, 404);
    });
    await listening(createPreviewServer({ root: dir }), async (port) => {
      assert.equal((await request(port, '/content-drafts/segundo-capitulo/mes-01.json', { headers: { host: `localhost:${port}` } })).status, 404);
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
