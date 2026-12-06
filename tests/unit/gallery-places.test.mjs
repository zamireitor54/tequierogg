// Catálogo de lugares (Misión 03.1 ampliada): app/gallery/places.js (puro) y su derivado en el almacén (store.places()).
// Datos simulados; el almacén usa el cliente de Supabase simulado de tests/unit/albums-fake-client.mjs (sin red ni credenciales).
// Uso: node --test "tests/unit/gallery-places.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  placeKey, cleanPlaceName, validatePlaceName, validCoord, itemLocation, buildPlaceCatalog, findPlace, matchPlaces, resolvePlaceInput, placeLocation,
  suggestLocation, PLACE_NAME_MAX,
} from '../../app/gallery/places.js';
import { createStore } from '../../app/gallery/store.js';
import { createPhotoService } from '../../app/gallery/photo-service.js';
import { albumsFakeClient } from './albums-fake-client.mjs';

const U1 = Object.freeze({ id: 'u1', email: 'prueba@example.com' });
let n = 0;
const it = (place, o = {}) => ({ id: ++n, place, map_location: null, map_lat: null, map_lng: null, date: '2026-01-01', created_at: '2026-01-01T00:00:00Z', ...o });
const at = (lat, lng, label = null) => ({ map_lat: lat, map_lng: lng, map_location: label });
const names = (cat) => cat.map((p) => p.name);

/* ── Claves ──────────────────────────────────────────────────────────────────────────────── */

test('placeKey: recorta, colapsa espacios, minúsculas, sin acentos y sin signos finales; conserva emojis', () => {
  assert.equal(placeKey('  Bogotá   D.C. '), 'bogota d.c');
  assert.equal(placeKey('CHÍA!'), 'chia');
  assert.equal(placeKey('¿Chía?'), '¿chia', 'los signos iniciales no se tocan: solo los finales');
  assert.equal(placeKey('Casa…'), 'casa');
  assert.equal(placeKey('Casa 🏡'), 'casa 🏡');
  assert.notEqual(placeKey('Casa 🏡'), placeKey('Casa'));
  assert.equal(placeKey('Nuestro   rinconcito , '), 'nuestro rinconcito');
  assert.equal(placeKey('“Parque”'), '“parque', 'las comillas de apertura no son finales');
  assert.equal(placeKey('Corazón ❤️'), placeKey('Corazón ❤'), 'el selector de variación no distingue lugares');
  assert.equal(placeKey('Zip​apa'), 'zipapa', 'ancho cero ignorado');
  for (const empty of ['', '   ', '...', '¡!', null, undefined, 5, {}, '​']) assert.equal(placeKey(empty), '', String(empty));
  assert.equal(placeKey('Cañón'), placeKey('canon'));
});

test('cleanPlaceName y validatePlaceName: recorte, espacios colapsados, vacío y longitud', () => {
  assert.equal(cleanPlaceName('  Nuestro    rinconcito '), 'Nuestro rinconcito');
  assert.equal(cleanPlaceName('BOGOTÁ'), 'BOGOTÁ', 'no cambia mayúsculas ni acentos');
  assert.equal(cleanPlaceName(null), '');
  assert.deepEqual(validatePlaceName('  Chía  '), { ok: true, name: 'Chía' });
  for (const bad of ['', '   ', '...', null]) { const r = validatePlaceName(bad); assert.equal(r.ok, false); assert.equal(r.code, 'empty'); assert.match(r.error, /nombre del lugar/i); }
  const long = validatePlaceName('x'.repeat(PLACE_NAME_MAX + 1));
  assert.equal(long.ok, false); assert.equal(long.code, 'too_long');
  assert.equal(validatePlaceName('x'.repeat(PLACE_NAME_MAX)).ok, true);
});

/* ── Catálogo ────────────────────────────────────────────────────────────────────────────── */

