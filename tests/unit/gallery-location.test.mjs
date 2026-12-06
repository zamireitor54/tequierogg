// Pruebas de app/gallery/location-service.js: lugares reales, ubicaciones guardadas (claves heredadas) y Nominatim
// (caché, ritmo ≥ 1,1 s, Accept-Language, cancelación, sin datos personales). Sin red: fetch, reloj y sleep son dobles.
// Uso: node --test "tests/unit/gallery-location.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocationService, isValidCoord, normalizeKey, coordsLabel, LOCATION_KEYS } from '../../app/gallery/location-service.js';

class FakeStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
}

/** Reloj virtual: sleep avanza el tiempo, así se puede comprobar el ritmo sin esperar. */
function makeEnv({ responses = [], storage = new FakeStorage() } = {}) {
  const clock = { t: 1_000_000 };
  const calls = [];
  const queue = [...responses];
  const env = {
    clock, calls, storage,
    now: () => clock.t,
    async sleep(ms, signal) {
      if (signal?.aborted) throw new DOMException('Cancelado', 'AbortError');
      clock.t += ms;
    },
    async fetch(url, init = {}) {
      calls.push({ url: String(url), init, at: clock.t });
      if (init.signal?.aborted) throw new DOMException('Cancelado', 'AbortError');
      const next = queue.length ? queue.shift() : { ok: true, json: [] };
      if (next.throws) throw next.throws;
      return { ok: next.ok !== false, status: next.status ?? (next.ok === false ? 500 : 200), json: async () => next.json };
    },
  };
  env.svc = createLocationService({ fetch: env.fetch, now: env.now, sleep: env.sleep, storage });
  return env;
}

const NOM = (name, lat, lon, rest = ', Cundinamarca, Colombia') => ({ display_name: `${name}${rest}`, lat: String(lat), lon: String(lon) });

/* ── Utilidades ────────────────────────────────────────────────────────────────────────────── */
test('utilidades: normalizar, coordenadas válidas y etiqueta de coordenadas', () => {
  assert.equal(normalizeKey('  Parque   Principal DE Funza '), 'parque principal de funza');
  assert.equal(normalizeKey('Bogotá'), 'bogota');
  assert.equal(normalizeKey('Casa 🏠'), 'casa 🏠', 'los emojis se conservan');
  assert.ok(isValidCoord(4.71, -74.2));
  assert.ok(isValidCoord('4.71', '-74.2'));
  assert.ok(!isValidCoord(0, 0), '0,0 es «sin dato»');
  assert.ok(!isValidCoord(null, null));
  assert.ok(!isValidCoord('', ''));
  assert.ok(!isValidCoord(91, 0));
  assert.ok(!isValidCoord(0, 181));
  assert.ok(!isValidCoord(NaN, 1));
  assert.ok(!isValidCoord(undefined, 2));
  assert.equal(coordsLabel(4.7162, -74.2126), '4.71620, -74.21260');
});

