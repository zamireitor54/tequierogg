// Composición adaptable de POCOS resultados del mosaico (módulo PURO, sin DOM; se prueba con `node --test`).
//
// Cuando un filtro deja pocas fotos (un álbum con 1, un mes con 4, una búsqueda con 3…) el Masonry de siempre las deja del ancho
// normal de columna y pegadas a la izquierda. Este módulo calcula, para esos casos, una composición CENTRADA y más grande que se
// adapta a la cantidad, a las proporciones reales, al ancho y al alto disponibles y al tamaño elegido («Compacta» / «Amplia»).
// Es el MISMO motor para todos los filtros: `grid.js` lo usa como un modo de `createMasonry` (misma tubería de tarjetas).
//
// Reglas (docs/gallery-architecture.md, «Composición adaptable de pocos resultados»):
//  · Nunca deforma: alto = ancho / proporción real (±0,5 px), la foto va entera (`object-fit: contain` lo pone la tarjeta).
//  · Determinista y simétrico: mismos datos → mismos rectángulos, conjunto centrado (|Δ| ≤ 1 px), sin solapes ni desbordes.
//  · El orden recibido NO cambia (el DOM, el foco y la lectura siguen la lista).
//  · Se activa solo cuando el Masonry quedaría pobre (`fewApplies`); si no, `composeFew` devuelve null y el Masonry es EXACTAMENTE el de siempre.
//
// Dos familias de composición, elegidas por puntuación (nunca por filtro):
//  · FILAS JUSTIFICADAS (1–4 fotos): partes consecutivas de la lista en filas de igual ancho; en cada fila todas las fotos comparten altura.
//  · COLUMNAS (3–16 fotos): un Masonry con MENOS columnas (misma regla: la columna más baja primero), más grande y centrado.

/* ── Constantes ───────────────────────────────────────────────────────────────────────────── */
export const FEW = Object.freeze({
  /** Hasta cuántas fotos se compone siempre (escritorio y tabletas). */
  maxCount: 8,
  /** En móviles (< 480 px de pantalla) el Masonry de 2 columnas ya sirve a partir de 5 fotos. */
  phoneMaxCount: 4,
  /** Altura disponible mínima que se considera (ventanas muy bajas, p. ej. un móvil apaisado). */
  minHeight: 480,
  /** Si con la altura disponible las fotos quedarían demasiado pequeñas se admite una composición algo más alta (se hace scroll). */
  relax: Object.freeze([1, 1.5, 2.2]),
  /** Techo absoluto: con más fotos nunca se compone (colecciones grandes = Masonry intacto). */
  hardMax: 16,
  /** Separación permitida entre fotos (px): [móvil, escritorio]. */
  gap: Object.freeze({ phone: Object.freeze([6, 10]), desktop: Object.freeze([10, 16]) }),
  /** Ancho mínimo de una foto (px). */
  minW: Object.freeze({ phone: 128, few: 220, many: 170 }),
  /** Factor de tamaño por «Compacta» / «Amplia». */
  size: Object.freeze({ compact: 1, wide: 1.15 }),
  /** Ancho máximo de una sola foto por proporción (escritorio, «Compacta»): vertical ≈ 320–460 · horizontal ≈ 520–760. */
  anchors: Object.freeze([[0.4, 300], [0.5625, 350], [0.75, 430], [1, 520], [1.3333, 620], [1.7778, 730], [2.4, 760], [5, 760]]),
  /** Reducción del ancho máximo con 2, 3 y 4 fotos (nunca imágenes gigantes). */
  countFactor: Object.freeze({ 1: 1, 2: 0.9, 3: 0.8, 4: 0.72 }),
  /** Ancho máximo de columna (px, «Compacta») con 5–8 fotos y con más. */
  colCap: Object.freeze({ few: 322, many: 286 }),
});

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round2 = (n) => Math.round(n * 100) / 100;
const floor2 = (n) => Math.floor(n * 100 + 1e-6) / 100;

/** ¿Hay que componer estas `n` fotos (en vez de dejar el Masonry)? `cols` = columnas que tendría el Masonry (si se conocen). */
export function fewApplies(n, { cols = 0, phone = false } = {}) {
  if (!(n >= 1) || n > FEW.hardMax) return false;
  if (phone) return n <= FEW.phoneMaxCount;
  if (n <= FEW.maxCount) return true;
  return cols > 0 && n < cols;               // el Masonry dejaría columnas vacías (fotos pegadas a la izquierda)
}