test('buildPlaceCatalog: un lugar por clave, canónica = la más usada y variantes históricas sin reescribir nada', () => {
  const items = [
    it('Bogotá'), it('bogotá'), it('Bogotá'), it('BOGOTA'), it('  Bogotá  '), it('Chía'), it('chia'), it('Zipaquirá'), it(''), it(null), it('...'), it('Bogotá.'),
  ];
  const before = JSON.stringify(items);
  const cat = buildPlaceCatalog(items);
  assert.equal(JSON.stringify(items), before, 'los recuerdos no se tocan');
  assert.deepEqual(names(cat), ['Bogotá', 'Chía', 'Zipaquirá'], 'ordenado por nombre');
  const bog = cat[0];
  assert.equal(bog.key, 'bogota');
  assert.equal(bog.count, 6);
  assert.equal(bog.name, 'Bogotá', '3 de «Bogotá» (con los espacios recortados) frente a 1 de cada una de las otras');
  assert.deepEqual(new Set(bog.variants), new Set(['bogotá', 'BOGOTA', 'Bogotá.']));
  assert.ok(!bog.variants.includes(bog.name));
  assert.deepEqual(bog.spellings.map((s) => [s.name, s.count]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0], ['Bogotá', 3], '«Bogotá» (con los espacios recortados) se escribió 3 veces');
  assert.equal(bog.spellings.reduce((x, s) => x + s.count, 0), bog.count);
  assert.equal(cat.find((p) => p.key === 'chia').count, 2);
  assert.ok(Object.isFrozen(cat) && Object.isFrozen(bog) && Object.isFrozen(bog.variants) && Object.isFrozen(bog.spellings));
  assert.equal(cat.find((p) => p.key === ''), undefined, 'ni vacíos ni solo signos');
});

test('buildPlaceCatalog: empate de grafías → gana la más antigua (created_at / date) y, sin fechas, la primera de la lista', () => {
  const a = buildPlaceCatalog([it('Chía', { created_at: '2026-03-01T00:00:00Z' }), it('chía', { created_at: '2025-05-01T00:00:00Z' })]);
  assert.equal(a[0].name, 'chía', 'la grafía de 2025 es más antigua');
  const b = buildPlaceCatalog([it('Chía', { created_at: null, date: '2026-03-01' }), it('chía', { created_at: null, date: '2025-05-01' })]);
  assert.equal(b[0].name, 'chía', 'sin created_at se usa date');
  const c = buildPlaceCatalog([it('Chía', { created_at: null, date: null }), it('chía', { created_at: null, date: null })]);
  assert.equal(c[0].name, 'Chía', 'sin ninguna fecha, la primera que aparece');
  assert.deepEqual([...c[0].variants], ['chía']);
  const d = buildPlaceCatalog([it('Chía', { created_at: '2026-03-01T00:00:00Z' }), it('chía', { created_at: '2025-05-01T00:00:00Z' }), it('chía', { created_at: '2025-06-01T00:00:00Z' })]);
  assert.equal(d[0].name, 'chía', 'la frecuencia manda sobre la antigüedad');
});

test('buildPlaceCatalog: los espacios dobles no crean variantes y el nombre sale colapsado', () => {
  const cat = buildPlaceCatalog([it('Nuestro  rinconcito'), it('Nuestro rinconcito '), it(' Nuestro   rinconcito')]);
  assert.equal(cat.length, 1);
  assert.equal(cat[0].name, 'Nuestro rinconcito');
  assert.deepEqual([...cat[0].variants], []);
  assert.equal(cat[0].count, 3);
});

test('buildPlaceCatalog: catálogo vacío o entradas inválidas', () => {
  assert.deepEqual([...buildPlaceCatalog([])], []);
  assert.deepEqual([...buildPlaceCatalog()], []);
  assert.deepEqual([...buildPlaceCatalog(null)], []);
  assert.deepEqual([...buildPlaceCatalog([null, undefined, 5, 'x', {}, { place: 7 }])], []);
  assert.equal(findPlace(buildPlaceCatalog([]), 'Chía'), null);
  assert.deepEqual(matchPlaces(buildPlaceCatalog([]), 'x'), []);
  assert.equal(resolvePlaceInput([], 'Chía').kind, 'new');
  assert.equal(placeLocation([], 'chia'), null);
});