/* ── Lugares reales ────────────────────────────────────────────────────────────────────────── */
test('placeOptions: solo lugares reales, sin duplicados por acentos/mayúsculas, más usados primero', () => {
  const { svc } = makeEnv();
  const items = [
    { id: 1, place: 'Mosquera', date: '2026-01-10', map_lat: 4.7, map_lng: -74.2, map_location: 'Parque de Mosquera' },
    { id: 2, place: 'mosquera', date: '2026-03-02', map_lat: 4.7, map_lng: -74.2, map_location: 'Parque de Mosquera' },
    { id: 3, place: 'Mosquera ', date: '2026-02-02', map_lat: 4.8, map_lng: -74.3 },
    { id: 4, place: 'Casa 🏠', date: '2026-04-01' },
    { id: 5, place: 'Casa', date: '2026-05-01' },
    { id: 6, place: 'Bogotá', date: '2025-12-31' },
    { id: 7, place: 'bogota', created_at: '2026-06-06T12:00:00Z' },
    { id: 8, place: '   ' },
    { id: 9, place: null },
    { id: 10 },
    null,
  ];
  const out = svc.placeOptions(items);
  assert.deepEqual(out.map((o) => [o.label, o.count]), [['Mosquera', 3], ['Bogotá', 2], ['Casa', 1], ['Casa 🏠', 1]]);
  assert.equal(out[0].last, '2026-03-02');
  assert.deepEqual(out[0].location, { label: 'Parque de Mosquera', lat: 4.7, lng: -74.2 }, 'el punto del mapa más usado con ese lugar');
  assert.equal(out[1].label, 'Bogotá', 'grafía más frecuente; en empate, la primera vista');
  assert.equal(out[1].last, '2026-06-06');
  assert.equal(out[1].location, null);
  assert.ok(out.every((o) => items.some((i) => i && i.place && i.place.trim() === o.label)), 'ningún nombre inventado');
  assert.deepEqual(svc.placeOptions(items, { limit: 2 }).length, 2);
  assert.deepEqual(svc.placeOptions(), []);
  assert.deepEqual(svc.placeOptions('no es lista'), []);
});

test('placeOptions: usa la ubicación guardada en este navegador cuando la base no la tiene y admite map_location', () => {
  const storage = new FakeStorage();
  const { svc } = makeEnv({ storage });
  svc.storeLocation(5, { label: 'Parque del Sol', lat: 4.5, lng: -74.1 });
  const out = svc.placeOptions([{ id: 5, place: 'Parque', date: '2026-01-01' }]);
  assert.deepEqual(out[0].location, { label: 'Parque del Sol', lat: 4.5, lng: -74.1 });
  const maps = svc.placeOptions([{ id: 1, place: 'Casa', map_location: 'Calle 1 #2-3', map_lat: 4.7, map_lng: -74.2 }, { id: 2, place: 'Casa', map_location: 'Calle 1 #2-3' }], { field: 'map_location' });
  assert.deepEqual(maps.map((m) => [m.label, m.count]), [['Calle 1 #2-3', 2]]);
  const both = svc.placeOptions([{ id: 1, place: 'Casa', map_location: 'Calle 1 #2-3' }], { field: 'both' });
  assert.deepEqual(both.map((m) => m.label).sort(), ['Calle 1 #2-3', 'Casa']);
});

/* ── Ubicaciones guardadas ─────────────────────────────────────────────────────────────────── */
test('storedLocation/storeLocation: claves heredadas y formato de 1.0', () => {
  const storage = new FakeStorage();
  const { svc } = makeEnv({ storage });
  assert.equal(svc.storedLocation(1), null);
  assert.equal(svc.storedLocation(undefined), null);
  assert.deepEqual(svc.storeLocation(1, { label: 'Parque de Funza', lat: 4.7162, lng: -74.2126 }), { label: 'Parque de Funza', lat: 4.7162, lng: -74.2126 });
  // exactamente el formato que leen js/map.js y la galería antigua
  assert.deepEqual(JSON.parse(storage.getItem('zamge-photo-map-locations-v1')), { 1: 'Parque de Funza' });
  assert.deepEqual(JSON.parse(storage.getItem('zamge-photo-map-points-v1')), { 1: { lat: 4.7162, lng: -74.2126 } });
  assert.equal(LOCATION_KEYS.labels, 'zamge-photo-map-locations-v1');
  assert.equal(LOCATION_KEYS.points, 'zamge-photo-map-points-v1');
  assert.deepEqual(svc.storedLocation('1'), { label: 'Parque de Funza', lat: 4.7162, lng: -74.2126 }, 'el id se compara siempre como texto');
});