/** Ancho máximo de una foto sola según su proporción (interpolación lineal entre los anclajes). */
export function maxWidthFor(ratio) {
  const a = FEW.anchors;
  if (ratio <= a[0][0]) return a[0][1];
  for (let i = 1; i < a.length; i += 1) {
    if (ratio <= a[i][0]) { const [r0, w0] = a[i - 1]; const [r1, w1] = a[i]; return w0 + ((ratio - r0) / (r1 - r0)) * (w1 - w0); }
  }
  return a[a.length - 1][1];
}

/* ── Límites según cantidad, ancho y alto ─────────────────────────────────────────────────── */
function limitsFor(n, { W, H, phone, density }) {
  const s = FEW.size[density] || 1;
  if (phone) {
    return {
      capW: () => W,                                           // en móvil una foto puede ocupar todo el ancho del mosaico
      capH: n === 1 ? H * 0.92 : Math.max(H * 0.8, W * 1.4),
      colCap: W,
      hLimit: n === 1 ? H * 0.95 : Math.max(H * 1.8, W * 3.2),   // en móvil se hace scroll: solo se evita una pila interminable
      minW: Math.min(FEW.minW.phone, W * 0.4),
      sat: () => 0.22 * W * W,                                  // una foto «cómoda» en móvil: ≈ 0,22·W² (dos verticales caben en una fila; una pareja apaisada se apila)
    };
  }
  const grow = n >= 2 ? clamp(Math.sqrt(W / 1400), 0.85, 1.3) : 1;      // más ancho de pantalla → fotos algo mayores (salvo con una sola)
  const cf = FEW.countFactor[n] ?? 0.62;
  const capH = Math.min(H * 0.94, 800 * s);
  const capW = (r) => maxWidthFor(r) * s * cf * grow;
  const colCap = (n <= FEW.maxCount ? FEW.colCap.few : FEW.colCap.many) * s * grow;
  return {
    capW, capH, colCap,
    hLimit: H * (n === 1 ? 0.98 : 1),
    minW: Math.min(n <= 2 ? FEW.minW.few : FEW.minW.many, W * 0.42),
    sat: (r) => { const w = capW(r); return 0.8 * w * Math.min(w / r, capH); },
  };
}

/** Todas las formas de repartir `n` fotos consecutivas en filas (grupos de ≤ maxGroup, ≤ maxRows filas). Orden estable: grupos grandes primero. */
function compositions(n, maxGroup, maxRows) {
  const out = [];
  const rec = (left, cur) => {
    if (!left) { out.push(cur.slice()); return; }
    if (cur.length >= maxRows) return;
    for (let c = Math.min(maxGroup, left); c >= 1; c -= 1) { cur.push(c); rec(left - c, cur); cur.pop(); }
  };
  rec(n, []);
  return out;
}

/* ── Familia 1: filas justificadas ────────────────────────────────────────────────────────── */
function buildRows(list, groups, ctx) {
  const { W, gap, metaH, lim } = ctx;
  // Ancho común R de todas las filas: el mayor que cumple los límites (ancho de la pantalla, tope por foto, alto de foto, alto total).
  let R = W - 2;
  let sumInv = 0;
  let sumGapOverS = 0;
  const rows = [];
  let at = 0;
  for (const c of groups) {
    const members = list.slice(at, at + c);
    at += c;
    const S = members.reduce((a, e) => a + e.ratio, 0);
    rows.push({ members, S, c });
    sumInv += 1 / S;
    sumGapOverS += (gap * (c - 1)) / S;
    for (const e of members) R = Math.min(R, gap * (c - 1) + (S * e.capW) / e.ratio);        // tope de ancho por foto (proporción y resolución natural)
    R = Math.min(R, gap * (c - 1) + S * lim.capH);                                           // tope de alto de foto
  }
  const rowsTotal = rows.length;
  R = Math.min(R, (lim.hLimit - metaH * rowsTotal - gap * (rowsTotal - 1) + sumGapOverS) / sumInv);   // alto total de la composición
  R = Math.max(R, 40);

  const rects = new Array(list.length);
  let y = 0;
  let idx = 0;
  const heights = [];
  let maxRowW = 0;
  for (const row of rows) {
    const h = (R - gap * (row.c - 1)) / row.S;
    const mh = Math.max(1, Math.floor(h + 1e-6));            // por defecto: la foto nunca supera el tope que fijó el ancho común
    heights.push(mh);
    let x = 0;
    for (const e of row.members) {
      const w = floor2(e.ratio * mh);
      rects[idx] = { id: e.id, x, y, w, mh };
      idx += 1;
      x = round2(x + w + gap);
    }
    maxRowW = Math.max(maxRowW, x - gap);
    y += mh + metaH + gap;
  }
  return { rects, bboxW: maxRowW, height: y - gap, rowHeights: heights, family: 'rows', plan: groups.slice() };
}

