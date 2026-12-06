// Vista de una colección de Cartas 2.0: cabecera editorial, buscador interior y el cuerpo propio de cada colección
// (calendario o lista de cada capítulo, «Nuestros meses» por año, notitas/abrazos/cumpleaños en tarjetas de papel, «100 razones» numeradas).
// Las colecciones de la biblioteca tienen UNA sola tarjeta y aquí se elige Todos / Primer año / Segundo año (sin duplicar registros).
// Siempre en el orden original; el texto se muestra tal cual.
import { h } from '../utils/dom.js';
import { icon, clip, plural } from './parts.js';
import { collectionMeta, describeCount } from './catalog.js';
import { lettersHash, isCalendarCollection } from './route-state.js';
import { letterRow, rowList, renderResults } from './results-view.js';
import { MONTH_NAMES, parseDateKey, formatDateKey, monthLabel, monthKeyOf, chapterNumberOfCollection } from './dates.js';
import { createCalendar } from './calendar-view.js';

/** «Nuestro primer *capítulo*»: la última palabra del título en cursiva morada. */
export function emTitle(title) {
  const words = String(title).split(' ');
  if (words.length < 2) return [title];
  return [`${words.slice(0, -1).join(' ')} `, h('em', {}, words[words.length - 1])];
}

const NOTE_TONES = { 'love-notes': '', hugs: 'lt-note--rose', birthday: 'lt-note--lavender' };

function noteCard(letter, id, readState, year) {
  const meta = collectionMeta(id);
  return h('a', { class: `lt-note ${NOTE_TONES[id] || ''}`.trim(), href: lettersHash({ collection: id, letter: letter.id, year }), 'data-letter': letter.id },
    h('p', { class: 'lt-note__text' }, letter.body),
    h('span', { class: 'lt-note__foot' }, h('span', {}, `${meta.ordinal} ${letter.number}`), readState.isRead(letter.id) ? icon('check') : null));
}

function reasonRow(letter, id, readState, year) {
  return h('a', { class: 'lt-reason', href: lettersHash({ collection: id, letter: letter.id, year }), 'data-letter': letter.id },
    h('span', { class: 'lt-reason__n', 'aria-hidden': 'true' }, String(letter.number).padStart(2, '0')),
    h('span', { class: 'lt-reason__text' }, h('span', { class: 'zg-sr-only' }, `Razón ${letter.number}: `), letter.body),
    readState.isRead(letter.id) ? icon('check') : null);
}

function monthCard(letter, year) {
  const p = parseDateKey(letter.dateKey);
  const ex = clip(letter.body, 190);
  return h('a', { class: `lt-month${letter.variant === 'anniversary' ? ' lt-month--anniversary' : ''}`, href: lettersHash({ collection: 'months', letter: letter.id, year }), 'data-letter': letter.id },
    h('span', { class: 'lt-month__top' }, h('h3', { class: 'lt-month__name' }, letter.title), h('span', { class: 'lt-month__date' }, p ? `${p.day} ${MONTH_NAMES[p.month - 1].slice(0, 3)} ${p.year}` : '')),
    h('p', { class: 'lt-month__excerpt' }, ex.truncated ? `${ex.text}…` : ex.text),
    h('span', { class: 'lt-month__go' }, 'Leer la carta', icon('chevronRight')));
}

/** Agrupa por año o por mes manteniendo el orden de entrada. */
function groupBy(letters, keyFn) {
  const out = [];
  for (const l of letters) {
    const key = keyFn(l);
    const last = out[out.length - 1];
    if (last && last.key === key) last.items.push(l); else out.push({ key, items: [l] });
  }
  return out;
}

/** Títulos de las secciones por año cuando se ven los dos a la vez. */
const YEAR_TITLES = { 1: 'Primer año', 2: 'Segundo año' };

function body(id, { content, readState, mode, today, calendarHooks, year }) {
  const all = content.lettersOf(id);
  const letters = year ? all.filter((l) => (l.year || 1) === year) : all;
  const chapter = chapterNumberOfCollection(id);
  if (chapter) {
    if (mode === 'lista') {
      const groups = groupBy(letters, (l) => monthKeyOf(l.dateKey));
      return { el: h('div', { class: 'lt-chapter-list' }, groups.map((g) => h('section', { class: 'lt-group' },
        h('h2', { class: 'lt-group__title' }, monthLabel(g.key), h('small', {}, plural(g.items.length, 'mensaje', 'mensajes'))),
        rowList(g.items.map((l) => letterRow(l, { col: id, mode: 'lista', read: readState.isRead(l.id) })), 'lt-list lt-list--cols')))) };
    }
    const calendar = createCalendar({ content, today, chapter, ...calendarHooks });
    return { el: calendar.el, calendar };
  }
  if (id === 'new-letters') { const host = h('div', { class: 'lt-nlhost' }); return { el: host, host }; } // lo llena new-letters-view.js (módulo aparte, solo si se entra aquí)
  // Con los dos años a la vista (sin filtro) cada año va en su sección; con un solo año o filtrado, sin encabezados.
  const sections = groupBy(letters, (l) => String(l.year || 1));
  const withHeads = sections.length > 1;
  const titled = (key, node) => h('section', { class: 'lt-group', 'data-year': key }, withHeads ? h('h2', { class: 'lt-group__title' }, YEAR_TITLES[key] || `Año ${key}`, h('small', {}, plural(sections.find((x) => x.key === key).items.length, collectionMeta(id).noun[0], collectionMeta(id).noun[1]))) : null, node);
  if (id === 'months') {
    return { el: h('div', {}, sections.map((sec) => titled(sec.key, h('ul', { class: 'lt-months' }, sec.items.map((l) => h('li', {}, monthCard(l, year))))))) };
  }
  if (id === 'reasons') return { el: h('div', {}, sections.map((sec) => titled(sec.key, h('ul', { class: 'lt-reasons' }, sec.items.map((l) => h('li', {}, reasonRow(l, id, readState, year))))))) };
  return { el: h('div', {}, sections.map((sec) => titled(sec.key, h('ul', { class: 'lt-notes' }, sec.items.map((l) => h('li', {}, noteCard(l, id, readState, year))))))) };
}

