// Piezas de DOM compartidas por las vistas de Cartas 2.0. Todo texto de una carta entra con textContent (h() crea nodos de texto): nunca innerHTML.
import { h } from '../utils/dom.js';
import { iconSvg } from '../components/icons.js';

/** Icono lineal del sprite (decorativo). */
export function icon(name, cls = '') {
  const span = document.createElement('span');
  span.className = `lt-i ${cls}`.trim();
  span.setAttribute('aria-hidden', 'true');
  span.style.display = 'inline-flex';
  span.innerHTML = iconSvg(name); // SVG propio del sistema de iconos, sin datos de usuario
  return span;
}

/** Nodo con un SVG/HTML estático NUESTRO (illustrations.js). Nunca datos del usuario. */
export function staticHtml(tag, cls, html, attrs = {}) {
  const el = h(tag, { class: cls, 'aria-hidden': 'true', ...attrs });
  el.innerHTML = html;
  return el;
}

/** Texto de la carta en párrafos (textContent; white-space: pre-line en CSS conserva los saltos del original). */
export function prose(paragraphs) {
  return h('div', { class: 'lt-prose' }, paragraphs.map((p) => h('p', {}, p)));
}

/** Fragmento con la coincidencia resaltada (excerptOf → { before, match, after, truncatedStart, truncatedEnd }). */
export function excerptNodes(ex) {
  const kids = [];
  if (ex.truncatedStart) kids.push('… ');
  if (ex.before) kids.push(ex.before);
  if (ex.match) kids.push(h('mark', {}, ex.match));
  if (ex.after) kids.push(ex.after);
  if (ex.truncatedEnd) kids.push(' …');
  return kids;
}

/** Primeras palabras de un texto sin cortar a mitad de palabra (para tarjetas). */
export function clip(text, max = 150, { keepBreaks = false } = {}) {
  const flat = keepBreaks ? String(text ?? '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim() : String(text ?? '').replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return { text: flat, truncated: false };
  const cut = flat.slice(0, max);
  const at = Math.max(cut.lastIndexOf(' '), cut.lastIndexOf('\n'));
  return { text: (at > max * 0.6 ? cut.slice(0, at) : cut).replace(/[\s,.;:–—-]+$/, ''), truncated: true };
}

export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
