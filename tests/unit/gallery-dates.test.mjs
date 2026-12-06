// Fechas: motor de composición puro (app/gallery/dates-compose.js + dates-bands.js). Sin navegador; lo visual está en tests/e2e/gallery.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  profileFor, packFlow, compose, variantsFor, colorOf, groupYears, yearsOfItems, pickReps, shownCount, emptyShare, emptyStats, widthOfSpan, clampRatio,
  FEATURED_FROM, RATIO_MIN, RATIO_MAX,
} from '../../app/gallery/dates-compose.js';
import { layoutFlow } from '../../app/gallery/dates-bands.js';

function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }
const RATIOS = [2.4, 1.78, 1.5, 1.5, 1.33, 1.33, 1, 1, 0.8, 0.75, 0.75, 0.67, 0.67, 0.56, 0.5];
const COUNTS = [1, 1, 2, 2, 3, 4, 6, 8, 12, 25, 40];
function dataset(seed, months) {
  const rnd = rng(seed);
  return Array.from({ length: months }, () => ({ n: COUNTS[Math.floor(rnd() * COUNTS.length)], rs: Array.from({ length: 8 }, () => RATIOS[Math.floor(rnd() * RATIOS.length)]) }));
}
/** Bloques de un conjunto: un encabezado de año cada `per` meses. */
function blocksOf(ds, P, per = 8) {
  const out = [];
  ds.forEach((m, i) => { if (i % per === 0) out.push({ type: 'year', label: String(2026 - i / per) }); out.push({ type: 'month', key: `m${i}`, n: m.n, ratios: m.rs.slice(0, shownCount(m.n, P)) }); });
  return out;
}
const overlap = (a, b) => a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1;
const MOBILE_WIDTHS = [304, 366, 406];
const DESKTOP_WIDTHS = [720, 1000, 1392, 1872, 2500];
const BAND_WIDTHS = [320, 366, 406, ...DESKTOP_WIDTHS];             // las bandas se afinan para teléfonos reales (≥ 320 px); a 304 px un mes de 8 fotos ni cabe

/** Invariantes comunes: dentro del ancho, sin solapes, años como barrera, fotos dentro de su mes. */
function checkGeometry(blocks, P, { placed, height }, label) {
  assert.equal(placed.length, blocks.length, `${label}: todos los bloques colocados`);
  placed.forEach((p, i) => {
    assert.equal(p.type, blocks[i].type);
    assert.ok(p.x >= 0 && p.x + p.w <= P.W + 1, `${label}: fuera del ancho (${p.x}+${p.w} en ${P.W})`);
    assert.ok(p.y + p.h <= height + 1, `${label}: fuera del alto`);
    if (p.type === 'month') for (const r of p.rects) assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= p.inner + 1 && r.i < blocks[i].ratios.length, `${label}: foto fuera de su mes`);
  });
  for (let i = 0; i < placed.length; i += 1) for (let j = i + 1; j < placed.length; j += 1) assert.ok(!overlap(placed[i], placed[j]), `${label}: solape ${i}/${j}`);
  placed.forEach((p, i) => { if (p.type !== 'year') return; for (let j = 0; j < placed.length; j += 1) if (j !== i && placed[j].type === 'month') { if (j < i) assert.ok(placed[j].y + placed[j].h <= p.y + 1); else assert.ok(placed[j].y >= p.y + p.h - 1); } });
}

test('colorOf: identidad estable por mes (solo depende de la clave), meses seguidos distintos', () => {
  assert.equal(colorOf('2026-11'), colorOf('2026-11'));
  for (let y = 2024; y <= 2027; y += 1) for (let m = 1; m <= 11; m += 1) {
    const a = colorOf(`${y}-${String(m).padStart(2, '0')}`); const b = colorOf(`${y}-${String(m + 1).padStart(2, '0')}`);
    assert.notEqual(a, b, `${y}-${m} y el siguiente comparten color`);
    assert.ok([0, 1, 2].includes(a));
  }
  assert.equal(colorOf(''), 0); assert.equal(colorOf('basura'), 0);
});

