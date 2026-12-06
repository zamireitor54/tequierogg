// Fechas: «álbum cronológico de nuestra historia». Motor de composición PURO (sin DOM; probado con `node --test`).
//
// Cada mes es un grupo con su propia superficie. Los grupos se reparten TODO el ancho con distinto nº de columnas y alturas, sin filas
// rígidas: un empaquetador «por el hueco más bajo» (como el masonry, pero de grupos) coloca cada mes, EN ORDEN CRONOLÓGICO, donde menos
// hueco deja. Dentro de cada grupo, las fotos se componen en «filas justificadas» con su PROPORCIÓN REAL (la altura de cada fila se
// calcula para que las fotos llenen el ancho exacto: nada se estira ni se recorta, no hay huecos dentro del grupo). Todo se calcula con
// aritmética (alturas conocidas), sin medir el DOM, así que una sola pasada deja el diseño completo y estable.
//
// Datos de entrada: proporciones (ancho/alto) y cantidades. Salida: rectángulos en píxeles. Nada es aleatorio: misma entrada, misma salida.

export const RATIO_MIN = 0.4;
export const RATIO_MAX = 2.6;
export const FEATURED_FROM = 9;                      // desde 9 recuerdos el mes es «destacado»: selección representativa + «+N»
export const NO_YEAR = 0;
const FALLBACK_RATIO = 4 / 3;

export const clampRatio = (r) => Math.min(RATIO_MAX, Math.max(RATIO_MIN, Number(r) > 0 ? Number(r) : FALLBACK_RATIO));

/* ── Medidas según el ancho útil ───────────────────────────────────────────────────────────── */
/** Perfil de medidas (px). Móvil < 640: rejilla de 8 unidades (38 % + 62 % = 3 + 5). Escritorio: unidades de ≈ 104 px. */
export function profileFor(width) {
  const W = Math.max(240, Math.floor(Number(width) || 0));
  if (W < 640) {
    const gap = W < 340 ? 6 : 7;
    return { mobile: true, tiny: W < 340, W, cols: 8, gap, pad: W < 340 ? 8 : 9, pg: 5, head: 44, yearH: 44, featuredK: 5, minUseful: 3, scale: 1 };
  }
  const gap = W >= 1800 ? 12 : 10;
  const unit = 104;
  const featuredK = W < 1000 ? 6 : W < 1700 ? 8 : 10;           // previews de un mes destacado según el ancho disponible
  const cols = Math.max(6, Math.min(48, Math.round((W + gap) / (unit + gap))));
  return { mobile: false, tiny: false, W, cols, gap, pad: 12, pg: 6, head: 40, yearH: 64, featuredK, minUseful: 2, scale: Math.min(1.35, Math.max(0.9, W / 1400)) };
}
const unitOf = (P) => (P.W + P.gap) / P.cols - P.gap;
export const widthOfSpan = (P, span) => span * unitOf(P) + (span - 1) * P.gap;
const spanForPx = (P, px) => Math.max(1, Math.min(P.cols, Math.round((px * P.scale + P.gap) / (unitOf(P) + P.gap))));

/* ── Estructura: años y meses ──────────────────────────────────────────────────────────────── */
/** Identidad estable del fondo de un mes: 0 lavanda · 1 rosa · 2 blanco con borde (depende SOLO de su clave 'YYYY-MM'). */
export function colorOf(key) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(key || ''));
  return m ? (Number(m[1]) * 12 + Number(m[2])) % 3 : 0;
}

/**
 * Agrupa meses (ya ordenados, con `year`) en años consecutivos; sin años vacíos. `undated` (grupo de recuerdos sin fecha) va al final
 * como su propia sección «Sin fecha». @returns {{ year:number, label:string, months:object[], undated?:boolean }[]}
 */
export function groupYears(months, undated = null) {
  const out = [];
  for (const g of Array.isArray(months) ? months : []) {
    if (!g || !g.count) continue;
    const last = out[out.length - 1];
    if (last && last.year === g.year) last.months.push(g);
    else out.push({ year: g.year, label: String(g.year), months: [g] });
  }
  if (undated && undated.count) out.push({ year: NO_YEAR, label: 'Sin fecha', months: [undated], undated: true });
  return out;
}

