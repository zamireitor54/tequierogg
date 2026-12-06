// Calendario de Cartas 2.0 (UN solo motor para el primer y el segundo capítulo): calendario verdadero a la izquierda y la carta seleccionada a la derecha (escritorio).
// Cualquier mes y año se puede navegar (2025, 2026, 2027 y posteriores; los días sin carta con estado honesto). La selección cambia el panel
// EN SU SITIO: ni scrollIntoView ni cambios de altura de página (el panel mide lo mismo que el calendario).
// No toca el historial ni el router: avisa con onSelect / onOpenReader y el índice decide.
import { h } from '../utils/dom.js';
import { icon, prose, staticHtml } from './parts.js';
import { HEART_MARK, EMPTY_ENVELOPE } from './illustrations.js';
import { monthGrid, shiftMonth, shiftYear, monthKeyOf, chapterAt, CHAPTER_ONE, CHAPTER_TWO, WEEKDAYS } from './dates.js';
import { selectionFor, chapterShortcuts, cellLabel, moveDate, LEGEND } from './calendar-model.js';
import { readerModel } from './reader-model.js';

/**
 * @param {object} o
 * @param {object} o.content        lettersContent (ya cargado)
 * @param {() => string} o.today    «hoy» en Bogotá
 * @param {() => boolean} o.isDesktop  ¿se muestra el panel con la carta (≥ 960 px)?
 * @param {(dateKey: string) => void} o.onSelect       la persona eligió una fecha
 * @param {(letter: object, dateKey: string) => void} o.onOpenReader  «Leer en pantalla completa» (panel)
 * @param {(dateKey: string) => void} o.onMonthChange  cambió el mes visible
 * @param {1|2} [o.chapter]         capítulo desde el que se entró (solo cambia los atajos y el texto de ayuda; el calendario es el mismo)
 */