test('groupYears: sin años vacíos, orden conservado, «Sin fecha» aparte y al final', () => {
  const g = (key, count) => ({ key, year: Number(key.slice(0, 4)), month: Number(key.slice(5)), count, items: Array(count).fill({}) });
  const ys = groupYears([g('2026-11', 1), g('2026-07', 2), g('2025-12', 3), g('2025-02', 0), g('2024-05', 4)], { key: '', count: 2, items: [{}, {}] });
  assert.deepEqual(ys.map((y) => [y.label, y.months.length]), [['2026', 2], ['2025', 1], ['2024', 1], ['Sin fecha', 1]], 'el mes vacío no crea nada');
  assert.equal(ys.at(-1).undated, true);
  assert.deepEqual(groupYears([], null), []);
  assert.deepEqual(groupYears([g('2026-01', 1)], { key: '', count: 0, items: [] }).map((y) => y.label), ['2026'], 'sin recuerdos sin fecha no hay sección');
  // orden «más antiguos»: los años van ascendentes tal como llegan
  assert.deepEqual(groupYears([g('2024-05', 1), g('2025-12', 1), g('2026-01', 1)]).map((y) => y.label), ['2024', '2025', '2026']);
});

test('yearsOfItems: solo años de fechas válidas, del más reciente al más antiguo; nunca la fecha de subida', () => {
  const items = [{ date: '2025-03-04' }, { date: '2026-01-02' }, { date: '' }, { date: null, created_at: '2031-01-01T00:00:00Z' }, { date: 'x' }, { date: '2025-12-31' }];
  assert.deepEqual(yearsOfItems(items), [2026, 2025]);
  assert.deepEqual(yearsOfItems([]), []);
});

test('pickReps / shownCount: selección determinista y repartida; previews del mes destacado según el ancho; «+N» exacto', () => {
  const items = Array.from({ length: 40 }, (_, i) => ({ id: i }));
  const a = pickReps(items, 8); const b = pickReps(items, 8);
  assert.deepEqual(a, b, 'misma entrada, misma selección');
  assert.equal(a[0], 0); assert.equal(a.at(-1), 39);
  assert.deepEqual(a, [...new Set(a)].sort((x, y) => x - y), 'sin repetidos y en orden');
  assert.equal(a.length, 8);
  const small = profileFor(720); const desk = profileFor(1392); const wide = profileFor(2500); const mob = profileFor(366);
  assert.equal(shownCount(40, small), 6); assert.equal(shownCount(40, desk), 8); assert.equal(shownCount(40, wide), 10);
  assert.equal(40 - shownCount(40, desk), 32, '«+32» a 1392 px');
  assert.equal(shownCount(40, mob), 5);
  assert.equal(shownCount(3, desk), 3); assert.equal(shownCount(8, mob), 8);
  assert.equal(shownCount(FEATURED_FROM, mob), 5, 'desde el umbral de destacado se selecciona');
  assert.deepEqual(pickReps(items.slice(0, 3), 8), [0, 1, 2]);
  assert.deepEqual(pickReps(items, 1), [0]);
});

test('compose: cada variante respeta la proporción real, queda dentro del ancho, sin solapes y sin huecos (300 casos)', () => {
  const rnd = rng(11);
  for (let k = 0; k < 300; k += 1) {
    const m = 1 + Math.floor(rnd() * 8);
    const rs = Array.from({ length: m }, () => clampRatio(RATIOS[Math.floor(rnd() * RATIOS.length)]));
    const W = 120 + Math.floor(rnd() * 800); const g = 5 + Math.floor(rnd() * 3);
    for (const v of variantsFor(m)) {
      const c = compose(v, rs, W, g);
      if (!c) continue;
      assert.equal(c.rects.length, m, `${v}: una foto por rectángulo`);
      for (const r of c.rects) {
        assert.ok(r.x >= -0.01 && r.y >= -0.01 && r.x + r.w <= W + 0.01 && r.y + r.h <= c.h + 0.01, `${v}: fuera del grupo`);
        assert.ok(Math.abs(r.w / r.h - rs[r.i]) < 1e-6, `${v}: proporción alterada (${r.w / r.h} vs ${rs[r.i]})`);
      }
      for (let i = 0; i < c.rects.length; i += 1) for (let j = i + 1; j < c.rects.length; j += 1) assert.ok(!overlap(c.rects[i], c.rects[j]), `${v}: solape`);
      // sin hueco dentro del grupo: las fotos cubren el ancho exacto de cada fila (+ huecos) → área ocupada ≥ 80 % del grupo
      const area = c.rects.reduce((a, r) => a + r.w * r.h, 0);
      assert.ok(area / (W * c.h) >= 0.8, `${v}: demasiado vacío (${(area / (W * c.h)).toFixed(2)})`);
    }
  }
  assert.ok(RATIO_MIN < 1 && RATIO_MAX > 1);
});

