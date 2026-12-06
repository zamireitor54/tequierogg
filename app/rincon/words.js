// «Mis palabras para ella» (solo el autor: content_revisions solo lo deja leer y escribir a él). Calendario del primer y segundo capítulo,
// búsqueda en todas las colecciones, lo pendiente (borradores y programados) y crear: dedicatorias de un día, notitas, razones, mensajes de
// apoyo, cumpleaños y cartas del mes. Las cartas nuevas con fotos siguen en su editor de Cartas (tabla `letters`).
import { h } from '../utils/dom.js';
import { card, cardHead, empty, chip, status, longDate, stamp, icon, fill, COLLECTION_LABELS } from './parts.js';
import { indexRevisions, pendingList, dayContents, monthMarks, dedicationId, newTextId } from './words-model.js';
import { bogotaToday, CHAPTER_ONE, CHAPTER_TWO, addDays, parseMonthKey, monthKeyOf, shiftMonth, monthLabel, toDateKey, daysInMonth, weekdayIndex, WEEKDAYS } from '../letters/dates.js';

const FIRST_MONTH = monthKeyOf(CHAPTER_ONE.start);
const LAST_MONTH = monthKeyOf(addDays(CHAPTER_TWO.start, CHAPTER_TWO.days - 1));
const FILTERS = [['', 'Todas'], ...Object.entries(COLLECTION_LABELS)];
const NEW_KINDS = [['love-notes', 'Notita'], ['reasons', 'Razón'], ['hugs', 'Mensaje de apoyo'], ['birthday', 'Cumpleaños'], ['months', 'Carta del mes']];

const clip = (s, n = 160) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
const labelOf = (l) => [l.dedication ? 'Dedicatoria' : COLLECTION_LABELS[l.collection] || 'Texto', l.dateKey ? longDate(l.dateKey) : l.number ? `N.º ${l.number}` : null].filter(Boolean).join(' · ');
const isCustom = (l) => l.collection === 'new-letters' && !l.isNew && !l.dedication; // carta de la tabla `letters`: se edita en Cartas

function stateChips(l, entry) {
  return [
    l.isNew ? chip(l.dedication ? 'Dedicatoria' : 'Nuevo', 'rose') : l.revised ? chip('Editado', 'strong') : isCustom(l) ? null : chip('Original', 'muted'),
    entry?.drafts.length ? chip('Borrador pendiente', 'muted') : null,
    entry?.scheduled.length ? chip(`Programado · ${stamp(entry.scheduled[0].publish_at)}`, 'rose') : null,
  ];
}

