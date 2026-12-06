// Fotografías de un lugar con su proporción natural, repartidas en filas. Decisiones puras (sin DOM): se prueban con `node --test`
// (tests/unit/places-photo-fit.test.mjs). Quien pinta es view.js.
//
//  · packRows: llena filas al alto objetivo; una fila que llega al ancho se ENCOGE hasta el ancho exacto (nunca crece, así nunca
//    pasa del alto previsto) y la última se queda a su tamaño natural (una foto suelta no se estira). Ninguna foto se recorta:
//    cada una mide alto × proporción.
//  · fitRows: cuántas caben en un alto disponible (hoja intermedia, tarjeta de escritorio). Prueba 1…N filas y se queda con la
//    que enseña MÁS fotos; a igualdad, la de menos filas (fotos más grandes).

export const RATIO_MIN = 0.5;           // una foto muy alta o muy ancha se coloca con estos límites (y se muestra entera, sin recortar)
export const RATIO_MAX = 2.4;
const FALLBACK_RATIO = 0.75;
const MIN_SCALE = 0.72;                 // una fila llena no se encoge por debajo de este factor: la última foto pasa a la fila siguiente
const FLOOR_ROW = 44;                   // pantallas muy bajas: antes que tapar la acción, fotos un poco más pequeñas (nunca menos de esto)

/** Proporción (ancho/alto) con la que se coloca una foto. */
export const layoutRatio = (r) => Math.min(RATIO_MAX, Math.max(RATIO_MIN, Number.isFinite(r) && r > 0 ? r : FALLBACK_RATIO));

/**
 * @param {number[]} ratios proporciones ancho/alto, en orden
 * @param {{ width:number, gap?:number, target:number, maxRows?:number }} o
 * @returns {{ rows: { start:number, count:number, h:number, full:boolean }[], shown:number, height:number }}
 */
export function packRows(ratios, { width, gap = 6, target, maxRows = Infinity }) {
  const rs = (ratios || []).map(layoutRatio);
  const rows = [];
  if (!(width > 0) || !(target > 0)) return { rows, shown: 0, height: 0 };
  let i = 0;
  while (i < rs.length && rows.length < maxRows) {
    let n = 0;
    let sum = 0;
    while (i + n < rs.length) {
      sum += rs[i + n];
      n += 1;
      if (sum * target + gap * (n - 1) >= width) break;
    }
    const natural = sum * target + gap * (n - 1);
    if (natural < width) { rows.push({ start: i, count: n, h: target, full: false }); i += n; continue; }   // no llega al ancho: última fila
    let h = (width - gap * (n - 1)) / sum;
    if (n > 1 && h < target * MIN_SCALE) {
      // La última foto encogería demasiado la fila: pasa a la siguiente y esta se queda a su tamaño (sin estirar).
      n -= 1;
      rows.push({ start: i, count: n, h: target, full: false });
    } else {
      h = Math.floor(h * 100) / 100;
      rows.push({ start: i, count: n, h, full: true });
    }
    i += n;
  }
  const shown = rows.reduce((a, r) => a + r.count, 0);
  const height = rows.reduce((a, r) => a + r.h, 0) + gap * Math.max(0, rows.length - 1);
  return { rows, shown, height };
}

/**
 * Cuántas fotos caben en `height` px de alto y `width` de ancho, y en qué filas.
 * @param {number[]} ratios
 * @param {{ width:number, height:number, gap?:number, minRow?:number, maxRow?:number, maxRows?:number }} o
 * @returns {{ rows: { start:number, count:number, h:number, full:boolean }[], shown:number, height:number, target:number }}
 */
export function fitRows(ratios, { width, height, gap = 6, minRow = 64, maxRow = 150, maxRows = 6 }) {
  const list = ratios || [];
  if (!list.length || !(width > 0)) return { rows: [], shown: 0, height: 0, target: 0 };
  let best = null;
  for (let n = 1; n <= maxRows; n++) {
    const target = Math.min(maxRow, (height - gap * (n - 1)) / n);
    if (!(target >= minRow)) break;
    const res = packRows(list, { width, gap, target, maxRows: n });
    if (!best || res.shown > best.shown) best = { ...res, target };
    if (res.shown >= list.length) break;                        // ya caben todas: más filas solo las harían más pequeñas
  }
  if (!best) {                                                  // ni una fila del alto mínimo: una sola fila con el alto que haya (sin bajar de FLOOR_ROW)
    const target = Math.min(maxRow, Math.max(FLOOR_ROW, height));
    best = { ...packRows(list, { width, gap, target, maxRows: 1 }), target };
  }
  return best;
}

/** Alto objetivo de las filas del listado completo (hoja expandida, tarjeta ampliada): unas 3 fotos verticales por fila en un teléfono. */
export const allRowTarget = (width) => Math.round(Math.min(150, Math.max(92, (Number(width) || 0) / 3.2)));
