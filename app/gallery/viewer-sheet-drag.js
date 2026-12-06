// Hoja inferior del visor (móvil): arrastre que SIGUE AL DEDO, solo con `transform` (compositor), y asentado animado al soltar.
//
// Antes cada umbral de 28 px cambiaba de estado a mitad del gesto: la hoja saltaba, el escenario se reajustaba (container query + foto
// reescalada) y, al llegar a «expandido», se montaba el mapa con el dedo aún puesto. Ahora:
//   1. Al empezar a arrastrar (una sola vez) la hoja pasa a posición absoluta con su contenido COMPLETO y el escenario conserva su tamaño
//      (una fila de relleno del mismo alto): la foto no se mueve ni se vuelve a maquetar durante el gesto.
//   2. Cada `pointermove` solo escribe `transform: translate3d(0, y, 0)` en la hoja: sin lecturas de layout, sin reconstruir nada.
//   3. Al soltar se elige el estado por posición y velocidad, se vuelve a la maquetación normal con el camino de siempre (`setSheet`) y
//      la hoja y la foto se asientan con una animación FLIP (transform), también en el compositor. Un solo layout al empezar y otro al soltar.
// Este módulo solo toca el DOM que se le entrega (dialog, body, story, foto); el estado del visor sigue siendo del visor.

export const SHEET_SLOP = 8;          // px de movimiento vertical antes de considerar que es un arrastre de la hoja
export const SHEET_GLIDE_MS = 240;    // asentado tras soltar
const GLIDE_EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
const PROJECT_MS = 220;               // cuánto «lanza» la velocidad del dedo la hoja al soltar
const RUBBER_MAX = 56;                // más allá de los extremos la hoja cede como máximo esto (px)
const INTENT_PX = 36;                 // un arrastre de al menos esto, soltado sin velocidad, ya es «quiero el siguiente escalón»

/** Resistencia elástica: 0 → 0 y, con mucho exceso, tiende a RUBBER_MAX. */
export const rubber = (over) => RUBBER_MAX * (1 - Math.exp(-Math.max(0, over) / RUBBER_MAX));

/** Velocidad vertical (px/ms; + = hacia abajo) de las últimas muestras (≤ 100 ms antes de soltar). */
export function velocityOf(samples) {
  if (!Array.isArray(samples) || samples.length < 2) return 0;
  const last = samples[samples.length - 1];
  let first = last;
  for (let i = samples.length - 2; i >= 0 && last.t - samples[i].t <= 100; i -= 1) first = samples[i];
  const dt = last.t - first.t;
  return dt > 0 ? (last.y - first.y) / dt : 0;
}

/**
 * Estado al soltar: el más cercano a la altura visible proyectada con la velocidad del dedo. Si con eso la hoja volvería al escalón de partida
 * pero el dedo la movió con intención (≥ INTENT_PX), avanza UN escalón hacia donde iba: un arrastre corto y normal cambia de estado.
 * @param {{ visible:number, velocity?:number, heights:{ compact:number, intermediate:number, expanded:number }, hasDetails?:boolean, from?:string, moved?:number }} p
 *   `from`: estado de partida · `moved`: cuánto subió (+) o bajó (−) la altura visible desde la partida, en px
 */
export function pickSheetState({ visible, velocity = 0, heights, hasDetails = true, from, moved = 0 }) {
  const projected = visible - velocity * PROJECT_MS;
  const names = hasDetails ? ['compact', 'intermediate', 'expanded'] : ['compact', 'expanded'];
  let best = names[0]; let bestD = Infinity;
  for (const n of names) {
    const d = Math.abs(projected - (Number(heights?.[n]) || 0));
    if (d < bestD - 0.5) { best = n; bestD = d; }
  }
  if (from && best === from && Math.abs(moved) >= INTENT_PX) {
    const next = names[names.indexOf(from) + (moved > 0 ? 1 : -1)];
    if (next) best = next;
  }
  return best;
}

/**
 * @param {object} o
 * @param {HTMLElement} o.dialog   raíz del visor (recibe `.is-sheet-drag` y `data-drag-from` mientras se arrastra)
 * @param {HTMLElement} o.body     contenedor en rejilla de la foto y la hoja (su 2.ª fila se fija mientras se arrastra)
 * @param {HTMLElement} o.story    la hoja
 * @param {() => boolean} o.canDrag        ¿hay hoja arrastrable (móvil, vista normal, sin edición)?
 * @param {(e: PointerEvent) => boolean} o.grabOk   ¿el gesto nace en una zona de arrastre (no en un botón, el texto desplazable o el mapa)?
 * @param {() => string} o.getSheet        estado actual
 * @param {() => boolean} o.hasDetails
 * @param {(to: string) => void} o.commit  cambia de estado con el camino normal (botón, scroll, mapa)
 * @param {() => Element[]} o.frames       marcos de foto vigentes (se animan al asentar)
 * @param {() => boolean} o.reduced
 * @param {() => void} [o.onStart]     el arrastre empezó de verdad (una sola vez por gesto)
 * @param {() => void} [o.onDragged]
 */
