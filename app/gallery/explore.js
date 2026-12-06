// Modos de exploración (Todos / Álbumes / Fechas / Lugares) y el «alcance» abierto (un álbum, un lugar…).
// Cambiar de modo es cambiar la FORMA de explorar (no filtra); los filtros de la barra siguen aplicándose a los grupos.
// Sin fotos duplicadas: cada recuerdo vive una sola vez en los datos; aquí solo se agrupan y se enseña una portada.
import { h } from '../utils/dom.js';
import { iconSvg } from '../components/icons.js';
import { createDatesView } from './dates-view.js';
import { wirePhoto } from './card.js';
import { formatDateRange } from './filters-core.js';
import { locationOf } from './location-service.js';
import { ADMIN_NOTE } from './albums-core.js';

export const MODES = Object.freeze([
  { id: 'all', label: 'Todos', icon: 'layoutGrid' },
  { id: 'albums', label: 'Álbumes', icon: 'images' },
  { id: 'dates', label: 'Fechas', icon: 'calendar' },
  { id: 'places', label: 'Lugares', icon: 'mapPin' },
]);

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const icon = (name) => { const s = document.createElement('span'); s.className = 'gv-ico'; s.setAttribute('aria-hidden', 'true'); s.innerHTML = iconSvg(name); return s; };

/* ── Pestañas de modo ─────────────────────────────────────────────────────────────────────── */
/** Navegación secundaria compacta con comportamiento real (tablist con flechas, Inicio/Fin). El panel es el cuerpo de la vista. */
export function createModeTabs({ onSelect, panelId }) {
  const tabs = new Map();
  const el = h('div', { class: 'gv-modes', role: 'tablist', 'aria-label': 'Forma de explorar los recuerdos' });
  for (const m of MODES) {
    const b = h('button', { class: 'gv-mode', type: 'button', role: 'tab', id: `gv-tab-${m.id}`, 'aria-selected': 'false', 'aria-controls': panelId, tabindex: '-1', 'data-mode': m.id }, icon(m.icon), h('span', {}, m.label));
    b.addEventListener('click', () => onSelect(m.id));
    tabs.set(m.id, b);
    el.append(b);
  }
  el.addEventListener('keydown', (e) => {
    const list = [...tabs.values()];
    const i = list.indexOf(document.activeElement);
    if (i < 0) return;
    let n = -1;
    if (e.key === 'ArrowRight') n = (i + 1) % list.length;
    else if (e.key === 'ArrowLeft') n = (i - 1 + list.length) % list.length;
    else if (e.key === 'Home') n = 0;
    else if (e.key === 'End') n = list.length - 1;
    if (n < 0) return;
    e.preventDefault();
    list[n].focus();
    onSelect(list[n].dataset.mode);
  });
  return {
    el,
    update(mode) {
      for (const [id, b] of tabs) {
        const on = id === mode;
        b.setAttribute('aria-selected', String(on));
        b.tabIndex = on ? 0 : -1;
        b.classList.toggle('is-active', on);
      }
    },
  };
}

/* ── Cabecera del alcance abierto ─────────────────────────────────────────────────────────── */
const SCOPE_BACK = { album: 'Álbumes', place: 'Lugares', date: 'Fechas' };
const SCOPE_KIND = { album: 'Álbum', place: 'Lugar', date: 'Fecha' };

/** Título compacto + contador + «volver» para un álbum / lugar / fecha abierto. */
export function createScopeHeader({ type, title, count, range, backLabel, onBack }) {
  const back = h('button', { class: 'gv-back', type: 'button', onClick: onBack }, icon('arrowLeft'), h('span', {}, backLabel || `Volver a ${SCOPE_BACK[type] || 'todos'}`));
  const meta = [plural(count, 'recuerdo', 'recuerdos'), range].filter(Boolean).join(' · ');
  return h('div', { class: 'gv-scope' },
    back,
    h('div', { class: 'gv-scope__text' },
      h('p', { class: 'gv-scope__kind' }, SCOPE_KIND[type] || 'Recuerdos'),
      h('h2', { class: 'gv-scope__title' }, title),
      h('p', { class: 'gv-scope__meta' }, meta)));
}

