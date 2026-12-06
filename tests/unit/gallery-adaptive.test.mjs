// Composición adaptable de pocos resultados (app/gallery/adaptive-layout.js): módulo puro, sin DOM ni red.
// Propiedades sobre muchas combinaciones (1–10 fotos, proporciones 0,44–2,4, anchos 304–2560, alturas 500–1440, móvil o no, «Compacta»/«Amplia»,
// vista limpia o detallada) y las reglas por cantidad de docs/gallery-architecture.md («Composición adaptable de pocos resultados»).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composeFew, fewApplies, maxWidthFor, FEW } from '../../app/gallery/adaptive-layout.js';
import { exactNaturalSize } from '../../app/gallery/image-service.js';

/* ── Datos ────────────────────────────────────────────────────────────────────────────────── */
const MIX = [1.5, 0.75, 1, 0.6667, 1.7778, 0.8, 1.25, 0.5625, 2.4, 0.44];
const SETS = {
  vertical: (n) => Array.from({ length: n }, (_, i) => [0.75, 0.6667, 0.8, 0.5625, 0.44][i % 5]),
  horizontal: (n) => Array.from({ length: n }, (_, i) => [1.5, 1.7778, 1.3333, 2.4, 1.25][i % 5]),
  mezcla: (n) => MIX.slice(0, n),
  invertida: (n) => MIX.slice(0, n).reverse(),
};
const entriesOf = (ratios, extra = {}) => ratios.map((ratio, i) => ({ id: `f${i + 1}`, ratio, ...extra }));
const gapFor = (W, phone) => (phone ? 8 : W >= 1920 ? 14 : 12);

const WIDTHS = [304, 328, 358, 414, 480, 600, 736, 1024, 1232, 1392, 1872, 2512];   // anchos del mosaico (contenedor), de 320 px a 2560 px de pantalla
const HEIGHTS = [500, 640, 800, 1000, 1440];
const COUNTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

function scenarios() {
  const out = [];
  for (const W of WIDTHS) for (const H of HEIGHTS) for (const n of COUNTS) for (const [set, make] of Object.entries(SETS)) {
    for (const density of ['compact', 'wide']) {
      const phone = W < 460;
      if (phone && n > FEW.phoneMaxCount) continue;                  // en móvil 5+ fotos se quedan en el Masonry de 2 columnas (activación)
      for (const metaH of [0, 46]) out.push({ W, H, n, set, ratios: make(n), density, phone, metaH, gap: gapFor(W, phone) });
    }
  }
  return out;
}
const run = (s, extra = {}) => composeFew(entriesOf(s.ratios, extra), { width: s.W, height: s.H, gap: s.gap, density: s.density, phone: s.phone, metaH: s.metaH, cols: 13, force: true });
const label = (s) => `${s.set} n=${s.n} W=${s.W} H=${s.H} ${s.density} ${s.phone ? 'móvil' : 'escritorio'} metaH=${s.metaH}`;
const spanOf = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0);                 // solape de dos intervalos (negativo = hueco)

