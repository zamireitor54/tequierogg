// Fotos privadas en el service worker (sw.js): con un entorno de mentira (sin red ni Supabase reales) se comprueba que firma cada foto con la
// sesión que da la página, respeta el tamaño pedido, guarda lo visto, no toca nada más y lo borra al cerrar sesión.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SOURCE = fs.readFileSync(new URL('../../sw.js', import.meta.url), 'utf8');
const ORIGIN = 'https://zimiyyxsomgovctbnhdy.supabase.co';
const exp = Math.floor(Date.now() / 1000) + 3600;
const TOKEN = `h.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.f`;

function load({ hostname = 'zamireitor54.github.io', token = TOKEN } = {}) {
  const listeners = {};
  const store = new Map();
  const calls = [];
  const asked = [];
  const client = { id: 'pagina', postMessage: (data, [port]) => { asked.push(data.type); port.postMessage({ token }); } };
  class Channel { constructor() { const a = {}; const b = { postMessage: (d) => queueMicrotask(() => a.onmessage?.({ data: d })) }; this.port1 = a; this.port2 = b; } }
  const caches = {
    open: async () => ({ put: async (k, v) => { store.set(k, v); }, keys: async () => [...store.keys()], delete: async (k) => store.delete(k) }),
    match: async (k) => store.get(k) || undefined,
    delete: async () => { store.clear(); return true; },
  };
  const fetch = async (url, init = {}) => {
    const u = typeof url === 'string' ? url : url.url;
    calls.push([init.method || 'GET', u, init.body ? JSON.parse(init.body) : null, init.headers?.authorization || null]);
    if (init.method === 'POST' && u.includes('/object/sign/')) {
      const body = JSON.parse(init.body);
      return { ok: true, status: 200, json: async () => ({ signedURL: `/${body.transform ? 'render/image' : 'object'}/sign/recuerdos/recuerdos/a.jpg?token=firmado` }) };
    }
    return { ok: true, status: 200, clone() { return this; }, body: 'foto' };
  };
  const self = {
    location: { hostname },
    registration: { scope: `https://${hostname}/tequierogg/` },
    clients: { get: async (id) => (id === 'pagina' ? client : null), matchAll: async () => [client], claim: async () => {} },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    skipWaiting: () => {},
  };
  const ctx = vm.createContext({ self, clients: self.clients, caches, fetch, MessageChannel: Channel, atob: (v) => Buffer.from(v, 'base64').toString('binary'), URL, Date, JSON, Promise, Map, Math, Number, Object, setTimeout, clearTimeout, queueMicrotask, encodeURI, console });
  vm.runInContext(SOURCE, ctx);
  const request = (url, method = 'GET') => {
    let responded = null; const waits = [];
    listeners.fetch({ request: { url, method }, clientId: 'pagina', respondWith: (p) => { responded = p; }, waitUntil: (p) => waits.push(p) });
    return { responded, settle: async () => { const r = await responded; await Promise.all(waits); return r; } };
  };
  const message = async (data) => { const waits = []; listeners.message({ data, waitUntil: (p) => waits.push(p) }); await Promise.all(waits); };
  return { request, message, calls, asked, store };
}

test('una miniatura se firma con la sesión de la página y el MISMO tamaño; la segunda vez sale de lo guardado', async () => {
  const sw = load();
  const url = `${ORIGIN}/storage/v1/render/image/public/recuerdos/recuerdos/a.jpg?width=320&height=1280&quality=70&resize=contain`;
  const first = sw.request(url);
  assert.ok(first.responded, 'el service worker atiende la foto');
  await first.settle();
  const [sign, get] = sw.calls;
  assert.deepEqual(sign.slice(0, 2), ['POST', `${ORIGIN}/storage/v1/object/sign/recuerdos/recuerdos/a.jpg`]);
  assert.deepEqual(sign[2].transform, { width: 320, height: 1280, quality: 70, resize: 'contain' });
  assert.equal(sign[3], `Bearer ${TOKEN}`);
  assert.equal(get[1], `${ORIGIN}/storage/v1/render/image/sign/recuerdos/recuerdos/a.jpg?token=firmado`);
  assert.deepEqual(sw.asked, ['zg-photo-token']);
  await sw.request(url).settle();
  assert.equal(sw.calls.length, 2, 'ya guardada: ni firma ni descarga');
});