/** Años reales con recuerdos (de las fechas válidas), del más reciente al más antiguo. */
export function yearsOfItems(items) {
  const set = new Set();
  for (const it of Array.isArray(items) ? items : []) { const m = /^(\d{4})-\d{2}-\d{2}/.exec(String(it?.date || '')); if (m) set.add(Number(m[1])); }
  return [...set].sort((a, b) => b - a);
}

/** Cuántas fotos individuales se enseñan: todas (hasta 8) o la selección representativa de un mes destacado. */
export const shownCount = (n, P) => (n >= FEATURED_FROM ? Math.min(n, P.featuredK) : Math.min(n, 8));

/** Selección representativa DETERMINISTA: repartida a lo largo del mes (primera y última incluidas), sin azar. */
export function pickReps(items, k) {
  const n = items.length;
  if (k >= n) return items.map((_, i) => i);
  if (k <= 1) return [0];
  const out = [];
  for (let i = 0; i < k; i += 1) out.push(Math.round((i * (n - 1)) / (k - 1)));
  return out;
}

/* ── Composición de las fotos de un grupo (filas justificadas, proporción real) ─────────────── */
function partition(rs, rows) {
  const n = rs.length;
  const R = Math.max(1, Math.min(rows, n));
  const out = []; let i = 0;
  for (let r = 0; r < R; r += 1) {
    const left = R - r;
    if (left === 1) { out.push([i, n]); break; }
    const maxJ = n - (left - 1);
    let rest = 0; for (let q = i; q < n; q += 1) rest += rs[q];
    const target = rest / left;
    let j = i + 1; let sum = rs[i];
    while (j < maxJ && Math.abs(sum + rs[j] - target) < Math.abs(sum - target)) { sum += rs[j]; j += 1; }
    out.push([i, j]); i = j;
  }
  return out;
}
const sumOf = (rs, a, b) => { let s = 0; for (let i = a; i < b; i += 1) s += rs[i]; return s; };

/** Filas justificadas a todo el ancho W. */
function rowsOf(rs, W, g, rows) {
  const parts = partition(rs, rows);
  const rects = []; let y = 0;
  parts.forEach(([a, b], k) => {
    const hRow = (W - g * (b - a - 1)) / sumOf(rs, a, b);
    let x = 0;
    for (let i = a; i < b; i += 1) { const w = rs[i] * hRow; rects.push({ i, x, y, w, h: hRow }); x += w + g; }
    y += hRow + (k < parts.length - 1 ? g : 0);
  });
  return { h: y, rects };
}
/** Pila vertical: cada foto a todo el ancho. */
function stackOf(rs, W, g) {
  const rects = []; let y = 0;
  rs.forEach((r, i) => { const h = W / r; rects.push({ i, x: 0, y, w: W, h }); y += h + (i < rs.length - 1 ? g : 0); });
  return { h: y, rects };
}
/** Protagonista a la izquierda y el resto en `rows` filas a la derecha; el ancho de cada lado se calcula para que ambos midan lo mismo de alto. */
function heroOf(rs, W, g, rows, only = null) {
  if (rs.length < 2) return null;
  const r0 = rs[0]; const rest = rs.slice(1);
  const parts = only || partition(rest, rows);
  let A = 0; let B = g * (parts.length - 1);
  for (const [a, b] of parts) { const S = sumOf(rest, a, b); A += 1 / S; B -= (g * (b - a - 1)) / S; }
  const W2 = ((W - g) / r0 - B) / (1 / r0 + A);
  const hw = W - g - W2;
  if (!(W2 > 0.26 * W) || !(hw > 0.24 * W)) return null;
  const hh = hw / r0;
  const rects = [{ i: 0, x: 0, y: 0, w: hw, h: hh }];
  let y = 0;
  parts.forEach(([a, b], k) => {
    const hRow = (W2 - g * (b - a - 1)) / sumOf(rest, a, b);
    let x = hw + g;
    for (let i = a; i < b; i += 1) { const w = rest[i] * hRow; rects.push({ i: i + 1, x, y, w, h: hRow }); x += w + g; }
    y += hRow + (k < parts.length - 1 ? g : 0);
  });
  return { h: Math.max(hh, y), rects };
}