/* ── Coordenadas: reales, nunca inventadas ───────────────────────────────────────────────── */

test('location: el punto más repetido entre los recuerdos del lugar; en empate, el del recuerdo más reciente; nunca inventado', () => {
  const cat = buildPlaceCatalog([
    it('Chía', at(4.86, -74.03, 'Chía, Cundinamarca')), it('Chía', at(4.86, -74.03)), it('chía', at(4.9, -74.1)), it('Chía'),
    it('Parque', { ...at(4.7, -74.0), created_at: '2025-01-01T00:00:00Z' }), it('Parque', { ...at(4.71, -74.01), created_at: '2026-06-01T00:00:00Z' }),
    it('Playa'),
  ]);
  const chia = cat.find((p) => p.key === 'chia');
  assert.equal(chia.location.lat, 4.86); assert.equal(chia.location.lng, -74.03);
  assert.ok(chia.location.label, 'trae etiqueta');
  assert.equal(chia.count, 4, 'el recuerdo sin coordenadas también es de ese lugar');
  const parque = cat.find((p) => p.key === 'parque');
  assert.deepEqual([parque.location.lat, parque.location.lng], [4.71, -74.01], 'empate 1-1: el más reciente');
  assert.equal(cat.find((p) => p.key === 'playa').location, null, 'un lugar sin coordenadas sigue siendo un lugar');
  assert.ok(Object.isFrozen(chia.location));
  assert.deepEqual(placeLocation(cat, 'CHIA!'), { ...chia.location });
  const copy = placeLocation(cat, 'chia'); copy.lat = 0;
  assert.equal(placeLocation(cat, 'chia').lat, 4.86, 'devuelve una copia');
  assert.equal(placeLocation(cat, 'Playa'), null);
  assert.equal(placeLocation(cat, 'No existe'), null);
});

test('location: coordenadas inválidas, 0,0 o fuera de rango no cuentan; las numéricas como texto sí', () => {
  assert.equal(validCoord(0, 0), false); assert.equal(validCoord(91, 0), false); assert.equal(validCoord(0, 181), false);
  assert.equal(validCoord('abc', 1), false); assert.equal(validCoord(null, null), false); assert.equal(validCoord('', ''), false); assert.equal(validCoord(undefined, 1), false);
  assert.equal(validCoord('4.86', '-74.03'), true);
  const cat = buildPlaceCatalog([it('A', at(0, 0)), it('A', at(95, 10)), it('A', at('x', 'y')), it('B', at('4.86', '-74.03'))]);
  assert.equal(cat.find((p) => p.key === 'a').location, null);
  assert.deepEqual([cat.find((p) => p.key === 'b').location.lat, cat.find((p) => p.key === 'b').location.lng], [4.86, -74.03]);
  assert.equal(itemLocation(null), null);
  assert.equal(itemLocation({ place: 'x' }), null);
});

test('location: locationOf solo se consulta para recuerdos SIN coordenadas propias y un fallo no rompe el catálogo', () => {
  const calls = [];
  const locationOf = (item) => { calls.push(item.id); if (item.place === 'Falla') throw new Error('boom'); return { label: 'Guardado en el navegador', lat: 4.5, lng: -74.5 }; };
  const own = it('Chía', at(4.86, -74.03));
  const local = it('Chía');
  const bad = it('Falla');
  const cat = buildPlaceCatalog([own, local, bad], { locationOf });
  assert.deepEqual(calls, [local.id, bad.id], 'no se llama para el que ya tiene coordenadas');
  assert.equal(cat.find((p) => p.key === 'chia').location.lat.toString().length > 0, true);
  assert.equal(cat.find((p) => p.key === 'falla').location, null);
  assert.deepEqual(itemLocation(local, { locationOf }), { label: 'Guardado en el navegador', lat: 4.5, lng: -74.5 });
  assert.equal(itemLocation(local, { locationOf: () => ({ lat: 0, lng: 0 }) }), null);
});

