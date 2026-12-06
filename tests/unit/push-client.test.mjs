// Activar los mensajitos desde este dispositivo: se reutiliza la suscripción del navegador, salvo que el servidor haya cambiado de clave
// (entonces la anterior no puede recibir nada y hay que crear otra). Todo simulado: ni red, ni service worker, ni suscripciones reales.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPushClient, base64UrlToBytes, SIGN_IN_FIRST, claimThisDevice } from '../../app/notifications/push-client.js';

const KEY = 'BAECAwQ';
const OTHER = 'BAkICAc';
const bytesOf = (text) => base64UrlToBytes(text, (v) => Buffer.from(v, 'base64').toString('binary'));

const LIVE = { push: true, pushApiBase: null };

function setup({ existingKey, hidden = false, unsubscribeFails = false, token = 'cabecera.cuerpo.firma', env = LIVE, takenByOther = false, settings = { is_active: true } } = {}) {
  const log = [];
  const auth = [];
  const make = (endpoint, key) => ({
    endpoint,
    options: hidden ? {} : { applicationServerKey: bytesOf(key).buffer },
    toJSON: () => ({ endpoint, keys: { p256dh: 'x', auth: 'y' } }),
    unsubscribe: async () => { log.push(['navegador:baja', endpoint]); current = null; return true; },
  });
  let current = existingKey ? make('https://push.invalid/anterior', existingKey) : null;
  const reg = {
    pushManager: {
      getSubscription: async () => current,
      subscribe: async (options) => {
        log.push(['navegador:alta', [...new Uint8Array(options.applicationServerKey)].join()]);
        current = make('https://push.invalid/nueva', KEY);
        return current;
      },
    },
  };
  const win = {
    location: { hostname: 'ejemplo.invalid', origin: 'https://ejemplo.invalid' },
    localStorage: { getItem: () => '' },
    navigator: { serviceWorker: { register: async () => reg } },
    Notification: { permission: 'granted', requestPermission: async () => 'granted' },
    PushManager: function PushManager() {},
    atob: (v) => Buffer.from(v, 'base64').toString('binary'),
  };
  const fetch = async (url, init) => {
    const path = new URL(url).pathname;
    const body = init?.body ? JSON.parse(init.body) : null;
    const endpoint = body?.endpoint || body?.subscription?.endpoint || '';
    log.push([path, endpoint]);
    if (init?.method === 'POST') auth.push(init.headers.Authorization);
    const fail = (status, code) => ({ ok: false, status, json: async () => ({ error: 'x', code }) });
    if (path === '/api/push/unsubscribe' && unsubscribeFails) return fail(500);
    if (path === '/api/push/subscribe' && takenByOther && endpoint.endsWith('/anterior')) return fail(409, 'otro_usuario');
    if (path === '/api/push/settings' && settings === null) return fail(404, 'no_registrado');
    const data = path === '/api/push/public-key' ? { publicKey: KEY } : path === '/api/push/settings/read' ? { ok: true, settings } : { ok: true, result: { sent: [] } };
    return { ok: true, status: 200, json: async () => data };
  };
  return { client: createPushClient({ win, fetch, metaBase: 'https://api.invalid', env, token: async () => token }), log, auth };
}
const paths = (log) => log.map((e) => e[0]);

test('sin suscripción previa: se crea con la clave del servidor', async () => {
  const { client, log } = setup();
  await client.enable();
  assert.deepEqual(log.find((e) => e[0] === 'navegador:alta')[1], [...bytesOf(KEY)].join());
  assert.ok(!paths(log).includes('navegador:baja'));
});

test('misma clave (o el navegador no la dice): se reutiliza la suscripción', async () => {
  for (const options of [{ existingKey: KEY }, { existingKey: OTHER, hidden: true }]) {
    const { client, log } = setup(options);
    await client.enable();
    assert.ok(!paths(log).some((p) => p.startsWith('navegador:')), JSON.stringify(log));
    assert.equal(log.find((e) => e[0] === '/api/push/subscribe')[1], 'https://push.invalid/anterior');
  }
});

test('el servidor cambió de clave: baja de la anterior (navegador y servidor) y alta de una nueva', async () => {
  const { client, log } = setup({ existingKey: OTHER });
  await client.enable();
  assert.deepEqual(paths(log).slice(0, 4), ['/api/push/public-key', 'navegador:baja', '/api/push/unsubscribe', 'navegador:alta']);
  assert.equal(log.find((e) => e[0] === '/api/push/unsubscribe')[1], 'https://push.invalid/anterior');
  assert.equal(log.find((e) => e[0] === '/api/push/subscribe')[1], 'https://push.invalid/nueva');
});

test('si el servidor no puede dar de baja la anterior, la nueva se activa igual', async () => {
  const { client, log } = setup({ existingKey: OTHER, unsubscribeFails: true });
  await client.enable();
  assert.equal(log.find((e) => e[0] === '/api/push/subscribe')[1], 'https://push.invalid/nueva');
});