/* ── Propiedades generales ────────────────────────────────────────────────────────────────── */
test('propiedades: centrado, sin solapes, dentro del ancho, proporción exacta, orden, separación, alto', () => {
  let checked = 0;
  for (const s of scenarios()) {
    const res = run(s);
    assert.ok(res, `resultado para ${label(s)}`);
    assert.equal(res.rects.length, s.n, label(s));
    assert.deepEqual(res.rects.map((r) => r.id), s.ratios.map((_, i) => `f${i + 1}`), `el orden recibido se conserva: ${label(s)}`);
    const [g0, g1] = s.phone ? FEW.gap.phone : FEW.gap.desktop;
    assert.ok(res.gap >= g0 && res.gap <= g1, `separación ${res.gap} en [${g0}, ${g1}]: ${label(s)}`);

    let minX = Infinity; let maxX = -Infinity; let bottom = 0;
    res.rects.forEach((r, i) => {
      assert.ok(r.w > 0 && r.mh > 0, `tamaño positivo ${label(s)}`);
      assert.equal(r.h, r.mh + s.metaH, `h = foto + información ${label(s)}`);
      assert.ok(r.x >= -0.01 && r.x + r.w <= s.W + 0.01, `dentro del ancho (${r.x}+${r.w} ≤ ${s.W}) ${label(s)}`);
      assert.ok(r.y >= 0, `y ≥ 0 ${label(s)}`);
      const want = s.ratios[i];
      assert.ok(Math.abs(r.w / r.mh - want) / want <= 0.01, `proporción ${(r.w / r.mh).toFixed(4)} vs ${want} ${label(s)}`);
      minX = Math.min(minX, r.x); maxX = Math.max(maxX, r.x + r.w); bottom = Math.max(bottom, r.y + r.h);
    });
    assert.ok(Math.abs(minX - (s.W - maxX)) <= 1, `centrado (izq ${minX.toFixed(2)} · der ${(s.W - maxX).toFixed(2)}) ${label(s)}`);
    assert.ok(res.height >= bottom - 1 && res.height <= bottom + 1, `alto de la composición ${res.height} ≈ ${bottom} ${label(s)}`);

    // sin solapes y separación mínima entre vecinas = la separación pedida (nunca más apretadas)
    let nearest = Infinity;
    for (let i = 0; i < res.rects.length; i += 1) for (let j = i + 1; j < res.rects.length; j += 1) {
      const a = res.rects[i]; const b = res.rects[j];
      const dx = spanOf(a.x, a.x + a.w, b.x, b.x + b.w);
      const dy = spanOf(a.y, a.y + a.h, b.y, b.y + b.h);
      assert.ok(!(dx > 0.5 && dy > 0.5), `solape ${a.id} × ${b.id} ${label(s)}`);
      if (dx > 0 && dy <= 0) nearest = Math.min(nearest, -dy);
      if (dy > 0 && dx <= 0) nearest = Math.min(nearest, -dx);
    }
    if (Number.isFinite(nearest)) assert.ok(nearest >= res.gap - 1, `separación mínima ${nearest.toFixed(2)} ≥ ${res.gap} ${label(s)}`);

    // tamaños mínimo y máximo
    const wMax = Math.max(...res.rects.map((r) => r.w));
    const minAbs = s.phone ? 120 : 140;
    for (const r of res.rects) assert.ok(r.w >= minAbs, `ancho mínimo ${r.w} ≥ ${minAbs} ${label(s)}`);
    if (s.n === 1) {
      const r = res.rects[0];
      const f = s.density === 'wide' ? 1.15 : 1;
      if (!s.phone) assert.ok(r.w <= maxWidthFor(s.ratios[0]) * f + 1 && r.w <= 760 * f + 1, `ancho máximo de una foto ${r.w} ${label(s)}`);
      assert.ok(r.mh <= (s.phone ? 0.92 : 0.94) * Math.max(FEW.minHeight, s.H) + 1 || r.w <= 140, `una foto no supera la altura disponible ${r.mh} ${label(s)}`);
    }
    if (!s.phone && !res.relaxed) assert.ok(res.height <= Math.max(FEW.minHeight, s.H) + 1, `escritorio: la composición cabe en la altura disponible (${res.height} ≤ ${s.H}) ${label(s)}`);
    assert.ok(wMax <= s.W + 0.01);
    checked += 1;
  }
  assert.ok(checked >= 4000, `se comprobaron ${checked} escenarios`);
});

test('determinismo: mismos datos → mismos rectángulos', () => {
  for (const s of scenarios().filter((_, i) => i % 37 === 0)) {
    assert.deepEqual(run(s), run(s), label(s));
  }
});

