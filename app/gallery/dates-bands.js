// Fechas (escritorio y móvil): rompecabezas de grupos mensuales en BANDAS justificadas. Módulo PURO (sin DOM; probado con `node --test`).
//
// Un año se reparte en bandas consecutivas de ancho completo. Cada banda es un rectángulo SIN huecos: columnas de 1 o 2 meses apilados
// (un mes pequeño cabe debajo de otro), todas con el MISMO alto. Para que las alturas coincidan NO se estira ni se recorta nada: el
// ancho de cada columna es continuo (no está atado a una rejilla) y la altura de un grupo es una función afín de su ancho (fotos con su
// proporción natural, filas justificadas), de modo que el reparto exacto del ancho de la banda determina la altura común:
//     altura_columna(w) = A·w + B      →   Σ (H − Bc)/Ac + huecos = ancho   →   H = (ancho_libre + Σ Bc/Ac) / Σ (1/Ac)
// (cada grupo se compone después con su ancho entero final, así que las fotos conservan la proporción; el único ajuste es de ≤ 1 px por
// redondeo). El fondo de un mes abraza sus fotos y su información; una tira (foto lateral con información) mide lo que su foto + 150 px.
//
// La estructura de cada banda (qué meses, cuántos apilados, qué composición de cada uno) se elige con costes SIN unidades:
//   fotos más pequeñas de ≈ 135 px o más grandes de ≈ 420 px de lado medio (× escala del ancho) · un mes normal que mezcla una foto enorme
//   con miniaturas · bloques demasiado anchos y bajos (≥ 3 fotos con proporción > 2,4:1: «cuatro fotos en una tira baja» → 2×2) ·
//   desviación del tamaño cómodo · mes destacado estrecho o sin protagonista (hero2/hero3/heroMix) · premio leve por apilar dos meses
//   pequeños · y el ancho que una banda deja vacío (solo ocurre al final de un año, donde ya no quedan meses que lo llenen; el alto de
//   esa última banda se limita a TAIL_H, como la última fila de una galería justificada).
// El orden cronológico se conserva: el DOM = el orden visual (columna a columna, de arriba abajo) = el tabulador.
//
// Estabilidad (sin saltos al revelar): la banda que empieza en el mes i se decide SOLO con los meses i … i+7 de su año; mientras no se
// conozcan todos, no se coloca (y lo ya colocado nunca cambia al llegar más). Misma entrada, misma salida; nada es aleatorio.

import { compose, variantsFor, clampRatio, packFlow, FEATURED_FROM } from './dates-compose.js';

const KMAX = 6;                         // meses por banda
const WINDOW = 8;                       // meses que mira la decisión de cada banda
const VMAX = 2;                         // composiciones que se prueban por mes y por ancho de referencia
const HERO_BONUS = 1.5;                 // premio del mes destacado compuesto como protagonista + medianas + pequeñas (las filas iguales pagan el 60 %)
const STACK_BONUS = 0.35;               // premio leve por apilar dos meses pequeños (≤ 3 recuerdos)
const BAND_COST = 0.3;                  // coste fijo por banda (neutral)
const EMPTY = 10;                       // coste de dejar vacío todo el ancho de una banda (proporcional a lo que queda vacío)
const FALLBACK = 30;                    // coste de colocar un mes SOLO (en su tamaño natural) porque ninguna banda lo admite: así un mes imposible no arrastra a los demás
const MID_EMPTY = 40;                   // ídem si la banda parcial NO es la última del año: un hueco a mitad de año es lo que más se nota (solo si ninguna banda llena el ancho)

/* Medidas de la banda según el dispositivo (× escala del perfil). En móvil (390 px) las bandas son más bajas y las fotos «cómodas» más pequeñas:
 *   HMIN/HMAX  alto mínimo y máximo de una banda; por encima, la banda queda parcial (con alto TAIL_H: el de la última banda de un año cuando no
 *              llena el ancho, como la última fila de una galería justificada: no se agranda para llenar)
 *   MIN_BLOCK  alto mínimo de un grupo apilado · FLOOR_PX/CEIL_PX/TARGET_PX  lado medio mínimo, «enorme» y cómodo de una foto
 *   INFO       ancho de la información de una tira (nombre, cantidad y «Explorar mes»)
 * Los valores móviles salen de medir 50 álbumes simulados × 3 anchos (360/390/430): con ellos ninguna foto queda con un hueco de más de 60 px debajo
 * (el empaquetado por columnas anterior dejaba hasta 380 px bajo un mes de dos horizontales junto a uno vertical). */
