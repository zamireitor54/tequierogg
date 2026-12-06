// Barra de Recuerdos: buscador, filtros (Lugares · Álbumes · Fechas · Orden), menú «Vista» (tamaño del mosaico + información) y chips.
// Escritorio: popovers anclados al botón. Móvil (< 768 px): hojas inferiores (components/sheet.js) y una hoja «Filtros» completa.
// Todo se hace sobre datos ya cargados (store.setQuery): ninguna consulta de red por tecla ni por filtro.
import { h } from '../utils/dom.js';
import { iconSvg } from '../components/icons.js';
import { openSheet } from '../components/sheet.js';
import { activeFilters, hasActiveFilters, MONTH_NAMES, NO_ALBUM_KEY } from './filters-core.js';
import { getMosaicSize, setMosaicSize, onMosaicSize } from './grid.js';

const SEARCH_DEBOUNCE = 200;
const MESES = MONTH_NAMES;
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const SORTS = [{ value: 'recent', label: 'Más recientes' }, { value: 'oldest', label: 'Más antiguos' }, { value: 'random', label: 'Al azar' }];
const isSheetViewport = () => typeof matchMedia === 'function' && matchMedia('(max-width: 767px)').matches;

const icon = (name, cls = '') => { const s = document.createElement('span'); s.className = `gv-ico ${cls}`.trim(); s.setAttribute('aria-hidden', 'true'); s.innerHTML = iconSvg(name); return s; };

/** Opciones del filtro por álbum. Esquema nuevo: por identificador, con «Sin álbum»; los vacíos no aparecen (no hay nada que filtrar). Anterior: por nombre, como siempre. */
function albumOptions(st, store, { withCount = true } = {}) {
  const v2 = !!st.capabilities?.independentAlbums;
  const list = (st.facets.albums || []).filter((a) => !v2 || a.count > 0).map((a) => ({ value: v2 ? a.id : a.name, label: a.name, meta: a.count }));
  if (v2) list.unshift({ value: NO_ALBUM_KEY, label: 'Sin álbum', meta: store.unalbumed().length });
  return withCount ? list : list.map(({ meta, ...o }) => o);
}

const FILTER_ICON = { text: 'search', place: 'mapPin', album: 'images', year: 'calendar', month: 'calendar', range: 'calendar' };
/** Filtros que cuentan para la insignia de «Filtros» (el texto del buscador ya se ve en su campo). */
const filterCount = (query) => activeFilters(query).filter((f) => f.key !== 'text').length;
/** Resumen de las fechas activas para el botón: «Julio 2026», «2026», «13 jul 2026 – 20 jul 2026»… */
function dateSummary(query) {
  const by = Object.fromEntries(activeFilters(query).map((f) => [f.key, f.label]));
  if (by.range) return by.range;
  return [by.month, by.year].filter(Boolean).join(' ');
}

