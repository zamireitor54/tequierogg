// Calendario compacto de Inicio. Reutiliza el modelo de fechas de Cartas (app/letters/dates.js: monthGrid, specialDate, Bogotá) y se alimenta
// de lettersContent solo para saber qué días tienen una carta que ya llegó. No hay otra implementación de fechas.
//   · Escritorio y tableta: el mes completo (6 filas fijas: la altura no salta al cambiar de mes).
//   · Teléfono: la semana (44 px por día) y un botón para ver el mes entero.
//   · Un corazón pequeño marca los días con carta; las fechas especiales reales (comienzo, meses, aniversarios) se distinguen con fondo lavanda;
//     HOY lleva un aro rosa y el DÍA ELEGIDO un relleno morado (son cosas distintas y pueden coincidir).
// UNA SOLA FUENTE DE ESTADO: la fecha elegida (`selected`) es la misma que la de la tarjeta «Palabras para mi niña». Elegir un día (toque, clic o
// teclado) no abre nada: avisa con `onSelect` y la tarjeta se actualiza; los días sin carta también se pueden elegir (la tarjeta lo explica).
// Cambiar de mes conserva el número del día (se ajusta al último día si el mes nuevo es más corto); en la vista de semana avanza 7 días.
// Teclado: flechas (día/semana) eligen y mueven el foco, Inicio/Fin (semana), Re Pág/Av Pág (mes) y Mayús + Re Pág/Av Pág (año).
// Un solo tabindex=0 (cuadrícula con foco móvil).
import { addDays, formatDateKey, monthBounds, monthGrid, monthKeyOf, monthLabel, shiftMonth, specialDate, weekdayIndex, MONTH_NAMES, WEEKDAYS, bogotaDateKey } from '../letters/dates.js';

const HEART = 'M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z';

/** Etiqueta accesible de un día («3 de diciembre de 2026 · hoy · seleccionado · Nuestro mes · hay una carta»). */
export function dayLabel(cell) {
  const parts = [formatDateKey(cell.dateKey, 'long')];
  if (cell.isToday) parts.push('hoy');
  if (cell.isSelected) parts.push('seleccionado');
  if (cell.specialLabel) parts.push(cell.specialLabel);
  parts.push(cell.hasLetter ? 'hay una carta' : 'sin carta');
  return parts.join(' · ');
}

/**
 * Vista del calendario (PURA).
 * @param {{ mode: 'month'|'week', focus: string, today: string, selected?: string|null, hasLetter: (key: string) => boolean }} o
 *   `focus` decide qué mes/semana se ve (en la práctica es la fecha elegida); `selected` marca el día elegido.
 */
export function buildMiniView({ mode, focus, today, selected = null, hasLetter = () => false }) {
  const mk = monthKeyOf(focus);
  const grid = monthGrid(mk, { today, fixedWeeks: mode === 'month' });
  if (!grid) return null;
  const decorate = (cell) => ({
    dateKey: cell.dateKey, day: cell.day, inMonth: cell.inMonth, isToday: cell.isToday, isSelected: !!cell.dateKey && cell.dateKey === selected,
    isSpecial: !!cell.marker?.special, specialId: cell.marker?.special || '', specialLabel: cell.marker?.specialLabel || '',
    hasLetter: !!cell.dateKey && !!hasLetter(cell.dateKey),
  });
  let weeks = grid.weeks.map((w) => w.map(decorate));
  if (mode === 'week') weeks = [weeks.find((w) => w.some((c) => c.dateKey === focus)) || weeks[0]];
  const cells = weeks.map((w) => w.map((c) => ({ ...c, label: dayLabel(c) })));
  const first = cells[0][0].dateKey;
  const last = cells[cells.length - 1][6].dateKey;
  // Semana a caballo entre dos meses: «nov – dic 2026».
  const a = monthKeyOf(first); const b = monthKeyOf(last);
  const label = mode === 'week' && a !== b
    ? `${MONTH_NAMES[Number(a.slice(5)) - 1].slice(0, 3)} – ${MONTH_NAMES[Number(b.slice(5)) - 1].slice(0, 3)} ${b.slice(0, 4)}`.replace(/^./, (c) => c.toUpperCase())
    : monthLabel(mk);
  return { mode, monthKey: mk, label, weekdays: WEEKDAYS, weeks: cells, first, last };
}

/** Frase breve con la fecha especial del mes (`2026-12` → «11 de diciembre · cumplimos 11 meses»), o '' si el mes no tiene ninguna. */
export function specialNote(monthKey) {
  const { first, last } = monthBounds(monthKey) || {};
  if (!first) return '';
  for (let key = first; key <= last; key = addDays(key, 1)) {
    const s = specialDate(key);
    if (!s) continue;
    const when = `${Number(key.slice(8))} de ${MONTH_NAMES[Number(key.slice(5, 7)) - 1]}`;
    if (s.id === 'monthsary' && s.months > 0) return `${when} · cumplimos ${s.months} ${s.months === 1 ? 'mes' : 'meses'}`;
    if (s.id === 'anniversary' && s.years > 0) return `${when} · ${s.years === 1 ? 'nuestro primer año' : `${s.years} años juntos`}`;
    return `${when} · ${s.label.toLowerCase()}`;
  }
  return '';
}