/* ── Familia 2: columnas (Masonry con menos columnas) ─────────────────────────────────────── */
function assignColumns(list, k, cw, gap, metaH) {
  const heights = new Array(k).fill(0);
  const colOf = [];
  for (const e of list) {
    let c = 0;
    for (let j = 1; j < k; j += 1) if (heights[j] < heights[c] - 0.5) c = j;     // misma regla que el Masonry: la columna más baja; en empate, la de la izquierda
    colOf.push(c);
    heights[c] += Math.round(Math.min(cw, e.capNat) / e.ratio) + metaH + gap;
  }
  return { colOf, tallest: Math.max(...heights) - gap };
}

function buildColumns(list, k, ctx) {
  const { W, gap, metaH, lim } = ctx;
  // Ancho de columna: el mayor que cumple el ancho disponible, el tope de columna, el alto de cada foto y el alto total.
  let cw = Math.min((W - gap * (k - 1)) / k, lim.colCap);
  list.forEach((e) => { cw = Math.min(cw, lim.capH * e.ratio); });
  const floor = Math.min(lim.minW, cw);                              // el alto total es un límite blando: nunca se encoge una columna por debajo del mínimo
  let asg = assignColumns(list, k, cw, gap, metaH);
  for (let i = 0; i < 8 && asg.tallest > lim.hLimit + 0.5 && cw > floor; i += 1) {
    cw = Math.max(floor, cw * (lim.hLimit / asg.tallest) * 0.997);
    asg = assignColumns(list, k, cw, gap, metaH);
  }
  cw = floor2(cw);
  const { colOf } = asg;
  const heights = new Array(k).fill(0);
  const rects = list.map((e, i) => {
    const c = colOf[i];
    const w = floor2(Math.min(cw, e.capNat));                     // una foto de poca resolución no se amplía: queda más estrecha dentro de su columna
    const mh = Math.max(1, Math.round(w / e.ratio));
    const x = round2(c * (cw + gap) + (cw - w) / 2);
    const rect = { id: e.id, x, y: heights[c], w, mh };
    heights[c] += mh + metaH + gap;
    return rect;
  });
  return { rects, bboxW: k * cw + gap * (k - 1), height: Math.max(...heights) - gap, colHeights: heights.map((v) => v - gap), family: 'cols', plan: k };
}

/* ── Puntuación ───────────────────────────────────────────────────────────────────────────── */
function score(built, list, ctx) {
  const { lim } = ctx;
  let u = 0;
  let small = 0;
  built.rects.forEach((r, i) => {
    const e = list[i];
    u += Math.min(r.w * r.mh, lim.sat(e.ratio));
    if (r.w < Math.min(lim.minW, e.capNat) - 0.5) small += 1;
  });
  let pen = 1;
  if (built.family === 'rows') {
    const hs = built.rowHeights;
    const disp = Math.max(...hs) / Math.min(...hs);
    if (disp > 2) pen *= (2 / disp) ** 0.6;                            // una foto protagonista (fila de una) puede ser más alta; no el doble de lo razonable
    pen *= 1 + 0.03 * (4 - hs.length);                                 // a igual tamaño, menos filas (conjunto más compacto)
  } else {
    const hs = built.colHeights;
    const imb = (Math.max(...hs) - Math.min(...hs)) / Math.max(...hs);
    pen *= 1 - 0.25 * Math.min(imb, 0.6);
    pen *= 1 - 0.4 * Math.min(1, Math.max(...hs) / lim.hLimit);          // a igual tamaño, un conjunto más bajo (más columnas, menos scroll)
  }
  pen *= 0.35 ** small;
  return { value: u * pen, small };
}