test('todo lo que cambia algo viaja con el token de la sesión; la clave pública no lo necesita', async () => {
  const { client, auth } = setup();
  await client.enable();
  assert.ok(auth.length >= 3);
  assert.ok(auth.every((value) => value === 'Bearer cabecera.cuerpo.firma'), JSON.stringify(auth));
});

test('sin sesión no sale ninguna petición y se explica qué hacer', async () => {
  const { client, log } = setup({ token: null, existingKey: KEY });
  await assert.rejects(client.readSettings(), (error) => error.message === SIGN_IN_FIRST && error.status === 401);
  await assert.rejects(client.disable(), { message: SIGN_IN_FIRST });
  await assert.rejects(client.enable(), { message: SIGN_IN_FIRST });
  assert.ok(paths(log).every((p) => p === '/api/push/public-key'), JSON.stringify(log));
  const fresh = setup({ token: null });
  await assert.rejects(fresh.client.enable(), { message: SIGN_IN_FIRST });
  assert.deepEqual(fresh.log, []);                                      // ni siquiera se crea la suscripción en el navegador
});

test('en un equipo de desarrollo los avisos no existen: ninguna petición', async () => {
  const { client, log } = setup({ env: { push: false, pushApiBase: '' }, existingKey: KEY });
  assert.equal(client.apiBase, '');
  assert.equal(client.offHere, true);
  assert.equal(await client.isAvailable(), false);
  assert.match(client.unavailableMessage(), /desactivados/);
  await assert.rejects(client.enable(), /desactivados/);
  assert.deepEqual(log.filter((e) => !e[0].startsWith('navegador:')), []);
});

test('ajustes: registrado a tu cuenta, sin registrar o con la clave cambiada', async () => {
  assert.deepEqual(await setup({ existingKey: KEY }).client.readSettings(), { hasSubscription: true, registered: true, stale: false, enabled: true });
  assert.deepEqual(await setup({ existingKey: KEY, settings: null }).client.readSettings(), { hasSubscription: true, registered: false, stale: false, enabled: false });
  assert.deepEqual(await setup({ existingKey: OTHER }).client.readSettings(), { hasSubscription: true, registered: true, stale: true, enabled: false });
  assert.deepEqual(await setup().client.readSettings(), { hasSubscription: false, registered: false, stale: false, enabled: false });
});

test('un teléfono registrado con la otra cuenta pide una dirección nueva para la sesión actual', async () => {
  const { client, log } = setup({ existingKey: KEY, takenByOther: true });
  await client.enable();
  assert.deepEqual(log.filter((e) => e[0] === '/api/push/subscribe').map((e) => e[1]), ['https://push.invalid/anterior', 'https://push.invalid/nueva']);
  assert.ok(paths(log).includes('navegador:baja'));
});

test('pausar algo que no está registrado con tu cuenta no es un error', async () => {
  await setup({ existingKey: KEY, settings: null }).client.disable();
});

test('dispositivo antiguo: con sesión y permiso se asigna solo a la cuenta, una vez por suscripción y sin cambiar nada más', async () => {
  const store = new Map([['sb-zimiyyxsomgovctbnhdy-auth-token', '{}']]);
  const calls = [];
  const sub = { endpoint: 'https://push.invalid/antigua' };
  const win = {
    location: { hostname: 'ejemplo.invalid', origin: 'https://ejemplo.invalid' },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
    navigator: { serviceWorker: { getRegistration: async () => ({ pushManager: { getSubscription: async () => sub } }), register: async () => { throw new Error('no debe registrar'); } } },
    Notification: { permission: 'granted' },
  };
  const fetch = async (url, init) => { calls.push([new URL(url).pathname, JSON.parse(init.body).endpoint, init.headers.Authorization]); return { ok: true, status: 200, json: async () => ({ ok: true, claimed: true, registered: true }) }; };
  const deps = { win, fetch, metaBase: 'https://api.invalid', env: LIVE, token: async () => 'cabecera.cuerpo.firma' };
  assert.deepEqual(await claimThisDevice(deps), { claimed: true, registered: true });
  assert.deepEqual(calls, [['/api/push/claim', 'https://push.invalid/antigua', 'Bearer cabecera.cuerpo.firma']]);
  assert.equal(await claimThisDevice(deps), null, 'la misma suscripción no se vuelve a pedir');
  assert.equal(calls.length, 1);
  store.delete('zamge.push.claimed.v1');
  assert.equal(await claimThisDevice({ ...deps, win: { ...win, Notification: { permission: 'default' } } }), null, 'sin permiso de avisos, nada');
  store.delete('sb-zimiyyxsomgovctbnhdy-auth-token');
  assert.equal(await claimThisDevice(deps), null, 'sin sesión guardada, nada');
  assert.equal(calls.length, 1);
});
