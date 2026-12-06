// Hoja inferior de «Nuestros lugares» en móvil: decisiones puras (alturas y a qué estado se ajusta tras arrastrar). Sin DOM: se prueba con
// `node --test` (tests/unit/places-cluster.test.mjs). El controlador táctil está en sheet.js.

/** Estados de la hoja: compacto (nombre y resumen), intermedio (fotografías y acciones) y expandido (lista completa o todas las fotos del lugar). */
export const STATES = Object.freeze(['compact', 'mid', 'expanded']);
export const COMPACT_PX = 92;           // asa + nombre + resumen (altura fija: el nombre se recorta con puntos suspensivos)
export const FLING_PX_PER_MS = 0.45;    // por encima de esta velocidad un gesto «lanza» la hoja al siguiente estado

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * Alturas de cada estado para un mapa de `stageH` px de alto.
 * `midRatio`, `midMin`, `midMax` y `midGap` (distancia mínima al expandido) ajustan el intermedio (el lugar elegido lo quiere más alto para enseñar más fotografías);
 * sin ellos se conservan los valores de siempre (lista y recorrido).
 */
export function sheetHeights(stageH, { compact = COMPACT_PX, midRatio = 0.52, midMin = 0, midMax = 440, midGap = 70 } = {}) {
  const h = Number.isFinite(stageH) && stageH > 0 ? stageH : 560;
  const expanded = Math.max(compact + 140, Math.round(h * 0.86));
  const mid = clamp(Math.round(h * midRatio), Math.max(compact + 110, midMin), Math.min(midMax, expanded - midGap));
  return { compact, mid, expanded };
}

export const nextState = (state) => STATES[(Math.max(0, STATES.indexOf(state)) + 1) % STATES.length];
export const stepState = (state, dir) => STATES[clamp(Math.max(0, STATES.indexOf(state)) + (dir > 0 ? 1 : -1), 0, STATES.length - 1)];

/**
 * Estado al soltar la hoja tras arrastrarla.
 * @param {{ height:number, velocity?:number, heights:{compact:number,mid:number,expanded:number} }} o
 *   `velocity` en px/ms: positiva = la hoja crece (sube). Un lanzamiento rápido va al primer estado por encima (o por debajo) de la altura actual;
 *   un gesto lento se ajusta al estado más cercano.
 */
export function snapState({ height, velocity = 0, heights }) {
  const at = STATES.map((s) => ({ s, h: heights[s] }));
  if (Math.abs(velocity) >= FLING_PX_PER_MS) {
    if (velocity > 0) return (at.find((x) => x.h > height + 8) || at[at.length - 1]).s;
    return ([...at].reverse().find((x) => x.h < height - 8) || at[0]).s;
  }
  return at.reduce((best, x) => (Math.abs(x.h - height) < Math.abs(best.h - height) ? x : best)).s;
}

/** Altura permitida durante el arrastre (un poco de holgura no: nunca por debajo del compacto ni por encima del expandido). */
export const clampHeight = (height, heights) => clamp(height, heights.compact, heights.expanded);