/* ── Escribir y elegir ───────────────────────────────────────────────────────────────────── */

const SAMPLE = buildPlaceCatalog([
  ...Array.from({ length: 5 }, () => it('Parque Simón Bolívar')), ...Array.from({ length: 3 }, () => it('Bogotá')), it('San Cristóbal'), it('Casa de Chía'), it('Chía'), it('Chía'), it('Cabaña 🏡'),
]);

test('matchPlaces: sin acentos ni mayúsculas, prefijo primero, luego palabra, luego contiene; más usados primero', () => {
  assert.deepEqual(names(matchPlaces(SAMPLE, 'chi')), ['Chía', 'Casa de Chía'], 'empieza con «chi» → Chía; palabra → Casa de Chía');
  assert.deepEqual(names(matchPlaces(SAMPLE, 'CHÍA')), ['Chía', 'Casa de Chía']);
  assert.deepEqual(names(matchPlaces(SAMPLE, 'ca')), ['Cabaña 🏡', 'Casa de Chía'], 'prefijo: Cabaña y Casa (por nombre); «San Cristóbal» no contiene «ca»... pero sí contiene');
  assert.deepEqual(names(matchPlaces(SAMPLE, 'bol')), ['Parque Simón Bolívar'], 'palabra que empieza con «bol»');
  assert.deepEqual(names(matchPlaces(SAMPLE, 'ogot')), ['Bogotá'], 'contiene');
  assert.deepEqual(matchPlaces(SAMPLE, 'zzz'), []);
  assert.deepEqual(names(matchPlaces(SAMPLE, 'bogotá.')), ['Bogotá'], 'los signos finales al escribir no estorban');
  const all = matchPlaces(SAMPLE, '');
  assert.equal(all.length, SAMPLE.length);
  assert.deepEqual(names(all).slice(0, 2), ['Parque Simón Bolívar', 'Bogotá'], 'sin texto: más usados primero');
  assert.deepEqual(names(matchPlaces(SAMPLE, '', { limit: 2 })), ['Parque Simón Bolívar', 'Bogotá']);
  assert.deepEqual(matchPlaces(SAMPLE, 'x', { limit: 0 }), []);
  assert.ok(matchPlaces(SAMPLE, 'bogo')[0] === SAMPLE.find((p) => p.key === 'bogota'), 'devuelve las mismas entradas del catálogo');
  assert.deepEqual(matchPlaces(null, 'x'), []);
});

test('matchPlaces: el prefijo gana aunque sea menos usado', () => {
  const cat = buildPlaceCatalog([it('Mar del Plata'), it('Mar del Plata'), it('Mar del Plata'), it('Amarillo'), it('Marte')]);
  assert.deepEqual(names(matchPlaces(cat, 'mar')), ['Mar del Plata', 'Marte', 'Amarillo'], 'prefijos (más usado primero), luego contiene');
});