test('móvil (< 640), empaquetado por columnas (solo respaldo de las bandas): invariantes en 3 anchos × 15 conjuntos', () => {
  for (let seed = 1; seed <= 15; seed += 1) {
    const ds = dataset(seed, 24);
    for (const W of MOBILE_WIDTHS) {
      const P = profileFor(W); const blocks = blocksOf(ds, P);
      checkGeometry(blocks, P, packFlow(blocks, P), `móvil ${W}`);
    }
  }
});

test('móvil, empaquetado por columnas: determinista y estable (añadir meses al final no mueve los ya colocados salvo el último)', () => {
  const ds = dataset(5, 20); const P = profileFor(366); const blocks = blocksOf(ds, P);
  const full = packFlow(blocks, P).placed;
  assert.deepEqual(packFlow(blocks, P).placed, full, 'misma entrada, misma salida');
  for (let cut = 3; cut < blocks.length; cut += 3) {
    const part = packFlow(blocks.slice(0, cut + 1), P).placed;       // con el siguiente a la vista, las decisiones hasta `cut - 1` ya no cambian
    for (let i = 0; i < cut; i += 1) assert.deepEqual(part[i], full[i], `el bloque ${i} cambió al añadir más (corte ${cut})`);
  }
});

/** Mayor hueco vacío bajo un mes (dentro de su año): hasta el siguiente mes que ocupa esa franja o, si es el último de su columna, hasta el borde inferior de su banda. */
function worstHoleUnder(placed, P) {
  const sections = []; let cur = [];
  for (const p of placed) { if (p.type === 'year') { cur = []; sections.push(cur); } else cur.push(p); }
  let worst = 0;
  for (const ms of sections) {
    const bandBottom = new Map(); for (const m of ms) bandBottom.set(m.band, Math.max(bandBottom.get(m.band) || 0, m.y + m.h));
    for (const a of ms) {
      const below = ms.filter((b) => b !== a && b.band === a.band && b.y >= a.y + a.h - 1 && b.x < a.x + a.w - 4 && b.x + b.w > a.x + 4).sort((x, y) => x.y - y.y)[0];
      const gap = below ? below.y - (a.y + a.h) - P.gap : bandBottom.get(a.band) - (a.y + a.h);
      worst = Math.max(worst, gap);
    }
  }
  return worst;
}

test('móvil: noviembre (1 vertical) junto a julio (2 horizontales) y el resto del año, sin huecos bajo ningún mes y con cada foto en su proporción', () => {
  for (const W of [340, 366, 390, 406, 430]) {
    const P = profileFor(W);
    const mk = (key, n, rs) => ({ type: 'month', key, n, ratios: rs.slice(0, shownCount(n, P)) });
    const blocks = [
      { type: 'year', label: '2026' },
      mk('nov', 1, [0.67]), mk('jul', 2, [1.5, 1.33]), mk('jun', 4, [1.5, 0.75, 1.33, 1]), mk('may', 1, [1.5]), mk('abr', 1, [1.33]),
      mk('feb', 40, [0.75, 1.5, 1, 1.33, 0.67]), mk('ene', 3, [1.5, 1.33, 0.75]),
    ];
    const res = layoutFlow(blocks, P, { final: true });
    checkGeometry(blocks, P, res, `móvil ${W}`);
    const by = Object.fromEntries(res.placed.filter((p) => p.type === 'month').map((p) => [p.key, p]));
    assert.ok(worstHoleUnder(res.placed, P) <= 12, `${W}: hueco de ${worstHoleUnder(res.placed, P)} px bajo un mes`);
    const e = emptyStats(res.placed, P, res.height);
    assert.ok(e.avoidableNoTail <= 0.02 && e.gross <= 0.08, `${W}: vacío bruto ${(e.gross * 100).toFixed(1)} % · evitable ${(e.avoidableNoTail * 100).toFixed(1)} %`);
    // el vertical y los dos horizontales nunca se montan: si comparten banda, terminan a la misma altura
    if (by.nov.band === by.jul.band) assert.ok(Math.abs((by.nov.y + by.nov.h) - (by.jul.y + by.jul.h)) <= 1 || by.jul.y > by.nov.y, `${W}: noviembre y julio no cierran juntos`);
    assert.equal(by.feb.rects.length, 5, `${W}: 5 fotos visibles en el destacado móvil (+35)`);
    for (const m of Object.values(by)) for (const r of m.rects) {
      const q = clampRatio(blocks.find((b) => b.key === m.key).ratios[r.i]);
      assert.ok(Math.abs(r.w / r.h - q) / q * Math.min(r.w, r.h) <= 1.7, `${W} ${m.key}: proporción alterada (${(r.w / r.h).toFixed(3)} vs ${q})`);
    }
  }
});

