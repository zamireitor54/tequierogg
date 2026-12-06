// Modelo de «Nuestros lugares» (app/places/model.js): agrupación por lugar, puntos reales, «por ubicar», búsqueda y resolución de eventos.
// Todo con datos de mentira: ninguna red, ningún Storage.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildModel, searchPlaces, resolveFocus, pinsSignature, pointKeyOf, memoriesText, placesText, shortDay, norm } from '../../app/places/model.js';

let n = 0;
const it = (place, extra = {}) => ({ id: ++n, place, date: '2026-03-01', created_at: '2026-03-01T10:00:00Z', ...extra });
const at = (lat, lng) => ({ map_lat: lat, map_lng: lng });

test('agrupa por lugar con la misma regla que el catálogo (acentos, mayúsculas y signos finales no separan) y usa la grafía más frecuente', () => {
  const m = buildModel([it('Bogotá'), it('bogota.'), it('Bogotá'), it('CHÍA!'), it('Chía')]);
  assert.equal(m.places.length, 2);
  const bog = m.byKey.get('bogota');
  assert.equal(bog.count, 3);
  assert.equal(bog.name, 'Bogotá');                       // 2 de «Bogotá» contra 1 de «bogota.»
  assert.deepEqual(bog.spellings.sort(), ['Bogotá', 'bogota.']);
  assert.equal(m.byKey.get('chia').count, 2);
});

test('lugar sin coordenadas = «por ubicar»: sin marcador, sin límites y sin punto inventado', () => {
  const m = buildModel([it('Casa'), it('Casa'), it('Parque', at(4.6769, -74.0488))]);
  const casa = m.byKey.get('casa');
  assert.equal(casa.isLocated, false);
  assert.equal(casa.bounds, null);
  assert.deepEqual(casa.points, []);
  assert.deepEqual(m.pending.map((p) => p.name), ['Casa']);
  assert.deepEqual(m.located.map((p) => p.name), ['Parque']);
  assert.equal(m.pins.length, 1);
  assert.equal(m.pins[0].name, 'Parque');
});

test('coordenadas inválidas (0,0, texto, fuera de rango) no son una ubicación', () => {
  const bad = [at(0, 0), at('x', 'y'), at(91, 10), at(10, 181), at(null, null), at('', '')];
  const m = buildModel(bad.map((c) => it('Raro', c)));
  assert.equal(m.byKey.get('raro').isLocated, false);
  assert.equal(m.pins.length, 0);
});

test('un lugar con varios puntos DISTINTOS conserva todos; los puntos a menos de ≈11 m son uno solo', () => {
  const m = buildModel([
    it('Centro', at(4.60971, -74.08175)), it('Centro', at(4.60972, -74.08174)),   // mismo punto (4 decimales)
    it('Centro', at(4.61500, -74.07000)),                                            // otro punto del mismo nombre
  ]);
  const centro = m.byKey.get('centro');
  assert.equal(centro.points.length, 2);
  assert.equal(centro.points[0].count, 2);                // el más repetido primero
  assert.equal(m.pins.length, 2);
  assert.equal(new Set(m.pins.map((p) => p.id)).size, 2);
  assert.equal(centro.count, 3);
  assert.deepEqual(centro.bounds, [[4.60971, -74.08175], [4.615, -74.07]]);   // [sur-oeste, norte-este] de los puntos reales
});

test('el resolutor de ubicaciones guardadas en este navegador solo se usa si el recuerdo no trae coordenadas propias', () => {
  const calls = [];
  const locationOf = (item) => { calls.push(item.id); return item.id === 100 ? { label: 'Guardado', lat: 4.5, lng: -74.1 } : null; };
  const a = { id: 100, place: 'Laguna' };
  const b = { id: 101, place: 'Laguna', ...at(4.7, -74.0) };
  const m = buildModel([a, b], { locationOf });
  assert.deepEqual(calls, [100]);                          // b ya trae coordenadas: no se consulta
  assert.equal(m.byKey.get('laguna').points.length, 2);
});

test('recuerdos sin lugar: con etiqueta del mapa se nombran por ella; con solo coordenadas, por las coordenadas; sin nada, solo se cuentan', () => {
  const m = buildModel([
    { id: 1, place: '', map_location: 'Calle 80', ...at(4.7, -74.1) },
    { id: 2, place: null, ...at(4.5, -74.2) },
    { id: 3, place: '  ' },
    { id: 4 },
    { id: 5, place: 'Solo etiqueta', map_location: '' },
  ]);
  assert.equal(m.totals.unplaced, 2);
  assert.ok(m.byKey.has('calle 80'));
  const coordsOnly = m.places.find((p) => /^4\.50000, -74\.20000$/.test(p.name));
  assert.ok(coordsOnly, 'se nombra con las coordenadas reales, no con un nombre inventado');
  assert.equal(coordsOnly.isLocated, true);
  assert.equal(m.byKey.get('calle 80').scopeName, '');     // sin `place` no hay ámbito de Recuerdos por lugar
  assert.equal(m.byKey.get('solo etiqueta').scopeName, 'Solo etiqueta');
});

