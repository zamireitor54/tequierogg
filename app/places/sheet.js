// Hoja inferior móvil de «Nuestros lugares»: arrastre con el asa y la cabecera (Pointer Events), tres estados, teclado y lectores de pantalla.
// Los gestos del mapa y los de la hoja no se mezclan: la hoja es hermana del mapa (no está dentro de Leaflet) y solo el asa/la cabecera tienen
// `touch-action: none`; el contenido de la hoja se desplaza por su cuenta (`overscroll-behavior: contain`), así que NUNCA mueve la página.
//
// Estado en `data-state`; altura de reposo en la variable CSS `--pl-sheet-h` del escenario (la usan la atribución y los encuadres).
// MOVIMIENTO solo con `transform` (Web Animations, duración --pl-dur, 0 con movimiento reducido): la caja cambia de alto UNA vez —al
// empezar si crece, al terminar si encoge, mientras tanto `--pl-sheet-box` la mantiene— y lo que se anima es su desplazamiento vertical.
// Durante el arrastre la caja mide lo de la hoja expandida y el dedo solo cambia `translateY` (sin recalcular el diseño en cada fotograma).
import { sheetHeights, snapState, clampHeight, nextState, stepState, COMPACT_PX } from './sheet-core.js';

const DRAG_START_PX = 6;
const EASE = 'cubic-bezier(0.22, 0.61, 0.36, 1)';        // = --zg-ease

/**
 * @param {{ stage: HTMLElement, sheet: HTMLElement, handle: HTMLElement, drag: HTMLElement[], onChange?: (state:string, heights:object) => void }} o
 */