const TUNE_DESKTOP = { HMIN: 170, HMAX: 560, TAIL_H: 400, MIN_BLOCK: 110, FLOOR_PX: 135, CEIL_PX: 420, TARGET_PX: 210, INFO: 150 };
const TUNE_MOBILE = { HMIN: 110, HMAX: 800, TAIL_H: 520, MIN_BLOCK: 90, FLOOR_PX: 75, CEIL_PX: 300, TARGET_PX: 140, INFO: 110 };
const tuneOf = (P) => (P.mobile ? TUNE_MOBILE : TUNE_DESKTOP);
const TINY_W = 10;                      // peso del coste de fotos diminutas
const GIANT_W = 40;                     // peso del coste de fotos enormes
const SPREAD_AT = 2;                    // desigualdad de tamaño (foto mayor / menor) que un mes normal tolera sin coste
const SPREAD_W = 1;                     // peso del coste de esa desigualdad (los meses destacados SÍ buscan contraste)
const FLAT_W = 8;                       // peso del coste de un grupo bajo y ancho
const FLAT = 2.4;                       // proporción ancho/alto de las fotos de un grupo a partir de la cual es «demasiado bajo y ancho»

const unitOf = (P) => (P.W + P.gap) / P.cols - P.gap;
const sigP = (P) => `${P.mobile ? 'm' : 'd'}|${P.W}|${P.gap}|${P.pad}|${P.head}|${P.pg}|${P.scale.toFixed(3)}|${P.featuredK}`;
const sigM = (b) => `${b.n}:${b.ratios.join(',')}`;

/* ── Cachés (memoización de funciones puras; se vacían al crecer) ─────────────────────────────── */
const OPTS = new Map(); const BANDS = new Map();
const remember = (map, key, make) => { let v = map.get(key); if (v === undefined) { if (map.size > 20000) map.clear(); v = make(); map.set(key, v); } return v; };

/* ── Opciones de composición de un mes: altura afín en el ancho ───────────────────────────────── */
function rawOptions(b, P) {
  const rs = b.ratios.map(clampRatio); const m = rs.length;
  const pad2 = 2 * P.pad; const fixed = pad2 + P.head;
  const out = [];
  for (const variant of variantsFor(m)) {
    let inMin = 0;
    for (let w = 120; w <= 700; w += 20) if (compose(variant, rs, w, P.pg)) { inMin = w; break; }
    if (!inMin) continue;
    const wA = Math.max(inMin, 240); const wB = wA + 360;
    const cA = compose(variant, rs, wA, P.pg); const cB = compose(variant, rs, wB, P.pg); const cM = compose(variant, rs, wA + 180, P.pg);
    if (!cA || !cB || !cM) continue;
    const alpha = (cB.h - cA.h) / (wB - wA); const beta = cA.h - alpha * wA;
    if (Math.abs(cM.h - (alpha * (wA + 180) + beta)) > 0.6 || !(alpha > 0.05)) continue;     // solo composiciones afines en el ancho
    let smin = Infinity; let smax = 0;
    for (const r of cB.rects) { const s = Math.sqrt(r.w * r.h) / wB; if (s < smin) smin = s; if (s > smax) smax = s; }
    out.push({ kind: 'tiles', variant, A: alpha, B: fixed + beta - alpha * pad2, wmin: inMin + pad2, alpha, beta, fixed, smin, smax, aspectCheck: m >= 3, rs });
  }
  const INFO = tuneOf(P).INFO;
  if (b.n <= 1 && m === 1 && rs[0] >= 0.9) {                                   // tira: foto lateral con información (solo horizontales o cuadradas)
    const r = rs[0];
    out.push({ kind: 'strip', variant: 'solo', A: 1 / r, B: pad2 - (pad2 + INFO) / r, wmin: pad2 + INFO + 100 * r, fixed: pad2, r, rs, pref: 0.2 });
  }
  return out;
}