/* ── Paneles (se reutilizan en el popover de escritorio y en la hoja móvil) ───────────────── */
/** Lista de una sola opción con buscador cuando hay muchas (lugares, álbumes) y teclado completo. */
function listPanel({ label, options, selected, allLabel, onPick, searchPlaceholder, extra }) {
  const searchable = options.length > 8;
  const box = h('div', { class: 'gv-list__box', role: 'listbox', 'aria-label': label });
  const empty = h('p', { class: 'gv-list__empty', hidden: true }, 'Sin coincidencias.');
  const all = allLabel == null ? options : [{ value: '', label: allLabel }, ...options];
  const nodes = all.map((o) => {
    const on = String(o.value) === String(selected || '');
    const b = h('button', { class: 'gv-opt', type: 'button', role: 'option', 'aria-selected': String(on), tabindex: on ? '0' : '-1', 'data-value': o.value, 'data-k': `o-${o.value}`, 'data-text': norm(o.label) },
      h('span', { class: 'gv-opt__label' }, o.label),
      o.meta != null ? h('span', { class: 'gv-opt__meta' }, String(o.meta)) : null,
      icon('check', 'gv-opt__check'));
    b.addEventListener('click', () => onPick(o.value));
    return b;
  });
  if (!nodes.some((n) => n.tabIndex === 0) && nodes[0]) nodes[0].tabIndex = 0;
  box.append(...nodes, empty);

  const visible = () => nodes.filter((n) => !n.hidden);
  box.addEventListener('keydown', (e) => {
    const list = visible();
    const i = list.indexOf(document.activeElement);
    let n = -1;
    if (e.key === 'ArrowDown') n = Math.min(list.length - 1, i + 1);
    else if (e.key === 'ArrowUp') n = Math.max(0, i - 1);
    else if (e.key === 'Home') n = 0;
    else if (e.key === 'End') n = list.length - 1;
    if (n < 0) return;
    e.preventDefault();
    list[n]?.focus();
  });

  const root = h('div', { class: 'gv-list' });
  if (searchable) {
    const input = h('input', { class: 'gv-list__input', type: 'search', placeholder: searchPlaceholder, autocomplete: 'off', spellcheck: 'false', 'aria-label': searchPlaceholder });
    input.addEventListener('input', () => {
      const q = norm(input.value).trim();
      let any = false;
      for (const n of nodes) { n.hidden = !!q && n.dataset.value !== '' && !n.dataset.text.includes(q); any = any || !n.hidden; }
      empty.hidden = any;
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); visible()[0]?.focus(); }
    });
    root.append(h('div', { class: 'gv-list__search' }, icon('search'), input));
  }
  root.append(box);
  if (extra) root.append(extra);
  return root;
}

/** Fechas: año, mes y un intervalo de fechas reales. Se reconstruye tras cada cambio para reflejar disponibilidad. */
function datesPanel({ store, done }) {
  const root = h('div', { class: 'gv-dates' });
  const render = () => {
    const keep = document.activeElement?.closest?.('.gv-dates') === root ? document.activeElement.dataset?.k : null;
    const { query: q, facets } = store.getState();
    const years = facets.years || [];
    const months = facets.months || [];
    const monthOk = (m) => months.some((x) => Number(x.month) === m && (!q.year || Number(x.year) === Number(q.year)));

    const chip = (text, pressed, onClick, k, disabled = false) => {
      const b = h('button', { class: 'gv-chipbtn', type: 'button', 'aria-pressed': String(pressed), 'data-k': k, disabled: disabled || null }, text);
      b.addEventListener('click', onClick);
      return b;
    };
    const yearRow = h('div', { class: 'gv-chiprow', role: 'group', 'aria-label': 'Año' },
      chip('Todos', !q.year, () => { store.setQuery({ year: '', from: '', to: '' }); render(); }, 'y-all'),
      ...years.map((y) => chip(String(y), Number(q.year) === Number(y), () => {
        const patch = { year: String(y), from: '', to: '' };
        if (q.month && !months.some((x) => Number(x.year) === Number(y) && Number(x.month) === Number(q.month))) patch.month = '';
        store.setQuery(patch); render();
      }, `y-${y}`)));
    const monthRow = h('div', { class: 'gv-chiprow gv-chiprow--months', role: 'group', 'aria-label': 'Mes' },
      ...MESES.map((name, i) => chip(cap(name.slice(0, 3)), Number(q.month) === i + 1, () => {
        store.setQuery({ month: Number(q.month) === i + 1 ? '' : String(i + 1), from: '', to: '' }); render();
      }, `m-${i + 1}`, !monthOk(i + 1))));

    const dateInput = (field, label) => {
      const input = h('input', { class: 'gv-date', type: 'date', value: q[field] || '', 'aria-label': label, 'data-k': `r-${field}` });
      input.addEventListener('change', () => { store.setQuery({ [field]: input.value, year: '', month: '' }); render(); });
      return h('label', { class: 'gv-field' }, h('span', { class: 'gv-field__label' }, label), input);
    };
    const any = !!(q.year || q.month || q.from || q.to);
    const clear = h('button', { class: 'gv-linkbtn', type: 'button', disabled: !any || null, onClick: () => { store.setQuery({ year: '', month: '', from: '', to: '' }); render(); } }, 'Quitar fechas');
    const ready = h('button', { class: 'zg-btn zg-btn--primary gv-done', type: 'button', onClick: done }, 'Listo');

    root.replaceChildren(
      h('p', { class: 'gv-sectitle' }, 'Año'), yearRow,
      h('p', { class: 'gv-sectitle' }, 'Mes'), monthRow,
      h('p', { class: 'gv-sectitle' }, 'Entre fechas'), h('div', { class: 'gv-daterow' }, dateInput('from', 'Desde'), dateInput('to', 'Hasta')),
      h('div', { class: 'gv-panelfoot' }, clear, ready));
    if (keep) root.querySelector(`[data-k="${CSS.escape(keep)}"]`)?.focus();
  };
  render();
  return root;
}

