// Fotografías de un lugar en filas con su proporción natural (app/places/photo-fit.js): decisiones puras.
import test from 'node:test';
import assert from 'node:assert/strict';
import { packRows, fitRows, layoutRatio, allRowTarget, RATIO_MIN, RATIO_MAX } from '../../app/places/photo-fit.js';
import { sheetHeights, COMPACT_PX } from '../../app/places/sheet-core.js';

const rowWidth = (ratios, row, gap) => {
  let w = 0;
  for (let k = row.start; k < row.start + row.count; k++) w += layoutRatio(ratios[k]) * row.h;
  return w + gap * (row.count - 1);
};
const MIX = [0.75, 1.5, 0.75, 1.33, 0.8, 1.78, 0.67, 1, 0.75, 1.5, 0.56, 2];

test('packRows: cada foto una sola vez, en orden, y ninguna fila pasa del ancho', () => {
  for (const width of [296, 334, 358, 406, 1200]) {
    const gap = 6;
    const { rows, shown } = packRows(MIX, { width, gap, target: 112 });
    assert.equal(shown, MIX.length);
    let next = 0;
    for (const r of rows) {
      assert.equal(r.start, next, 'sin saltos ni repeticiones');
      next += r.count;
      assert.ok(rowWidth(MIX, r, gap) <= width + 0.01, `${width}: ${rowWidth(MIX, r, gap)}`);
      assert.ok(r.h <= 112 + 1e-9, 'una fila nunca crece por encima del objetivo');
    }
  }
});

test('packRows: las filas llenas ocupan el ancho exacto; la última se queda a su tamaño (una foto suelta no se estira)', () => {
  const width = 358; const gap = 6;
  const { rows } = packRows(MIX, { width, gap, target: 112 });
  for (const r of rows.filter((x) => x.full)) assert.ok(width - rowWidth(MIX, r, gap) < 1, `fila llena: ${rowWidth(MIX, r, gap)}`);
  const one = packRows([0.75], { width, gap, target: 112 });
  assert.deepEqual(one.rows, [{ start: 0, count: 1, h: 112, full: false }]);
});

test('packRows: una panorámica más ancha que la fila se encoge sola; maxRows limita', () => {
  const r = packRows([3], { width: 300, gap: 6, target: 150 });
  assert.equal(r.rows.length, 1);
  assert.ok(Math.abs(r.rows[0].h - 300 / RATIO_MAX) < 0.01);
  assert.equal(packRows(MIX, { width: 358, gap: 6, target: 100, maxRows: 1 }).rows.length, 1);
  assert.deepEqual(packRows(MIX, { width: 0, target: 100 }).rows, []);
});

test('layoutRatio: límites y valor de reserva', () => {
  assert.equal(layoutRatio(0.1), RATIO_MIN);
  assert.equal(layoutRatio(9), RATIO_MAX);
  assert.equal(layoutRatio(NaN), 0.75);
  assert.equal(layoutRatio(1.25), 1.25);
});

test('fitRows: si hay 5 y caben, las 5 (sin límite fijo de 3)', () => {
  const five = [0.75, 0.75, 1.33, 0.75, 1];
  const r = fitRows(five, { width: 358, height: 220, gap: 6 });
  assert.equal(r.shown, 5);
  assert.ok(r.height <= 220 + 0.01, `${r.height}`);
});

test('fitRows: con muchas fotos llena el alto disponible y nunca lo pasa; más alto = más fotos', () => {
  let prev = 0;
  for (const height of [80, 140, 220, 320]) {
    const r = fitRows(MIX, { width: 358, height, gap: 6, minRow: 64, maxRow: 150 });
    assert.ok(r.height <= height + 0.01, `${height}: ${r.height}`);
    assert.ok(r.shown >= prev, `${height}: ${r.shown} ≥ ${prev}`);
    assert.ok(r.shown >= 1);
    prev = r.shown;
  }
  assert.ok(prev > 3, 'en una hoja alta caben más de tres');
});

test('fitRows: pocas fotos se ven grandes (una fila hasta el máximo) y sin alto se usa una fila mínima', () => {
  const r = fitRows([0.75, 1.33], { width: 358, height: 400, gap: 6, maxRow: 150 });
  assert.equal(r.rows.length, 1);
  assert.equal(r.shown, 2);
  assert.ok(r.rows[0].h <= 150);
  const tiny = fitRows(MIX, { width: 358, height: 20, gap: 6, minRow: 64 });
  assert.equal(tiny.rows.length, 1);
  assert.ok(tiny.shown >= 1 && tiny.rows[0].h <= 44);
  const tight = fitRows(MIX, { width: 296, height: 56, gap: 6, minRow: 64 });
  assert.ok(tight.height <= 56, 'con poco alto la fila se ajusta al hueco (no tapa la acción)');
  assert.deepEqual(fitRows([], { width: 358, height: 200 }).rows, []);
});

test('allRowTarget: unas tres fotos verticales por fila en el teléfono, con límites', () => {
  assert.equal(allRowTarget(358), 112);
  assert.equal(allRowTarget(200), 92);
  assert.equal(allRowTarget(1000), 150);
});

test('hoja: el intermedio de un lugar es más alto que el de la lista y cabe en el mapa', () => {
  for (const stage of [410, 520, 600, 690]) {
    const list = sheetHeights(stage);
    const place = sheetHeights(stage, { compact: 120, midRatio: 0.62, midMin: 310, midMax: 560, midGap: 44 });
    assert.equal(list.compact, COMPACT_PX);
    assert.ok(place.mid >= list.mid, `${stage}: ${place.mid} ≥ ${list.mid}`);
    assert.ok(place.compact < place.mid && place.mid < place.expanded && place.expanded <= stage, `${stage}: ${JSON.stringify(place)}`);
  }
});