/* ── Portadas ─────────────────────────────────────────────────────────────────────────────── */
function coverImage(item, width, alt) {
  const img = h('img', { class: 'gg-cover__img', alt: alt || '', width: Math.round(width), height: Math.round(width * 1.25) });
  const ph = h('span', { class: 'gg-card__ph', 'aria-hidden': 'true' });
  ph.innerHTML = iconSvg('imageOff');
  const box = h('span', { class: 'gg-cover' }, img, ph);
  if (item) wirePhoto(img, item, width, { measureRatio: false, onBroken: () => box.classList.add('is-broken') });
  else box.classList.add('is-broken');
  return box;
}

function countBadge(n) {
  const b = h('span', { class: 'gg-count', 'aria-hidden': 'true' });
  b.innerHTML = iconSvg('images');
  b.append(document.createTextNode(String(n)));
  return b;
}

/**
 * Punto REAL de un lugar para abrirlo en el mapa: el más usado entre sus recuerdos con coordenadas válidas (`locationOf`: las de la
 * base de datos y, si faltan, las guardadas en este navegador). Devuelve { loc, item } o null. Nunca se geocodifica ni se inventa:
 * un lugar con nombre pero sin coordenadas solo se puede explorar, no abrir en el mapa. No carga Leaflet (§16).
 */
export function placeTarget(group) {
  const points = new Map();
  for (const item of group?.items || []) {
    let loc = null;
    try { loc = locationOf(item); } catch { loc = null; }
    if (!loc || !Number.isFinite(loc.lat) || !Number.isFinite(loc.lng)) continue;
    const key = `${loc.lat.toFixed(4)},${loc.lng.toFixed(4)}`;
    const hit = points.get(key);
    if (hit) hit.n += 1; else points.set(key, { n: 1, loc, item });
  }
  let best = null;
  for (const p of points.values()) if (!best || p.n > best.n) best = p;
  return best ? { loc: { label: String(best.loc.label || group.label || '').trim(), lat: best.loc.lat, lng: best.loc.lng }, item: best.item } : null;
}

function albumTile(group, onOpen) {
  const cover = coverImage(group.cover, 260, '');
  const stack = h('span', { class: 'gg-album__stack' },
    h('span', { class: 'gg-album__sheet gg-album__sheet--back', 'aria-hidden': 'true' }),
    h('span', { class: 'gg-album__sheet gg-album__sheet--mid', 'aria-hidden': 'true' }),
    cover);
  if (group.count > 1) cover.append(countBadge(group.count));
  const range = formatDateRange(group.from, group.to);
  return h('button', {
    class: 'gg-album', type: 'button', 'data-key': group.key,
    'aria-label': `Abrir ${group.label}: ${plural(group.count, 'foto', 'fotos')}${range ? `, ${range}` : ''}`,
    onClick: () => onOpen(group),
  },
  stack,
  h('span', { class: 'gg-album__name' }, group.label),
  h('span', { class: 'gg-album__sub' }, [plural(group.count, 'foto', 'fotos'), range].filter(Boolean).join(' · ')));
}

/**
 * Tarjeta de lugar: portada + nombre + cantidad, y dos acciones DISTINTAS: «Explorar fotografías» (la galería filtrada por ese lugar) y,
 * solo con coordenadas reales, «Ver en nuestro mapa» (el mapa interno centrado en ese punto; no se carga Leaflet para pintar la lista).
 */