test('bandas (móvil y escritorio): invariantes, orden visual = orden del DOM y fotos con su proporción natural en 8 anchos × 15 conjuntos', () => {
  let months = 0;
  for (let seed = 1; seed <= 15; seed += 1) {
    const ds = dataset(seed, 24);
    for (const W of BAND_WIDTHS) {
      const P = profileFor(W); const blocks = blocksOf(ds, P);
      const res = layoutFlow(blocks, P, { final: true });
      checkGeometry(blocks, P, res, `bandas ${W}`);
      let lastBand = -1; let lastX = -1; let lastY = -1;
      res.placed.forEach((p, i) => {
        if (p.type !== 'month') { lastBand = -1; lastX = -1; lastY = -1; return; }
        months += 1;
        // el orden del arreglo (= DOM = tabulador) recorre cada banda de izquierda a derecha y, dentro de una columna, de arriba abajo
        assert.ok(p.band >= lastBand, `la banda retrocede (${p.band} < ${lastBand})`);
        if (p.band === lastBand) assert.ok(p.x > lastX || (p.x === lastX && p.y > lastY), `orden visual distinto del cronológico en ${p.key}`);
        lastBand = p.band; lastX = p.x; lastY = p.y;
        // sin estirar ni recortar: la proporción de cada foto es la real (solo el redondeo a píxeles enteros: ≤ 1,6 px)
        for (const r of p.rects) {
          const q = clampRatio(blocks[i].ratios[r.i]);
          assert.ok(Math.abs(r.w / r.h - q) / q * Math.min(r.w, r.h) <= 1.7, `${p.key}: proporción alterada (${(r.w / r.h).toFixed(3)} vs ${q})`);
        }
      });
    }
  }
  assert.equal(months, 15 * BAND_WIDTHS.length * 24);
});

test('bandas (móvil y escritorio): cada banda es un rectángulo sin huecos (columnas del mismo alto; llena el ancho salvo la cola de cada año)', () => {
  for (let seed = 1; seed <= 15; seed += 1) {
    const ds = dataset(seed, 24);
    for (const W of BAND_WIDTHS) {
      const P = profileFor(W); const blocks = blocksOf(ds, P);
      const { placed } = layoutFlow(blocks, P, { final: true });
      const bands = new Map();
      placed.forEach((p, i) => { if (p.type === 'month') { const q = bands.get(p.band) || { ms: [], last: false }; q.ms.push(p); bands.set(p.band, q); if (!placed[i + 1] || placed[i + 1].type === 'year') q.last = true; } });
      for (const [no, q] of bands) {
        const bottom = Math.max(...q.ms.map((p) => p.y + p.h));
        const cols = new Map(); for (const p of q.ms) cols.set(p.x, Math.max(cols.get(p.x) || 0, p.y + p.h));
        for (const [x, b] of cols) assert.ok(Math.abs(b - bottom) <= 1, `banda ${no} (${W}): la columna en x=${x} termina ${bottom - b} px más arriba (hueco debajo)`);
        const right = Math.max(...q.ms.map((p) => p.x + p.w));
        if (!q.last) assert.ok(Math.abs(right - P.W) <= 1, `banda ${no} (${W}) no llega al borde derecho (${right} de ${P.W})`);
      }
    }
  }
});

test('bandas (móvil y escritorio): determinista y estable al revelar (lo ya colocado no cambia al llegar más meses)', () => {
  const ds = dataset(5, 30);
  for (const W of [366, 406, 720, 1392, 2500]) {
    const P = profileFor(W); const blocks = blocksOf(ds, P);
    const full = layoutFlow(blocks, P, { final: true });
    assert.deepEqual(layoutFlow(blocks, P, { final: true }), full, 'misma entrada, misma salida');
    let prev = 0;
    for (let cut = 2; cut <= blocks.length; cut += 1) {
      const part = layoutFlow(blocks.slice(0, cut), P, { final: false });
      assert.ok(part.committed >= prev, `lo comprometido retrocede (${part.committed} < ${prev}) a ${W}`);
      assert.deepEqual(part.placed, full.placed.slice(0, part.committed), `lo colocado cambió al añadir más meses (ancho ${W}, corte ${cut})`);
      prev = part.committed;
    }
    assert.ok(prev >= 1, 'algo llega a colocarse antes de tener todos los meses');
    assert.equal(layoutFlow(blocks, P, { final: true }).committed, blocks.length, 'con todos los datos se colocan todos');
  }
});