/** @returns {{ h:number, rects:{i,x,y,w,h}[] } | null}  composición `variant` de las proporciones `rs` en el ancho W (hueco entre fotos g) */
export function compose(variant, rs, W, g) {
  const m = rs.length;
  if (!m || !(W > 0)) return null;
  let c = null;
  switch (variant) {
    case 'solo': c = { h: W / rs[0], rects: [{ i: 0, x: 0, y: 0, w: W, h: W / rs[0] }] }; break;
    case 'row': c = rowsOf(rs, W, g, 1); break;
    case 'stack': c = stackOf(rs, W, g); break;
    case 'rows2': c = m >= 2 ? rowsOf(rs, W, g, 2) : null; break;
    case 'rows3': c = m >= 5 ? rowsOf(rs, W, g, 3) : null; break;
    case 'hero2': c = m >= 3 ? heroOf(rs, W, g, 2) : null; break;
    case 'hero3': c = m >= 4 ? heroOf(rs, W, g, 3) : null; break;
    case 'heroS': c = m >= 2 && m <= 4 ? heroOf(rs, W, g, m - 1) : null; break;
    case 'heroMix': c = m >= 5 ? heroOf(rs, W, g, 2, [[0, 2], [2, m - 1]]) : null; break;     // protagonista + 2 medianas arriba + el resto pequeño debajo
    default: c = null;
  }
  if (!c) return null;
  if (c.rects.some((r) => !(r.w >= 34 && r.h >= 34))) return null;       // nada diminuto
  if (variant !== 'solo' && c.h > W * 1.9) return null;                    // ni columnas interminables (una foto sola, con su proporción acotada, siempre vale)
  return c;
}

/** Variantes que tiene sentido probar para m fotos. */
export function variantsFor(m) {
  if (m <= 1) return ['solo'];
  if (m === 2) return ['row', 'stack'];
  if (m === 3) return ['row', 'rows2', 'hero2', 'heroS'];
  if (m === 4) return ['row', 'rows2', 'hero2', 'hero3', 'heroS'];
  return ['rows2', 'rows3', 'hero2', 'hero3', 'heroMix'];
}

/* ── Candidatos (columnas × variante) de un mes ────────────────────────────────────────────── */
/** @returns {{ kind:'tiles'|'strip', variant:string, span:number }[]} */
export function candidatesFor(n, ratios, P) {
  const m = ratios.length;
  const out = [];
  const add = (kind, variant, span) => { if (span >= 1 && !out.some((c) => c.kind === kind && c.variant === variant && c.span === span)) out.push({ kind, variant, span: Math.min(P.cols, span) }); };
  const vs = variantsFor(m);
  if (P.mobile) {
    const portrait = ratios[0] < 0.9;
    if (n <= 1) {
      if (portrait) { add('tiles', 'solo', 3); add('tiles', 'solo', 4); } else { add('tiles', 'solo', 5); add('strip', 'solo', 8); }
    } else if (n === 2) for (const v of vs) { add('tiles', v, 5); add('tiles', v, 8); }
    else if (n <= 4) for (const v of vs) { add('tiles', v, 5); add('tiles', v, 8); }
    else for (const v of vs) add('tiles', v, 8);
    return out;
  }
  const px = n <= 1 ? (ratios[0] < 0.9 ? [210, 260, 320] : [280, 350, 440]) : n === 2 ? [320, 400, 500] : n <= 4 ? [380, 470, 580] : n <= 8 ? [480, 600, 740] : [640, 780, 940];
  for (const v of vs) for (const w of px) add('tiles', v, spanForPx(P, w));
  // mes numeroso en pantalla ancha: también una tira de una sola fila (fotos pequeñas pero a todo lo ancho), que no deja un gran hueco al cerrar el año
  if (n >= 5 && P.W >= 1000) { for (const w of [1250, 1650]) add('tiles', 'row', spanForPx(P, w)); add('tiles', 'row', P.cols); }
  // una sola foto vertical: además de la columna estrecha y alta, la «tira» (foto a la izquierda, información a la derecha) mide la mitad de alto
  if (n <= 1 && ratios[0] < 0.9) { add('strip', 'solo', spanForPx(P, 340)); add('strip', 'solo', spanForPx(P, 440)); }
  return out;
}

/** Alto de la cabecera de un mes según el ancho interior (estrecho: nombre y cantidad en dos líneas). */
export const headFor = (P) => P.head;