export function createSheetDrag(o) {
  let st = null;
  const heights = {};
  let anims = [];

  const stopAnims = () => { for (const a of anims) { try { a.cancel(); } catch { /* ya terminada */ } } anims = []; };

  function begin(dy, e) {
    const from = o.getSheet();
    if ((dy > 0 && from === 'compact') || (dy < 0 && from === 'expanded')) return false;      // sin recorrido hacia ese lado
    const H0 = o.story.getBoundingClientRect().height;
    if (!(H0 > 0)) return false;
    heights[from] = H0;
    o.dialog.dataset.dragFrom = from;
    o.dialog.classList.add('is-sheet-drag');
    o.body.style.gridTemplateRows = `minmax(0, 1fr) ${Math.round(H0)}px`;      // el escenario conserva su alto: la foto no se mueve
    o.dialog.dataset.sheet = 'expanded';                                       // contenido completo dentro de la hoja
    const He = o.story.getBoundingClientRect().height;
    heights.expanded = He;
    st.from = from; st.He = He; st.base = Math.max(0, He - H0);
    st.H0 = H0;
    st.Hc = from === 'compact' ? H0 : (heights.compact || 140);
    st.ymax = Math.max(st.base, He - st.Hc);
    st.dy0 = dy;                                                               // sin salto al activar el arrastre
    st.active = true;
    try { o.onStart?.(); } catch { /* un aviso no debe romper el gesto */ }
    try { o.story.setPointerCapture(e.pointerId); } catch { /* sin captura: el gesto sigue mientras el dedo esté sobre la hoja */ }
    o.story.style.willChange = 'transform';
    paint(st.base);
    return true;
  }

  function paint(y) {
    let v = y;
    if (v < 0) v = -rubber(-v);
    else if (v > st.ymax) v = st.ymax + rubber(v - st.ymax);
    st.y = v;
    o.story.style.transform = `translate3d(0, ${v.toFixed(1)}px, 0)`;
  }

  function settle(g, to) {
    const story = o.story;
    const topBefore = story.getBoundingClientRect().top;                         // dónde está AHORA (donde la dejó el dedo)
    const frames = o.frames();
    const before = frames.map((f) => f.getBoundingClientRect());
    story.style.transform = ''; story.style.willChange = '';
    o.body.style.gridTemplateRows = '';
    o.dialog.classList.remove('is-sheet-drag'); delete o.dialog.dataset.dragFrom;
    o.dialog.dataset.sheet = g.from;                                             // el estado real vuelve al de partida; `commit` lo cambia por el camino normal
    o.commit(to);
    const r = story.getBoundingClientRect();
    heights[to] = r.height;
    if (o.reduced() || typeof story.animate !== 'function') return;
    stopAnims();
    const dy = topBefore - r.top;
    if (Math.abs(dy) > 1) anims.push(story.animate([{ transform: `translate3d(0, ${dy}px, 0)` }, { transform: 'translate3d(0, 0, 0)' }], { duration: SHEET_GLIDE_MS, easing: GLIDE_EASE }));
    frames.forEach((f, i) => {
      const a = before[i]; const b = f.getBoundingClientRect();
      if (!a || !(b.width > 0) || typeof f.animate !== 'function') return;
      if (Math.abs(a.width - b.width) <= 2 && Math.abs(a.top - b.top) <= 2) return;
      const k = a.width / b.width;
      const tx = a.left + a.width / 2 - (b.left + b.width / 2);
      const ty = a.top + a.height / 2 - (b.top + b.height / 2);
      anims.push(f.animate([{ transform: `translate(${tx}px, ${ty}px) scale(${k})` }, { transform: 'none' }], { duration: SHEET_GLIDE_MS, easing: GLIDE_EASE }));
    });
  }

  function down(e) {
    if (st) { if (!st.active) st.dead = true; return; }                          // un segundo dedo: no es un arrastre de la hoja
    if (e.pointerType === 'mouse' || e.isPrimary === false || !o.canDrag() || !o.grabOk(e)) return;
    stopAnims();
    st = { id: e.pointerId, y0: e.clientY, active: false, dead: false, samples: [{ y: e.clientY, t: e.timeStamp }] };
  }

  function move(e) {
    if (!st || e.pointerId !== st.id || st.dead) return;
    const dy = e.clientY - st.y0;
    if (!st.active) {
      if (Math.abs(dy) < SHEET_SLOP) return;
      if (!o.canDrag() || !begin(dy, e)) { st.dead = true; return; }
    }
    st.samples.push({ y: e.clientY, t: e.timeStamp });
    if (st.samples.length > 6) st.samples.shift();
    paint(st.base + (dy - st.dy0));
  }

  function up(e) {
    if (!st || e.pointerId !== st.id) return;
    const g = st; st = null;
    if (!g.active) return;
    try { o.story.releasePointerCapture(e.pointerId); } catch { /* ya liberada */ }
    o.onDragged?.();
    const visible = g.He - Math.max(0, Math.min(g.y, g.ymax));
    const to = e.type === 'pointercancel' ? g.from : pickSheetState({
      visible, velocity: velocityOf(g.samples), hasDetails: o.hasDetails(), from: g.from, moved: visible - g.H0,
      heights: { compact: g.Hc, intermediate: heights.intermediate || Math.min(g.He, Math.round(window.innerHeight * 0.46)), expanded: g.He },
    });
    try { settle(g, to); } catch { /* el visor se cerró mientras se soltaba */ }
  }

  o.story.addEventListener('pointerdown', down);
  o.story.addEventListener('pointermove', move);
  o.story.addEventListener('pointerup', up);
  o.story.addEventListener('pointercancel', up);
  return {
    /** El visor deja de existir (o cambia de maquetación): se suelta lo que haya a medias sin animar. */
    cancel() {
      stopAnims();
      if (st?.active) {
        o.story.style.transform = ''; o.story.style.willChange = ''; o.body.style.gridTemplateRows = '';
        o.dialog.classList.remove('is-sheet-drag'); delete o.dialog.dataset.dragFrom;
        o.dialog.dataset.sheet = st.from;
      }
      st = null;
    },
  };
}
