// Quién puede tocar los avisos. La aplicación Express se levanta en un puerto efímero de 127.0.0.1 con sesiones, almacén y envío SIMULADOS
// (el almacén en archivo, en una carpeta temporal): no se ejecuta server.js, no se habla con Supabase y no se envía nada.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createApp } = require('../../server/app.js');
const { createAuthenticator } = require('../../server/services/session.js');
const { createSubscriptionStore } = require('../../server/repositories/subscriptions.js');
const { loadConfig } = require('../../server/config.js');
const { validEndpoint } = require('../../server/http/push-routes.js');

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c';
const TOKENS = { 'a.a.a': { id: A }, 'b.b.b': { id: B }, 'c.c.c': { id: C }, 'n.n.n': { id: A, is_anonymous: true } };
const ROOT = path.resolve(import.meta.dirname, '..', '..');
const quiet = { log() {}, warn() {}, error() {} };

const fakeAuth = {
  asked: [],
  async getUser(token) {
    this.asked.push(token);
    if (token === 'x.x.x') throw new Error('sin conexión');
    if (token === 's.s.s') return { data: { user: null }, error: { status: 503 } };
    const user = TOKENS[token];
    return user ? { data: { user }, error: null } : { data: { user: null }, error: { status: 401 } };
  },
};

const endpointA = 'https://push.example.org/send/dispositivo-a';
const endpointB = 'https://push.example.org/send/dispositivo-b';
const subscriptionOf = (endpoint) => ({ endpoint, expirationTime: null, keys: { p256dh: 'p'.repeat(40), auth: 'a'.repeat(22) } });

async function start({ allowed = `${A},${B}`, auth = fakeAuth, env = {} } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zamge-seg-'));
  const config = loadConfig({ ZAMGE_ALLOWED_USER_IDS: allowed, VAPID_PUBLIC_KEY: 'publica', PUSH_ALLOWED_ORIGINS: 'https://sitio.test', ...env }, ROOT);
  const subscriptions = createSubscriptionStore({ dataDir });
  const sends = [];
  const notifier = {
    sendImmediate: async (endpoint) => { sends.push(['ahora', endpoint]); return { sent: [] }; },
    sendDaily: async (options) => { sends.push(['diario', options]); return { sent: [] }; },
  };
  const authenticator = createAuthenticator({ auth, allowedUserIds: config.allowedUserIds, log: quiet });
  const app = createApp({ config, subscriptions, notifier, authenticator, root: ROOT, log: quiet });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (route, { token, body, headers = {}, method = body === undefined ? 'GET' : 'POST' } = {}) => {
    const res = await fetch(base + route, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, headers: res.headers, data: await res.json().catch(() => null) };
  };
  const records = () => (fs.existsSync(path.join(dataDir, 'push-subscriptions.json')) ? JSON.parse(fs.readFileSync(path.join(dataDir, 'push-subscriptions.json'), 'utf8')) : []);
  const stop = async () => { await new Promise((resolve) => server.close(resolve)); fs.rmSync(dataDir, { recursive: true, force: true }); };
  const legacy = (record) => subscriptions.upsert(record);
  return { call, records, sends, stop, legacy };
}

const PROTECTED = [
  ['/api/push/subscribe', { subscription: subscriptionOf(endpointA) }],
  ['/api/push/settings/read', { endpoint: endpointA }],
  ['/api/push/settings', { endpoint: endpointA, enabled: false }],
  ['/api/push/unsubscribe', { endpoint: endpointA }],
  ['/api/push/send-now', { endpoint: endpointA }],
  ['/api/push/claim', { endpoint: endpointA }],
];

test('sin sesión válida de una de las dos cuentas no se hace nada en ninguna ruta', async () => {
  const s = await start();
  try {
    for (const [route, body] of PROTECTED) {
      for (const [token, status, code] of [[null, 401, 'sin_sesion'], ['no-es-un-token', 401, 'sin_sesion'], ['z.z.z', 401, 'sesion_invalida'],
        ['c.c.c', 403, 'cuenta_no_autorizada'], ['n.n.n', 403, 'cuenta_no_autorizada'], ['x.x.x', 503, 'sin_verificar'], ['s.s.s', 503, 'sin_verificar']]) {
        const reply = await s.call(route, { token, body });
        assert.deepEqual([reply.status, reply.data?.code], [status, code], `${route} con ${token}`);
      }
    }
    assert.deepEqual(s.records(), []);
    assert.deepEqual(s.sends, []);
  } finally { await s.stop(); }
});

test('sin las dos cuentas configuradas (o sin forma de validar) todo queda cerrado', async () => {
  for (const options of [{ allowed: '' }, { allowed: `${A},${B},${C}` }, { auth: null }]) {
    const s = await start(options);
    try {
      for (const [route, body] of PROTECTED) {
        const reply = await s.call(route, { token: 'a.a.a', body });
        assert.deepEqual([reply.status, reply.data?.code], [503, 'sin_configurar'], route);
      }
      assert.deepEqual(s.records(), []);
    } finally { await s.stop(); }
  }
});