test('storeLocation: nunca pisa coordenadas existentes si no se pide; solo completa lo que falta', () => {
  const storage = new FakeStorage();
  storage.setItem('zamge-photo-map-locations-v1', JSON.stringify({ 2: 'Nombre viejo', 9: 'Otra foto' }));
  storage.setItem('zamge-photo-map-points-v1', JSON.stringify({ 3: { lat: 1.5, lng: 2.5 }, 9: { lat: 7, lng: 8 } }));
  const { svc } = makeEnv({ storage });
  // existe nombre (sin punto): se conserva el nombre y se completa el punto
  assert.deepEqual(svc.storeLocation(2, { label: 'Nombre nuevo', lat: 4, lng: -74 }), { label: 'Nombre viejo', lat: 4, lng: -74 });
  // existe punto (sin nombre): se conserva el punto y se completa el nombre
  assert.deepEqual(svc.storeLocation(3, { label: 'Nombre', lat: 9, lng: 9 }), { label: 'Nombre', lat: 1.5, lng: 2.5 });
  // todo existente: no cambia nada
  assert.deepEqual(svc.storeLocation(9, { label: 'X', lat: 1, lng: 1 }), { label: 'Otra foto', lat: 7, lng: 8 });
  // con overwrite sí se reemplaza
  assert.deepEqual(svc.storeLocation(9, { label: 'X', lat: 1, lng: 1 }, { overwrite: true }), { label: 'X', lat: 1, lng: 1 });
  // coordenadas inválidas no se guardan
  assert.deepEqual(svc.storeLocation(4, { label: 'Solo nombre', lat: 0, lng: 0 }), { label: 'Solo nombre', lat: null, lng: null });
  assert.deepEqual(svc.storeLocation(5, { label: '', lat: 200, lng: 0 }), null);
  // borrar solo con overwrite
  assert.deepEqual(svc.storeLocation(4, null), { label: 'Solo nombre', lat: null, lng: null }, 'sin overwrite no se borra');
  assert.equal(svc.storeLocation(4, null, { overwrite: true }), null);
  // las demás fotos no se tocan
  assert.deepEqual(JSON.parse(storage.getItem('zamge-photo-map-locations-v1'))['2'], 'Nombre viejo');
});

test('storeLocation: almacenamiento roto o lleno no lanza', () => {
  const broken = { getItem() { throw new Error('bloqueado'); }, setItem() { throw new Error('lleno'); } };
  const svc = createLocationService({ storage: broken });
  assert.equal(svc.storedLocation(1), null);
  assert.equal(svc.storeLocation(1, { label: 'A', lat: 1, lng: 1 }), null);
  const none = createLocationService({ storage: null });
  assert.equal(none.storedLocation(1), null);
  const garbage = new FakeStorage();
  garbage.setItem('zamge-photo-map-points-v1', '{no es json');
  assert.equal(createLocationService({ storage: garbage }).storedLocation(1), null);
});

/* ── Nominatim: búsqueda ───────────────────────────────────────────────────────────────────── */
test('search: URL mínima (solo el texto), Accept-Language: es, sin credenciales ni datos personales; resultados normalizados', async () => {
  const env = makeEnv({ responses: [{ json: [NOM('Parque Principal de Funza', 4.7162, -74.2126), NOM('Parque Principal de Funza', 4.7162, -74.2126), { display_name: 'Roto', lat: 'x', lon: 'y' }, NOM('Funza', 4.71, -74.21, ', Cundinamarca')] }] });
  const out = await env.svc.search('  parque   funza ');
  assert.equal(env.calls.length, 1);
  const u = new URL(env.calls[0].url);
  assert.equal(u.origin + u.pathname, 'https://nominatim.openstreetmap.org/search');
  assert.deepEqual([...u.searchParams.keys()].sort(), ['countrycodes', 'format', 'limit', 'q']);
  assert.equal(u.searchParams.get('q'), 'parque funza');
  assert.equal(u.searchParams.get('countrycodes'), 'co');
  assert.equal(u.searchParams.get('format'), 'jsonv2');
  assert.equal(env.calls[0].init.headers['Accept-Language'], 'es');
  assert.equal(env.calls[0].init.credentials, 'omit');
  assert.ok(!/email|user|token|@/i.test(env.calls[0].url), 'ningún dato personal en la petición');
  assert.deepEqual(out, [
    { label: 'Parque Principal de Funza', subtitle: 'Parque Principal de Funza, Cundinamarca, Colombia', lat: 4.7162, lng: -74.2126, source: 'remote' },
    { label: 'Funza', subtitle: 'Funza, Cundinamarca', lat: 4.71, lng: -74.21, source: 'remote' },
  ]);
  // sin país: cualquier lugar
  const any = makeEnv({ responses: [{ json: [] }] });
  await any.svc.search('Cartagena', { country: null });
  assert.equal(new URL(any.calls[0].url).searchParams.has('countrycodes'), false);
});