/** Destino al mover el foco con el teclado (null si la tecla no mueve). */
export function moveFocus(key, dateKey, { shift = false } = {}) {
  switch (key) {
    case 'ArrowLeft': return addDays(dateKey, -1);
    case 'ArrowRight': return addDays(dateKey, 1);
    case 'ArrowUp': return addDays(dateKey, -7);
    case 'ArrowDown': return addDays(dateKey, 7);
    case 'Home': return addDays(dateKey, -weekdayIndex(dateKey));
    case 'End': return addDays(dateKey, 6 - weekdayIndex(dateKey));
    case 'PageUp': case 'PageDown': return shiftKeepingDay(dateKey, (key === 'PageUp' ? -1 : 1) * (shift ? 12 : 1));
    default: return null;
  }
}

/** Mismo número de día en otro mes (a `delta` meses); si ese mes es más corto se queda en su último día (31 de marzo → 28 de febrero). */
export function shiftKeepingDay(dateKey, delta) {
  const mk = shiftMonth(monthKeyOf(dateKey), delta);
  if (!mk) return dateKey;
  const day = Math.min(Number(dateKey.slice(8)), Number(monthBounds(mk).last.slice(8)));
  return `${mk}-${String(day).padStart(2, '0')}`;
}

/** Fecha elegida tras pasar un periodo: semana → mismos días de la semana ±7; mes → el mismo número de día del mes anterior/siguiente. */
export function stepSelected({ mode, selected, dir }) {
  return mode === 'week' ? addDays(selected, 7 * dir) : shiftKeepingDay(selected, dir);
}

const svgHeart = () => {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'home-cal__heart');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', HEART);
  svg.append(path);
  return svg;
};

/**
 * @param {HTMLElement} root  la tarjeta `.home-cal` (con #home-cal-title, #home-cal-grid y los botones [data-cal]).
 * @param {{ today?: () => string, onSelect: (dateKey: string, info: { source: 'pointer'|'keyboard'|'step'|'today' }) => void, narrow?: MediaQueryList }} o
 */