export async function mountArea(host, { service }) {
  let alive = true;
  let searchTimer = 0;
  const note = status();
  const [{ lettersContent }, { confirmDialog }, { openWordEditor }] = await Promise.all([
    import('../letters/content.js'), import('../gallery/confirm.js'), import('./word-editor.js'),
  ]);
  const { lettersHash } = await import('../letters/route-state.js');

  const S = { rows: [], index: new Map(), month: monthKeyOf(bogotaToday()), day: bogotaToday(), query: '', filter: '' };
  if (S.month < FIRST_MONTH) S.month = FIRST_MONTH;
  if (S.month > LAST_MONTH) S.month = LAST_MONTH;

  async function reload({ fresh = false } = {}) {
    // Lo vigente llega con el contenido (content_effective); el historial completo, de la tabla (solo el autor).
    await (fresh ? lettersContent.refreshPrivate() : lettersContent.load());
    S.rows = await service.revisions();
    S.index = indexRevisions(S.rows);
  }

  const letters = () => lettersContent.letters();

  async function edit(letter = null, create = null) {
    if (letter && isCustom(letter)) { location.hash = lettersHash({ collection: 'new-letters', letter: letter.id }); return; }
    const { changed } = await openWordEditor({ service, content: lettersContent, index: S.index, letter, create, confirm: confirmDialog });
    if (changed && alive) { note.textContent = 'Guardado.'; await reload({ fresh: true }).catch((e) => { note.textContent = e.message; }); paint(); }
  }

  function row(l) {
    const entry = S.index.get(l.id);
    return h('li', { class: 'rc-word' },
      h('button', { class: 'rc-word__open', type: 'button', onClick: () => edit(l) },
        h('span', { class: 'rc-word__label' }, labelOf(l)),
        l.title && !/^Día \d+$/.test(l.title) ? h('span', { class: 'rc-word__title' }, l.title) : null,
        h('span', { class: 'rc-word__text' }, clip(l.body)),
        h('span', { class: 'rc-chips' }, ...stateChips(l, entry))));
  }

  /* ── Pendiente ── */
  const pendingHost = h('div');
  function paintPending() {
    const list = pendingList(S.index);
    if (!list.length) { pendingHost.replaceChildren(); return; }
    pendingHost.replaceChildren(card('rc-pending', cardHead('Pendiente', 'Borradores (solo tú los ves) y lo programado que aún no llega.', 'clock'),
      h('ul', { class: 'rc-words' }, ...list.map(({ id, kind, row: r }) => {
        const l = lettersContent.byId(id);
        const fake = l || { id, collection: r.collection, title: r.title, body: r.body, dateKey: r.date_key ? String(r.date_key).slice(0, 10) : null, isNew: true, dedication: r.collection === 'new-letters' && !!r.date_key };
        return h('li', { class: 'rc-word' }, h('button', { class: 'rc-word__open', type: 'button', onClick: () => edit(l || null, l ? null : { id, collection: r.collection, dateKey: fake.dateKey, dedication: fake.dedication }) },
          h('span', { class: 'rc-word__label' }, labelOf(fake)),
          h('span', { class: 'rc-word__text' }, clip(r.body)),
          h('span', { class: 'rc-chips' }, kind === 'draft' ? chip(`Borrador · ${stamp(r.created_at)}`, 'muted') : chip(`Programado · ${stamp(r.publish_at)}`, 'rose'))));
      }))));
  }

  /* ── Buscar ── */
  const search = h('input', { class: 'rc-input', type: 'search', placeholder: 'Buscar una palabra o frase', 'aria-label': 'Buscar en todas tus palabras', autocomplete: 'off' });
  const filter = h('select', { class: 'rc-input', 'aria-label': 'Colección' }, ...FILTERS.map(([v, t]) => h('option', { value: v }, t)));
  const results = h('div', { class: 'rc-results' });
  function paintResults() {
    const q = S.query.trim();
    if (!q && !S.filter) { results.replaceChildren(); return; }
    let list;
    if (q) list = lettersContent.search(q, { includeLocked: true, limit: 60, ...(S.filter ? { collections: [S.filter] } : {}) });
    else list = letters().filter((l) => l.collection === S.filter).sort((a, b) => (a.dateKey && b.dateKey ? a.dateKey.localeCompare(b.dateKey) : (a.order ?? 0) - (b.order ?? 0)));
    const shown = list.slice(0, 120);
    fill(results,
      h('p', { class: 'rc-fact rc-fact--soft' }, list.length ? `${list.length} ${list.length === 1 ? 'texto' : 'textos'}${list.length > shown.length ? ` (se muestran ${shown.length}: afina la búsqueda)` : ''}.` : 'Nada coincide.'),
      shown.length ? h('ul', { class: 'rc-words' }, ...shown.map(row)) : null);
  }
  search.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { S.query = search.value; paintResults(); }, 180); });
  filter.addEventListener('change', () => { S.filter = filter.value; paintResults(); });

  /* ── Calendario ── */
  const calTitle = h('h3', { class: 'rc-cal__title', 'aria-live': 'polite' });
  const prev = h('button', { class: 'rc-iconbtn', type: 'button', 'aria-label': 'Mes anterior', onClick: () => { S.month = shiftMonth(S.month, -1); paintCalendar(); } }, icon('chevronLeft'));
  const next = h('button', { class: 'rc-iconbtn', type: 'button', 'aria-label': 'Mes siguiente', onClick: () => { S.month = shiftMonth(S.month, 1); paintCalendar(); } }, icon('chevronRight'));
  const grid = h('div', { class: 'rc-cal__grid', role: 'grid' });
  const dayHost = h('div', { class: 'rc-day' });
  function paintCalendar() {
    prev.disabled = S.month <= FIRST_MONTH;
    next.disabled = S.month >= LAST_MONTH;
    calTitle.textContent = monthLabel(S.month);
    const { year, month } = parseMonthKey(S.month);
    const marks = monthMarks(letters(), S.index, S.month);
    const lead = weekdayIndex(`${S.month}-01`);
    const today = bogotaToday();
    const cells = [...WEEKDAYS.map((w) => h('span', { class: 'rc-cal__wd', 'aria-hidden': 'true' }, w.short))];
    for (let i = 0; i < lead; i += 1) cells.push(h('span', { class: 'rc-cal__pad' }));
    for (let d = 1; d <= daysInMonth(year, month); d += 1) {
      const key = toDateKey(year, month, d);
      const m = marks.get(key);
      const label = [longDate(key), m?.main ? 'con mensaje' : null, m?.extra ? `${m.extra} más` : null, m?.edited ? 'editado' : null, m?.pending ? 'pendiente' : null].filter(Boolean).join(', ');
      cells.push(h('button', {
        class: `rc-cal__day${m?.main ? ' has-main' : ''}${m?.edited ? ' is-edited' : ''}${m?.pending ? ' is-pending' : ''}${key === today ? ' is-today' : ''}`,
        type: 'button', 'aria-label': label, 'aria-pressed': key === S.day ? 'true' : 'false',
        onClick: () => { S.day = key; paintCalendar(); dayHost.scrollIntoView({ block: 'nearest' }); },
      }, String(d), m?.extra ? h('span', { class: 'rc-cal__dot', 'aria-hidden': 'true' }) : null));
    }
    grid.replaceChildren(...cells);
    paintDay();
  }

  function paintDay() {
    const { main, others, pending } = dayContents(letters(), S.index, S.day);
    const taken = [...letters().map((l) => l.id), ...S.index.keys()];
    const addDedication = h('button', { class: 'rc-btn rc-btn--quiet', type: 'button', onClick: () => edit(null, { id: dedicationId(S.day, taken), collection: 'new-letters', dateKey: S.day, dedication: true }) }, icon('plus'), 'Añadir una dedicatoria');
    const pendingNew = pending.filter((p) => !lettersContent.byId(p.id));
    fill(dayHost,
      h('h3', { class: 'rc-day__title' }, longDate(S.day), S.day > bogotaToday() ? h('span', { class: 'rc-day__future' }, ' · aún no llega') : null),
      main ? h('ul', { class: 'rc-words' }, row(main)) : empty('Este día no tiene mensaje diario.'),
      others.length ? h('ul', { class: 'rc-words' }, ...others.map(row)) : null,
      pendingNew.length ? h('ul', { class: 'rc-words' }, ...pendingNew.map((p) => h('li', { class: 'rc-word' }, h('button', { class: 'rc-word__open', type: 'button', onClick: () => edit(null, { id: p.id, collection: p.row.collection, dateKey: S.day, dedication: p.row.collection === 'new-letters' }) },
        h('span', { class: 'rc-word__label' }, 'Nuevo, aún sin publicar'), h('span', { class: 'rc-word__text' }, clip(p.row.body)),
        h('span', { class: 'rc-chips' }, p.kind === 'draft' ? chip('Borrador', 'muted') : chip(`Programado · ${stamp(p.row.publish_at)}`, 'rose')))))) : null,
      h('div', { class: 'rc-day__acts' }, addDedication));
  }

  /* ── Nuevo ── */
  const newRow = h('div', { class: 'rc-new' },
    ...NEW_KINDS.map(([collection, label]) => h('button', { class: 'rc-btn rc-btn--quiet', type: 'button', onClick: () => edit(null, { id: newTextId(collection), collection, ...(collection === 'months' ? { dateKey: S.day } : {}) }) }, icon('plus'), label)),
    h('a', { class: 'rc-btn rc-btn--quiet', href: lettersHash({ collection: 'new-letters' }) }, icon('mail'), 'Carta nueva (con fotos)'));

  function paint() {
    if (!alive) return;
    paintPending(); paintResults(); paintCalendar();
  }

  host.replaceChildren(h('p', { class: 'rc-empty' }, 'Abriendo tus palabras…'));
  try { await reload(); } catch (e) {
    host.replaceChildren(empty(e?.message || 'No se pudieron abrir tus palabras.'));
    return { destroy() { alive = false; } };
  }
  host.replaceChildren(h('div', { class: 'rc-grid rc-grid--words' },
    h('div', {}, pendingHost),
    h('div', { class: 'rc-stack' }, card('rc-search', cardHead('Buscar y editar', 'En los dos capítulos, las cartas del 11, notitas, razones, apoyo y cumpleaños. Nada se borra: cada cambio es una versión nueva.', 'search'),
      h('div', { class: 'rc-search__bar' }, search, filter), results),
      card('rc-create', cardHead('Escribir algo nuevo', 'Queda como borrador, publicado o programado; tú eliges si avisa.', 'pencil'), newRow, note)),
    card('rc-cal', cardHead('Calendario', 'Toca un día para ver su mensaje, editarlo, intercambiarlo o añadirle una dedicatoria.', 'calendar'),
      h('div', { class: 'rc-cal__nav' }, prev, calTitle, next), grid, dayHost)));
  paint();
  return { destroy() { alive = false; clearTimeout(searchTimer); } };
}