/**
 * @param {object} o
 * @param {string} o.id           colección
 * @param {'calendario'|'lista'} [o.mode]
 * @param {object} o.content
 * @param {object} o.readState
 * @param {() => string} o.today
 * @param {object} o.calendarHooks  { isDesktop, onSelect, onOpenReader, onMonthChange }
 * @param {(mode: string) => string} o.modeHref   enlace para cambiar de calendario a lista
 * @param {1|2|null} [o.year]       año de la colección que se muestra (null = todos)
 * @param {(year: 1|2|null) => void} [o.onYear]  la persona eligió otro año
 */
export function renderCollection({ id, mode = 'calendario', year = null, content, readState, today, calendarHooks, modeHref, onYear }) {
  const meta = collectionMeta(id);
  const years = isCalendarCollection(id) ? [] : content.yearsOf(id);
  const activeYear = years.length > 1 && year && years.includes(year) ? year : null; // sin segundo año cargado no hay selector ni filtro
  const scoped = (list) => (activeYear ? list.filter((l) => (l.year || 1) === activeYear) : list);
  const total = scoped(content.lettersOf(id)).length;
  const search = h('input', { class: 'lt-search__input', type: 'search', placeholder: 'Buscar en esta colección', 'aria-label': `Buscar dentro de «${meta.title}»`, autocomplete: 'off', enterkeyhint: 'search', spellcheck: 'false' });
  const clear = h('button', { class: 'lt-search__clear', type: 'button', 'aria-label': 'Borrar búsqueda', hidden: true }, icon('x'));
  const searchBox = h('div', { class: 'lt-search' }, h('span', { class: 'lt-search__icon' }, icon('search')), search, clear);

  const tabs = isCalendarCollection(id) ? h('div', { class: 'lt-tabs', role: 'tablist', 'aria-label': `Cómo explorar ${id === 'chapter-two' ? 'el segundo' : 'el primer'} capítulo` },
    h('a', { class: 'lt-tab', role: 'tab', href: modeHref('calendario'), 'aria-selected': mode === 'lista' ? 'false' : 'true' }, icon('calendar'), 'Calendario'),
    h('a', { class: 'lt-tab', role: 'tab', href: modeHref('lista'), 'aria-selected': mode === 'lista' ? 'true' : 'false' }, icon('list'), 'Lista')) : null;

  const chip = h('span', { class: 'lt-chip' }, describeCount(id, total));
  const yearTabs = years.length > 1 ? h('div', { class: 'lt-tabs lt-tabs--years', role: 'group', 'aria-label': 'Año de la colección' },
    [[null, 'Todos'], [1, 'Primer año'], [2, 'Segundo año']].filter(([y]) => y === null || years.includes(y)).map(([y, label]) => h('button', {
      class: 'lt-tab', type: 'button', 'data-year': y == null ? 'all' : String(y), 'aria-pressed': (activeYear ?? null) === y ? 'true' : 'false', onClick: () => onYear?.(y),
    }, label))) : null;
  const head = h('header', { class: 'lt-chead' },
    h('div', {},
      h('a', { class: 'lt-back', href: '#/cartas' }, icon('arrowLeft'), 'Todas las cartas'),
      h('h1', { class: 'lt-chead__title' }, emTitle(meta.title)),
      h('p', { class: 'lt-chead__desc' }, meta.description),
      h('div', { class: 'lt-chead__meta' }, chip, tabs, yearTabs)),
    searchBox);

  const main = body(id, { content, readState, mode, today, calendarHooks, year: activeYear });
  const holder = h('div', { class: 'lt-cbody' }, main.el);
  const results = h('div', { class: 'lt-cresults', hidden: true });

  let timer = 0;
  const run = () => {
    const q = search.value.trim();
    clear.hidden = !search.value;
    if (!q) { results.hidden = true; holder.hidden = false; results.replaceChildren(); return; }
    const hits = scoped(content.search(q, { collections: [id], limit: 100 }));
    results.replaceChildren(renderResults({ query: q, results: hits, content, readState, scopeLabel: `«${meta.title}»` }));
    results.hidden = false;
    holder.hidden = true;
  };
  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 120); });
  clear.addEventListener('click', () => { search.value = ''; run(); search.focus(); });

  return {
    el: h('div', { class: 'lt-collection' }, head, holder, results),
    calendar: main.calendar || null,
    bodyHost: main.host || null,
    setCount(n) { chip.textContent = describeCount(id, n); }, // «Cartas nuevas» llega después de pintar
    destroy() { clearTimeout(timer); main.calendar?.destroy(); },
  };
}