test('el dueño sale de la sesión: lo que diga el navegador se ignora', async () => {
  const s = await start();
  try {
    const body = { subscription: { ...subscriptionOf(endpointA), user_id: B, extra: 'x' }, user_id: B, userId: B, enabled: true };
    assert.equal((await s.call('/api/push/subscribe', { token: 'a.a.a', body })).status, 200);
    const [saved] = s.records();
    assert.equal(saved.user_id, A);
    assert.deepEqual(Object.keys(saved.subscription).sort(), ['endpoint', 'expirationTime', 'keys']);
    assert.deepEqual([saved.preferred_hour, saved.preferred_minute, saved.is_active], [6, 0, true]);
  } finally { await s.stop(); }
});

test('cada persona solo puede ver y cambiar SUS suscripciones', async () => {
  const s = await start();
  try {
    await s.call('/api/push/subscribe', { token: 'a.a.a', body: { subscription: subscriptionOf(endpointA) } });
    await s.call('/api/push/subscribe', { token: 'b.b.b', body: { subscription: subscriptionOf(endpointB) } });
    const before = JSON.stringify(s.records());

    const read = await s.call('/api/push/settings/read', { token: 'b.b.b', body: { endpoint: endpointA, user_id: A } });
    assert.deepEqual([read.status, read.data.settings], [200, null]);
    for (const route of ['/api/push/settings', '/api/push/unsubscribe', '/api/push/send-now']) {
      const reply = await s.call(route, { token: 'b.b.b', body: { endpoint: endpointA, enabled: false, user_id: A } });
      assert.deepEqual([reply.status, reply.data.code], [404, 'no_registrado'], route);
    }
    const taken = await s.call('/api/push/subscribe', { token: 'b.b.b', body: { subscription: subscriptionOf(endpointA) } });
    assert.deepEqual([taken.status, taken.data.code], [409, 'otro_usuario']);
    assert.equal(JSON.stringify(s.records()), before);
    assert.deepEqual(s.sends, []);

    const own = await s.call('/api/push/settings/read', { token: 'a.a.a', body: { endpoint: endpointA } });
    assert.deepEqual(Object.keys(own.data.settings).sort(), ['endpoint', 'is_active', 'preferred_hour', 'preferred_minute']);
    assert.equal((await s.call('/api/push/settings', { token: 'a.a.a', body: { endpoint: endpointA, enabled: false } })).status, 200);
    assert.equal((await s.call('/api/push/send-now', { token: 'a.a.a', body: { endpoint: endpointA } })).status, 200);
    assert.equal((await s.call('/api/push/unsubscribe', { token: 'b.b.b', body: { endpoint: endpointB } })).status, 200);
    assert.deepEqual(s.records().map((r) => [r.user_id, r.is_active]), [[A, false], [B, false]]);
    assert.deepEqual(s.sends, [['ahora', endpointA]]);
  } finally { await s.stop(); }
});

test('una fila antigua sin dueño no se puede leer ni cambiar desde la aplicación; volver a guardar la reclama', async () => {
  const s = await start();
  try {
    await s.legacy({ endpoint: endpointA, subscription: subscriptionOf(endpointA), is_active: true });
    assert.equal((await s.call('/api/push/settings/read', { token: 'a.a.a', body: { endpoint: endpointA } })).data.settings, null);
    for (const route of ['/api/push/settings', '/api/push/unsubscribe', '/api/push/send-now']) {
      assert.equal((await s.call(route, { token: 'a.a.a', body: { endpoint: endpointA } })).status, 404, route);
    }
    assert.equal((await s.call('/api/push/subscribe', { token: 'a.a.a', body: { subscription: subscriptionOf(endpointA) } })).status, 200);
    assert.deepEqual(s.records().map((r) => r.user_id), [A]);
  } finally { await s.stop(); }
});

test('solo direcciones https de un servicio de avisos', async () => {
  for (const bad of ['http://push.example.org/a', 'https://localhost/a', 'https://127.0.0.1/a', 'https://10.0.0.8/a', 'https://[::1]/a', 'https://algo.local/a', 'https://api.internal/a',
    'https://user:clave@push.example.org/a', 'ftp://push.example.org/a', 'texto', '', null, `https://push.example.org/${'a'.repeat(1100)}`]) {
    assert.equal(validEndpoint(bad), false, String(bad).slice(0, 40));
  }
  const s = await start();
  try {
    for (const subscription of [subscriptionOf('https://127.0.0.1/a'), { endpoint: endpointA }, { endpoint: endpointA, keys: { p256dh: 'corta', auth: 'x' } }, null]) {
      assert.equal((await s.call('/api/push/subscribe', { token: 'a.a.a', body: { subscription } })).status, 400);
    }
    assert.equal((await s.call('/api/push/settings/read', { token: 'a.a.a', body: { endpoint: 'http://x' } })).status, 400);
    assert.deepEqual(s.records(), []);
  } finally { await s.stop(); }
});