export function createMiniCalendar(root, { today = () => bogotaDateKey(), onSelect, narrow = window.matchMedia('(max-width: 767px)') } = {}) {
  const title = root.querySelector('#home-cal-title');
  const grid = root.querySelector('#home-cal-grid');
  const expandBtn = root.querySelector('#home-cal-expand');
  const expandText = expandBtn?.querySelector('.home-cal__expand-t') || expandBtn;
  const note = root.querySelector('#home-cal-note');
  let selected = today();
  let expanded = false;
  let reveal = false;
  let titleText = '';
  let noteMonth = '';
  let content = null;
  let focusNext = false;
  let sig = '';
  let off = [];

  const hasLetter = (key) => {
    if (!content) return false;
    const now = today();
    return content.forDate(key, { today: now }).some((l) => !l.isDraft && !l.isScheduled);
  };
  const mode = () => (narrow.matches && !expanded ? 'week' : 'month');

  const dayButtons = () => [...grid.querySelectorAll('.home-cal__day')];

  /** Solo cambia lo que depende de la fecha elegida (clases, foco móvil y etiquetas): no se reconstruye la rejilla. */
  function paintSelection(view) {
    const now = today();
    dayButtons().forEach((btn) => {
      const key = btn.dataset.date;
      const sel = key === selected;
      btn.classList.toggle('is-selected', sel);
      btn.tabIndex = sel ? 0 : -1;
      btn.parentElement?.setAttribute('aria-selected', String(sel));
      const cell = view?.weeks.flat().find((c) => c.dateKey === key);
      if (cell) btn.setAttribute('aria-label', cell.label);
      if (key === now) btn.setAttribute('aria-current', 'date'); else btn.removeAttribute('aria-current');
    });
  }

  function render({ force = false } = {}) {
    const view = buildMiniView({ mode: mode(), focus: selected, today: today(), selected, hasLetter });
    if (!view) return;
    const nextSig = `${view.mode}|${view.first}|${view.last}|${today()}|${content ? 'c' : '-'}`;
    root.dataset.mode = view.mode;
    root.toggleAttribute('data-at-today', selected === today());
    root.toggleAttribute('data-expanded', expanded && narrow.matches);
    if (reveal) { reveal = false; root.dataset.reveal = ''; } else delete root.dataset.reveal;
    // Título en dos partes (mes en cursiva elegante y año discreto); el texto sigue siendo «Diciembre 2026».
    if (title && titleText !== view.label) {
      titleText = view.label;
      const cut = view.label.lastIndexOf(' ');
      const m = document.createElement('span'); m.className = 'home-cal__m'; m.textContent = view.label.slice(0, cut);
      const y = document.createElement('span'); y.className = 'home-cal__y'; y.textContent = view.label.slice(cut + 1);
      title.replaceChildren(m, ' ', y);
    }
    if (note && noteMonth !== view.monthKey) { noteMonth = view.monthKey; note.textContent = specialNote(view.monthKey); }
    if (expandBtn) {
      expandBtn.hidden = !narrow.matches;
      expandBtn.setAttribute('aria-expanded', String(expanded));
      expandText.textContent = expanded ? 'Ver solo la semana' : 'Ver todo el mes';
    }
    if (!force && nextSig === sig && dayButtons().length) {
      paintSelection(view);
    } else {
      sig = nextSig;
      const head = document.createElement('div');
      head.className = 'home-cal__row home-cal__row--head';
      head.setAttribute('role', 'row');
      view.weekdays.forEach((w) => {
        const c = document.createElement('span');
        c.className = 'home-cal__wd';
        c.setAttribute('role', 'columnheader');
        c.setAttribute('aria-label', w.long);
        c.textContent = w.short;
        head.append(c);
      });
      const rows = view.weeks.map((week, r) => {
        const row = document.createElement('div');
        row.className = 'home-cal__row';
        row.setAttribute('role', 'row');
        row.style.setProperty('--r', String(r));
        week.forEach((cell, c) => {
          const wrap = document.createElement('div');
          wrap.setAttribute('role', 'gridcell');
          wrap.setAttribute('aria-selected', String(cell.isSelected));
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'home-cal__day';
          btn.dataset.date = cell.dateKey;
          btn.tabIndex = cell.isSelected ? 0 : -1;
          btn.setAttribute('aria-label', cell.label);
          if (cell.isToday) { btn.classList.add('is-today'); btn.setAttribute('aria-current', 'date'); }
          if (cell.isSelected) btn.classList.add('is-selected');
          if (cell.isSpecial) { btn.classList.add('is-special'); btn.dataset.special = cell.specialId; }
          if (cell.hasLetter) btn.classList.add('has-letter');
          if (!cell.inMonth && view.mode === 'month') btn.classList.add('is-out');
          // Día de la semana dentro del mosaico (solo se ve en la vista de semana; la etiqueta accesible ya lo dice).
          const dw = document.createElement('span');
          dw.className = 'home-cal__dw';
          dw.setAttribute('aria-hidden', 'true');
          dw.textContent = cell.isToday ? 'hoy' : view.weekdays[c].abbr;
          btn.append(dw);
          const n = document.createElement('span');
          n.className = 'home-cal__n';
          n.textContent = String(cell.day);
          btn.append(n);
          if (cell.hasLetter) btn.append(svgHeart());
          wrap.append(btn);
          row.append(wrap);
        });
        return row;
      });
      grid.replaceChildren(head, ...rows);
    }
    if (focusNext) { focusNext = false; grid.querySelector('.home-cal__day.is-selected')?.focus({ preventScroll: true }); }
  }

  /** Elige una fecha: repinta y avisa (la tarjeta se actualiza desde el aviso). */
  function choose(key, source, { notify = true } = {}) {
    if (!key) return;
    const changed = key !== selected;
    selected = key;
    render();
    if (notify && (changed || source === 'today')) onSelect?.(key, { source });
  }

  const on = (el, type, fn, opts) => { el.addEventListener(type, fn, opts); off.push(() => el.removeEventListener(type, fn, opts)); };

  on(root, 'click', (e) => {
    const t = e.target instanceof Element ? e.target : null;
    const ctl = t?.closest('[data-cal]');
    if (ctl && root.contains(ctl)) {
      const kind = ctl.dataset.cal;
      if (kind === 'prev' || kind === 'next') choose(stepSelected({ mode: mode(), selected, dir: kind === 'next' ? 1 : -1 }), 'step');
      else if (kind === 'today') choose(today(), 'today');
      return;
    }
    if (expandBtn && t?.closest('#home-cal-expand')) { expanded = !expanded; reveal = true; render(); return; }
    const day = t?.closest('.home-cal__day');
    if (day && grid.contains(day)) choose(day.dataset.date, 'pointer');
  });

  on(grid, 'keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const day = e.target instanceof Element ? e.target.closest('.home-cal__day') : null;
    if (!day) return;
    const next = moveFocus(e.key, day.dataset.date, { shift: e.shiftKey });
    if (!next) return;
    e.preventDefault();
    focusNext = true;
    choose(next, 'keyboard');
  });

  const onNarrow = () => render({ force: true });
  narrow.addEventListener?.('change', onNarrow);
  off.push(() => narrow.removeEventListener?.('change', onNarrow));

  render();

  return {
    /** Conecta el contenido (cuando ya cargó): se repintan los corazones. */
    setContent(next) { content = next; render({ force: true }); },
    /** Elige una fecha desde fuera (la tarjeta ya lo sabe): repinta sin avisar. */
    select(key) { choose(key, 'external', { notify: false }); },
    /** Repinta (otro día, cartas nuevas…). Con `goToday` la fecha elegida vuelve a hoy. */
    refresh({ goToday = false } = {}) { if (goToday) selected = today(); render({ force: true }); },
    get selected() { return selected; },
    focusDay() { grid.querySelector('.home-cal__day.is-selected')?.focus({ preventScroll: true }); },
    destroy() { off.forEach((fn) => fn()); off = []; },
  };
}
