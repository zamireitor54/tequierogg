// Filas editoriales (resultados de búsqueda y lista del primer capítulo). Cada fila es un enlace real al lector: teclado, clic, toque y atrás funcionan.
import { h } from '../utils/dom.js';
import { icon, excerptNodes, clip, plural } from './parts.js';
import { collectionMeta } from './catalog.js';
import { MONTH_NAMES, formatDateKey, parseDateKey } from './dates.js';
import { ordinalLabel } from './reader-model.js';
import { lettersHash } from './route-state.js';

/** Marca a la izquierda de la fila: número (y su rótulo) o día del mes. */
export function rowMark(letter) {
  const meta = collectionMeta(letter.collection);
  if (letter.collection === 'months') {
    const p = parseDateKey(letter.dateKey);
    return { big: String(p?.day ?? ''), small: p ? MONTH_NAMES[p.month - 1].slice(0, 3) : '' };
  }
  if (letter.collection === 'chapter-one') return { big: String(letter.number), small: 'día' };
  return { big: String(letter.number), small: (meta?.ordinal || '').slice(0, 5).toLowerCase() };
}

/**
 * @param {object} letter
 * @param {object} o
 * @param {object} [o.excerpt]      excerptOf(...) con coincidencia resaltada; si falta, se usa el comienzo del texto
 * @param {boolean} [o.showWhere]   mostrar el nombre de la colección (resultados globales)
 * @param {string} [o.col]          colección de fondo para el enlace (lista de una colección)
 * @param {boolean} [o.read]
 */
export function letterRow(letter, { excerpt = null, showWhere = false, col = null, mode = null, read = false } = {}) {
  const mark = rowMark(letter);
  const meta = collectionMeta(letter.collection);
  const title = letter.collection === 'months' ? `Carta de ${letter.title}` : (letter.title || ordinalLabel(letter) || 'Carta');
  const text = excerpt ? excerptNodes(excerpt) : [clip(letter.body, 170).text + (clip(letter.body, 170).truncated ? '…' : '')];
  return h('a', { class: 'lt-row', href: lettersHash({ collection: col, mode, letter: letter.id }), 'data-letter': letter.id },
    h('span', { class: 'lt-row__mark', 'aria-hidden': 'true' }, h('b', {}, mark.big), h('span', {}, mark.small)),
    h('span', { class: 'lt-row__text' },
      showWhere ? h('span', { class: 'lt-row__where' }, meta?.title || '') : null,
      h('span', { class: 'lt-row__title' }, title),
      letter.dateKey ? h('span', { class: 'lt-row__date' }, formatDateKey(letter.dateKey, 'full')) : null,
      h('span', { class: 'lt-row__excerpt' }, text)),
    read ? h('span', { class: 'lt-row__done' }, icon('check'), 'Leída') : null);
}

/** Lista semántica (ul > li) de filas o tarjetas. */
export const rowList = (nodes, cls = 'lt-list') => h('ul', { class: cls }, nodes.map((n) => h('li', {}, n)));

/** Resultados de una búsqueda: encabezado con la cuenta y la lista. */
export function renderResults({ query, results, content, readState, scopeLabel = 'todas las cartas' }) {
  const head = h('p', { class: 'lt-results__head', 'aria-live': 'polite' },
    results.length ? [h('strong', {}, plural(results.length, 'resultado', 'resultados')), ` en ${scopeLabel} para «${query}»`] : `No encontramos «${query}» en ${scopeLabel}. Prueba con otra palabra.`);
  const list = rowList(results.map((l) => letterRow(l, { excerpt: content.excerpt(l, query), showWhere: true, read: readState.isRead(l.id) })), 'lt-list lt-list--cols');
  return h('section', { class: 'lt-results', 'aria-label': 'Resultados de la búsqueda' }, head, results.length ? list : null);
}
