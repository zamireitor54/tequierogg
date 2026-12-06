// Vista Álbumes y cabecera de un álbum abierto (esquema v2, Misión 03.1). Solo pinta: qué hacer con cada botón lo decide
// albums-admin.js (que habla con `store`). Los textos de usuario entran siempre por textContent (h()).
// Se conservan las clases de la vista anterior (gg-tiles, gg-album, gg-album__name, gv-scope…) para que el aspecto y las pruebas sean los mismos.
import { h } from '../utils/dom.js';
import { wirePhoto } from './card.js';
import { formatDateRange } from './filters-core.js';
import { ic, icoSpan } from './albums-icons.js';
import { albumCountLabel, albumsCountText, unalbumedLinkLabel, albumHeaderMeta, photosText, ADMIN_NOTE } from './albums-core.js';

/** Portada: la foto real (miniatura, nunca el original) o, en un álbum vacío, un lavanda con una carpeta lineal. */
function cover(item, width) {
  const box = h('span', { class: 'gg-cover' });
  if (!item) {
    box.classList.add('ga-cover--empty');
    box.append(h('span', { class: 'ga-cover__folder', 'aria-hidden': 'true' }, ic('folder')));
    return box;
  }
  const img = h('img', { class: 'gg-cover__img', alt: '', width: Math.round(width), height: Math.round(width * 1.25) });
  const ph = h('span', { class: 'gg-card__ph', 'aria-hidden': 'true' }, ic('imageOff'));
  box.append(img, ph);
  wirePhoto(img, item, width, { measureRatio: false, onBroken: () => box.classList.add('is-broken') });
  return box;
}

function countBadge(n) {
  return h('span', { class: 'gg-count', 'aria-hidden': 'true' }, ic('images'), String(n));
}

/** Una tarjeta de álbum: la misma de siempre (portada con dos hojas detrás, nombre, cantidad) + el menú «⋯» y, si está vacío, «Añadir recuerdos». */
function albumCell(t, handlers) {
  const front = cover(t.empty ? null : t.cover, 260);
  const stack = h('span', { class: 'gg-album__stack' },
    h('span', { class: 'gg-album__sheet gg-album__sheet--back', 'aria-hidden': 'true' }),
    h('span', { class: 'gg-album__sheet gg-album__sheet--mid', 'aria-hidden': 'true' }),
    front);
  if (t.count > 1) front.append(countBadge(t.count));
  const range = formatDateRange(t.from, t.to);
  const sub = t.empty ? 'Álbum vacío' : [albumCountLabel(t.count, t.total), range].filter(Boolean).join(' · ');
  const open = h('button', {
    class: 'gg-album', type: 'button', 'data-key': t.key,
    'aria-label': `Abrir ${t.label}: ${t.empty ? 'álbum vacío' : photosText(t.count)}${range ? `, ${range}` : ''}`,
    onClick: () => handlers.open(t),
  }, stack, h('span', { class: 'gg-album__name' }, t.label), h('span', { class: 'gg-album__sub' }, sub));
  const menu = h('button', {
    class: 'ga-menu', type: 'button', 'data-album-menu': t.id, 'aria-label': `Más acciones: ${t.label}`,
    'aria-haspopup': 'menu', 'aria-expanded': 'false',
  }, ic('ellipsis'));
  menu.addEventListener('click', () => handlers.menu(menu, t.id));
  const cell = h('div', { class: `gg-albumcell${t.empty ? ' is-empty' : ''}`, 'data-album-id': t.id }, open, menu);
  if (t.empty) {
    cell.append(h('button', { class: 'ga-addhere', type: 'button', 'data-album-add': t.id, onClick: () => handlers.add(t.id) }, icoSpan('imagePlus'), h('span', {}, 'Añadir recuerdos')));
  }
  return cell;
}

/**
 * Vista Álbumes de la base ya migrada. tiles = composeAlbumTiles(…); admin = ¿se muestran los controles de administración?
 * handlers: { open(tile), menu(button, albumId), add(albumId), create(), openUnalbumed() }
 */
export function buildAlbumsView({ tiles, unalbumed = 0, filtering = false, note = '', handlers }) {
  const root = h('div', { class: 'ga-albums' });
  const info = h('div', { class: 'ga-bar__info' }, tiles.length || filtering ? h('p', { class: 'ga-bar__count' }, albumsCountText(tiles.length)) : null);   // sin álbumes el estado vacío ya lo dice: nada de «0 álbumes»
  if (unalbumed > 0 && handlers.openUnalbumed) {
    info.append(h('button', { class: 'gv-linkbtn ga-unalbumed', type: 'button', onClick: () => handlers.openUnalbumed() }, unalbumedLinkLabel(unalbumed)));
  }
  const newBtn = h('button', { class: 'zg-btn zg-btn--secondary ga-new', type: 'button', onClick: () => handlers.create() }, ic('folderPlus'), h('span', {}, 'Nuevo álbum'));
  root.append(h('div', { class: 'ga-bar' }, info, newBtn));
  if (note) root.append(h('p', { class: 'ga-note', role: 'note' }, icoSpan('info'), h('span', {}, note)));
  if (!tiles.length && !filtering) {
    const create = h('button', { class: 'zg-btn zg-btn--primary', type: 'button', onClick: () => handlers.create() }, ic('folderPlus'), h('span', {}, 'Nuevo álbum'));
    root.append(h('div', { class: 'gv-state is-soft ga-empty' },
      h('span', { class: 'gv-state__icon' }, ic('folder')),
      h('h2', { class: 'gv-state__title' }, 'Todavía no hay álbumes.'),
      h('p', { class: 'gv-state__text' }, 'Crea uno y reúne en él los recuerdos que quieras, sin subir fotos nuevas.'),
      h('div', { class: 'gv-state__actions' }, create)));
    return root;
  }
  root.append(h('div', { class: 'gg-tiles gg-tiles--albums' }, tiles.map((t) => albumCell(t, handlers))));
  return root;
}