/** Colección «actual» de 2026 con proporciones reales aproximadas: Nov 1 vertical, Jul 2, Jun 4, May 1, Abr 1, Feb 40. */
function current2026(P) {
  const mk = (key, n, rs) => ({ type: 'month', key, n, ratios: rs.slice(0, shownCount(n, P)) });
  return [{ type: 'year', label: '2026' },
    mk('2026-11', 1, [0.67]), mk('2026-07', 2, [1.5, 1.33]), mk('2026-06', 4, [1.5, 0.75, 1.33, 1]), mk('2026-05', 1, [0.75]), mk('2026-04', 1, [0.56]),
    mk('2026-02', 40, [1.5, 0.75, 1, 1.33, 0.67, 1.5, 1.33, 0.75, 1, 1.33]),
  ];
}

test('escritorio 1392: rompecabezas de 2026 (vertical compacto con el nombre arriba, 4 fotos en dos filas, febrero editorial con «+32») sin huecos evitables', () => {
  const P = profileFor(1392); const blocks = current2026(P);
  const { placed, height } = layoutFlow(blocks, P, { final: true });
  const by = Object.fromEntries(placed.filter((p) => p.type === 'month').map((p) => [p.key, p]));
  // una sola foto vertical → bloque vertical estrecho, con la cabecera (nombre) encima de la foto
  const nov = by['2026-11'];
  assert.equal(nov.kind, 'tiles'); assert.equal(nov.head, P.head, 'el nombre va arriba'); assert.equal(nov.rects.length, 1);
  assert.ok(nov.w <= 0.26 * P.W && nov.h > nov.w * 1.4, `noviembre ${nov.w}×${nov.h}: vertical compacto`);
  assert.ok(Math.abs(nov.rects[0].w / nov.rects[0].h - 0.67) < 0.02, 'la foto vertical conserva su proporción');
  // cuatro fotos que en una sola tira quedarían bajas y anchas → dos filas
  const jun = by['2026-06'];
  assert.ok(new Set(jun.rects.map((r) => r.y)).size >= 2, 'junio en dos filas (2×2)');
  assert.ok((jun.inner) / Math.max(...jun.rects.map((r) => r.y + r.h)) <= 2.6, 'junio no es una tira baja y ancha');
  // febrero: protagonista + medianas + pequeñas, y «+N» exacto
  const feb = by['2026-02'];
  assert.equal(feb.rects.length, shownCount(40, P)); assert.equal(40 - feb.rects.length, 32);
  const areas = feb.rects.map((r) => r.w * r.h);
  assert.ok(Math.max(...areas) >= 2.2 * Math.min(...areas), 'febrero tiene una foto protagonista claramente mayor que las pequeñas');
  assert.ok(new Set(feb.rects.map((r) => Math.round(Math.sqrt(r.w * r.h) / 40))).size >= 3, 'febrero con varios tamaños (protagonista, medianas y pequeñas), no una fila uniforme');
  assert.ok(feb.w >= 0.5 * P.W, 'febrero es un bloque destacado de gran amplitud');
  // ocupación: ningún hueco en el que cupiera otro mes completo y poco vacío en bruto
  const e = emptyStats(placed, P, height);
  assert.ok(e.avoidableNoTail <= 0.02, `huecos evitables ${(e.avoidableNoTail * 100).toFixed(1)} %`);
  assert.ok(e.gross <= 0.12, `vacío bruto ${(e.gross * 100).toFixed(1)} %`);
});

test('huecos (escritorio): vacío evitable ≈ 0 y bruto bajo en 6 anchos con conjuntos aleatorios y con las colecciones de 2025 y 2026', () => {
  for (const W of [720, 1000, 1392, 1872, 2500]) {
    let g = 0; let a = 0; let worst = 0; const N = 20;
    for (let k = 1; k <= N; k += 1) {
      const P = profileFor(W); const { placed, height } = layoutFlow(blocksOf(dataset(k, 24), P), P, { final: true });
      const e = emptyStats(placed, P, height); g += e.gross; a += e.avoidableNoTail; worst = Math.max(worst, e.avoidableNoTail);
    }
    assert.ok(g / N < 0.08, `${W}: vacío bruto medio ${(g / N * 100).toFixed(1)} %`);
    assert.ok(a / N < 0.01 && worst < 0.05, `${W}: vacío evitable medio ${(a / N * 100).toFixed(1)} % (máx ${(worst * 100).toFixed(1)} %)`);
  }
  for (const W of [1024, 1392, 2500]) {
    const P = profileFor(W - 48 < 640 ? 720 : W - 48);
    const { placed, height } = layoutFlow(current2026(P), P, { final: true });
    assert.ok(emptyStats(placed, P, height).gross < 0.1, `2026 a ${W}`);
  }
});