test('no se amplía una foto por encima de su resolución natural (salvo el tamaño mínimo)', () => {
  for (const s of scenarios().filter((x) => x.n <= 4 && x.metaH === 0 && x.W >= 358)) {
    const nat = 420;
    const res = run(s, { natW: nat, natH: Math.round(nat / 1.5) });
    const minW = s.phone ? FEW.minW.phone : (s.n <= 2 ? FEW.minW.few : FEW.minW.many);
    for (const r of res.rects) assert.ok(r.w <= Math.max(nat, minW) + 0.5, `ancho ${r.w} ≤ ${Math.max(nat, minW)} (resolución ${nat}) ${label(s)}`);
  }
  // sin resolución conocida la foto llega a su tope de diseño; con una resolución alta no cambia nada
  const s = { W: 1392, H: 715, n: 1, ratios: [1.5], density: 'compact', phone: false, metaH: 0, gap: 12 };
  assert.deepEqual(run(s), run(s, { natW: 4000, natH: 2667 }));
});

/* ── Activación (umbral) ──────────────────────────────────────────────────────────────────── */
test('activación: pocas fotos se componen; las colecciones grandes devuelven null (Masonry intacto)', () => {
  for (let n = 1; n <= 8; n += 1) assert.ok(fewApplies(n, { cols: 7 }), `escritorio n=${n}`);
  assert.equal(fewApplies(9, { cols: 7 }), false, '9 fotos con 7 columnas: el Masonry llena el ancho');
  assert.equal(fewApplies(12, { cols: 13 }), true, '12 fotos con 13 columnas: el Masonry dejaría una columna vacía a la derecha');
  assert.equal(fewApplies(13, { cols: 13 }), false);
  assert.equal(fewApplies(16, { cols: 40 }), true);
  assert.equal(fewApplies(17, { cols: 40 }), false, 'más de 16 nunca se compone');
  assert.equal(fewApplies(0, { cols: 7 }), false);
  for (let n = 1; n <= 4; n += 1) assert.ok(fewApplies(n, { cols: 2, phone: true }), `móvil n=${n}`);
  for (let n = 5; n <= 12; n += 1) assert.equal(fewApplies(n, { cols: 2, phone: true }), false, `móvil n=${n}: Masonry de 2 columnas`);

  const big = entriesOf(Array.from({ length: 64 }, (_, i) => MIX[i % MIX.length]));
  for (const W of [304, 736, 1392, 2512]) assert.equal(composeFew(big, { width: W, height: 800, cols: 7 }), null, `64 fotos, W=${W}`);
  assert.equal(composeFew(entriesOf(MIX.slice(0, 9)), { width: 1392, height: 800, cols: 7 }), null);
  assert.ok(composeFew(entriesOf(MIX.slice(0, 9)), { width: 2512, height: 1200, cols: 13 }));
  assert.equal(composeFew(entriesOf(MIX.slice(0, 5)), { width: 358, height: 700, cols: 2, phone: true }), null);
  assert.equal(composeFew([], { width: 800 }), null);
  assert.equal(composeFew(entriesOf([1]), { width: 0 }), null);
});

/* ── Reglas por cantidad ──────────────────────────────────────────────────────────────────── */
const desk = (ratios, W = 1392, H = 715, extra = {}) => composeFew(entriesOf(ratios), { width: W, height: H, gap: W >= 1872 ? 14 : 12, cols: 7, ...extra });

test('una foto: centrada, proporción original, 320–460 px (vertical) y 520–760 px (horizontal), limitada por la altura', () => {
  const v = desk([0.75]); const hz = desk([1.5]); const wide = desk([2.4]);
  assert.ok(v.rects[0].w >= 320 && v.rects[0].w <= 460, `vertical ${v.rects[0].w}`);
  assert.ok(hz.rects[0].w >= 520 && hz.rects[0].w <= 760, `horizontal ${hz.rects[0].w}`);
  assert.ok(wide.rects[0].w <= 760);
  for (const r of [v, hz, wide]) assert.ok(Math.abs(r.left - r.right) <= 1);
  const short = desk([0.75], 1392, 500);
  assert.ok(short.rects[0].mh <= 0.94 * 500 + 1 && short.rects[0].w < v.rects[0].w, 'con poca altura la foto se reduce para caber');
  const wideSize = desk([1.5], 1392, 715, { density: 'wide' });
  assert.ok(wideSize.rects[0].w > hz.rects[0].w, '«Amplia» da un tamaño algo mayor');
});