/** Nota discreta del modo sin migrar (los controles de administración no existen; las tarjetas son las de siempre). */
export function legacyNote() {
  return h('p', { class: 'ga-note ga-note--legacy', role: 'note' }, icoSpan('info'), h('span', {}, ADMIN_NOTE));
}

export function albumsError({ onRetry }) {
  const retry = h('button', { class: 'zg-btn zg-btn--primary', type: 'button' }, ic('rotateCcw'), h('span', {}, 'Intentar nuevamente'));
  retry.addEventListener('click', () => onRetry(retry));
  return h('div', { class: 'ga-albums' },
    h('div', { class: 'gv-state is-soft', role: 'alert' },
      h('span', { class: 'gv-state__icon' }, ic('wifiOff')),
      h('h2', { class: 'gv-state__title' }, 'No pudimos cargar los álbumes.'),
      h('p', { class: 'gv-state__text' }, 'Tus recuerdos siguen guardados. Revisa tu conexión e inténtalo de nuevo.'),
      h('div', { class: 'gv-state__actions' }, retry)));
}

/** Álbum abierto sin recuerdos: estado vacío amable con la acción principal. */
export function albumEmptyState({ onAdd, canAdd }) {
  const actions = canAdd ? [h('button', { class: 'zg-btn zg-btn--primary', type: 'button', onClick: onAdd }, ic('imagePlus'), h('span', {}, 'Añadir recuerdos'))] : [];
  return h('div', { class: 'gv-state is-soft ga-empty' },
    h('span', { class: 'gv-state__icon' }, ic('folder')),
    h('h2', { class: 'gv-state__title' }, 'Este álbum aún no tiene recuerdos.'),
    h('p', { class: 'gv-state__text' }, 'Elige recuerdos que ya están en tu galería para reunirlos aquí.'),
    actions.length ? h('div', { class: 'gv-state__actions' }, actions) : null);
}

/**
 * Cabecera de un álbum abierto (o de «Sin álbum»): volver, nombre, descripción, cantidad real y acciones.
 * @param {object} o
 * @param {'album'|'free'} o.kind
 * @param {string} o.title @param {string|null} [o.description] @param {number} o.shown @param {number} o.total @param {string} [o.range]
 * @param {string} o.backLabel @param {Function} o.onBack
 * @param {{ albumId?:string, onAdd?:Function, onSelect:Function, onMenu?:Function }} o.actions
 * @returns {{ el: HTMLElement, selectBtn: HTMLButtonElement, menuBtn: HTMLButtonElement|null, addBtn: HTMLButtonElement|null }}
 */
export function createAlbumHeader({ kind, title, description, shown, total, range, backLabel, onBack, actions }) {
  const back = h('button', { class: 'gv-back', type: 'button', onClick: onBack }, icoSpan('arrowLeft'), h('span', {}, backLabel));
  const isAlbum = kind === 'album';
  let menuBtn = null;
  if (isAlbum && actions.onMenu) {
    menuBtn = h('button', { class: 'ga-menu ga-menu--head', type: 'button', 'data-album-menu': actions.albumId || '', 'aria-label': `Más acciones: ${title}`, 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, ic('ellipsis'));
    menuBtn.addEventListener('click', () => actions.onMenu(menuBtn));
  }
  const titleRow = h('div', { class: 'ga-scope__row' }, h('h2', { class: 'gv-scope__title' }, title), menuBtn);
  let addBtn = null;
  // Álbum vacío: «Añadir recuerdos» ya es la acción principal del estado vacío (no se repite arriba).
  if (isAlbum && actions.onAdd && total > 0) addBtn = h('button', { class: 'zg-btn zg-btn--primary ga-act', type: 'button', onClick: actions.onAdd }, ic('imagePlus'), h('span', {}, 'Añadir recuerdos'));
  const selectBtn = h('button', { class: 'zg-btn zg-btn--secondary ga-act ga-select', type: 'button', 'aria-pressed': 'false', onClick: actions.onSelect }, ic('squareCheck'), h('span', {}, 'Seleccionar'));
  const desc = isAlbum && description ? h('p', { class: 'ga-scope__desc' }, description) : null;
  const el = h('div', { class: 'gv-scope ga-scope' },
    back,
    h('div', { class: 'gv-scope__text' },
      h('p', { class: 'gv-scope__kind' }, isAlbum ? 'Álbum' : 'Álbumes'),
      titleRow,
      desc,
      h('p', { class: 'gv-scope__meta' }, albumHeaderMeta({ shown, total, range })),
      h('div', { class: 'ga-scope__actions' }, addBtn, shown > 0 ? selectBtn : null)));
  return { el, selectBtn: shown > 0 ? selectBtn : null, menuBtn, addBtn };
}
