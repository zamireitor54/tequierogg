// Agrupación de marcadores (app/places/cluster.js) y hoja inferior móvil (app/places/sheet-core.js). Módulos puros.
import test from 'node:test';
import assert from 'node:assert/strict';
import { clusterPins, projectPx, CLUSTER_MAX_ZOOM } from '../../app/places/cluster.js';
import { sheetHeights, snapState, stepState, nextState, clampHeight, COMPACT_PX, STATES } from '../../app/places/sheet-core.js';

const pin = (id, lat, lng, count = 1, placeKey = id) => ({ id, placeKey, lat, lng, count });

test('projectPx: más zoom = más píxeles y el norte queda arriba', () => {
  const a = projectPx(4.7, -74.07, 10);
  const b = projectPx(4.7, -74.07, 11);
  assert.ok(Math.abs(b.x - a.x * 2) < 1e-6);
  assert.ok(projectPx(10, -74, 8).y < projectPx(-10, -74, 8).y);
});

test('puntos lejanos no se agrupan; los cercanos sí, con la suma de recuerdos y el centro ponderado', () => {
  const pins = [pin('a', 4.6000, -74.0800, 3), pin('b', 4.6001, -74.0801, 1), pin('c', 6.2, -75.5, 2)];
  const out = clusterPins(pins, { zoom: 10 });
  assert.equal(out.length, 2);
  const g = out.find((c) => c.pins.length === 2);
  assert.equal(g.count, 4);
  assert.equal(g.single, null);
  assert.ok(g.lat > 4.6 && g.lat < 4.6001);
  assert.ok(Math.abs(g.lat - (4.6 * 3 + 4.6001) / 4) < 1e-9, 'ponderado por recuerdos');
  assert.equal(out.find((c) => c.single).single.id, 'c');
});

test('al acercar el zoom se separan; desde el zoom máximo cada punto se ve por separado', () => {
  const pins = [pin('a', 4.6000, -74.0800), pin('b', 4.6020, -74.0820)];
  assert.equal(clusterPins(pins, { zoom: 9 }).length, 1);
  assert.equal(clusterPins(pins, { zoom: 15 }).length, 2);
  const same = [pin('a', 4.6, -74.08), pin('b', 4.6, -74.08)];
  assert.equal(clusterPins(same, { zoom: CLUSTER_MAX_ZOOM }).length, 2);
  assert.equal(clusterPins(same, { zoom: CLUSTER_MAX_ZOOM - 1 }).length, 1);
});

test('los marcadores del lugar seleccionado (keep) nunca se funden con otros', () => {
  const pins = [pin('a|1', 4.6, -74.08, 1, 'a'), pin('b|1', 4.6001, -74.0801, 5, 'b'), pin('c|1', 4.6002, -74.0802, 1, 'c')];
  const out = clusterPins(pins, { zoom: 8, keep: new Set(['a']) });
  assert.ok(out.some((c) => c.single?.id === 'a|1'));
  assert.equal(out.length, 2);                              // a (aparte) + grupo b+c
  const g = out.find((c) => c.pins.length === 2);
  assert.deepEqual(g.pins.map((p) => p.id).sort(), ['b|1', 'c|1']);
});

test('es determinista: el orden de entrada no cambia los grupos', () => {
  const rnd = (() => { let s = 5; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; })();
  const pins = Array.from({ length: 200 }, (_, i) => pin(`p${i}`, 4 + rnd() * 0.5, -74 - rnd() * 0.5, 1 + (i % 4)));
  const key = (out) => out.map((c) => c.id).sort().join('|');
  const a = clusterPins(pins, { zoom: 11 });
  const b = clusterPins([...pins].reverse(), { zoom: 11 });
  assert.equal(key(a), key(b));
});

test('conserva todos los recuerdos y todos los marcadores; con 5000 puntos es rápido', () => {
  const rnd = (() => { let s = 11; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; })();
  const pins = Array.from({ length: 5000 }, (_, i) => pin(`p${i}`, 3 + rnd() * 8, -78 + rnd() * 6, 1 + (i % 3)));
  const total = pins.reduce((n, p) => n + p.count, 0);
  const t0 = performance.now();
  for (const z of [5, 8, 11, 14]) {
    const out = clusterPins(pins, { zoom: z });
    assert.equal(out.reduce((n, c) => n + c.count, 0), total, `zoom ${z}`);
    assert.equal(out.reduce((n, c) => n + c.pins.length, 0), pins.length, `zoom ${z}`);
  }
  const ms = performance.now() - t0;
  assert.ok(ms < 1500, `4 agrupaciones de 5000 puntos tardaron ${ms.toFixed(0)} ms`);
});

test('entradas vacías o zoom no válido no rompen', () => {
  assert.deepEqual(clusterPins([], { zoom: 10 }), []);
  assert.equal(clusterPins([pin('a', 4, -74), pin('b', 4, -74)], { zoom: NaN }).length, 2);
});

/* ── Hoja inferior ─────────────────────────────────────────────────────────────────────────── */
test('alturas de la hoja: compacto < intermedio < expandido en pantallas de 120 a 1200 px de mapa', () => {
  for (const stage of [120, 200, 320, 420, 560, 640, 760, 1000, 1200]) {
    const h = sheetHeights(stage);
    assert.equal(h.compact, COMPACT_PX);
    assert.ok(h.compact < h.mid && h.mid < h.expanded, `${stage}: ${JSON.stringify(h)}`);
    if (stage >= 420) assert.ok(h.expanded <= stage, `la hoja expandida cabe en el mapa (${stage})`);
  }
  assert.deepEqual(sheetHeights(0), sheetHeights(560));      // medida desconocida: valores seguros
});

test('al soltar: gesto lento → el estado más cercano; lanzamiento rápido → el siguiente en esa dirección', () => {
  const heights = { compact: 116, mid: 300, expanded: 520 };
  assert.equal(snapState({ height: 130, velocity: 0, heights }), 'compact');
  assert.equal(snapState({ height: 230, velocity: 0.1, heights }), 'mid');
  assert.equal(snapState({ height: 450, velocity: -0.1, heights }), 'expanded');
  assert.equal(snapState({ height: 150, velocity: 0.9, heights }), 'mid');          // lanzamiento hacia arriba: primero el intermedio
  assert.equal(snapState({ height: 320, velocity: 0.9, heights }), 'expanded');     // ya pasó el intermedio: el expandido
  assert.equal(snapState({ height: 400, velocity: -0.9, heights }), 'mid');
  assert.equal(snapState({ height: 200, velocity: -0.9, heights }), 'compact');
  assert.equal(snapState({ height: 520, velocity: 0.9, heights }), 'expanded');     // ya arriba del todo
  assert.equal(snapState({ height: 116, velocity: -0.9, heights }), 'compact');
});

test('pasos y ciclo de estados; la altura durante el arrastre queda dentro de los límites', () => {
  assert.deepEqual(STATES, ['compact', 'mid', 'expanded']);
  assert.equal(nextState('compact'), 'mid');
  assert.equal(nextState('expanded'), 'compact');
  assert.equal(stepState('mid', +1), 'expanded');
  assert.equal(stepState('expanded', +1), 'expanded');
  assert.equal(stepState('mid', -1), 'compact');
  assert.equal(stepState('compact', -1), 'compact');
  const heights = { compact: 116, mid: 300, expanded: 520 };
  assert.equal(clampHeight(50, heights), 116);
  assert.equal(clampHeight(900, heights), 520);
  assert.equal(clampHeight(333, heights), 333);
});