test('resolvePlaceInput: reutiliza el lugar existente (espacios, mayúsculas, acentos, signos) y solo crea lo que no existe', () => {
  for (const typed of ['bogotá', 'BOGOTA', '  Bogotá  ', 'bogota.', 'Bogotá!!']) {
    const r = resolvePlaceInput(SAMPLE, typed);
    assert.equal(r.kind, 'existing', typed);
    assert.equal(r.name, 'Bogotá', 'se devuelve la grafía existente, no lo escrito');
    assert.equal(r.place, SAMPLE.find((p) => p.key === 'bogota'));
    assert.equal(r.key, 'bogota');
  }
  assert.equal(resolvePlaceInput(SAMPLE, 'Bogotá').exact, true);
  assert.equal(resolvePlaceInput(SAMPLE, 'BOGOTA').exact, false);
  const nuevo = resolvePlaceInput(SAMPLE, '  Nuestro    rinconcito ');
  assert.deepEqual(nuevo, { kind: 'new', name: 'Nuestro rinconcito', key: 'nuestro rinconcito' });
  assert.equal(resolvePlaceInput(SAMPLE, 'Casa').kind, 'new', 'un prefijo no es el mismo lugar');
  assert.equal(resolvePlaceInput(SAMPLE, 'Chia').kind, 'existing');
  assert.equal(resolvePlaceInput(SAMPLE, 'Cabaña').kind, 'new', 'sin el emoji es otro lugar');
  for (const empty of ['', '   ', '...', null, undefined]) assert.deepEqual(resolvePlaceInput(SAMPLE, empty), { kind: 'empty', name: '', key: '' });
  assert.deepEqual(findPlace(SAMPLE, 'BOGOTÁ.'), SAMPLE.find((p) => p.key === 'bogota'));
  assert.equal(findPlace(SAMPLE, ''), null);
  assert.equal(findPlace(SAMPLE, 42), null);
});

/* ── Reutilizar coordenadas sin pisar las existentes ─────────────────────────────────────── */

test('suggestLocation: reutilizable solo si el recuerdo no tiene ubicación; si la tiene, jamás se sobrescribe', () => {
  const cat = buildPlaceCatalog([it('Chía', at(4.86, -74.03, 'Chía')), it('Chía', at(4.86, -74.03)), it('Playa'), it('Parque', at(4.7, -74.0))]);
  const chiaLoc = placeLocation(cat, 'Chía');

  const draft = suggestLocation(cat, null, 'chía');
  assert.deepEqual([draft.reusable, draft.reason, draft.current], [true, 'reusable', null]);
  assert.deepEqual(draft.location, chiaLoc);
  assert.deepEqual(suggestLocation(cat, {}, 'CHIA').reusable, true, 'borrador vacío');
  assert.equal(suggestLocation(cat, it('Otro lugar'), 'Chía').reusable, true, 'tiene lugar pero no coordenadas');

  const has = it('Parque', at(4.5, -74.5, 'Otro punto'));
  const s = suggestLocation(cat, has, 'Chía');
  assert.deepEqual([s.reusable, s.reason], [false, 'item_has_location']);
  assert.deepEqual(s.location, chiaLoc, 'ofrece el candidato para preguntar');
  assert.deepEqual([s.current.lat, s.current.lng], [4.5, -74.5]);

  const same = suggestLocation(cat, it('Chía', at(4.86, -74.03)), 'Chía');
  assert.deepEqual([same.reusable, same.reason], [false, 'same_location']);

  const none = suggestLocation(cat, null, 'Playa');
  assert.deepEqual([none.reusable, none.reason, none.location], [false, 'place_without_location', null]);
  const unknown = suggestLocation(cat, null, 'Nuestro rinconcito');
  assert.deepEqual([unknown.reusable, unknown.reason, unknown.location], [false, 'unknown_place', null]);
  const nothing = suggestLocation(cat, null, '  ');
  assert.deepEqual([nothing.reusable, nothing.reason, nothing.location], [false, 'no_place', null]);
  assert.deepEqual(suggestLocation([], null, 'Chía').reason, 'unknown_place');

  // La ubicación guardada en este navegador también cuenta como «ya tiene»
  const browserOnly = it('Sin coordenadas en la base');
  const viaBrowser = suggestLocation(cat, browserOnly, 'Chía', { locationOf: () => ({ label: 'Mi punto', lat: 4.1, lng: -74.1 }) });
  assert.deepEqual([viaBrowser.reusable, viaBrowser.reason], [false, 'item_has_location']);
  const copy = suggestLocation(cat, null, 'Chía'); copy.location.lat = 0;
  assert.equal(placeLocation(cat, 'Chía').lat, 4.86, 'no se muta el catálogo');
});

