// Montaje fotográfico de la carta con voz, con un guion FICTICIO: variedad, recuerdos concretos intactos y repetible con la misma semilla.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compositionIndexAt, cutPoints, montageStats, planMontage, poolOf, sceneKind } from '../../app/experiences/montage.js';
import { SCENE_LAYOUTS } from '../../app/experiences/narration.js';

const TOTAL = 20 * 60 * 1000;
const segments = Array.from({ length: 400 }, (_, i) => ({ id: `s${i}`, startMs: i * 3000, endMs: i * 3000 + (i % 7 === 0 ? 1800 : 2850), text: `Frase inventada número ${i} sobre una ventana.` }));
const pool = Array.from({ length: 30 }, (_, i) => `F${String(i + 1).padStart(2, '0')}`);
const scenes = Array.from({ length: 24 }, (_, i) => {
  const startMs = i * 50000;
  if (i % 8 === 3) return { id: `e${i}`, startMs, layout: 'una', photos: [pool[i]], dedication: 'Texto de ejemplo' };
  if (i % 8 === 5) return { id: `e${i}`, startMs, layout: 'carta' };
  if (i % 8 === 6) return { id: `e${i}`, startMs, layout: 'dos', photos: [pool[i], pool[i + 1]], fija: true };
  return { id: `e${i}`, startMs, layout: 'una', photos: [pool[i % 30]] };
});
const plan = (seed, extra = {}) => planMontage({ scenes, segments, pool, totalMs: TOTAL, seed, ...extra });

test('la misma semilla da el mismo montaje; otra semilla, otro', () => {
  assert.deepEqual(plan(7), plan(7));
  assert.notDeepEqual(plan(7).map((c) => c.photos), plan(8).map((c) => c.photos));
  assert.equal(plan(7, { original: true }), scenes);
});

test('las composiciones son válidas, ordenadas y cambian solo en comienzos de frase', () => {
  const starts = new Set([...segments.map((s) => s.startMs), ...scenes.map((s) => s.startMs)]);
  for (const seed of [1, 2, 3, 99, 12345]) {
    const p = plan(seed);
    p.forEach((c, i) => {
      assert.ok(starts.has(c.startMs), `corte a mitad de frase: ${c.startMs}`);
      if (i) assert.ok(c.startMs > p[i - 1].startMs);
      const [min, max] = SCENE_LAYOUTS[c.layout];
      assert.ok((c.photos || []).length >= min && (c.photos || []).length <= max, `${c.layout} con ${(c.photos || []).length}`);
    });
  }
});

test('variedad: sin repetir dentro ni seguidas, casi nunca entre las seis últimas, y los tramos genéricos cambian cada pocos segundos', () => {
  for (const seed of [1, 5, 42, 2026]) {
    const s = montageStats(plan(seed), TOTAL);
    assert.equal(s.repeatedInside, 0);
    assert.equal(s.repeatedConsecutive, 0);
    assert.ok(s.repeatedWithinSix <= 2, `repetidas cercanas: ${s.repeatedWithinSix}`);
    assert.equal(s.photos, 30, 'usa toda la bolsa');
    assert.ok(s.averageFreeSeconds >= 8 && s.averageFreeSeconds <= 15, `media ${s.averageFreeSeconds}`);
    assert.ok(Object.keys(s.layouts).length >= 4);
  }
});

test('los recuerdos concretos conservan sus fotos y su momento', () => {
  const p = plan(11);
  for (const scene of scenes.filter((s) => s.dedication || s.fija)) {
    const kept = p.filter((c) => c.from === scene.id);
    assert.equal(kept.length, 1);
    assert.deepEqual([kept[0].startMs, kept[0].layout, kept[0].photos], [scene.startMs, scene.layout, scene.photos]);
  }
  assert.equal(sceneKind({ startMs: 0, layout: 'una' }, [{ startMs: 0, endMs: 900, text: '¿Te acuerdas de aquel día?' }], 1000), 'fija');
  assert.equal(sceneKind({ startMs: 0, layout: 'una', fija: false }, [{ startMs: 0, endMs: 900, text: 'La primera vez.' }], 1000), 'libre');
  assert.equal(sceneKind({ startMs: 0, layout: 'protagonista' }, segments.slice(0, 1), 1000), 'fija');
  assert.equal(sceneKind({ startMs: 0, layout: 'dos' }, segments.slice(0, 1), 1000), 'libre');
});

test('buscar un instante devuelve siempre la misma composición', () => {
  const p = plan(3);
  assert.equal(p[compositionIndexAt(p, 0)].startMs, 0);
  for (const t of [103000, 300000, 600000, 900000, TOTAL - 1]) {
    const c = p[compositionIndexAt(p, t)];
    assert.ok(c.startMs <= t);
    assert.deepEqual(plan(3)[compositionIndexAt(plan(3), t)], c);
  }
});

test('con pocas fotos no se inventa variedad y la bolsa respeta lo autorizado', () => {
  assert.equal(planMontage({ scenes, segments, pool: ['a', 'b', 'c'], totalMs: TOTAL, seed: 1 }), scenes);
  const def = { photos: [{ id: 'a' }, { id: 'b' }, { id: 'extra' }, { id: 'otra' }], narration: { scenes: [{ photos: ['a'] }, { photos: ['b', 'no-existe'] }] }, montage: { pool: ['extra'] } };
  assert.deepEqual(poolOf(def), ['a', 'b', 'extra']);
  assert.deepEqual(cutPoints(segments, 0, 9000, () => 0.5), []);
});