test('orden: más recuerdos primero, luego el más reciente y luego el nombre; los recuerdos de cada lugar, del más reciente al más antiguo', () => {
  const m = buildModel([
    it('B', { date: '2025-01-01' }), it('A', { date: '2026-01-01' }), it('C', { date: '2024-01-01' }), it('C', { date: '2024-05-01' }),
    it('A', { date: '2020-02-02' }),
  ]);
  assert.deepEqual(m.places.map((p) => p.name), ['A', 'C', 'B']);       // A(2, último 2026) · C(2, último 2024) · B(1)
  const a = m.byKey.get('a');
  assert.deepEqual(a.items.map((x) => x.date), ['2026-01-01', '2020-02-02']);
  assert.equal(a.last, '2026-01-01');
  assert.equal(a.covers.length, 2);
});

test('las fotografías representativas son como mucho 3 y las más recientes', () => {
  const m = buildModel([1, 2, 3, 4, 5].map((d) => it('Playa', { date: `2026-0${d}-10` })));
  const p = m.byKey.get('playa');
  assert.equal(p.covers.length, 3);
  assert.deepEqual(p.covers.map((x) => x.date), ['2026-05-10', '2026-04-10', '2026-03-10']);
  assert.equal(p.count, 5);
});

test('recuerdos de un lugar con y sin punto: se separan en located / unlocated y la cuenta total no cambia', () => {
  const m = buildModel([it('Finca', at(4.9, -74.0)), it('Finca'), it('Finca', at(4.9, -74.0))]);
  const f = m.byKey.get('finca');
  assert.equal(f.count, 3);
  assert.equal(f.located.length, 2);
  assert.equal(f.unlocated.length, 1);
  assert.equal(f.isLocated, true);
  assert.equal(m.totals.memories, 3);
});

test('no muta los recuerdos (funciona con objetos congelados)', () => {
  const items = [Object.freeze(it('Congelado', at(4.1, -74.1)))];
  assert.doesNotThrow(() => buildModel(items));
});

test('totales reales', () => {
  const m = buildModel([it('A', at(4, -74)), it('A'), it('B'), { id: 99 }]);
  assert.deepEqual(m.totals, { places: 2, located: 1, pending: 1, memories: 3, unplaced: 1, items: 4 });
});

test('resolveFocus: por recuerdo (con punto), por nombre de lugar, por recuerdo desconocido con coordenadas reales (transitorio) y desconocido sin nada', () => {
  const a = it('Parque 93', at(4.6769, -74.0488));
  const b = it('Casa');
  const m = buildModel([a, b]);
  const byItem = resolveFocus(m, { item: { ...a, map_lat: a.map_lat, map_lng: a.map_lng } });
  assert.equal(byItem.key, 'parque 93');
  assert.equal(byItem.pinId, `parque 93|${pointKeyOf(4.6769, -74.0488)}`);
  assert.equal(byItem.itemId, String(a.id));
  const byPlace = resolveFocus(m, { place: 'PARQUE 93!' });
  assert.equal(byPlace.key, 'parque 93');
  const pending = resolveFocus(m, { place: 'Casa' });
  assert.equal(pending.key, 'casa');
  assert.equal(pending.pinId, null);
  const unknownWithCoords = resolveFocus(m, { item: { id: 5000, place: 'Nuevo sitio', map_lat: 4.2, map_lng: -74.3 } });
  assert.equal(unknownWithCoords.key, '');
  assert.deepEqual({ lat: unknownWithCoords.transient.lat, lng: unknownWithCoords.transient.lng }, { lat: 4.2, lng: -74.3 });
  assert.equal(resolveFocus(m, { place: 'No existe' }), null);
  assert.equal(resolveFocus(m, {}), null);
  assert.equal(resolveFocus(m, { item: { id: 7, map_lat: 0, map_lng: 0 } }), null);       // (0,0) no es una ubicación real
  const withPhoto = resolveFocus(m, { place: 'Parque 93', photoId: a.id });
  assert.equal(withPhoto.pinId, byItem.pinId);
});

