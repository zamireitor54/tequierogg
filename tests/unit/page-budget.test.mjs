// Cuánto texto cabe en una página de la carta según la pantalla (estimación sin DOM).
import test from 'node:test';
import assert from 'node:assert/strict';
import { pageBudget, readerLayout } from '../../app/experiences/page-budget.js';

test('disposición según el tamaño', () => {
  assert.deepEqual([[390, 844], [320, 640], [768, 1024], [900, 700], [844, 390], [1440, 900]].map(([w, h]) => readerLayout(w, h)),
    ['movil', 'movil', 'tableta', 'columnas', 'apaisado', 'escritorio']);
});

test('una pantalla pequeña lleva páginas más cortas; nunca fuera de los límites', () => {
  const small = pageBudget(320, 568);
  const phone = pageBudget(390, 844);
  const desktop = pageBudget(1440, 900);
  assert.ok(small < phone && phone <= desktop, `${small} · ${phone} · ${desktop}`);
  for (const [w, h] of [[280, 480], [320, 640], [390, 844], [430, 932], [768, 1024], [844, 390], [1024, 768], [2560, 1440]]) {
    const n = pageBudget(w, h);
    assert.ok(Number.isInteger(n) && n >= 140 && n <= 520, `${w}×${h}: ${n}`);
  }
});
