// Piezas compartidas de «Nuestro pequeño mundo» (Más) y «Nuestro tiempo juntos»: iconos, números tipográficos y reloj de un disparo.
import { h } from '../utils/dom.js';
import { iconSvg } from '../components/icons.js';
import { partSeparator } from './time-model.js';

/** Icono del sprite como elemento (el sprite inline vive en index.html). */
export function icon(name, cls = '') {
  const t = document.createElement('template');
  t.innerHTML = iconSvg(name, { cls });
  return t.content.firstElementChild;
}

/** Un número editorial con su unidad: <span class="wd-n"><b>10</b> <i>meses</i></span> (el espacio hace que textContent sea «10 meses»). */
const numberEl = (p) => h('span', { class: 'wd-n' }, h('b', {}, String(p.n)), ' ', h('i', {}, p.unit));

/** Separador entre partes: la coma se pega a la parte anterior (la separación entre elementos es un `gap`). */
const separatorEl = (text) => h('span', { class: `wd-sep${text.trim() === ',' ? ' wd-sep--comma' : ''}` }, text);

/**
 * Rellena `el` con las partes de tiempo («10 meses y 21 días»): el texto resultante es EXACTAMENTE el de Inicio (togetherSummary).
 * Solo reescribe si cambió (clave en `el.dataset.parts`), así un refresco sin cambios no toca el DOM.
 */
export function paintParts(el, parts) {
  const key = parts.map((p) => `${p.n}:${p.unit}`).join('|');
  if (el.dataset.parts === key) return false;
  el.dataset.parts = key;
  el.replaceChildren(...parts.flatMap((p, i) => [numberEl(p), i < parts.length - 1 ? separatorEl(partSeparator(i, parts.length)) : null]).filter(Boolean));
  return true;
}

/**
 * Reloj de UN disparo: llama a `tick` cuando cambia el valor (no hay setInterval). `delay()` da los ms hasta el próximo cambio.
 * Se detiene con `stop()` y se pausa solo con la pestaña oculta (al volver, repinta y reprograma).
 * @returns {{ start(): void, stop(): void, active: boolean, pending: boolean }}  (`pending`: hay un temporizador armado ahora mismo)
 */
export function createOneShotClock(tick, delay) {
  let timer = null;
  let on = false;
  const clear = () => { if (timer) clearTimeout(timer); timer = null; };
  const arm = () => {
    clear();
    if (!on || document.hidden) return;
    timer = setTimeout(() => { timer = null; tick(); arm(); }, delay());
  };
  const onVisibility = () => { if (!on) return; if (document.hidden) clear(); else { tick(); arm(); } };
  return {
    start() { if (on) return; on = true; document.addEventListener('visibilitychange', onVisibility); tick(); arm(); },
    stop() { on = false; document.removeEventListener('visibilitychange', onVisibility); clear(); },
    get active() { return on; },
    get pending() { return timer !== null; },
  };
}