test('dos fotos: alturas iguales, separación 12–16 px, ambas con protagonismo y centradas', () => {
  for (const [ratios, W] of [[[0.75, 0.6667], 1392], [[1.5, 1.7778], 1392], [[0.75, 1.5], 1872], [[1.5, 1.5], 2512]]) {
    const r = desk(ratios, W, 715);
    const [a, b] = r.rects;
    assert.ok(Math.abs(a.mh - b.mh) <= 1, 'alturas comparables');
    assert.ok(r.gap >= 12 && r.gap <= 16);
    assert.ok(Math.abs(b.x - (a.x + a.w) - r.gap) <= 0.5, `separación horizontal ${b.x - a.x - a.w}`);
    assert.ok(a.w >= 240 && b.w >= 240, `ninguna diminuta (${a.w}, ${b.w})`);
    assert.ok(Math.abs(r.left - r.right) <= 1);
  }
});

test('tres y cuatro fotos: composición editorial; cuatro en una fila en pantallas muy anchas y 2×2 cuando es más bonito', () => {
  const four = [1.5, 1.7778, 1.3333, 1.5];
  assert.deepEqual(desk(four, 2512, 1255).plan, [4], 'escritorio muy ancho: cuatro en una fila');
  assert.deepEqual(desk(four, 1392, 715).plan, [2, 2], '1440: 2×2 con fotos mayores');
  const three = desk([1.5, 0.75, 1], 1392, 715);
  assert.ok(three.rects.every((r) => r.w >= 170 && r.w <= 760));
  for (const W of [1232, 1392, 1872]) { const r = desk([1.5, 0.75, 1, 0.6667], W, 715); assert.ok(r.rects.every((x) => x.w <= 760 && x.mh <= 715)); }
});

test('cinco a ocho fotos: menos columnas que el Masonry, conjunto centrado y más grande', () => {
  const masonryCols = { 1232: 6, 1392: 7, 1872: 9, 2512: 12 };
  for (const [W, cols] of Object.entries(masonryCols)) for (let n = 5; n <= 8; n += 1) {
    const r = composeFew(entriesOf(MIX.slice(0, n)), { width: Number(W), height: Number(W) > 1500 ? 1000 : 715, gap: 12, cols });
    assert.equal(r.family, 'cols');
    assert.ok(r.plan < cols && r.plan >= 2, `n=${n} W=${W}: ${r.plan} columnas < ${cols}`);
    const colW = r.rects[0].w;
    assert.ok(colW > 190 * 1.2, `columnas más anchas que las del Masonry (${colW})`);
    assert.ok(Math.abs(r.left - r.right) <= 1);
  }
});

test('móvil: una foto a todo el ancho, dos que comparten fila solo si caben, sin tarjetas minúsculas', () => {
  const phone = (ratios, W = 358, H = 620) => composeFew(entriesOf(ratios), { width: W, height: H, gap: 8, phone: true, cols: 2 });
  const one = phone([1.5]);
  assert.ok(one.rects[0].w >= 358 - 4, `horizontal a todo el ancho (${one.rects[0].w})`);
  const tall = phone([0.75]);
  assert.ok(tall.rects[0].w >= 358 - 4 || tall.rects[0].mh >= 0.9 * 620 - 2);
  const pair = phone([0.75, 0.6667]);
  assert.equal(pair.rects[0].y, pair.rects[1].y, 'dos verticales comparten fila');
  const stacked = phone([1.5, 1.7778]);
  assert.ok(stacked.rects[1].y > stacked.rects[0].y, 'dos apaisadas se apilan (si no, quedarían de ~175 px)');
  for (const W of [304, 328, 358, 414]) for (const set of Object.values(SETS)) for (let n = 1; n <= 4; n += 1) {
    const r = phone(set(n), W, 640);
    for (const x of r.rects) assert.ok(x.w >= 120, `W=${W} n=${n}: ${x.w}`);
  }
});