/** Geometría completa de un candidato (null si no cabe bien). */
export function shapeOf(cand, ratios, P) {
  const blockW = widthOfSpan(P, cand.span);
  const inner = blockW - 2 * P.pad;
  const rs = ratios.map(clampRatio);
  if (cand.kind === 'strip') {
    // foto ≈ 42 % del ancho; en escritorio, una vertical no pasa de ≈ 240 px de alto (la tira es un grupo compacto, no una columna)
    let pw = Math.round(inner * 0.42);
    if (!P.mobile && pw / rs[0] > 240 * P.scale) pw = Math.round(240 * P.scale * rs[0]);
    const ph = pw / rs[0];
    const h = Math.max(ph, 56);
    return { kind: 'strip', variant: 'solo', span: cand.span, w: blockW, h: 2 * P.pad + h, inner, head: 0, comp: { h: ph, rects: [{ i: 0, x: 0, y: (h - ph) / 2, w: pw, h: ph }] } };
  }
  const comp = compose(cand.variant, rs, inner, P.pg);
  if (!comp) return null;
  // fotos minúsculas (p. ej. tres en fila dentro de un bloque estrecho): se penalizan para que gane una composición con fotos más grandes
  const floor = P.mobile ? 64 : 112;
  let tiny = 0;
  for (const r of comp.rects) tiny += Math.max(0, floor - Math.sqrt(r.w * r.h));
  return { kind: 'tiles', variant: cand.variant, span: cand.span, w: blockW, h: 2 * P.pad + P.head + comp.h, inner, head: P.head, comp, tiny: tiny * TINY };
}

/* ── Empaquetado por el hueco más bajo ─────────────────────────────────────────────────────── */
const CLOSING = 1.2;                                      // peso del hueco que deja el borde inferior al cerrar un año
const TINY = 1.6;                                         // peso de las fotos más pequeñas que el mínimo cómodo
const SAND = 110;                                                           // peso de un hueco libre encerrado entre dos zonas más altas
const ROUGH = 1;                                                          // peso de la rugosidad del borde tras colocar
const ORDER_TOL = 40;                                     // tolerancia (px) para considerar que dos meses están en la misma franja
const LOOKAHEAD = 0.5;                                    // peso de lo que cuesta colocar el mes siguiente tras esta decisión

/** Todas las colocaciones posibles (candidato × columna inicial) de un mes con su coste: altura final + hueco bajo el grupo + huecos laterales inservibles. */
function placements(colH, b, P, shapes, prev) {
  const C = P.cols; const out = [];
  for (const s of shapes) {
    for (let a = 0; a + s.span <= C; a += 1) {
      let top = 0; for (let c = a; c < a + s.span; c += 1) if (colH[c] > top) top = colH[c];
      let waste = 0; for (let c = a; c < a + s.span; c += 1) waste += top - colH[c];
      let left = 0; for (let c = a - 1; c >= 0 && colH[c] <= top + 1; c -= 1) left += 1;
      let right = 0; for (let c = a + s.span; c < C && colH[c] <= top + 1; c += 1) right += 1;
      const sliver = (left > 0 && left < P.minUseful ? 1 : 0) + (right > 0 && right < P.minUseful ? 1 : 0);
      // hueco libre ENCERRADO entre dos zonas más altas (no junto al borde): solo lo rellena un bloque de su ancho exacto; junto al borde basta uno más estrecho
      const enclosedL = left > 0 && a - left - 1 >= 0 && left < 3; const enclosedR = right > 0 && a + s.span + right < C && right < 3;
      const sand = (enclosedL ? 1 : 0) + (enclosedR ? 1 : 0);
      // orden de lectura comprensible: no colocarse por encima del mes anterior ni a su izquierda en la misma franja
      let order = 0;
      if (prev) {
        const x = a * (unitOf(P) + P.gap);
        if (top < prev.y - ORDER_TOL) order = (prev.y - ORDER_TOL - top) * 0.7 + 900;
        else if (Math.abs(top - prev.y) <= ORDER_TOL && x < prev.right - 1) order = 900;
      }
      // rugosidad del perfil resultante (un borde parejo deja menos huecos para lo que viene)
      let rough = 0; let prevH = a > 0 ? colH[a - 1] : null;
      const nh = top + s.h + P.gap;
      if (prevH !== null) rough += Math.abs(nh - prevH);
      if (a + s.span < C) rough += Math.abs(nh - colH[a + s.span]);
      out.push({ cost: top + s.h + 1.4 * (waste / s.span) + 140 * sliver + SAND * sand + order + ROUGH * rough + (s.tiny || 0), a, top, s });
    }
  }
  return out;
}
const shapesOf = (b, P) => { const out = []; for (const cand of candidatesFor(b.n, b.ratios, P)) { const s = shapeOf(cand, b.ratios, P); if (s) out.push(s); } return out; };
const lowest = (list) => { let best = null; for (const p of list) if (!best || p.cost < best.cost - 0.5) best = p; return best; };
const apply = (colH, p, P) => { const h = colH.slice(); for (let c = p.a; c < p.a + p.s.span; c += 1) h[c] = p.top + p.s.h + P.gap; return h; };