test('huecos (móvil): vacío evitable ≈ 0, bruto bajo y ningún hueco bajo un mes en 3 anchos con conjuntos aleatorios', () => {
  for (const W of MOBILE_WIDTHS) {
    let g = 0; let a = 0; let worst = 0; let hole = 0; const N = 20;
    for (let k = 1; k <= N; k += 1) {
      const P = profileFor(W); const { placed, height } = layoutFlow(blocksOf(dataset(k, 24), P), P, { final: true });
      const e = emptyStats(placed, P, height); g += e.gross; a += e.avoidableNoTail; worst = Math.max(worst, e.avoidableNoTail);
      hole = Math.max(hole, worstHoleUnder(placed, P));
    }
    assert.ok(g / N < 0.08, `${W}: vacío bruto medio ${(g / N * 100).toFixed(1)} %`);
    assert.ok(a / N < 0.01 && worst < 0.05, `${W}: vacío evitable medio ${(a / N * 100).toFixed(1)} % (máx ${(worst * 100).toFixed(1)} %)`);
    assert.ok(hole <= 12, `${W}: mayor hueco bajo un mes ${hole} px`);
  }
});

test('emptyStats: distingue el hueco evitable (cabe un mes) del estrecho y de la cola de un año', () => {
  const P = profileFor(1392);
  const year = { type: 'year', x: 0, y: 0, w: P.W, h: 64 };
  const m = (x, y, w, h) => ({ type: 'month', x, y, w, h });
  const full = emptyStats([year, m(0, 74, 300, 400), m(700, 74, 692, 400)], P, 474);
  assert.ok(full.avoidable > 0.15 && Math.abs(full.avoidable - full.avoidableNoTail) < 1e-9, `hueco interior de 400×400: ${(full.avoidable * 100).toFixed(1)} %`);
  const narrow = emptyStats([year, m(0, 74, 300, 400), m(310, 74, 1082, 400)], P, 474);
  assert.equal(narrow.avoidable, 0, 'un hueco de 10 px entre grupos no es evitable');
  assert.ok(narrow.gross > 0 && narrow.gross < 0.05);
  const tail = emptyStats([year, m(0, 74, 300, 400)], P, 474);
  assert.ok(tail.avoidable > 0.5 && tail.avoidableNoTail === 0, 'a la derecha del último mes del año es cola cronológica, inevitable');
  assert.deepEqual(emptyStats([], P, 0), { gross: 0, avoidable: 0, avoidableNoTail: 0 });
});

test('rendimiento: 100 meses se colocan rápido (escritorio y móvil) y entradas raras no rompen', () => {
  const ds = dataset(9, 100);
  for (const W of [366, 720, 1392, 2500]) {
    const P = profileFor(W); const blocks = blocksOf(ds, P, 12);
    const t0 = performance.now();
    const { height } = layoutFlow(blocks, P, { final: true });
    assert.ok(performance.now() - t0 < 600, `${W}: en frío tardó ${(performance.now() - t0).toFixed(0)} ms`);
    assert.ok(height > 0);
    const t1 = performance.now(); layoutFlow(blocks, P, { final: true });
    assert.ok(performance.now() - t1 < 100, `${W}: en caliente tardó ${(performance.now() - t1).toFixed(0)} ms`);
  }
  const P = profileFor(1392);
  assert.deepEqual(packFlow([], P), { height: 0, placed: [] });
  assert.deepEqual(layoutFlow([], P, { final: true }), { height: 0, placed: [], committed: 0 });
  const odd = [{ type: 'year', label: 'x' }, { type: 'month', key: 'k', n: 1, ratios: [0] }, { type: 'month', key: 'j', n: 3, ratios: [NaN, -1, 99] }];
  for (const W of [240, 366, 1392]) {
    const res = layoutFlow(odd, profileFor(W), { final: true });
    assert.equal(res.placed.length, 3);
    assert.ok(res.placed.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && p.w > 0 && p.h > 0));
  }
});