test('administración: la sesión de una persona no sirve; hace falta CRON_SECRET', async () => {
  const closed = await start();
  try {
    assert.equal((await closed.call('/api/push/send-test', { token: 'a.a.a', body: {} })).status, 403);
    assert.equal((await closed.call('/api/cron/send-daily', { token: 'a.a.a' })).status, 403);
    assert.deepEqual(closed.sends, []);
  } finally { await closed.stop(); }
  const s = await start({ env: { CRON_SECRET: 'secreto-de-prueba' } });
  try {
    assert.equal((await s.call('/api/push/send-test', { token: 'a.a.a', body: {} })).status, 401);
    assert.equal((await s.call('/api/cron/send-daily', {})).status, 401);
    assert.deepEqual(s.sends, []);
    assert.equal((await s.call('/api/cron/send-daily', { token: 'secreto-de-prueba' })).status, 200);
    assert.deepEqual(s.sends, [['diario', { ignorePreferredTime: true }]]);
  } finally { await s.stop(); }
});

test('navegador: el sitio publicado puede enviar la cabecera Authorization; otros orígenes no reciben permiso', async () => {
  const s = await start();
  try {
    const ok = await s.call('/api/push/subscribe', { method: 'OPTIONS', headers: { origin: 'https://sitio.test' } });
    assert.equal(ok.status, 204);
    assert.equal(ok.headers.get('access-control-allow-origin'), 'https://sitio.test');
    assert.match(ok.headers.get('access-control-allow-headers'), /Authorization/);
    const other = await s.call('/api/push/subscribe', { method: 'OPTIONS', headers: { origin: 'https://otro.test' } });
    assert.equal(other.headers.get('access-control-allow-origin'), null);
    assert.equal((await s.call('/api/push/public-key')).status, 200);
  } finally { await s.stop(); }
});

test('el almacén de Supabase limita cada lectura y cambio a la fila de su dueño', async () => {
  const queries = [];
  const builder = (rows) => {
    const q = { filters: [] };
    const chain = {
      select: () => chain, update: (patch) => { q.patch = patch; return chain; }, upsert: async () => ({ error: null }),
      eq: (column, value) => { q.filters.push([column, value]); return chain; },
      maybeSingle: async () => ({ data: null, error: null }),
      then: (resolve) => resolve({ data: rows, error: null }),
    };
    queries.push(q);
    return chain;
  };
  const store = createSubscriptionStore({ supabase: { from: () => builder([{ endpoint: 'e' }]) }, dataDir: os.tmpdir() });
  await store.settingsOf('e', A);
  assert.deepEqual(queries.at(-1).filters, [['endpoint', 'e'], ['user_id', A]]);
  assert.equal(await store.update('e', { is_active: false }, { userId: A }), true);
  assert.deepEqual(queries.at(-1).filters, [['endpoint', 'e'], ['user_id', A]]);
  assert.equal(await store.settingsOf('e', ''), null);
});

test('reclamar un dispositivo antiguo: solo si no tiene dueño, para quien tiene la sesión, y sin tocar nada más', async () => {
  const s = await start();
  try {
    await s.legacy({ endpoint: endpointA, subscription: subscriptionOf(endpointA), is_active: false, preferred_hour: 6, preferred_minute: 0 });
    const first = await s.call('/api/push/claim', { token: 'b.b.b', body: { endpoint: endpointA, user_id: A } });
    assert.deepEqual([first.status, first.data.claimed], [200, true]);
    const [row] = s.records();
    assert.equal(row.user_id, B, 'el dueño sale de la sesión, no del cuerpo');
    assert.equal(row.is_active, false, 'reclamar no reactiva ni cambia ajustes');
    const other = await s.call('/api/push/claim', { token: 'a.a.a', body: { endpoint: endpointA } });
    assert.deepEqual([other.data.claimed, other.data.registered], [false, false], 'nunca se quita a la otra cuenta');
    assert.equal(s.records()[0].user_id, B);
    const again = await s.call('/api/push/claim', { token: 'b.b.b', body: { endpoint: endpointA } });
    assert.deepEqual([again.data.claimed, again.data.registered], [false, true]);
    const unknown = await s.call('/api/push/claim', { token: 'a.a.a', body: { endpoint: endpointB } });
    assert.deepEqual([unknown.data.claimed, unknown.data.registered], [false, false]);
    assert.equal(s.records().length, 1, 'no crea filas');
    assert.equal((await s.call('/api/push/claim', { token: 'a.a.a', body: { endpoint: 'http://127.0.0.1/x' } })).status, 400);
  } finally { await s.stop(); }
});