export function createSheet({ stage, sheet, handle, drag = [], onChange }) {
  let enabled = false;
  let state = 'compact';
  let sizes = { compact: COMPACT_PX };   // el recorrido y el lugar elegido piden otras medidas: ver setSizes
  let heights = sheetHeights(stage.clientHeight, sizes);
  let drag0 = null;      // { y, h, t, id, el, moved }
  let raf = 0;
  let pendingH = 0;
  let suppressClick = false;
  let anim = null;

  const setVar = (name, px) => stage.style.setProperty(name, `${Math.round(px)}px`);
  const motionMs = () => {
    const v = parseFloat(getComputedStyle(sheet).getPropertyValue('--pl-dur'));
    return Number.isFinite(v) && v > 0 ? v : 0;
  };
  /** Alto que se ve ahora (a mitad de una animación o de un arrastre incluidos). */
  const shownHeight = () => Math.max(0, stage.getBoundingClientRect().bottom - sheet.getBoundingClientRect().top);
  const stopAnim = () => { if (anim) { const a = anim; anim = null; a.cancel(); } };

  /** Lleva la hoja a `target` px de alto. */
  function settle(target, animate = true) {
    const ms = animate ? motionMs() : 0;
    const from = ms > 0 ? shownHeight() : target;
    stopAnim();
    sheet.style.removeProperty('transform');
    setVar('--pl-sheet-h', target);
    if (!ms || Math.abs(from - target) < 1 || typeof sheet.animate !== 'function') { stage.style.removeProperty('--pl-sheet-box'); return; }
    const box = Math.max(from, target);
    setVar('--pl-sheet-box', box);
    const a = sheet.animate([{ transform: `translateY(${box - from}px)` }, { transform: `translateY(${box - target}px)` }], { duration: ms, easing: EASE, fill: 'forwards' });
    anim = a;
    a.finished.then(() => {
      if (anim !== a) return;
      anim = null;
      stage.style.removeProperty('--pl-sheet-box');   // la caja pasa a su alto final y el desplazamiento se retira en el mismo fotograma
      a.cancel();
    }, () => {});
  }

  function apply(animate = true) {
    sheet.dataset.state = state;
    handle.setAttribute('aria-expanded', String(state !== 'compact'));
    if (enabled) settle(heights[state], animate);
    onChange?.(state, heights);
  }

  function set(next, { notify = true } = {}) {
    if (!['compact', 'mid', 'expanded'].includes(next)) return;
    state = next;
    if (notify) apply(); else { sheet.dataset.state = state; handle.setAttribute('aria-expanded', String(state !== 'compact')); if (enabled) settle(heights[state]); }
  }

  function measure() {
    heights = sheetHeights(stage.clientHeight, sizes);
    if (enabled && !drag0) apply();
  }

  /** Medidas del estado compacto y del intermedio (ver sheetHeights). Cambiarlas recalcula las alturas y avisa a quien escucha. */
  function setSizes({ compact = COMPACT_PX, midRatio, midMin, midMax, midGap } = {}) {
    const next = { compact: Number.isFinite(compact) && compact > 0 ? Math.round(compact) : COMPACT_PX };
    if (midRatio) next.midRatio = midRatio;
    if (midMin) next.midMin = Math.round(midMin);
    if (midMax) next.midMax = Math.round(midMax);
    if (midGap) next.midGap = Math.round(midGap);
    if (JSON.stringify(next) === JSON.stringify(sizes)) return;
    sizes = next;
    measure();
  }

  function onDown(ev) {
    if (!enabled || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
    const el = ev.currentTarget;
    if (el !== handle && ev.target.closest?.('button, a, input, [data-no-drag]')) return;   // los botones de la cabecera siguen siendo botones
    drag0 = { y: ev.clientY, h: heights[state], t: ev.timeStamp, id: ev.pointerId, el, moved: false, lastY: ev.clientY, lastT: ev.timeStamp, v: 0 };
    try { el.setPointerCapture(ev.pointerId); } catch { /* sin captura: el arrastre sigue con los eventos del elemento */ }
  }

  function onMove(ev) {
    if (!drag0 || ev.pointerId !== drag0.id) return;
    const dy = drag0.y - ev.clientY;                       // positivo = hacia arriba
    if (!drag0.moved) {
      if (Math.abs(dy) < DRAG_START_PX) return;
      drag0.moved = true;
      drag0.h = shownHeight();                              // por si la hoja aún se movía
      stopAnim();
      setVar('--pl-sheet-box', heights.expanded);
      sheet.style.transform = `translateY(${heights.expanded - drag0.h}px)`;
      sheet.classList.add('is-dragging');
    }
    const dt = Math.max(1, ev.timeStamp - drag0.lastT);
    drag0.v = 0.8 * drag0.v + 0.2 * ((drag0.lastY - ev.clientY) / dt);   // velocidad suavizada, px/ms
    drag0.lastY = ev.clientY; drag0.lastT = ev.timeStamp;
    pendingH = clampHeight(drag0.h + dy, heights);
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (drag0) sheet.style.transform = `translateY(${heights.expanded - pendingH}px)`; });
    ev.preventDefault();
  }

  function end(ev, cancelled = false) {
    if (!drag0 || (ev && ev.pointerId !== drag0.id)) return;
    const d = drag0;
    drag0 = null;
    try { d.el.releasePointerCapture(d.id); } catch { /* ya liberada */ }
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    sheet.classList.remove('is-dragging');
    if (!d.moved) return;                                   // fue un toque: lo atiende el clic del asa
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 0);
    const finalH = clampHeight(pendingH || d.h, heights);
    state = cancelled ? state : snapState({ height: finalH, velocity: d.v, heights });
    apply();
  }

  const onUp = (ev) => end(ev, false);
  const onCancel = (ev) => end(ev, true);

  handle.addEventListener('click', (ev) => {
    if (!enabled) return;
    if (suppressClick) { ev.preventDefault(); return; }
    set(nextState(state));
  });
  handle.addEventListener('keydown', (ev) => {
    if (!enabled) return;
    if (ev.key === 'ArrowUp') { ev.preventDefault(); set(stepState(state, +1)); }
    else if (ev.key === 'ArrowDown') { ev.preventDefault(); set(stepState(state, -1)); }
    else if (ev.key === 'Escape' && state !== 'compact') { ev.preventDefault(); set('compact'); }
  });
  for (const el of [handle, ...drag]) {
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onCancel);
  }

  const release = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0; drag0 = null;
    stopAnim();
    sheet.style.removeProperty('transform');
    sheet.classList.remove('is-dragging');
    stage.style.removeProperty('--pl-sheet-h');
    stage.style.removeProperty('--pl-sheet-box');
  };

  return {
    get state() { return state; },
    get heights() { return heights; },
    get height() { return enabled ? heights[state] : 0; },
    set,
    measure,
    setSizes,
    /** Solo la altura compacta (el recorrido): el intermedio vuelve a sus valores de siempre. */
    setCompact(px) { setSizes({ compact: px }); },
    get compact() { return sizes.compact; },
    /** En escritorio la hoja es una tarjeta y no se arrastra: se quitan las variables de altura. */
    enable(on) {
      enabled = !!on;
      if (enabled) measure(); else release();
    },
    destroy: release,
  };
}
