// Piezas compartidas del rincón. Todo texto (también el de las cartas) entra con textContent: h() nunca usa innerHTML con datos.
import { h } from '../utils/dom.js';
import { iconSvg } from '../components/icons.js';
import { formatDateKey } from '../letters/dates.js';

export function icon(name, cls = '') {
  const span = document.createElement('span');
  span.className = `rc-i ${cls}`.trim();
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = iconSvg(name);   // SVG propio del sistema de iconos, sin datos de nadie
  return span;
}

export const card = (cls, ...children) => h('section', { class: `rc-card ${cls || ''}`.trim() }, ...children);
export const cardHead = (title, sub = '', iconName = null) => h('header', { class: 'rc-card__head' },
  iconName ? h('span', { class: 'rc-card__mark' }, icon(iconName)) : null,
  h('div', {}, h('h2', { class: 'rc-card__title' }, title), sub ? h('p', { class: 'rc-card__sub' }, sub) : null));
/** replaceChildren sin «null» escrito como texto (replaceChildren convierte null en la palabra «null»). */
export const fill = (el, ...nodes) => el.replaceChildren(...nodes.flat().filter((n) => n != null && n !== false));
export const empty = (text) => h('p', { class: 'rc-empty' }, text);
export const chip = (text, tone = '') => h('span', { class: `rc-chip${tone ? ` rc-chip--${tone}` : ''}` }, text);
export const status = () => h('p', { class: 'rc-status', role: 'status' });

/** «6 de diciembre de 2026». */
export const longDate = (key) => (key ? formatDateKey(key, 'long') : '');

/** Hora de Bogotá de un instante («7:42 p. m.»). */
export function timeOf(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('es-CO', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' }).format(d);
}

/** Fecha y hora de Bogotá cortas («6 dic., 7:42 p. m.»). */
export function stamp(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' }).format(d);
}

/** Bytes legibles en base 1024 («15,0 MB»). */
export function bytes(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v < 0) return 'No disponible';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0; let x = v;
  while (x >= 1024 && i < units.length - 1) { x /= 1024; i += 1; }
  return `${x.toLocaleString('es-CO', { maximumFractionDigits: i ? 1 : 0, minimumFractionDigits: i ? 1 : 0 })} ${units[i]}`;
}

export const percent = (part, whole) => (whole > 0 ? Math.min(100, (part / whole) * 100) : 0);

/** Barra de uso accesible (el número va también en texto). */
export function meter(ratio, label) {
  const fill = h('span', { class: 'rc-meter__fill' });
  fill.style.transform = `scaleX(${Math.max(0, Math.min(1, ratio)).toFixed(4)})`;
  return h('div', { class: 'rc-meter', role: 'img', 'aria-label': label }, fill);
}

/** Interruptor con texto (un checkbox real: teclado y lectores de pantalla sin trucos). */
export function toggle({ label, hint = '', checked = false, onChange, disabled = false }) {
  const input = h('input', { type: 'checkbox', class: 'rc-switch__input', checked: checked || null, disabled: disabled || null });
  input.addEventListener('change', () => onChange?.(input.checked, input));
  const el = h('label', { class: 'rc-switch' }, input, h('span', { class: 'rc-switch__track', 'aria-hidden': 'true' }),
    h('span', { class: 'rc-switch__text' }, h('span', { class: 'rc-switch__label' }, label), hint ? h('span', { class: 'rc-switch__hint' }, hint) : null));
  return { el, input };
}

export const COLLECTION_LABELS = Object.freeze({
  'chapter-one': 'Primer capítulo', 'chapter-two': 'Segundo capítulo', months: 'Carta del día 11', 'love-notes': 'Notita de amor',
  hugs: 'Mensaje de apoyo', reasons: 'Razón', birthday: 'Cumpleaños', 'new-letters': 'Carta nueva',
});