/** Coste intrínseco de una opción con ancho exterior `w` y alto `h` (todos sin unidades). */
function costOf(o, w, h, P, n) {
  const T = tuneOf(P);
  const floor = T.FLOOR_PX * P.scale; const ceil = T.CEIL_PX * P.scale; const target = T.TARGET_PX * P.scale;
  let smin; let smax;
  if (o.kind === 'strip') { smin = smax = (h - o.fixed) * Math.sqrt(o.r); } else { const inner = w - 2 * P.pad; smin = o.smin * inner; smax = o.smax * inner; }
  let c = o.pref || 0;
  if (smin < floor) c += TINY_W * (1 - smin / floor) ** 2;
  if (smax > ceil) c += GIANT_W * (smax / ceil - 1) ** 2;
  if (n < FEATURED_FROM && smax > SPREAD_AT * smin) c += SPREAD_W * Math.log(smax / (SPREAD_AT * smin)) ** 2;      // un mes normal no mezcla una foto enorme con miniaturas
  const mid = Math.sqrt(Math.max(1, smin * smax));
  c += 0.5 * Math.log(mid / target) ** 2;
  if (o.kind === 'tiles' && o.aspectCheck) { const asp = (w - 2 * P.pad) / Math.max(1, h - o.fixed); if (asp > FLAT) c += FLAT_W * ((asp - FLAT) / FLAT) ** 2; }
  if (n >= FEATURED_FROM) {
    if (w < 0.5 * P.W) c += 6 * ((0.5 * P.W - w) / (0.5 * P.W)) ** 2;
    c += o.variant.startsWith('hero') ? -HERO_BONUS : o.variant.startsWith('rows') ? HERO_BONUS * 0.6 : 0;      // mes destacado: protagonista + medianas + pequeñas, no filas iguales
  }
  return c;
}

/** Composiciones que se prueban de un mes: las VMAX mejores por coste en cada uno de varios anchos de referencia (sin repetir). */
function optionsOf(b, P) {
  return remember(OPTS, `${sigP(P)}|${sigM(b)}`, () => {
    const all = rawOptions(b, P);
    const refs = b.n >= FEATURED_FROM ? [0.4 * P.W, 0.7 * P.W, P.W] : [220 * P.scale, 400 * P.scale, P.W];
    const keep = new Set();
    for (const refW of refs) {
      const scored = all.map((o) => { const w = Math.max(o.wmin, refW); return { o, c: costOf(o, w, o.A * w + o.B, P, b.n) }; }).sort((x, y) => x.c - y.c);
      for (const x of scored.slice(0, VMAX)) keep.add(x.o);
    }
    return all.filter((o) => keep.has(o));
  });
}

/* ── Mejor banda de k meses que empieza en i, para k = 1…K ───────────────────────────────────── */
function evalBand(cols, P, blocks) {
  // cols: [{ idx0, opts: [opt…] }] ; Σ de huecos entre columnas
  const free = P.W - (cols.length - 1) * P.gap;
  let sInv = 0; let sBA = 0;
  const A = []; const B = []; const wmin = [];
  for (const c of cols) {
    let a = 0; let bb = (c.opts.length - 1) * P.gap; let wm = 0;
    for (const o of c.opts) { a += o.A; bb += o.B; if (o.wmin > wm) wm = o.wmin; }
    A.push(a); B.push(bb); wmin.push(wm); sInv += 1 / a; sBA += bb / a;
  }
  let H = (free + sBA) / sInv;
  const T = tuneOf(P);
  const hmin = T.HMIN * P.scale; const hmax = T.HMAX * P.scale;
  if (!(H >= hmin)) return null;
  let partial = false;
  if (H > hmax) { H = Math.min(hmax, T.TAIL_H * P.scale); partial = true; }
  let cost = BAND_COST; let used = 0;
  for (let q = 0; q < cols.length; q += 1) {
    const w = (H - B[q]) / A[q];
    if (!(w >= wmin[q] - 0.01) || w > P.W + 0.01) return null;      // tolerancia: una columna única mide exactamente P.W salvo ruido de coma flotante
    used += w;
    for (const o of cols[q].opts) {
      const hb = o.A * w + o.B;
      if (cols[q].opts.length > 1 && hb < T.MIN_BLOCK) return null;
      cost += costOf(o, w, hb, P, blocks[cols[q].idx0 + cols[q].opts.indexOf(o)].n);
    }
    if (cols[q].opts.length === 2 && cols[q].opts.every((o, j) => blocks[cols[q].idx0 + j].n <= 3)) cost -= STACK_BONUS;      // dos meses pequeños apilados: aprovecha el hueco inferior
  }
  const leftover = free - used;
  if (partial) { if (leftover < -0.01) return null; cost += EMPTY * (leftover / P.W); }
  return { cost, H, partial, left: partial ? leftover : 0, w: cols.map((_, q) => (H - B[q]) / A[q]) };
}