export function createCalendar({ content, today, isDesktop, onSelect, onOpenReader, onMonthChange, chapter = 1 }) {
  const state = { month: monthKeyOf(today()), selected: null, letterIndex: 0 };
  let cells = new Map();   // dateKey → botón del mes visible
  let focusKey = null;     // celda con tabindex 0 (roving)

  const title = h('h2', { class: 'lt-cal__title', 'aria-live': 'polite' });
  const todayBtn = h('button', { class: 'lt-pill', type: 'button', 'data-cal': 'today' }, icon('calendar'), 'Hoy');
  const tbody = h('tbody');
  const thead = h('thead', {}, h('tr', {}, WEEKDAYS.map((w) => h('th', { scope: 'col', abbr: w.long, 'aria-label': w.long }, w.short))));
  const grid = h('table', { class: 'lt-grid', role: 'grid', 'aria-labelledby': 'lt-cal-title' }, thead, tbody);
  title.id = 'lt-cal-title';

  const step = (label, prevBtn, nextBtn) => h('div', { class: 'lt-step', role: 'group', 'aria-label': label }, prevBtn, h('span', { class: 'lt-step__label', 'aria-hidden': 'true' }, label), nextBtn);
  const navBtn = (act, label, ic) => h('button', { class: 'lt-iconbtn', type: 'button', 'data-cal': act, 'aria-label': label }, icon(ic));
  const nav = h('div', { class: 'lt-cal__nav' },
    step('Mes', navBtn('prev-month', 'Mes anterior', 'chevronLeft'), navBtn('next-month', 'Mes siguiente', 'chevronRight')),
    step('Año', navBtn('prev-year', 'Año anterior', 'chevronLeft'), navBtn('next-year', 'Año siguiente', 'chevronRight')));
  const legend = h('ul', { class: 'lt-legend', 'aria-label': 'Leyenda del calendario' }, LEGEND.map((l) => h('li', { class: 'lt-legend__item' },
    l.id === 'letter' ? staticHtml('span', 'lt-legend__swatch', HEART_MARK) : h('span', { class: `lt-legend__swatch lt-legend__swatch--${l.id}`, 'aria-hidden': 'true' }), l.label)));
  const calendar = h('section', { class: 'lt-cal', 'aria-label': 'Calendario de cartas' },
    h('div', { class: 'lt-cal__top' }, title, todayBtn), nav, grid, legend);

  const panelScroll = h('div', { class: 'lt-panel__scroll', tabindex: '-1' });
  const panel = h('section', { class: 'lt-panel', 'aria-label': 'Carta del día seleccionado', 'aria-live': 'polite' }, panelScroll);
  const el = h('div', { class: 'lt-calwrap' }, calendar, panel);

  /* ── Rejilla ─────────────────────────────────────────────────────────── */
  function dayCell(cell) {
    if (!cell.inMonth) return h('td', { 'aria-hidden': 'true' }, h('span', { class: 'lt-day--out' }, String(cell.day)));
    const m = cell.marker;
    const letters = m.hasLetter && !m.locked ? content.forDate(cell.dateKey, { today: today() }) : [];
    const btn = h('button', {
      class: ['lt-day', cell.isSelected && 'is-selected', cell.isToday && 'is-today', m.special && 'is-special', m.hasLetter && !m.locked && 'has-letter', m.locked && 'is-locked', cell.dateKey > today() && 'is-future'].filter(Boolean).join(' '),
      type: 'button', 'data-date': cell.dateKey, tabindex: '-1', 'aria-pressed': cell.isSelected ? 'true' : 'false', 'aria-label': cellLabel(cell, letters),
    });
    btn.append(h('span', { class: 'lt-day__n' }, String(cell.day)));
    const mark = h('span', { class: 'lt-day__mark', 'aria-hidden': 'true' });
    if (m.hasLetter && !m.locked) mark.innerHTML = HEART_MARK;
    else if (m.locked) mark.append(icon('lock', 'lt-day__lock'));
    btn.append(mark);
    if (m.count > 1 && !m.locked) btn.append(h('span', { class: 'lt-day__more', 'aria-hidden': 'true' })); // más de un contenido ese día (p. ej. diario + carta del mes)
    cells.set(cell.dateKey, btn);
    return h('td', { role: 'gridcell' }, btn);
  }

  function renderGrid() {
    const g = monthGrid(state.month, { today: today(), selected: state.selected, monthlyDates: content.monthlyDateKeys(), customDates: content.customDateKeys(), chapterTwoDates: content.chapterTwoDateKeys() });
    cells = new Map();
    title.textContent = g.label;
    tbody.replaceChildren(...g.weeks.map((week) => h('tr', { role: 'row' }, week.map(dayCell))));
    const first = [state.selected, today()].find((k) => k && cells.has(k)) || g.weeks.flat().find((c) => c.inMonth)?.dateKey;
    focusKey = first;
    const f = cells.get(focusKey);
    if (f) f.tabIndex = 0;
  }

  function setSelectedClass(prevKey, nextKey) {
    const a = prevKey && cells.get(prevKey);
    const b = nextKey && cells.get(nextKey);
    if (a) { a.classList.remove('is-selected'); a.setAttribute('aria-pressed', 'false'); }
    if (b) { b.classList.add('is-selected'); b.setAttribute('aria-pressed', 'true'); }
    if (focusKey && cells.get(focusKey)) cells.get(focusKey).tabIndex = -1;
    focusKey = nextKey && cells.has(nextKey) ? nextKey : focusKey;
    if (focusKey && cells.get(focusKey)) cells.get(focusKey).tabIndex = 0;
  }

  /* ── Panel de la carta ───────────────────────────────────────────────── */
  function stateBlock(titleText, hint, extra) {
    return h('div', { class: 'lt-panel__state' }, staticHtml('span', '', EMPTY_ENVELOPE), h('p', { class: 'lt-panel__state-title' }, titleText), hint ? h('p', { class: 'lt-panel__state-hint' }, hint) : null, extra);
  }

  function renderPanel() {
    const sel = state.selected ? selectionFor(state.selected, { content, today: today() }) : null;
    let showPanel = true;
    let node;
    if (!sel) {
      const shortcuts = chapterShortcuts(today(), Math.random, { chapter, content });
      node = stateBlock('Elige un día para leer su mensaje', `Cada fecha del ${chapter === 2 ? 'segundo' : 'primer'} capítulo guarda unas palabras.`, shortcuts.length
        ? h('div', { class: 'lt-panel__shortcuts' }, shortcuts.map((s) => h('button', { class: 'lt-pill', type: 'button', 'data-shortcut': s.dateKey, title: s.hint }, s.label))) : null);
      showPanel = isDesktop();
    } else if (sel.state === 'letters') {
      const list = sel.letters;
      state.letterIndex = Math.min(state.letterIndex, list.length - 1);
      const letter = list[state.letterIndex];
      const model = readerModel(letter, { mode: 'date' });
      const day = chapterAt(sel.dateKey);
      const chapterOf = (l) => (l.collection === 'chapter-one' ? CHAPTER_ONE : l.collection === 'chapter-two' ? CHAPTER_TWO : null);
      const tabLabel = (l) => (l.collection === 'months' ? (l.variant === 'anniversary' ? 'Carta de aniversario' : 'Carta del mes') : 'Mensaje del día');
      node = h('div', { class: 'lt-panel__inner' },
        h('div', { class: 'lt-panel__row' },
          h('p', { class: 'lt-panel__date' }, sel.long),
          h('button', { class: 'lt-pill', type: 'button', 'data-open-reader': letter.id }, icon('maximize'), 'Leer en pantalla completa')),
        list.length > 1 ? h('div', { class: 'lt-letter-tabs', role: 'tablist', 'aria-label': 'Cartas de este día' }, list.map((l, i) => h('button', {
          class: 'lt-letter-tab', type: 'button', role: 'tab', 'aria-selected': i === state.letterIndex ? 'true' : 'false', 'data-letter-index': String(i),
        }, tabLabel(l)))) : null,
        h('div', {},
          h('p', { class: 'lt-eyebrow' }, [model.eyebrow, chapterOf(letter) && day ? ` · Mensaje ${day.number} de ${chapterOf(letter).days}` : ''].join('')),
          h('h2', { class: 'lt-panel__title' }, model.title),
          model.sub && letter.collection === 'months' ? h('p', { class: 'lt-panel__sub' }, model.sub) : null,
          model.isUnapproved ? h('p', { class: 'lt-panel__draft' }, 'Borrador para revisión: aún no está aprobado') : null),
        prose(model.paragraphs));
      showPanel = isDesktop(); // en móvil la carta se lee en el lector inmersivo; el panel solo aparece con un día sin carta o aún cerrado
    } else {
      node = stateBlock(sel.message, [sel.hint, sel.state === 'empty' ? sel.long.replace(/^./, (c) => c.toUpperCase()) : ''].filter(Boolean).join(' · '));
      if (sel.state === 'locked') node = stateBlock('Todavía no es el día', sel.message);
      showPanel = true;
    }
    panel.hidden = !showPanel;
    panelScroll.replaceChildren(node);
    panelScroll.scrollTop = 0;
  }

  /* ── API ─────────────────────────────────────────────────────────────── */
  function setMonth(month, { silent = false } = {}) {
    if (!month || month === state.month) return;
    state.month = month;
    renderGrid();
    if (!silent) onMonthChange?.(month);
  }
  function select(dateKey, { month = true } = {}) {
    const prev = state.selected;
    state.selected = dateKey || null;
    state.letterIndex = 0;
    if (dateKey && month && monthKeyOf(dateKey) !== state.month) { state.month = monthKeyOf(dateKey); renderGrid(); }
    else setSelectedClass(prev, state.selected);
    renderPanel();
  }

  el.addEventListener('click', (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;
    const day = target.closest('.lt-day');
    if (day) { onSelect?.(day.dataset.date); return; }
    const act = target.closest('[data-cal]')?.dataset.cal;
    if (act === 'prev-month') setMonth(shiftMonth(state.month, -1));
    else if (act === 'next-month') setMonth(shiftMonth(state.month, 1));
    else if (act === 'prev-year') setMonth(shiftYear(state.month, -1));
    else if (act === 'next-year') setMonth(shiftYear(state.month, 1));
    else if (act === 'today') { const t = today(); setMonth(monthKeyOf(t)); }
    const sc = target.closest('[data-shortcut]');
    if (sc) onSelect?.(sc.dataset.shortcut);
    const tab = target.closest('[data-letter-index]');
    if (tab) { state.letterIndex = Number(tab.dataset.letterIndex) || 0; renderPanel(); }
    const open = target.closest('[data-open-reader]');
    if (open) { const letter = content.byId(open.dataset.openReader); if (letter) onOpenReader?.(letter, state.selected); }
  });

  // Teclado en la rejilla: flechas (±1 día / ±1 semana), Inicio/Fin de semana, RePág/AvPág (mes). Un solo elemento con tabindex 0.
  grid.addEventListener('keydown', (e) => {
    const btn = e.target instanceof Element ? e.target.closest('.lt-day') : null;
    if (!btn || e.altKey || e.ctrlKey || e.metaKey) return;
    const k = btn.dataset.date;
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    let target = null;
    if (delta) target = moveDate(k, delta);
    else if (e.key === 'Home') target = moveDate(k, -((new Date(`${k}T00:00:00Z`).getUTCDay() + 6) % 7));
    else if (e.key === 'End') target = moveDate(k, 6 - ((new Date(`${k}T00:00:00Z`).getUTCDay() + 6) % 7));
    else if (e.key === 'PageUp' || e.key === 'PageDown') { const m = (e.key === 'PageUp' ? shiftMonth(state.month, e.shiftKey ? -12 : -1) : shiftMonth(state.month, e.shiftKey ? 12 : 1)); target = `${m}-${k.slice(8)}`; }
    if (!target) return;
    e.preventDefault();
    const m = monthKeyOf(target);
    if (m !== state.month) { setMonth(m); }
    const dest = cells.get(target) || cells.get(`${m}-${String(Math.min(Number(target.slice(8)), 28)).padStart(2, '0')}`);
    if (dest) { if (focusKey && cells.get(focusKey)) cells.get(focusKey).tabIndex = -1; dest.tabIndex = 0; focusKey = dest.dataset.date; dest.focus({ preventScroll: true }); }
  });

  renderGrid();
  renderPanel();

  return {
    el,
    getState: () => ({ ...state }),
    setMonth,
    select,
    /** Repinta (p. ej. al cruzar el punto de corte móvil/escritorio o al llegar cartas nuevas). */
    refresh() { renderGrid(); renderPanel(); },
    refreshPanel: renderPanel,
    /** Foco en el día seleccionado o el que tiene tabindex 0 (al volver del lector). */
    focusDay() { const b = cells.get(state.selected) || cells.get(focusKey); b?.focus({ preventScroll: true }); },
    destroy() { cells = new Map(); },
  };
}
