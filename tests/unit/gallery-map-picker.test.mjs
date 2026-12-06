// Pruebas de app/gallery/picker-core.js: la lógica pura del selector de ubicación (sin DOM ni Leaflet).
// Uso: node --test "tests/unit/gallery-map-picker.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CENTER, DEFAULT_ZOOM, REVERSE_BUDGET, cleanSearchText, normalizeResult, normalizePlaces, filterPlaces, placeShortcuts,
  startState, headerCopy, selectionCopy, resultsAnnouncement, createBudget, coordsText, round6,
} from '../../app/gallery/picker-core.js';

test('el lugar por defecto es el de Nuestros lugares (Bogotá) y no se toca', () => {
  assert.deepEqual([...DEFAULT_CENTER], [4.711, -74.0721]);
  assert.equal(DEFAULT_ZOOM, 10);
  assert.ok(Object.isFrozen(DEFAULT_CENTER));
});

test('cleanSearchText: sin emojis ni símbolos decorativos, con la puntuación de una dirección', () => {
  assert.equal(cleanSearchText('Mosquera 🌷'), 'Mosquera');
  assert.equal(cleanSearchText('  Parque 🌳  Fraternidad ❤️ '), 'Parque Fraternidad');
  assert.equal(cleanSearchText('Calle 5 #10-20, Funza'), 'Calle 5 #10-20, Funza');
  assert.equal(cleanSearchText('Zona T 🇨🇴'), 'Zona T');
  assert.equal(cleanSearchText('Chía & Cajicá (Cundinamarca)'), 'Chía & Cajicá (Cundinamarca)');
  assert.equal(cleanSearchText('🌷🌷'), '');
  assert.equal(cleanSearchText(null), '');
  assert.equal(cleanSearchText('a*b<c>'), 'a b c');
});

test('normalizeResult: solo con un punto válido; nombre y subtítulo coherentes', () => {
  assert.equal(normalizeResult(null), null);
  assert.equal(normalizeResult({ label: 'X' }), null);
  assert.equal(normalizeResult({ label: 'X', lat: 0, lng: 0 }), null, '0,0 es «sin dato»');
  assert.equal(normalizeResult({ label: 'X', lat: 95, lng: 10 }), null);
  const r = normalizeResult({ display_name: 'Parque Principal, Funza, Colombia', lat: '4.716', lon: '-74.2113' });
  assert.deepEqual(r, { label: 'Parque Principal', subtitle: 'Parque Principal, Funza, Colombia', lat: 4.716, lng: -74.2113 });
  const b = normalizeResult({ label: 'Casa', subtitle: 'Casa', lat: 4.7, lng: -74.1 });
  assert.equal(b.subtitle, '', 'sin subtítulo repetido');
  const c = normalizeResult({ lat: 4.7, lng: -74.1 });
  assert.equal(c.label, '4.70000, -74.10000', 'sin nombre se usan las coordenadas');
});

test('normalizePlaces: nombres reales sin duplicados; el punto solo si es válido', () => {
  const out = normalizePlaces([
    { label: 'Mosquera 🌷', count: 5, location: { lat: 4.7061, lng: -74.2301 } },
    { label: 'mosquera 🌷', count: 1 },
    { label: 'Funza', count: 3, location: { lat: 0, lng: 0 } },
    { label: '   ', count: 9 },
    { label: 'Chía', count: '2', location: { lat: 'x', lng: 1 } },
    null,
  ]);
  assert.deepEqual(out.map((p) => p.label), ['Mosquera 🌷', 'Funza', 'Chía']);
  assert.deepEqual(out[0].location, { lat: 4.7061, lng: -74.2301 });
  assert.equal(out[1].location, null, '0,0 no es un punto');
  assert.equal(out[2].location, null);
  assert.equal(out[2].count, 2);
  assert.deepEqual(normalizePlaces('no es lista'), []);
  assert.deepEqual(normalizePlaces(), []);
});

test('filterPlaces: sin acentos ni mayúsculas, solo coincidencias reales; sin texto, los primeros', () => {
  const places = normalizePlaces([{ label: 'Bogotá', count: 4 }, { label: 'Chía', count: 3 }, { label: 'Zona T', count: 1 }, { label: 'Funza', count: 1 }]);
  assert.deepEqual(filterPlaces(places, 'bogota').map((p) => p.label), ['Bogotá']);
  assert.deepEqual(filterPlaces(places, 'CHIA 🌷').map((p) => p.label), ['Chía'], 'los emojis escritos no impiden coincidir');
  assert.deepEqual(filterPlaces(places, 'zzz'), [], 'nunca se inventa un lugar');
  assert.equal(filterPlaces(places, '').length, 4);
  assert.equal(filterPlaces(places, '', 2).length, 2);
  assert.deepEqual(filterPlaces(null, 'a'), []);
});