function bandTable(blocks, i, K, P) {
  const key = `${sigP(P)}|${blocks.slice(i, i + K).map(sigM).join('/')}`;
  return remember(BANDS, key, () => {
    const best = Array.from({ length: K + 1 }, () => ({ cost: Infinity }));
    const full = Array.from({ length: K + 1 }, () => ({ cost: Infinity }));      // la mejor que SÍ llena el ancho (la parcial solo vale al final de un año)
    const opts = []; for (let q = 0; q < K; q += 1) opts.push(optionsOf(blocks[i + q], P));
    const cols = [];
    const rec = (pos, minUsed) => {                       // minUsed: ancho mínimo (suma de anchos mínimos + huecos) de las columnas ya elegidas
      if (pos > 0) {
        const e = evalBand(cols, P, blocks);
        if (e && (e.cost < best[pos].cost || (!e.partial && e.cost < full[pos].cost))) {
          const cand = { ...e, cols: cols.map((c) => ({ idx0: c.idx0, opts: c.opts.slice() })) };
          if (e.cost < best[pos].cost) best[pos] = cand;
          if (!e.partial && e.cost < full[pos].cost) full[pos] = cand;
        }
      }
      if (pos >= K) return;
      // columna de 1 mes
      for (const o of opts[pos]) { const mu = minUsed + o.wmin + P.gap; if (mu - P.gap > P.W) continue; cols.push({ idx0: i + pos, opts: [o] }); rec(pos + 1, mu); cols.pop(); }
      // columna de 2 meses apilados (solo composiciones de fotos: una tira no se apila)
      if (pos + 2 <= K) {
        for (const o1 of opts[pos]) { if (o1.kind !== 'tiles') continue; for (const o2 of opts[pos + 1]) { if (o2.kind !== 'tiles') continue; const mu = minUsed + Math.max(o1.wmin, o2.wmin) + P.gap; if (mu - P.gap > P.W) continue; cols.push({ idx0: i + pos, opts: [o1, o2] }); rec(pos + 2, mu); cols.pop(); } }
      }
    };
    rec(0, 0);
    return { best, full };
  });
}

/* ── Colocación de la banda elegida ──────────────────────────────────────────────────────────── */
function placeBand(blocks, i, k, band, y, P, out, bandNo) {
  const unit = unitOf(P); const pad2 = 2 * P.pad; const INFO = tuneOf(P).INFO;
  const Hband = Math.round(band.H);
  let pos = 0;
  const lastCol = band.cols.length - 1;
  for (let q = 0; q < band.cols.length; q += 1) {
    const col = band.cols[q];
    const left = Math.round(pos);
    const right = (q === lastCol && !band.partial) ? Math.round(P.W) : Math.round(pos + band.w[q]);
    const w = right - left;
    pos += band.w[q] + P.gap;
    let top = 0;
    col.opts.forEach((o, j) => {
      const last = j === col.opts.length - 1;
      const hb = last ? Hband - top : Math.round(o.A * w + o.B);
      const b = blocks[col.idx0 + j];
      let rects; let head;
      if (o.kind === 'strip') {
        const ph = hb - o.fixed; const pw = Math.min(Math.round(ph * o.r), w - pad2 - INFO);
        rects = [{ i: 0, x: 0, y: 0, w: pw, h: ph }]; head = 0;
      } else {
        const inner = w - pad2;
        const comp = compose(o.variant, o.rs, inner, P.pg);
        const f = comp ? (hb - o.fixed) / comp.h : 1;
        rects = comp ? comp.rects.map((r) => ({ i: r.i, x: Math.round(r.x), y: Math.round(r.y * f), w: Math.round(r.w), h: Math.round(r.h * f) })) : [{ i: 0, x: 0, y: 0, w: inner, h: Math.max(40, hb - o.fixed) }];
        head = P.head;
      }
      out.push({
        type: 'month', key: b.key, kind: o.kind, variant: o.variant, span: Math.max(1, Math.round((w + P.gap) / (unit + P.gap))),
        x: left, y: Math.round(y + top), w, h: hb, inner: w - pad2, head, rects, band: bandNo,
      });
      top += hb + P.gap;
    });
  }
  return Hband;
}