test('el original se firma sin transformación; lo que no es una foto del cajón no se toca', async () => {
  const sw = load();
  await sw.request(`${ORIGIN}/storage/v1/object/public/recuerdos/recuerdos/a.jpg`).settle();
  assert.equal(sw.calls[0][2].transform, undefined);
  assert.equal(sw.calls[1][1], `${ORIGIN}/storage/v1/object/sign/recuerdos/recuerdos/a.jpg?token=firmado`);
  for (const other of [`${ORIGIN}/rest/v1/photos`, `${ORIGIN}/storage/v1/object/public/otro/a.jpg`, 'https://zamireitor54.github.io/tequierogg/img/a.webp']) {
    assert.equal(sw.request(other).responded, null, other);
  }
  assert.equal(sw.request(`${ORIGIN}/storage/v1/object/public/recuerdos/a.jpg`, 'POST').responded, null);
});

test('sin sesión no se firma nada (responde Supabase: con el cajón cerrado, sin la foto); en desarrollo no se toca nada', async () => {
  const anon = load({ token: null });
  await anon.request(`${ORIGIN}/storage/v1/object/public/recuerdos/recuerdos/a.jpg`).settle();
  assert.deepEqual(anon.calls.map((c) => c[1]), [`${ORIGIN}/storage/v1/object/public/recuerdos/recuerdos/a.jpg`]);
  const dev = load({ hostname: 'localhost' });
  assert.equal(dev.request(`${ORIGIN}/storage/v1/object/public/recuerdos/recuerdos/a.jpg`).responded, null);
});

test('la misma foto pedida a la vez (rejilla, visor, Lugares): una sola firma y una sola descarga, y cada quien recibe su respuesta', async () => {
  const sw = load();
  const url = `${ORIGIN}/storage/v1/render/image/public/recuerdos/recuerdos/a.jpg?width=640&quality=70`;
  const reqs = [sw.request(url), sw.request(url), sw.request(url)];
  const responses = await Promise.all(reqs.map((r) => r.settle()));
  assert.ok(responses.every((r) => r && r.ok), 'las tres reciben la foto');
  assert.deepEqual(sw.calls.map((c) => c[0]), ['POST', 'GET'], 'una firma y una descarga');
  await sw.request(`${ORIGIN}/storage/v1/render/image/public/recuerdos/recuerdos/b.jpg?width=640&quality=70`).settle();
  assert.equal(sw.calls.length, 4, 'otra foto sí se pide aparte');
});

test('el cajón de fotos se recorta en la primera foto de cada arranque y después cada 25 (no en cada una)', async () => {
  const sw = load();
  for (let i = 0; i < 510; i++) sw.store.set(`vieja-${i}`, {});
  const photo = (n) => `${ORIGIN}/storage/v1/object/public/recuerdos/recuerdos/f${n}.jpg`;
  await sw.request(photo(0)).settle();
  assert.equal(sw.store.size, 500, 'primer guardado de este arranque: recorta a 500');
  assert.ok(sw.store.has(photo(0)) && !sw.store.has('vieja-0'), 'se van las más antiguas');
  for (let n = 1; n <= 24; n++) await sw.request(photo(n)).settle();
  assert.equal(sw.store.size, 524, 'entre recortes no se recorre el cajón');
  await sw.request(photo(25)).settle();
  assert.equal(sw.store.size, 500, 'a las 25 nuevas vuelve a recortar');
});

test('al cerrar sesión se borran las fotos guardadas en el dispositivo', async () => {
  const sw = load();
  await sw.request(`${ORIGIN}/storage/v1/object/public/recuerdos/recuerdos/a.jpg`).settle();
  assert.equal(sw.store.size, 1);
  await sw.message({ type: 'zg-photo-signout' });
  assert.equal(sw.store.size, 0);
});