/* ── Barra ────────────────────────────────────────────────────────────────────────────────── */
export function createToolbar({ store }) {
  let state = store.getState();
  let openDropdown = null;
  let sheet = null;
  let timer = 0;
  let destroyed = false;

  /* Buscador */
  const input = h('input', { class: 'gv-search__input', type: 'search', name: 'gallery-search-zamge', placeholder: 'Busca un recuerdo…', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'search', 'aria-label': 'Buscar recuerdos' });
  const clearBtn = h('button', { class: 'gv-search__clear', type: 'button', 'aria-label': 'Borrar búsqueda', hidden: true }, icon('x'));
  const search = h('form', { class: 'gv-search', role: 'search' }, icon('search', 'gv-search__icon'), input, clearBtn);

  const commit = () => {
    clearTimeout(timer); timer = 0;
    const text = input.value.trim();
    if (text !== (store.getState().query.text || '')) store.setQuery({ text });
  };
  input.addEventListener('input', () => {
    clearBtn.hidden = !input.value;
    clearTimeout(timer);
    timer = setTimeout(commit, SEARCH_DEBOUNCE);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && input.value) { e.preventDefault(); input.value = ''; clearBtn.hidden = true; commit(); }
  });
  search.addEventListener('submit', (e) => { e.preventDefault(); commit(); });
  clearBtn.addEventListener('click', () => { input.value = ''; clearBtn.hidden = true; commit(); input.focus(); });

  /* Desplegables */
  const closeAll = () => { openDropdown?.close(); sheet?.close(); };

  function dropdown({ id, ic, label, title, build, valueOf, popoverOnly = false, extraClass = '' }) {
    const panelId = `gv-pop-${id}`;
    const labelEl = h('span', { class: 'gv-ctl__label' }, label);
    const btn = h('button', { class: `gv-ctl ${extraClass}`.trim(), type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-controls': panelId, 'data-ctl': id }, icon(ic), labelEl, icon('chevronDown', 'gv-ctl__chev'));
    const panel = h('div', { class: `gv-pop ${extraClass ? `${extraClass.replace('gv-ctl', 'gv-pop')}` : ''}`.trim(), id: panelId, role: 'dialog', 'aria-label': title, hidden: true });
    const el = h('div', { class: `gv-dd ${popoverOnly ? 'gv-dd--keep' : ''}`.trim(), 'data-dd': id }, btn, panel);
    const self = { el, btn, label };

    const onDown = (e) => { if (!el.contains(e.target)) self.close(); };
    const onFocusOut = (e) => { if (e.relatedTarget && !el.contains(e.relatedTarget)) self.close(); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); self.close({ restore: true }); } };

    self.open = () => {
      if (isSheetViewport() && !popoverOnly) {
        closeAll();
        let handle = null;
        const body = build({ close: () => handle?.close(), sheet: true });
        handle = openSheet({ title, body, onClose: () => { if (sheet === handle) sheet = null; } });
        sheet = handle;
        return;
      }
      if (openDropdown && openDropdown !== self) openDropdown.close();
      panel.replaceChildren(build({ close: () => self.close({ restore: true }), sheet: false }));
      panel.hidden = false;
      panel.classList.remove('is-end');
      if (panel.getBoundingClientRect().right > window.innerWidth - 8) panel.classList.add('is-end');
      btn.setAttribute('aria-expanded', 'true');
      openDropdown = self;
      document.addEventListener('pointerdown', onDown, true);
      el.addEventListener('focusout', onFocusOut);
      el.addEventListener('keydown', onKey);
      (panel.querySelector('[aria-selected="true"], [aria-pressed="true"], input, button') || panel).focus?.({ preventScroll: true });
    };
    self.close = ({ restore = false } = {}) => {
      if (panel.hidden) return;
      panel.hidden = true;
      panel.replaceChildren();
      btn.setAttribute('aria-expanded', 'false');
      if (openDropdown === self) openDropdown = null;
      document.removeEventListener('pointerdown', onDown, true);
      el.removeEventListener('focusout', onFocusOut);
      el.removeEventListener('keydown', onKey);
      if (restore) btn.focus({ preventScroll: true });
    };
    /** Vuelve a construir el panel abierto (llegó la lista de álbumes) conservando el foco dentro de él. */
    self.rebuild = () => {
      if (panel.hidden) return;
      const had = panel.contains(document.activeElement);
      panel.replaceChildren(build({ close: () => self.close({ restore: true }), sheet: false }));
      if (had) (panel.querySelector('[aria-selected="true"], input, button') || panel).focus?.({ preventScroll: true });
    };
    self.update = (st) => {
      const v = valueOf(st);
      labelEl.textContent = v || label;
      btn.classList.toggle('is-active', !!v && id !== 'sort');
      btn.title = v ? `${title}: ${v}` : title;
    };
    btn.addEventListener('click', () => (panel.hidden ? self.open() : self.close({ restore: true })));
    return self;
  }

  const dPlace = dropdown({
    id: 'place', ic: 'mapPin', label: 'Lugares', title: 'Lugares',
    valueOf: (st) => st.query.place,
    build: ({ close }) => {
      const st = store.getState();
      return listPanel({ label: 'Lugares', options: (st.facets.places || []).map((p) => ({ value: p, label: p })), selected: st.query.place, allLabel: 'Todos los lugares', searchPlaceholder: 'Buscar un lugar…', onPick: (v) => { store.setQuery({ place: v }); close(); } });
    },
  });
  const dAlbum = dropdown({
    id: 'album', ic: 'images', label: 'Álbumes', title: 'Álbumes',
    valueOf: (st) => (st.query.album ? (store.albumLabel(st.query.album) || String(st.query.album).replace(/^legacy:/, '')) : ''),
    build: ({ close }) => {
      const st = store.getState();
      const v2 = !!st.capabilities?.independentAlbums;
      if (v2 && st.albums.status === 'idle') store.ensureAlbums().catch(() => {});          // la lista de álbumes se pide al abrir el selector (una vez)
      const loading = v2 && st.albums.status !== 'ready' && st.albums.status !== 'error' ? h('p', { class: 'gv-list__empty ga-loading', role: 'status' }, 'Cargando álbumes…') : null;
      return listPanel({ label: 'Álbumes', options: albumOptions(st, store), selected: st.query.album, allLabel: 'Todos los álbumes', searchPlaceholder: 'Buscar un álbum…', onPick: (v) => { store.setQuery({ album: v }); close(); }, extra: loading });
    },
  });
  const dDate = dropdown({
    id: 'date', ic: 'calendar', label: 'Fechas', title: 'Fechas',
    valueOf: (st) => dateSummary(st.query),
    build: ({ close }) => datesPanel({ store, done: close }),
  });
  const shuffleExtra = (close) => h('div', { class: 'gv-panelfoot' }, h('button', { class: 'gv-linkbtn', type: 'button', onClick: () => { store.reshuffle(); close(); } }, icon('shuffle'), h('span', {}, 'Barajar de nuevo')));
  const dSort = dropdown({
    id: 'sort', ic: 'arrowUpDown', label: 'Orden', title: 'Orden',
    valueOf: (st) => SORTS.find((s) => s.value === st.query.sort)?.label || '',
    build: ({ close }) => {
      const st = store.getState();
      return listPanel({
        label: 'Orden', options: SORTS, selected: st.query.sort, allLabel: null, searchPlaceholder: '',
        onPick: (v) => { store.setQuery({ sort: v }); close(); },
        extra: st.query.sort === 'random' ? shuffleExtra(close) : null,
      });
    },
  });
  const shuffleBtn = h('button', { class: 'gv-iconctl', type: 'button', 'aria-label': 'Barajar de nuevo', title: 'Barajar de nuevo', hidden: true }, icon('shuffle'));
  shuffleBtn.addEventListener('click', () => store.reshuffle());

  /* Menú «Vista»: tamaño del mosaico (Compacta / Amplia) e información (Limpia / Detallada). Dos preferencias distintas. */
  let viewSync = null;
  function viewPanel({ close }) {
    const group = (title, items, current, pick) => {
      const row = h('div', { class: 'gv-viewrow', role: 'group', 'aria-label': title });
      const btns = items.map((it) => {
        const b = h('button', { class: 'gv-viewopt', type: 'button', 'aria-pressed': 'false', 'data-value': it.value }, icon(it.icon), h('span', {}, it.label));
        b.addEventListener('click', () => pick(it.value));
        row.append(b);
        return b;
      });
      return { el: h('div', { class: 'gv-viewgrp' }, h('p', { class: 'gv-sectitle' }, title), row), paint: () => { const cur = current(); for (const b of btns) b.setAttribute('aria-pressed', String(b.dataset.value === cur)); } };
    };
    const size = group('Tamaño de las fotos', [{ value: 'compact', label: 'Compacta', icon: 'layoutGrid' }, { value: 'wide', label: 'Amplia', icon: 'maximize' }], () => getMosaicSize(), (v) => setMosaicSize(v));
    const info = group('Información', [{ value: 'clean', label: 'Limpia', icon: 'image' }, { value: 'detailed', label: 'Detallada', icon: 'list' }], () => store.getState().density, (v) => store.setDensity(v));
    const done = h('div', { class: 'gv-panelfoot gv-panelfoot--end' }, h('button', { class: 'zg-btn zg-btn--primary gv-done', type: 'button', onClick: close }, 'Listo'));
    viewSync = () => { size.paint(); info.paint(); };
    viewSync();
    // En teléfonos (< 480 px) «Compacta» y «Amplia» dan las mismas 2 columnas: ofrecer una opción que no cambia nada confunde.
    const narrow = !!window.matchMedia?.('(max-width: 479px)').matches;
    return h('div', { class: 'gv-view' }, ...(narrow ? [] : [size.el]), info.el, done);
  }
  const dView = dropdown({
    id: 'view', ic: 'layoutGrid', label: 'Vista', title: 'Vista', popoverOnly: true, extraClass: 'gv-ctl--view',
    valueOf: () => '',
    build: viewPanel,
  });
  const offSize = onMosaicSize(() => viewSync?.());

  /* Hoja «Filtros» (móvil): todo en una sola hoja con selectores nativos */
  const filtersBtn = h('button', { class: 'gv-ctl gv-ctl--filters', type: 'button', 'aria-haspopup': 'dialog', 'data-ctl': 'filters' }, icon('slidersHorizontal'), h('span', { class: 'gv-ctl__label' }, 'Filtros'), h('span', { class: 'gv-ctl__count', hidden: true }));
  let sheetRefresh = null;
  function openFiltersSheet() {
    closeAll();
    const v2Albums = !!store.getState().capabilities?.independentAlbums;
    if (v2Albums && store.getState().albums.status === 'idle') store.ensureAlbums().catch(() => {});      // al abrir los filtros se pide la lista de álbumes (una vez)
    const selectField = (label, name, options, value, onChange) => {
      const sel = h('select', { class: 'gv-select', name, 'aria-label': label }, options.map((o) => h('option', { value: o.value, selected: String(o.value) === String(value || '') || null }, o.label)));
      sel.addEventListener('change', () => onChange(sel.value));
      return h('label', { class: 'gv-field' }, h('span', { class: 'gv-field__label' }, label), sel);
    };
    const body = h('div', { class: 'gv-filters' });
    const albumChoices = (st) => [{ value: '', label: 'Todos los álbumes' }, ...albumOptions(st, store).map((o) => ({ value: o.value, label: `${o.label} (${o.meta})` }))];
    let albumsRef = null;
    const viewBtn = h('button', { class: 'zg-btn zg-btn--primary', type: 'button' }, 'Ver recuerdos');
    const clearBtn2 = h('button', { class: 'zg-btn zg-btn--secondary', type: 'button' }, 'Limpiar filtros');
    const build = () => {
      const st = store.getState();
      const q = st.query;
      const f = st.facets;
      body.replaceChildren(
        selectField('Lugar', 'place', [{ value: '', label: 'Todos los lugares' }, ...(f.places || []).map((p) => ({ value: p, label: p }))], q.place, (v) => store.setQuery({ place: v })),
        selectField('Álbum', 'album', albumChoices(st), q.album, (v) => store.setQuery({ album: v })),
        h('div', { class: 'gv-daterow' },
          selectField('Año', 'year', [{ value: '', label: 'Todos' }, ...(f.years || []).map((y) => ({ value: String(y), label: String(y) }))], q.year, (v) => store.setQuery({ year: v, from: '', to: '' })),
          selectField('Mes', 'month', [{ value: '', label: 'Todos' }, ...MESES.map((m, i) => ({ value: String(i + 1), label: cap(m) }))], q.month, (v) => store.setQuery({ month: v, from: '', to: '' }))),
        h('div', { class: 'gv-daterow' },
          h('label', { class: 'gv-field' }, h('span', { class: 'gv-field__label' }, 'Desde'), (() => { const i = h('input', { class: 'gv-date', type: 'date', value: q.from || '' }); i.addEventListener('change', () => store.setQuery({ from: i.value, year: '', month: '' })); return i; })()),
          h('label', { class: 'gv-field' }, h('span', { class: 'gv-field__label' }, 'Hasta'), (() => { const i = h('input', { class: 'gv-date', type: 'date', value: q.to || '' }); i.addEventListener('change', () => store.setQuery({ to: i.value, year: '', month: '' })); return i; })())),
        selectField('Orden', 'sort', SORTS, q.sort, (v) => store.setQuery({ sort: v })),
        ...(q.sort === 'random' ? [h('button', { class: 'gv-linkbtn', type: 'button', onClick: () => store.reshuffle() }, icon('shuffle'), h('span', {}, 'Barajar de nuevo'))] : []));
      const n = st.counts?.results ?? 0;
      viewBtn.textContent = `Ver ${n} ${n === 1 ? 'recuerdo' : 'recuerdos'}`;
      clearBtn2.disabled = !hasActiveFilters(q);
    };
    build();
    albumsRef = store.getState().albums;
    let handle = null;
    viewBtn.addEventListener('click', () => handle?.close());
    clearBtn2.addEventListener('click', () => { store.clearFilters(); input.value = ''; clearBtn.hidden = true; build(); });
    handle = openSheet({
      title: 'Filtros', body, footer: [clearBtn2, viewBtn],
      onClose: () => { if (sheet === handle) sheet = null; sheetRefresh = null; },
    });
    sheet = handle;
    // Solo los textos dependientes de los resultados se refrescan en vivo: reconstruir los selectores quitaría el foco.
    sheetRefresh = (st) => {
      if (st.albums !== albumsRef) {                       // llegó (o cambió) la lista de álbumes: se rehacen solo las opciones de ese selector
        if (albumsRef) {
          const sel = body.querySelector('select[name="album"]');
          if (sel) {
            sel.replaceChildren(...albumChoices(st).map((o) => h('option', { value: o.value }, o.label)));
            sel.value = st.query.album || '';
          }
        }
        albumsRef = st.albums;
      }
      const n = st.counts?.results ?? 0;
      viewBtn.textContent = `Ver ${n} ${n === 1 ? 'recuerdo' : 'recuerdos'}`;
      clearBtn2.disabled = !hasActiveFilters(st.query);
    };
  }
  filtersBtn.addEventListener('click', openFiltersSheet);

  /* Controles: en móvil, una fila desplazable; en escritorio, a continuación del buscador */
  const controls = h('div', { class: 'gv-controls', role: 'group', 'aria-label': 'Filtros y orden' },
    filtersBtn, dPlace.el, dAlbum.el, dDate.el, dSort.el, shuffleBtn, dView.el);
  const bar = h('div', { class: 'gv-bar' }, search, controls);

  /* Chips de filtros activos + «Limpiar filtros» integrado */
  const chips = h('div', { class: 'gv-chips', hidden: true, role: 'group', 'aria-label': 'Filtros activos' });
  let chipSig = '';
  function paintChips(st) {
    const list = activeFilters(st.query, { albumLabel: (v) => store.albumLabel(v) });
    const sig = JSON.stringify(list.map((f) => [f.key, f.label]));
    chips.hidden = !list.length;
    if (sig === chipSig) return;
    chipSig = sig;
    const nodes = list.map((f) => {
      const label = f.key === 'text' ? `Búsqueda ${f.label}` : f.label;
      const b = h('button', { class: 'gv-chip', type: 'button', 'aria-label': `Quitar filtro: ${label}` }, icon(FILTER_ICON[f.key] || 'filter', 'gv-chip__ico'), h('span', { class: 'gv-chip__text' }, f.label), icon('x', 'gv-chip__x'));
      b.addEventListener('click', () => { store.setQuery(f.patch); });
      return b;
    });
    nodes.push(h('button', { class: 'gv-chip-clear', type: 'button', onClick: () => { store.clearFilters(); } }, 'Limpiar filtros'));
    chips.replaceChildren(...nodes);
  }

  let albumsRef = null;
  function update(next) {
    state = next;
    if (next.albums !== albumsRef) { albumsRef = next.albums; if (openDropdown === dAlbum) dAlbum.rebuild(); }
    const q = next.query;
    if (!timer && (q.text || '') !== input.value.trim()) { input.value = q.text || ''; }
    clearBtn.hidden = !input.value;
    for (const d of [dPlace, dAlbum, dDate, dSort, dView]) d.update(next);
    const nActive = filterCount(q);
    const countEl = filtersBtn.querySelector('.gv-ctl__count');
    countEl.hidden = !nActive;
    countEl.textContent = String(nActive);
    filtersBtn.classList.toggle('is-active', nActive > 0);
    filtersBtn.setAttribute('aria-label', nActive ? `Filtros, ${nActive} activos` : 'Filtros');
    shuffleBtn.hidden = q.sort !== 'random';
    viewSync?.();
    paintChips(next);
    sheetRefresh?.(next);
  }

  update(state);
  return {
    bar, chips, update, closeAll,
    destroy() { destroyed = true; clearTimeout(timer); closeAll(); offSize(); viewSync = null; },
    get destroyed() { return destroyed; },
  };
}