/** Un mes que ninguna banda admite (proporciones extremas): a TODO el ancho con la composición más baja que cabe, nunca en una columna estrecha con un hueco al lado. null si ni así cabe. */
function wholeWidth(b, P, y, bandNo) {
  const rs = b.ratios.map(clampRatio); const inner = P.W - 2 * P.pad;
  let best = null;
  for (const variant of variantsFor(rs.length)) {
    const comp = compose(variant, rs, inner, P.pg);
    if (comp && (!best || comp.h < best.comp.h)) best = { variant, comp };
  }
  if (!best || best.comp.h > 1.6 * P.W) return null;
  const { variant, comp } = best;
  return {
    type: 'month', key: b.key, kind: 'tiles', variant, span: P.cols, x: 0, y: Math.round(y), w: Math.round(P.W), h: Math.round(2 * P.pad + P.head + comp.h), inner,
    head: P.head, rects: comp.rects.map((r) => ({ i: r.i, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) })), band: bandNo,
  };
}

/**
 * @param {({ type:'year', label:string }|{ type:'month', key:string, n:number, ratios:number[] })[]} blocks  en orden cronológico
 * @param {boolean} final  true si ya no vendrán más bloques (se colocan hasta los últimos meses)
 * @returns {{ height:number, placed:object[], committed:number }}  `committed` = nº de bloques iniciales cuya posición ya es definitiva
 */
export function packBands(blocks, P, final = true) {
  const placed = []; let y = 0; let i = 0; let bandNo = 0;
  while (i < blocks.length) {
    const b = blocks[i];
    if (b.type === 'year') { placed.push({ type: 'year', label: b.label, x: 0, y: Math.round(y), w: Math.round(P.W), h: P.yearH }); y += P.yearH + 10; i += 1; continue; }
    let j = i; while (j < blocks.length && blocks[j].type === 'month' && j - i < WINDOW) j += 1;
    const complete = j < blocks.length || final;     // con la ventana llena también hace falta saber qué hay después (¿termina el año?)
    if (!complete) break;
    const w = j - i;
    // mejor reparto del tramo en bandas (coste mínimo del sufijo); solo se coloca la primera banda
    const tables = [];
    for (let t = 0; t < w; t += 1) { let K = 1; while (K < KMAX && i + t + K < blocks.length && blocks[i + t + K].type === 'month') K += 1; tables.push(bandTable(blocks, i + t, K, P)); }
    const suf = new Float64Array(w + 1).fill(Infinity); suf[w] = 0; const pick = new Int16Array(w + 1); const chosen = new Array(w).fill(null);
    for (let t = w - 1; t >= 0; t -= 1) {
      const T = tables[t];
      suf[t] = FALLBACK + suf[t + 1];                                  // pick 0 = el mes solo, sin banda
      pick[t] = 0;
      for (let k = 1; k <= Math.min(w - t, T.best.length - 1); k += 1) {
        const atEnd = i + t + k >= blocks.length || blocks[i + t + k].type !== 'month';       // la banda cierra el año: ahí sí puede quedar ancho vacío
        for (const cand of [T.full[k], T.best[k]]) {
          if (!Number.isFinite(cand.cost)) continue;
          const c = cand.cost + (cand.partial && !atEnd ? MID_EMPTY * (cand.left / P.W) : 0) + suf[t + k];
          if (c < suf[t]) { suf[t] = c; pick[t] = k; chosen[t] = cand; }
        }
      }
    }
    const k = pick[0];
    const band = k ? chosen[0] : null;
    if (!k || !band || !Number.isFinite(band.cost)) {              // sin banda posible (proporciones extremas): el mes solo, en su tamaño natural
      const solo = wholeWidth(b, P, y, bandNo) || { ...packFlow([b], P).placed[0], x: 0, y: Math.round(y), band: bandNo };
      placed.push(solo); y += solo.h + P.gap; i += 1; bandNo += 1; continue;
    }
    const h = placeBand(blocks, i, k, band, y, P, placed, bandNo);
    y += h + P.gap; i += k; bandNo += 1;
  }
  return { height: Math.max(0, Math.round(y - (placed.length ? P.gap : 0))), placed, committed: placed.length };
}

/** Motor de Fechas: bandas justificadas en escritorio y en móvil (el empaquetado por columnas anterior dejaba huecos bajo los meses cortos). */
export function layoutFlow(blocks, P, { final = true } = {}) {
  return packBands(blocks, P, final);
}