/* ── API ──────────────────────────────────────────────────────────────────────────────────── */
/**
 * @param {{id:string|number, ratio:number, natW?:number, natH?:number}[]} entries  fotos en el orden recibido (ratio = ancho/alto real o la de reserva)
 * @param {{ width:number, height?:number, gap?:number, density?:'compact'|'wide', phone?:boolean, metaH?:number, cols?:number, force?:boolean }} opts
 *   width/height: ancho del mosaico y alto disponible para él (ventana − cabecera − controles) · gap: separación del CSS (se acota a 6–10 px en móvil y 10–16 en
 *   escritorio) · density: tamaño elegido · phone: pantalla < 480 px · metaH: alto extra bajo cada foto (vista detallada) · cols: columnas del Masonry
 *   (para decidir si el Masonry quedaría pobre) · force: componer aunque `fewApplies` diga que no (pruebas).
 * @returns {null | { rects: {id,x,y,w,h,mh}[], width:number, height:number, left:number, right:number, family:'rows'|'cols', plan:number|number[] }}
 *   `rects` van en el MISMO orden que `entries`, con x/y relativos al mosaico (`h = mh + metaH`). `null` = no aplica: el Masonry sigue igual.
 */
export function composeFew(entries, opts = {}) {
  const list0 = Array.isArray(entries) ? entries : [];
  const n = list0.length;
  const W = Number(opts.width);
  const phone = !!opts.phone;
  if (!n || !(W > 0)) return null;
  if (!opts.force && !fewApplies(n, { cols: opts.cols, phone })) return null;
  if (n > FEW.hardMax) return null;

  const H = Math.max(FEW.minHeight, Number(opts.height) || 720);
  const [g0, g1] = phone ? FEW.gap.phone : FEW.gap.desktop;
  const gap = clamp(Number.isFinite(opts.gap) ? opts.gap : g0, g0, g1);
  const metaH = Math.max(0, Number(opts.metaH) || 0);
  const density = opts.density === 'wide' ? 'wide' : 'compact';

  // Si la altura disponible es tan corta que las fotos quedarían por debajo del tamaño mínimo, se admite más alto (se hace scroll) en vez de miniaturas.
  let chosen = null;
  for (const hScale of FEW.relax) {
    const lim = limitsFor(n, { W, H, phone, density });
    lim.hLimit *= hScale;
    const ctx = { W, H, gap, metaH, lim, phone };
    const list = list0.map((e) => {
      const ratio = clamp(Number(e?.ratio) > 0 ? Number(e.ratio) : 0.75, 0.2, 5);
      const nat = Number(e?.natW) > 0 ? Number(e.natW) : 0;
      // No se amplía una foto por encima de su resolución natural conocida (1 px de imagen = 1 px CSS), pero nunca por debajo del tamaño mínimo.
      const capNat = nat ? Math.max(nat, lim.minW) : Infinity;
      const capW = Math.min(lim.capW(ratio), W, capNat);
      return { id: e.id, ratio, capW, capNat };
    });

    const built = [];
    if (n <= 4) {
      const maxGroup = phone ? Math.min(3, n) : n;
      for (const groups of compositions(n, maxGroup, phone ? 4 : 3)) built.push(buildRows(list, groups, ctx));
    }
    if (n >= 3) {
      const kMax = Math.max(2, Math.min(n, opts.cols > 1 ? opts.cols : n, Math.floor((W + gap) / (Math.min(lim.minW, 150) + gap))));
      for (let k = 2; k <= kMax; k += 1) built.push(buildColumns(list, k, ctx));
    }
    if (!built.length) built.push(buildRows(list, [n], ctx));   // n = 2 cabe en una fila; n = 1 también

    let best = null;
    let bestScore = -Infinity;
    let bestSmall = 0;
    for (const b of built) {
      const sc = score(b, list, ctx);
      if (sc.value > bestScore * 1.015) { best = b; bestScore = sc.value; bestSmall = sc.small; }   // empate (≤ 1,5 %): se queda el primero (menos filas / menos columnas)
    }
    if (!chosen || bestSmall === 0 || bestScore > chosen.score) chosen = { best, score: bestScore, hScale };
    if (bestSmall === 0) break;
  }

  const best = chosen.best;
  // Conjunto centrado: se reparte por igual el espacio sobrante a ambos lados.
  const left = round2((W - best.bboxW) / 2);
  const rects = best.rects.map((r) => ({ id: r.id, x: round2(r.x + left), y: r.y, w: r.w, h: r.mh + metaH, mh: r.mh }));
  return { rects, width: W, height: Math.max(0, Math.ceil(best.height)), left, right: round2(W - left - best.bboxW), family: best.family, plan: best.plan, gap, relaxed: chosen.hScale > 1 || best.height > H + 1 };
}