/* ── Rendimiento ─────────────────────────────────────────────────────────────────────────── */

test('1000 recuerdos: el catálogo se arma rápido y es determinista', () => {
  const items = Array.from({ length: 1000 }, (_, i) => it(['Bogotá', 'bogota', 'Chía', `Lugar ${i % 120}`, 'Casa  de Chía'][i % 5], { ...(i % 3 ? at(4 + (i % 7) / 10, -74 - (i % 5) / 10) : {}), created_at: `2026-01-${String(1 + (i % 28)).padStart(2, '0')}T00:00:00Z` }));
  const t0 = performance.now();
  const cat = buildPlaceCatalog(items);
  const ms = performance.now() - t0;
  assert.ok(ms < 200, `catálogo de 1000 recuerdos: ${ms.toFixed(1)} ms`);
  assert.equal(cat.reduce((x, p) => x + p.count, 0), 1000);
  assert.equal(JSON.stringify(buildPlaceCatalog(items)), JSON.stringify(cat), 'mismo resultado con los mismos datos');
  const t1 = performance.now();
  for (let i = 0; i < 200; i++) matchPlaces(cat, ['bo', 'lug', 'chi', 'casa', 'x'][i % 5]);
  const per = (performance.now() - t1) / 200;
  assert.ok(per < 5, `matchPlaces: ${per.toFixed(3)} ms por consulta`);
  console.log(`     1000 recuerdos → ${cat.length} lugares en ${ms.toFixed(1)} ms; matchPlaces ${per.toFixed(3)} ms por consulta`);
});

/* ── En el almacén ───────────────────────────────────────────────────────────────────────── */

const row = (id, o = {}) => ({
  id, url: `https://x/${id}.jpg`, path: `recuerdos/${id}.jpg`, place: null, map_location: null, map_lat: null, map_lng: null, date: `2026-02-${String(10 + id).padStart(2, '0')}`,
  caption: null, album: null, title: `Nombre ${id}`, album_id: null, created_at: `2026-01-${String(10 + id).padStart(2, '0')}T00:00:00Z`, created_by: 'u1', author_email: 'prueba@example.com', author_name: 'Prueba', ...o,
});
const fixture = () => [
  row(1, { place: 'Chía', map_location: 'Chía, Cundinamarca', map_lat: 4.86, map_lng: -74.03 }),
  row(2, { place: 'chía', map_lat: 4.86, map_lng: -74.03 }),
  row(3, { place: 'Playa' }),
  row(4, { place: 'Parque', map_lat: 4.7, map_lng: -74.0 }),
  row(5),
];
function setup({ user = U1, photos = fixture(), schema = 'v2', locationOf, rls } = {}) {
  const client = albumsFakeClient({ schema, photos, albums: [], user, rls });
  const win = new EventTarget();
  const service = createPhotoService({ client, win, storage: null });
  const store = createStore({ service, win, storage: null, random: () => 0.5, locationOf });
  return { client, store };
}

test('store.places(): se deriva de los recuerdos cargados SIN ninguna petición extra y se memoiza', async () => {
  const { client, store } = setup();
  assert.deepEqual([...store.places()], [], 'antes de cargar, vacío');
  await store.init();
  const reads = client.log.length;
  const cat = store.places();
  assert.deepEqual(names(cat), ['Chía', 'Parque', 'Playa']);
  assert.equal(cat.find((p) => p.key === 'chia').count, 2);
  assert.equal(client.log.length, reads, 'ninguna petición');
  assert.equal(store.places(), cat, 'memoizado: la misma lista');
  store.setQuery({ text: 'chía' }); store.setMode('albums'); store.setDensity('rich');
  assert.equal(store.places(), cat, 'filtrar, cambiar de modo o de densidad no recalcula');
  assert.equal(store.places().find((p) => p.key === 'chia').location.lat, 4.86);
  assert.equal(client.writes().length, 0);
  assert.equal(client.on('albums').length, 0);
});