test('resolveFocus por la ETIQUETA del punto del mapa («Mosquera» para el lugar «Mosquera 🌳»); un nombre de lugar manda sobre una etiqueta', () => {
  const m = buildModel([
    it('Mosquera 🌳', { ...at(4.7069, -74.2302), map_location: 'Mosquera' }),
    it('Parque de la 93', { ...at(4.6769, -74.0488), map_location: 'Parque de la 93' }),
    it('Parque de la 93', { ...at(4.6700, -74.0420), map_location: 'Parque Lourdes' }),
    it('Lourdes', { ...at(4.8, -74.1), map_location: 'Parque de la 93' }),   // otra etiqueta igual a un NOMBRE de lugar: el lugar manda
  ]);
  const byLabel = resolveFocus(m, { place: 'Mosquera' });
  assert.equal(byLabel.key, 'mosquera 🌳');
  assert.equal(byLabel.pinId, `mosquera 🌳|${pointKeyOf(4.7069, -74.2302)}`);
  const lourdes = resolveFocus(m, { place: 'parque LOURDES' });
  assert.equal(lourdes.key, 'parque de la 93');
  assert.equal(lourdes.pinId, `parque de la 93|${pointKeyOf(4.6700, -74.0420)}`);        // el punto exacto de esa etiqueta
  assert.equal(resolveFocus(m, { place: 'Parque de la 93' }).pinId, null);                  // nombre de lugar: el lugar entero
  assert.equal(resolveFocus(m, { place: 'Nada de nada' }), null);
});

test('resolveFocus con un recuerdo que llega con coordenadas pero cuyo lugar ya existe: usa el lugar conocido (no duplica)', () => {
  const m = buildModel([it('Chía', at(4.8616, -74.0328))]);
  const r = resolveFocus(m, { item: { id: 9999, place: 'chía', map_lat: 4.9, map_lng: -74.0 } });
  assert.equal(r.key, 'chia');
  assert.equal(r.transient, null);
});

test('searchPlaces: sin acentos ni mayúsculas, primero los que empiezan por el texto, luego una palabra, luego los que lo contienen', () => {
  const m = buildModel([
    it('Bogotá'), it('Bogotá'), it('Casa de Bogotá'), it('Embogotado'), it('Medellín'), it('Parque de la 93'),
  ]);
  assert.deepEqual(searchPlaces(m.places, 'BOGOTA').map((p) => p.name), ['Bogotá', 'Casa de Bogotá', 'Embogotado']);
  assert.deepEqual(searchPlaces(m.places, 'medel').map((p) => p.name), ['Medellín']);
  assert.deepEqual(searchPlaces(m.places, '  ').map((p) => p.name), m.places.map((p) => p.name));
  assert.deepEqual(searchPlaces(m.places, 'zzz'), []);
  assert.deepEqual(searchPlaces(m.places, 'la 93').map((p) => p.name), ['Parque de la 93']);
});

test('pinsSignature cambia solo cuando cambian los marcadores', () => {
  const a = buildModel([it('X', at(4, -74)), it('Y')]);
  const b = buildModel([it('X', at(4, -74)), it('Y'), it('Y')]);             // otro recuerdo sin ubicar: los marcadores no cambian
  const c = buildModel([it('X', at(4, -74)), it('X', at(4, -74))]);          // más recuerdos en el mismo punto: cambia el contador
  assert.equal(pinsSignature(a.pins), pinsSignature(b.pins));
  assert.notEqual(pinsSignature(a.pins), pinsSignature(c.pins));
});

test('textos: plurales y fecha corta', () => {
  assert.equal(memoriesText(1), '1 recuerdo');
  assert.equal(memoriesText(0), '0 recuerdos');
  assert.equal(placesText(1), '1 lugar');
  assert.equal(placesText(18), '18 lugares');
  assert.match(shortDay('2026-03-14'), /14.*mar.*2026/);
  assert.equal(shortDay(''), '');
  assert.equal(shortDay('no es fecha'), '');
  assert.equal(norm('  ÁÉÍ  ñu '), 'aei nu');
});

test('escala: 3000 recuerdos en 400 lugares se modelan sin esfuerzo', () => {
  const items = Array.from({ length: 3000 }, (_, i) => ({ id: i + 1, place: `Lugar ${i % 400}`, date: '2026-01-01', ...(i % 3 ? at(4 + (i % 400) / 1000, -74 - (i % 400) / 1000) : {}) }));
  const t0 = performance.now();
  const m = buildModel(items);
  const ms = performance.now() - t0;
  assert.equal(m.places.length, 400);
  assert.equal(m.totals.memories, 3000);
  assert.ok(ms < 800, `tardó ${ms.toFixed(0)} ms`);
});