test('placeShortcuts: solo lugares con punto guardado', () => {
  const places = normalizePlaces([
    { label: 'A', count: 5 },
    { label: 'B', count: 4, location: { lat: 4.7, lng: -74.1 } },
    { label: 'C', count: 3, location: { lat: 4.8, lng: -74.2 } },
  ]);
  assert.deepEqual(placeShortcuts(places).map((p) => p.label), ['B', 'C']);
  assert.equal(placeShortcuts(places, 1).length, 1);
  assert.deepEqual(placeShortcuts(undefined), []);
});

test('startState: sin coordenadas válidas NO hay punto (nunca se inventa); con punto, el campo arranca vacío', () => {
  assert.deepEqual(startState(), { point: null, query: '', isEdit: false });
  assert.deepEqual(startState({ initial: null, initialPlace: 'Mosquera 🌷' }), { point: null, query: 'Mosquera 🌷', isEdit: false });
  for (const bad of [{ label: 'X' }, { label: 'X', lat: null, lng: null }, { label: 'X', lat: '', lng: '' }, { label: 'X', lat: 0, lng: 0 }, { label: 'X', lat: 200, lng: 1 }, { lat: 'a', lng: 'b' }]) {
    const s = startState({ initial: bad, initialPlace: 'Funza' });
    assert.equal(s.point, null, JSON.stringify(bad));
    assert.equal(s.isEdit, false);
  }
  const ok = startState({ initial: { label: ' Parque ', lat: '4.7061', lng: '-74.2301' }, initialPlace: 'otro' });
  assert.deepEqual(ok.point, { lat: 4.7061, lng: -74.2301, label: 'Parque' });
  assert.equal(ok.query, '');
  assert.equal(ok.isEdit, true);
  assert.equal(startState({ initial: { label: 'Solo nombre' } }).query, 'Solo nombre', 'sin punto, el nombre guardado sirve de búsqueda');
});

test('headerCopy: distingue claramente «Añadir» de «Editar»', () => {
  assert.equal(headerCopy(false).title, 'Añadir ubicación');
  assert.equal(headerCopy(true).title, 'Editar ubicación');
  assert.match(headerCopy(true).subtitle, /confirm/i, 'avisa de que no se guarda hasta confirmar');
  assert.notEqual(headerCopy(true).subtitle, headerCopy(false).subtitle);
});

test('selectionCopy: barra «Lugar seleccionado» (sin punto, buscando nombre, con nombre, solo coordenadas)', () => {
  assert.deepEqual(selectionCopy(null), { set: false, name: 'Todavía sin punto', coords: 'Toca el mapa o busca.' });
  const p = { lat: 4.7061, lng: -74.2301 };
  assert.deepEqual(selectionCopy({ ...p, label: '', labelPending: true }), { set: true, name: 'Buscando el nombre del lugar…', coords: '4.70610, -74.23010' });
  assert.deepEqual(selectionCopy({ ...p, label: 'Calle 5, Mosquera', labelPending: false }), { set: true, name: 'Calle 5, Mosquera', coords: '4.70610, -74.23010' });
  assert.deepEqual(selectionCopy({ ...p, label: '4.70610, -74.23010' }), { set: true, name: '4.70610, -74.23010', coords: 'Punto marcado en el mapa' });
  assert.deepEqual(selectionCopy({ ...p, label: '' }), { set: true, name: '4.70610, -74.23010', coords: 'Punto marcado en el mapa' });
});

test('resultsAnnouncement: frases para lectores de pantalla', () => {
  assert.match(resultsAnnouncement(0, 0), /Sin resultados/);
  assert.match(resultsAnnouncement(0, 0, { failed: true }), /No pudimos buscar/);
  assert.match(resultsAnnouncement(1, 0), /^1 resultado\./);
  assert.match(resultsAnnouncement(2, 3), /^5 resultados\./);
  assert.match(resultsAnnouncement(0, 2, { failed: true }), /^2 resultados\./, 'si hay lugares ya usados no se dice que falló todo');
});

test('createBudget: tope de peticiones por apertura', () => {
  assert.equal(REVERSE_BUDGET, 10);
  const b = createBudget(3);
  assert.equal(b.left, 3);
  assert.ok(b.take() && b.take() && b.take());
  assert.equal(b.take(), false);
  assert.equal(b.used, 3);
  assert.equal(b.left, 0);
  assert.equal(createBudget().left, REVERSE_BUDGET);
});

test('coordsText y round6', () => {
  assert.equal(coordsText({ lat: 4.711, lng: -74.0721 }), '4.71100, -74.07210');
  assert.equal(round6(4.70610004), 4.7061);
  assert.equal(round6(-74.230100999), -74.230101);
});