/**
 * @param {({ type:'year', label:string }|{ type:'month', key:string, n:number, ratios:number[] })[]} blocks  en orden cronológico
 * @returns {{ height:number, placed:object[] }}  cada colocado: { type, x, y, w, h, ... } (mes: kind, variant, span, rects redondeados)
 */
export function packFlow(blocks, P) {
  const C = P.cols; const u = unitOf(P);
  let colH = new Array(C).fill(0);
  const placed = [];
  const round = (v) => Math.round(v);
  const shapes = blocks.map((b) => (b.type === 'month' ? shapesOf(b, P) : null));
  let prev = null;                                         // último mes colocado de este año: { y, right }
  const edge = (p) => ({ y: p.top, right: p.a * (u + P.gap) + p.s.w });
  for (let k = 0; k < blocks.length; k += 1) {
    const b = blocks[k];
    if (b.type === 'year') {
      const y = Math.max(...colH);
      placed.push({ type: 'year', label: b.label, x: 0, y: round(y), w: round(P.W), h: P.yearH });
      colH = new Array(C).fill(y + P.yearH + (P.mobile ? 6 : 10));
      prev = null;
      continue;
    }
    const list = placements(colH, b, P, shapes[k], prev);
    const nextShapes = blocks[k + 1] && blocks[k + 1].type === 'month' ? shapes[k + 1] : null;
    const closing = !blocks[k + 1] || blocks[k + 1].type === 'year';       // último mes de su año (o de todo): conviene dejar el borde inferior parejo
    let best = null;
    for (const p of list) {
      let score = p.cost;
      if (closing) { const h2 = apply(colH, p, P); const mx = Math.max(...h2); let slack = 0; for (const v of h2) slack += mx - v; score += CLOSING * (slack / C); }
      if (nextShapes && nextShapes.length) { const nx = lowest(placements(apply(colH, p, P), blocks[k + 1], P, nextShapes, edge(p))); if (nx) score += LOOKAHEAD * nx.cost; }
      if (!best || score < best.score - 0.5) best = { score, ...p };
    }
    if (!best) { // sin candidatos válidos (proporciones raras): una foto a todo el ancho, siempre posible
      const span = Math.min(C, 3); const w = widthOfSpan(P, span); const inner = w - 2 * P.pad; const ph = inner / clampRatio(b.ratios[0]);
      const s = { kind: 'tiles', variant: 'solo', span, w, h: 2 * P.pad + P.head + ph, inner, head: P.head, comp: { h: ph, rects: [{ i: 0, x: 0, y: 0, w: inner, h: ph }] } };
      best = { a: 0, top: Math.max(...colH), s };
    }
    const { a, top, s } = best;
    placed.push({
      type: 'month', key: b.key, kind: s.kind, variant: s.variant, span: s.span,
      x: round(a * (u + P.gap)), y: round(top), w: round(s.w), h: round(s.h), inner: round(s.inner), head: s.head,
      rects: s.comp.rects.map((r) => ({ i: r.i, x: round(r.x), y: round(r.y), w: round(r.w), h: round(r.h) })),
    });
    colH = apply(colH, best, P);
    prev = edge(best);
  }
  const height = Math.max(0, Math.max(...colH) - P.gap);
  return { height: Math.round(height), placed };
}

/** Porcentaje del área del flujo que queda vacía (sin ningún grupo ni encabezado), para medir huecos. */
export function emptyShare(placed, P, height) {
  if (!height) return 0;
  let used = 0;
  for (const p of placed) used += p.w * p.h;
  return Math.max(0, 1 - used / (P.W * height));
}