test('search: menos de 3 letras no consulta; la caché evita repetir la petición (también entre sesiones)', async () => {
  const storage = new FakeStorage();
  const env = makeEnv({ responses: [{ json: [NOM('Chía', 4.86, -74.05)] }], storage });
  assert.deepEqual(await env.svc.search(''), []);
  assert.deepEqual(await env.svc.search('ab'), []);
  assert.deepEqual(await env.svc.search(null), []);
  assert.equal(env.calls.length, 0);
  const first = await env.svc.search('Chía');
  const again = await env.svc.search(' CHÍA ');
  assert.equal(env.calls.length, 1, 'misma búsqueda (sin importar mayúsculas/acentos/espacios): desde la caché');
  assert.deepEqual(again, first);
  again[0].label = 'mutado';
  assert.equal((await env.svc.search('chia'))[0].label, 'Chía', 'la caché devuelve copias');
  // otra sesión (misma persistencia): sin petición
  const next = makeEnv({ storage });
  next.clock.t = env.clock.t + 1000;
  const svc2 = createLocationService({ fetch: next.fetch, now: next.now, sleep: next.sleep, storage });
  assert.equal((await svc2.search('Chía'))[0].label, 'Chía');
  assert.equal(next.calls.length, 0);
});

test('search: nunca menos de 1,1 s entre peticiones reales', async () => {
  const env = makeEnv({ responses: [{ json: [] }, { json: [] }, { json: [] }, { json: [] }] });
  await env.svc.search('uno uno');
  await env.svc.search('dos dos');
  await Promise.all([env.svc.reverse(4.7, -74.2), env.svc.search('tres tres')]);
  await env.svc.search('cuatro cuatro');
  assert.equal(env.calls.length, 5);
  for (let i = 1; i < env.calls.length; i++) {
    assert.ok(env.calls[i].at - env.calls[i - 1].at >= 1100, `entre la petición ${i} y la anterior: ${env.calls[i].at - env.calls[i - 1].at} ms`);
  }
  // pasado el intervalo no se espera de más
  env.clock.t += 5000;
  const before = env.clock.t;
  await env.svc.search('cinco cinco');
  assert.equal(env.calls.at(-1).at, before);
});

test('search: una búsqueda nueva cancela la anterior pendiente y la cancelada no gasta el turno', async () => {
  const env = makeEnv({ responses: [{ json: [] }, { json: [NOM('Madrid', 4.73, -74.26)] }] });
  await env.svc.search('primera'); // consume el turno actual
  const slow = env.svc.search('segunda');
  const fast = env.svc.search('tercera');
  await assert.rejects(slow, { name: 'AbortError' });
  const out = await fast;
  assert.equal(out[0].label, 'Madrid');
  assert.equal(env.calls.length, 2, 'la cancelada nunca llegó a la red');
  assert.ok(env.calls[1].at - env.calls[0].at >= 1100);
  assert.ok(env.calls[1].at - env.calls[0].at < 2200, 'y no retrasó a la siguiente un turno entero');
});