function placeTile(group, { onOpen, onMap }) {
  const cover = coverImage(group.cover, 320, '');
  const count = plural(group.count, 'recuerdo', 'recuerdos');
  const main = h('button', {
    class: 'gg-place__main', type: 'button', 'data-key': group.key,
    'aria-label': `Explorar fotografías de ${group.label}: ${count}`,
    onClick: () => onOpen(group),
  },
  cover,
  h('span', { class: 'gg-place__name' }, group.label),
  h('span', { class: 'gg-place__sub' }, count));
  const actions = h('div', { class: 'gg-place__actions' },
    h('button', { class: 'gg-place__act gg-place__act--explore', type: 'button', 'aria-label': `Explorar fotografías: ${group.label}`, onClick: () => onOpen(group) },
      h('span', { class: 'gg-place__long' }, 'Explorar fotografías'), h('span', { class: 'gg-place__short' }, 'Explorar')));
  const target = placeTarget(group);
  if (target) {
    actions.append(h('button', {
      class: 'gg-place__act gg-place__act--map', type: 'button', 'data-lat': String(target.loc.lat), 'data-lng': String(target.loc.lng),
      'aria-label': `Ver en nuestro mapa: ${group.label}`,
      onClick: () => onMap(target.loc.label || group.label, target.item, target.loc),
    }, icon('mapPin'), h('span', { class: 'gg-place__long' }, 'Ver en nuestro mapa'), h('span', { class: 'gg-place__short' }, 'Mapa')));
  }
  return h('div', { class: 'gg-place' }, main, actions);
}

/* ── Explorador ───────────────────────────────────────────────────────────────────────────── */
/**
 * Pinta los modos Álbumes / Fechas / Lugares dentro de `host` (se vacía cada vez).
 * callbacks: { onOpenGroup(type, group), onMap(place), renderCard(item, index, ctx) }
 */
export function createExplorer({ host, onOpenGroup, onMap, renderCard, density }) {
  let datesView = null;                 // Fechas (dates-view.js)
  let dead = false;

  const clear = () => {
    datesView?.destroy(); datesView = null;
    host.replaceChildren();
  };

  /** Álbumes sin migrar (derivados del nombre): las tarjetas de siempre; con `note`, la nota honesta de que administrarlos se activa al actualizar la base. */
  function albums(groups, { note = false } = {}) {
    clear();
    if (note) host.append(h('p', { class: 'ga-note ga-note--legacy', role: 'note' }, icon('info'), h('span', {}, ADMIN_NOTE)));
    host.append(h('div', { class: 'gg-tiles gg-tiles--albums' }, groups.map((g) => albumTile(g, (grp) => onOpenGroup('album', grp)))));
  }

  /** Muestra un nodo ya construido (la vista Álbumes del esquema nuevo, albums-view.js) en lugar de lo anterior. */
  function show(node) {
    clear();
    host.append(node);
  }

  function places(groups) {
    clear();
    host.append(h('div', { class: 'gg-tiles gg-tiles--places' }, groups.map((g) => placeTile(g, { onOpen: (grp) => onOpenGroup('place', grp), onMap }))));
  }

  /**
   * Fechas (Misión 03.1): «álbum cronológico» — grupos mensuales dentro de sus años, con el motor de composición de dates-view.js.
   * extras: { undated, years, year, onYear } (recuerdos sin fecha, años reales para el selector, año elegido y su acción).
   */
  function dates(groups, extras = {}) {
    clear();
    datesView = createDatesView({ host, months: groups, undated: extras.undated || null, years: extras.years || [], year: extras.year || '', onYear: extras.onYear, onOpenMonth: (g) => onOpenGroup('date', g) });
  }

  return {
    albums, places, dates, show,
    setDensity() { /* Fechas y portadas no cambian con «Limpia/Detallada» */ },
    pause() { datesView?.pause(); },
    resume() { datesView?.resume(); },
    clear,
    getCard(id) { return datesView ? datesView.getCard(id) : null; },
    revealItem(id) { return datesView ? datesView.revealItem(id) : null; },
    fillTo(px, cb) { if (datesView) datesView.fillTo(px, cb); else cb?.(); },
    destroy() { dead = true; clear(); },
  };
}