test('crear un lugar escribiendo no persiste nada; al guardar el recuerdo aparece en el catálogo (solo place en el PATCH)', async () => {
  const { client, store } = setup();
  await store.init();
  const before = store.places();
  const r = store.resolvePlace('  Nuestro   rinconcito ');
  assert.deepEqual(r, { kind: 'new', name: 'Nuestro rinconcito', key: 'nuestro rinconcito' });
  assert.equal(store.matchPlaces('rincon').length, 0);
  assert.equal(client.writes().length, 0, 'escribir o elegir «Crear lugar» no escribe nada');
  assert.equal(store.places(), before);

  const saved = await store.updatePhoto(5, { place: r.name });
  assert.equal(saved.ok, true);
  const w = client.writes();
  assert.equal(w.length, 1);
  assert.deepEqual([w[0].table, w[0].op, w[0].payload, w[0].filters], ['photos', 'update', { place: 'Nuestro rinconcito' }, [['id', 'eq.5']]]);
  const after = store.places();
  assert.notEqual(after, before, 'el catálogo se recalculó porque cambiaron los recuerdos');
  const created = after.find((p) => p.key === 'nuestro rinconcito');
  assert.deepEqual([created.name, created.count, created.location], ['Nuestro rinconcito', 1, null], 'existe sin coordenadas');
  assert.equal(store.resolvePlace('NUESTRO rinconcito.').kind, 'existing', 'ya no se vuelve a crear');
  assert.equal(store.resolvePlace('NUESTRO rinconcito.').name, 'Nuestro rinconcito');
  assert.deepEqual(names(store.matchPlaces('rincon')), ['Nuestro rinconcito']);
  assert.equal(store.places(), after, 'estable hasta que cambien los recuerdos');
});

test('si el guardado falla (RLS o servidor), el lugar nuevo NO entra al catálogo', async () => {
  const { client, store } = setup({ rls: { update: false } });
  await store.init();
  const before = store.places();
  const r = await store.updatePhoto(5, { place: 'Nuestro rinconcito' });
  assert.equal(r.ok, false);
  assert.equal(store.places(), before);
  assert.equal(store.resolvePlace('Nuestro rinconcito').kind, 'new');
  assert.equal(client.tables.photos.find((p) => p.id === 5).place, null);
});

test('store.suggestLocationFor: reutiliza coordenadas solo si el recuerdo no tiene ubicación (objeto, id o borrador)', async () => {
  const { store } = setup();
  await store.init();
  const free = store.get(5);              // sin lugar ni coordenadas
  const placed = store.get(4);            // con coordenadas propias (Parque)
  const noCoords = store.get(3);          // con lugar «Playa» pero sin coordenadas
  const a = store.suggestLocationFor(free, 'chía');
  assert.deepEqual([a.reusable, a.reason, a.location.lat, a.location.lng], [true, 'reusable', 4.86, -74.03]);
  assert.equal(store.suggestLocationFor(5, 'Chía').reusable, true, 'también por id');
  assert.equal(store.suggestLocationFor(null, 'Chía').reusable, true, 'borrador de «Añadir recuerdo»');
  assert.equal(store.suggestLocationFor(undefined, 'Chía').reusable, true);
  const b = store.suggestLocationFor(placed, 'Chía');
  assert.deepEqual([b.reusable, b.reason], [false, 'item_has_location']);
  assert.deepEqual([b.current.lat, b.current.lng], [4.7, -74.0], 'se informa la ubicación actual que NO se pisa');
  assert.deepEqual(b.location && [b.location.lat, b.location.lng], [4.86, -74.03], 'y se ofrece el candidato para preguntar');
  assert.equal(store.suggestLocationFor(noCoords, 'Playa').reason, 'place_without_location');
  assert.equal(store.suggestLocationFor(free, 'Playa').reason, 'place_without_location');
  assert.equal(store.suggestLocationFor(free, 'Inventado').reason, 'unknown_place');
  assert.equal(store.suggestLocationFor(free, '').reason, 'no_place');
  assert.equal(store.suggestLocationFor(999, 'Chía').reusable, true, 'id desconocido: se trata como borrador');
  assert.equal(store.get(5).map_lat, null, 'sugerir no modifica el recuerdo');
});