test('search: señal externa cancela (antes y durante); el error del servicio es claro; sin servicio no rompe la cola', async () => {
  const env = makeEnv({ responses: [{ ok: false, status: 429, json: {} }, { json: [NOM('Cali', 3.45, -76.53)] }] });
  const ctl = new AbortController();
  ctl.abort();
  await assert.rejects(env.svc.search('cancelada ya', { signal: ctl.signal }), { name: 'AbortError' });
  assert.equal(env.calls.length, 0);
  await assert.rejects(env.svc.search('demasiado rápido'), (e) => e.status === 429 && /Espera un momento/.test(e.message));
  assert.equal((await env.svc.search('Cali'))[0].label, 'Cali', 'tras un error, la siguiente búsqueda funciona');
  assert.equal(env.calls.length, 2);
  const boom = makeEnv({ responses: [{ throws: new TypeError('Failed to fetch') }] });
  await assert.rejects(boom.svc.search('sin red'), TypeError);
});

/* ── Nominatim: reverse ────────────────────────────────────────────────────────────────────── */
test('reverse: nombre legible como en 1.0, redondeo a 5 decimales, caché y sin datos personales', async () => {
  const env = makeEnv({ responses: [{ json: { display_name: 'Calle 5, Centro, Funza, Cundinamarca, Colombia', address: { road: 'Calle 5', neighbourhood: 'Centro', town: 'Funza', state: 'Cundinamarca' } } }] });
  const r = await env.svc.reverse(4.716249999, -74.212649999);
  assert.deepEqual(r, { label: 'Calle 5, Centro, Funza', subtitle: 'Calle 5, Centro, Funza, Cundinamarca, Colombia', lat: 4.71625, lng: -74.21265 });
  const u = new URL(env.calls[0].url);
  assert.equal(u.pathname, '/reverse');
  assert.equal(u.searchParams.get('lat'), '4.71625');
  assert.equal(u.searchParams.get('lon'), '-74.21265');
  assert.equal(env.calls[0].init.headers['Accept-Language'], 'es');
  assert.deepEqual(await env.svc.reverse(4.71625, -74.21265), r);
  assert.equal(env.calls.length, 1);
  await assert.rejects(env.svc.reverse('x', 'y'), /no válidas/);
  await assert.rejects(env.svc.reverse(0, 0), /no válidas/);
});

test('reverse: si el servicio falla o no conoce el punto devuelve las coordenadas (aproximado) y no cachea el fallo', async () => {
  const env = makeEnv({ responses: [{ ok: false, status: 503, json: {} }, { json: { error: 'Unable to geocode' } }, { json: { display_name: 'Algún sitio', address: {} } }] });
  assert.deepEqual(await env.svc.reverse(4.7, -74.2), { label: '4.70000, -74.20000', subtitle: '', lat: 4.7, lng: -74.2, approximate: true });
  assert.deepEqual(await env.svc.reverse(4.7, -74.2), { label: '4.70000, -74.20000', subtitle: '', lat: 4.7, lng: -74.2, approximate: true });
  assert.equal(env.calls.length, 2, 'los fallos no se guardan en la caché');
  assert.equal((await env.svc.reverse(4.7, -74.2)).label, 'Algún sitio');
});

test('reverse: un punto nuevo cancela el anterior (AbortError) y las dos cosas comparten el ritmo', async () => {
  const env = makeEnv({ responses: [{ json: { display_name: 'A', address: { road: 'A' } } }, { json: { display_name: 'B', address: { road: 'B' } } }] });
  await env.svc.reverse(1, 1);
  const first = env.svc.reverse(2, 2);
  const second = env.svc.reverse(3, 3);
  await assert.rejects(first, { name: 'AbortError' });
  assert.equal((await second).label, 'B');
  assert.ok(env.calls[1].at - env.calls[0].at >= 1100);
});
