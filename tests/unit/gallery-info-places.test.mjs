// Información sobre la foto (grid.js: bandFor) y puntos reales de los lugares (explore.js: placeTarget). Puro: sin navegador.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), clear: () => store.clear() };

const { bandFor, BAND, columnsFor } = await import('../../app/gallery/grid.js');
const { placeTarget } = await import('../../app/gallery/explore.js');

test('bandFor: casi toda tarjeta con datos muestra información; panorámicas = insignia; dos líneas solo con altura de sobra', () => {
  // Alturas con columna de 189 px: 2,4:1 → 79 · 16:9 → 106 · 3:2 → 126 · 4:3 → 142 · 5:4 → 151 · 1:1 → 189 · 4:5 → 236 · 3:4 → 252 · 9:16 → 336 · 1:2 → 378
  const col = 189;
  const level = (ratio) => bandFor(Math.round(col / ratio));
  assert.equal(level(2.4), 'chip');
  assert.equal(level(1.7778), 'chip');
  assert.equal(level(1.5), 'chip');
  assert.equal(level(1.3333), 'chip');
  assert.equal(level(1.25), 'one');
  assert.equal(level(1), 'one');
  assert.equal(level(0.8), 'two');
  assert.equal(level(0.75), 'two');
  assert.equal(level(0.5625), 'two');
  assert.equal(level(0.5), 'two');
  assert.equal(bandFor(40), 'none', 'solo lo imposiblemente bajo no lleva nada');
  assert.ok(BAND.chip < BAND.one && BAND.one < BAND.two);
  // Mezcla real de proporciones (la del e2e): % de tarjetas con información en columnas de 140–240 px
  const spec = [[2.4, 2], [1.7778, 5], [1.5, 9], [1.3333, 7], [1.25, 2], [1, 5], [0.8, 3], [0.75, 8], [0.6667, 6], [0.5625, 3], [0.5, 1]];
  for (const w of [140, 165, 189, 210, 240]) {
    const total = spec.reduce((a, [, n]) => a + n, 0);
    const shown = spec.reduce((a, [r, n]) => a + (bandFor(Math.round(w / Math.min(3, Math.max(0.42, r)))) !== 'none' ? n : 0), 0);
    assert.ok(shown / total >= 0.95, `columna ${w}: ${shown}/${total}`);
  }
  // Y con la proporción máxima (3,0) la tarjeta más baja posible sigue admitiendo la insignia
  assert.equal(bandFor(Math.round(128 / 3)), 'none', 'una columna mínima de 128 px con 3:1 mide 43 px: ahí no cabe ni la insignia');
  assert.equal(bandFor(Math.round(165 / 3)), 'none');
  assert.equal(bandFor(Math.round(189 / 3)), 'chip');
  assert.ok(columnsFor(390, 8, 'compact', 390) === 2);
});

test('placeTarget: solo coordenadas reales (BD o guardadas en este navegador); el punto más usado; nada inventado', () => {
  store.clear();
  const mk = (id, extra = {}) => ({ id, place: 'Mosquera', url: 'x', ...extra });
  // sin coordenadas en ningún sitio → null (solo se podrá explorar)
  assert.equal(placeTarget({ label: 'Mosquera', items: [mk(1), mk(2, { map_location: 'Mosquera' })] }), null);
  // coordenadas en la BD: el punto más repetido
  const g = { label: 'Mosquera', items: [mk(1, { map_lat: 4.7, map_lng: -74.2 }), mk(2, { map_lat: 4.7001, map_lng: -74.2001 }), mk(3, { map_lat: 4.7, map_lng: -74.2 })] };
  const t = placeTarget(g);
  assert.ok(t && Math.abs(t.loc.lat - 4.7) < 1e-9 && t.item.id === 1);
  // 0,0 y fuera de rango no cuentan
  assert.equal(placeTarget({ label: 'X', items: [mk(1, { map_lat: 0, map_lng: 0 }), mk(2, { map_lat: 95, map_lng: 10 }), mk(3, { map_lat: 'a', map_lng: 'b' })] }), null);
  // guardadas en este navegador (claves de 1.0)
  localStorage.setItem('zamge-photo-map-points-v1', JSON.stringify({ 9: { lat: 4.81, lng: -74.35 } }));
  localStorage.setItem('zamge-photo-map-locations-v1', JSON.stringify({ 9: 'Punto guardado' }));
  const t2 = placeTarget({ label: 'Funza', items: [mk(8), mk(9)] });
  assert.ok(t2 && t2.item.id === 9 && t2.loc.label === 'Punto guardado' && Math.abs(t2.loc.lat - 4.81) < 1e-9);
  assert.equal(placeTarget(null), null);
  assert.equal(placeTarget({ label: 'Vacío', items: [] }), null);
});
