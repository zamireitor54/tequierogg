// Hoja inferior del visor (móvil): decisiones puras del arrastre que sigue al dedo (app/gallery/viewer-sheet-drag.js). Sin navegador.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rubber, velocityOf, pickSheetState } from '../../app/gallery/viewer-sheet-drag.js';

const H = { compact: 140, intermediate: 330, expanded: 640 };

test('rubber: cede poco, sube de forma monótona y nunca pasa de su tope', () => {
  assert.equal(rubber(0), 0);
  assert.equal(rubber(-5), 0);
  let prev = 0;
  for (const x of [5, 20, 60, 200, 2000]) { const r = rubber(x); assert.ok(r > prev && r < 56.0001, `rubber(${x}) = ${r}`); prev = r; }
  assert.ok(rubber(10) < 10, 'siempre opone resistencia');
});

test('velocityOf: px/ms con signo (+ hacia abajo) sobre las muestras de los últimos 100 ms', () => {
  assert.equal(velocityOf([]), 0);
  assert.equal(velocityOf([{ y: 10, t: 0 }]), 0);
  assert.ok(Math.abs(velocityOf([{ y: 500, t: 0 }, { y: 400, t: 50 }, { y: 300, t: 100 }]) - -2) < 1e-9, 'sube a 2 px/ms');
  assert.ok(Math.abs(velocityOf([{ y: 0, t: 0 }, { y: 100, t: 400 }, { y: 130, t: 450 }, { y: 160, t: 500 }]) - 0.6) < 1e-9, 'solo cuentan las últimas muestras');
  assert.equal(velocityOf([{ y: 1, t: 5 }, { y: 9, t: 5 }]), 0, 'sin tiempo transcurrido no hay velocidad');
});

test('pickSheetState: sin velocidad gana el estado más cercano a la altura visible', () => {
  assert.equal(pickSheetState({ visible: 150, heights: H }), 'compact');
  assert.equal(pickSheetState({ visible: 250, heights: H }), 'intermediate');
  assert.equal(pickSheetState({ visible: 340, heights: H }), 'intermediate');
  assert.equal(pickSheetState({ visible: 520, heights: H }), 'expanded');
  assert.equal(pickSheetState({ visible: 640, heights: H }), 'expanded');
});

test('pickSheetState: un lanzamiento hacia arriba/abajo supera la distancia recorrida', () => {
  assert.equal(pickSheetState({ visible: 200, velocity: -1.6, heights: H }), 'expanded', 'subir rápido salta al extremo');
  assert.equal(pickSheetState({ visible: 200, velocity: -0.6, heights: H }), 'intermediate');
  assert.equal(pickSheetState({ visible: 500, velocity: 1.8, heights: H }), 'compact', 'bajar rápido cierra del todo');
  assert.equal(pickSheetState({ visible: 300, velocity: 0.1, heights: H }), 'intermediate');
});

test('pickSheetState: un arrastre corto con intención avanza UN escalón; uno mínimo o titubeante se queda donde estaba', () => {
  assert.equal(pickSheetState({ visible: 200, heights: H, from: 'compact', moved: 60 }), 'intermediate', 'compacto + 60 px hacia arriba');
  assert.equal(pickSheetState({ visible: 390, heights: H, from: 'intermediate', moved: 60 }), 'expanded', 'intermedio + 60 px hacia arriba');
  assert.equal(pickSheetState({ visible: 580, heights: H, from: 'expanded', moved: -60 }), 'intermediate', 'expandido − 60 px');
  assert.equal(pickSheetState({ visible: 160, heights: H, from: 'compact', moved: 20 }), 'compact', 'por debajo de la intención no cambia');
  assert.equal(pickSheetState({ visible: 330, heights: H, from: 'intermediate', moved: -20 }), 'intermediate');
  assert.equal(pickSheetState({ visible: 150, heights: H, from: 'compact', moved: -60 }), 'compact', 'no hay escalón por debajo del compacto');
  assert.equal(pickSheetState({ visible: 640, heights: H, from: 'expanded', moved: 60 }), 'expanded', 'ni por encima del expandido');
  assert.equal(pickSheetState({ visible: 200, heights: H, hasDetails: false, from: 'compact', moved: 60 }), 'expanded', 'sin intermedio el siguiente escalón es el expandido');
  assert.equal(pickSheetState({ visible: 520, heights: H, from: 'compact', moved: 380 }), 'expanded', 'uno largo sigue decidiéndolo la posición, no un solo escalón');
});

test('pickSheetState: sin mensaje, autor ni álbum no existe el estado intermedio', () => {
  for (const visible of [140, 250, 330, 400, 640]) assert.notEqual(pickSheetState({ visible, heights: H, hasDetails: false }), 'intermediate');
  assert.equal(pickSheetState({ visible: 200, heights: H, hasDetails: false }), 'compact');
  assert.equal(pickSheetState({ visible: 500, heights: H, hasDetails: false }), 'expanded');
});

test('pickSheetState: alturas iguales o ausentes no rompen (contenido corto)', () => {
  const short = { compact: 140, intermediate: 200, expanded: 200 };
  assert.ok(['intermediate', 'expanded'].includes(pickSheetState({ visible: 200, heights: short })));
  assert.equal(pickSheetState({ visible: 10, heights: {} }), 'compact');
  assert.equal(pickSheetState({ visible: 150, heights: undefined }), 'compact');
});