test('store: el resolutor de ubicaciones del navegador completa el catálogo y se puede cambiar (invalida la memoria)', async () => {
  const stored = new Map([[3, { label: 'Playa del navegador', lat: 11.2, lng: -74.2 }]]);
  const { store } = setup();
  await store.init();
  const plain = store.places();
  assert.equal(plain.find((p) => p.key === 'playa').location, null);
  store.setLocationResolver((item) => stored.get(item.id) || null);
  const withLocal = store.places();
  assert.notEqual(withLocal, plain);
  assert.deepEqual([withLocal.find((p) => p.key === 'playa').location.lat, withLocal.find((p) => p.key === 'playa').location.lng], [11.2, -74.2]);
  assert.equal(store.suggestLocationFor(3, 'Chía').reason, 'item_has_location', 'el punto guardado en el navegador cuenta como ya asignado');
  assert.equal(store.places(), withLocal);
  stored.delete(3);
  store.setLocationResolver((item) => stored.get(item.id) || null);
  assert.equal(store.places().find((p) => p.key === 'playa').location, null, 'volver a registrar invalida');
  store.setLocationResolver(null);
  assert.equal(store.places().find((p) => p.key === 'playa').location, null);
  // También por dependencia al crear el almacén
  const t2 = setup({ locationOf: (item) => (item.id === 3 ? { lat: 1.5, lng: -75.5 } : null) });
  await t2.store.init();
  assert.equal(t2.store.places().find((p) => p.key === 'playa').location.lat, 1.5);
});

test('store.places() en modo legacy (sin migrar) funciona igual: es independiente de los álbumes', async () => {
  const photos = fixture().map(({ title, album_id, ...rest }) => rest);
  const { client, store } = setup({ schema: 'legacy', photos });
  await store.init();
  assert.deepEqual(names(store.places()), ['Chía', 'Parque', 'Playa']);
  assert.equal(client.on('albums').length, 0);
  const r = await store.updatePhoto(5, { place: 'Nuestro rinconcito' });
  assert.equal(r.ok, true);
  assert.deepEqual(client.writes().map((w) => w.payload), [{ place: 'Nuestro rinconcito' }]);
  assert.ok(store.places().some((p) => p.name === 'Nuestro rinconcito'));
});

test('store.places() con 1000 recuerdos: memoizado y recalculado solo al cambiar los datos', async () => {
  const photos = Array.from({ length: 1000 }, (_, i) => row(i + 1, { place: ['Bogotá', 'bogota', 'Chía', `Lugar ${i % 120}`][i % 4], ...(i % 2 ? { map_lat: 4.6, map_lng: -74.1 } : {}) }));
  const { store } = setup({ photos });
  await store.init();
  const t0 = performance.now(); const cat = store.places(); const first = performance.now() - t0;
  const t1 = performance.now(); for (let i = 0; i < 1000; i++) store.places(); const memo = (performance.now() - t1) / 1000;
  assert.ok(first < 200, `primera vez: ${first.toFixed(1)} ms`);
  assert.ok(memo < 0.05, `memoizado: ${memo.toFixed(4)} ms por llamada`);
  assert.equal(cat.reduce((x, p) => x + p.count, 0), 1000);
  assert.equal(store.places(), cat);
  await store.updatePhoto(1, { place: 'Rincón nuevo' });
  assert.notEqual(store.places(), cat);
  console.log(`     store.places() con 1000 recuerdos: ${first.toFixed(1)} ms la primera vez; ${memo.toFixed(4)} ms memoizado`);
});