/**
 * Área vacía de un diseño, medida de dos formas (px² sobre el área total del flujo, ancho × alto):
 *  · `gross`: todo lo que no cubre ningún grupo ni encabezado de año (incluye los huecos de 6–12 px entre grupos).
 *  · `avoidable`: solo el vacío «evitable», el que cabría un mes completo mínimo (un bloque de ≥ 190 × 150 px: la foto vertical más
 *    compacta con su nombre). Se rasteriza el flujo en celdas de 8 px; una celda libre cuenta como evitable si está en un tramo
 *    horizontal libre de ≥ 190 px Y en un tramo vertical de esas celdas de ≥ 150 px. El vacío estrecho (huecos entre grupos, cuñas
 *    de pocos píxeles) NO cuenta: ahí no cabe ningún mes.
 * `tail` es la parte evitable que cae a la derecha de la última fila de cada año (donde ya no hay meses posteriores del año que
 * puedan ocuparla: inevitable por la cronología) y se resta en `avoidableNoTail`.
 */
export function emptyStats(placed, P, height, { cell = 8, minW = 190, minH = 150 } = {}) {
  const W = Math.round(P.W); const H = Math.max(0, Math.round(height));
  if (!H || !W) return { gross: 0, avoidable: 0, avoidableNoTail: 0 };
  const nx = Math.ceil(W / cell); const ny = Math.ceil(H / cell);
  const used = new Uint8Array(nx * ny);
  let area = 0;
  for (const p of placed) {
    area += p.w * p.h;
    const x0 = Math.max(0, Math.floor(p.x / cell)); const x1 = Math.min(nx - 1, Math.ceil((p.x + p.w) / cell) - 1);
    const y0 = Math.max(0, Math.floor(p.y / cell)); const y1 = Math.min(ny - 1, Math.ceil((p.y + p.h) / cell) - 1);
    for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) used[y * nx + x] = 1;
  }
  const wc = Math.ceil(minW / cell); const hc = Math.ceil(minH / cell);
  const wide = new Uint8Array(nx * ny);
  for (let y = 0; y < ny; y += 1) {
    let x = 0;
    while (x < nx) {
      if (used[y * nx + x]) { x += 1; continue; }
      let e = x; while (e < nx && !used[y * nx + e]) e += 1;
      if (e - x >= wc) for (let q = x; q < e; q += 1) wide[y * nx + q] = 1;
      x = e;
    }
  }
  const avoid = new Uint8Array(nx * ny);
  for (let x = 0; x < nx; x += 1) {
    let y = 0;
    while (y < ny) {
      if (!wide[y * nx + x]) { y += 1; continue; }
      let e = y; while (e < ny && wide[e * nx + x]) e += 1;
      if (e - y >= hc) for (let q = y; q < e; q += 1) avoid[q * nx + x] = 1;
      y = e;
    }
  }
  // cola de cada año: celdas evitables a la derecha del último grupo de la última fila del año (filas desde el inicio del último grupo del año)
  const tail = new Uint8Array(nx * ny);
  const yearsAt = placed.map((p, i) => (p.type === 'year' ? i : -1)).filter((i) => i >= 0);
  const sections = yearsAt.map((s, k) => ({ from: s + 1, to: k + 1 < yearsAt.length ? yearsAt[k + 1] : placed.length }));
  if (!yearsAt.length) sections.push({ from: 0, to: placed.length });
  for (const sec of sections) {
    const ms = placed.slice(sec.from, sec.to).filter((p) => p.type === 'month');
    if (!ms.length) continue;
    const last = ms[ms.length - 1];
    const rowTop = last.y;                                   // la última fila del año empieza donde empieza su último grupo
    const rowBottom = Math.max(...ms.map((p) => p.y + p.h));
    const lastRow = ms.filter((p) => p.y + p.h > rowTop);
    const right = Math.max(...lastRow.map((p) => p.x + p.w));
    const y0 = Math.max(0, Math.floor((rowTop - 14) / cell)); const y1 = Math.min(ny - 1, Math.ceil(rowBottom / cell) - 1);      // incluye la separación de arriba (≤ 14 px)
    const x0 = Math.min(nx, Math.floor(right / cell));
    for (let y = y0; y <= y1; y += 1) for (let x = x0; x < nx; x += 1) tail[y * nx + x] = 1;
  }
  let av = 0; let at = 0;
  for (let i = 0; i < avoid.length; i += 1) if (avoid[i]) { av += 1; if (!tail[i]) at += 1; }
  const total = nx * ny;
  return { gross: Math.max(0, 1 - area / (W * H)), avoidable: av / total, avoidableNoTail: at / total };
}