test('entradas defectuosas: proporción inválida usa la de reserva y nunca revienta', () => {
  const r = composeFew([{ id: 'a', ratio: 0 }, { id: 'b', ratio: NaN }, { id: 'c' }], { width: 1000, height: 700, gap: 12 });
  assert.equal(r.rects.length, 3);
  for (const x of r.rects) assert.ok(Math.abs(x.w / x.mh - 0.75) / 0.75 < 0.01);
});

/* ── Resolución natural REAL de la imagen cargada (image-service.exactNaturalSize) ──────────────── */
const BASE = 'https://proyecto.supabase.co/storage/v1';
const fakeImg = ({ w, h, src, srcset = '', sizes = '', complete = true }) => ({
  complete, naturalWidth: w, naturalHeight: h, currentSrc: src, src,
  getAttribute: (k) => (k === 'srcset' ? srcset || null : k === 'sizes' ? sizes || null : null),
});

test('exactNaturalSize: con srcset por descriptores w deshace la corrección de densidad y distingue «techo» de «foto pequeña»', () => {
  const thumb = `${BASE}/object/public/recuerdos/recuerdos/v2-abc123-480.webp`;
  const display = `${BASE}/object/public/recuerdos/recuerdos/v2-abc123-1440.webp`;
  const set = `${thumb} 480w, ${display} 1440w`;
  // El navegador devuelve naturalWidth/Height divididos por (480 / 302): una miniatura que tocó su techo no dice nada de la foto.
  assert.equal(exactNaturalSize(fakeImg({ w: 302, h: 453, src: thumb, srcset: set, sizes: '302px' })), null);
  // Una foto de 300×400 (menor que el techo de 480): la miniatura mide lo que la foto, 188×250 corregidos por la densidad 1,6.
  const small = exactNaturalSize(fakeImg({ w: 188, h: 250, src: thumb, srcset: set, sizes: '300px' }));
  assert.ok(small && Math.abs(small.w - 300) <= 2 && Math.abs(small.h - 400) <= 2, JSON.stringify(small));
  // Sin srcset no hay corrección: el tamaño es el que dice la imagen, y un derivado en su techo (480 × 720) no es la foto.
  assert.equal(exactNaturalSize(fakeImg({ w: 480, h: 720, src: thumb })), null);
  assert.deepEqual(exactNaturalSize(fakeImg({ w: 300, h: 400, src: thumb })), { w: 300, h: 400 });
  // Transformación por escalones: el techo es el `width` de la URL.
  const t640 = `${BASE}/render/image/public/recuerdos/a.jpg?width=640&height=2560&quality=70&resize=contain`;
  assert.equal(exactNaturalSize(fakeImg({ w: 302, h: 400, src: t640, srcset: `${t640} 640w`, sizes: '302px' })), null);
  const narrow = exactNaturalSize(fakeImg({ w: 189, h: 252, src: t640, srcset: `${t640} 640w`, sizes: '302px' }));
  assert.ok(narrow && Math.abs(narrow.w - 400) <= 2, JSON.stringify(narrow));
  // El original siempre es exacto; sin carga completa o sin tamaño no se sabe nada.
  assert.deepEqual(exactNaturalSize(fakeImg({ w: 4000, h: 3000, src: `${BASE}/object/public/recuerdos/a.jpg` })), { w: 4000, h: 3000 });
  assert.equal(exactNaturalSize(fakeImg({ w: 300, h: 400, src: thumb, complete: false })), null);
  assert.equal(exactNaturalSize(fakeImg({ w: 0, h: 0, src: thumb })), null);
  assert.equal(exactNaturalSize(null), null);
});
