// Interfaz de «Nuestros lugares»: construye el DOM y lo pinta a partir de datos ya resueltos. Sin lógica de negocio ni red (eso es index.js).
//
// Recorrido: la tarjeta del recuerdo (`.pl-tour`) y la etiqueta «Recorriendo nuestra historia ♡» / «Exploración libre» (`.pl-tourbar`) también son
// piezas únicas; la tarjeta ocupa el mismo sitio que el detalle del lugar (abajo a la derecha del mapa, o dentro de la hoja en móvil).
//
// Estructura (una sola copia de cada pieza; en móvil y escritorio solo cambian de contenedor, ver `place()`):
//   .pl                     raíz de la vista
//     .pl-head              título, subtítulo y (móvil) el buscador
//     .pl-work              escritorio: panel + mapa · móvil: solo el escenario
//       .pl-panel           (escritorio) buscador + lista de lugares
//       .pl-stage           escenario: mapa, controles, avisos, tarjeta (escritorio) u hoja inferior (móvil)
// Todo el texto entra con textContent; nada se inserta como HTML salvo los iconos del sprite (nombres fijos).
import { h } from '../utils/dom.js';
import { iconSvg } from '../components/icons.js';
import { thumbSource, cardSources, applySources, bindImage, measure, ratioFor, knownRatio } from '../gallery/image-service.js';
import { memoriesText, placesText, shortDay } from './model.js';
import { packRows, fitRows, allRowTarget, layoutRatio } from './photo-fit.js';

export const TEXT = Object.freeze({
  title: 'Nuestros lugares', titleEnd: '.', subtitle: 'Cada lugar guarda un pedacito de nosotros.',
  searchLabel: 'Buscar entre nuestros lugares', searchPlaceholder: 'Buscar un lugar', clearSearch: 'Borrar búsqueda',
  listLabel: 'Lugares con ubicación en el mapa',
  pendingTitle: 'Lugares por ubicar', pendingHint: 'Guardan recuerdos, pero todavía no tienen un punto en el mapa.',
  noResults: 'No encontramos ese lugar.', noResultsHint: 'Prueba con otra parte del nombre.',
  emptyTitle: 'Aún no hay lugares guardados.', emptyHint: 'Cuando un recuerdo tenga su lugar, aparecerá aquí.', emptyAction: 'Ir a Recuerdos',
  noMapTitle: 'Todavía no hay lugares en el mapa.', noMapHint: 'Añade una ubicación a uno de los «Lugares por ubicar» y aparecerá aquí.',
  loading: 'Cargando nuestros lugares…', loadingMap: 'Cargando el mapa…',
  storeError: 'No pudimos cargar nuestros lugares.', retry: 'Reintentar', signIn: 'Inicia sesión para ver nuestros lugares.', signInAction: 'Iniciar sesión',
  mapError: 'No pudimos cargar el mapa. Tus lugares siguen aquí, en la lista.',
  tilesError: 'No pudimos cargar el mapa de fondo.',
  mapLabel: 'Mapa de nuestros lugares',
  zoomIn: 'Acercar', zoomOut: 'Alejar', fit: 'Ver todos nuestros lugares', back: 'Volver al lugar seleccionado',
  close: 'Quitar selección', scope: 'Ver recuerdos de este lugar', addLocation: 'Añadir ubicación',
  allPlaces: 'Todos los lugares', backList: 'Nuestros lugares', backListLabel: 'Volver a nuestros lugares',
  photosAll: 'Ver todas', photosLess: 'Ver menos', photosBigger: 'Ampliar',
  sheetMore: 'Ver más', sheetLess: 'Ver menos', sheetHint: 'Toca un marcador o desliza hacia arriba para ver la lista.',
  onMap: 'En el mapa', unlocated: 'Todavía sin ubicación en el mapa', transientMeta: 'Un recuerdo con su ubicación',
  noSession: 'Para añadir una ubicación hay que iniciar sesión.',
  tourLabel: 'Recorriendo nuestra historia', tourFree: 'Exploración libre', tourContinue: 'Continuar recorrido', tourResume: 'Continuar', tourStart: 'Recorrer nuestra historia',
  tourPrev: 'Recuerdo anterior', tourNext: 'Recuerdo siguiente', tourPause: 'Pausar recorrido', tourOpen: 'Ver recuerdo completo',
  tourMore: 'Leer completo', tourLess: 'Leer menos', tourCard: 'Recuerdo del recorrido', tourBack: 'Volver al recuerdo del recorrido',
});

export const icon = (name, cls = '') => {
  const t = document.createElement('template');
  t.innerHTML = iconSvg(name, { cls });   // nombres fijos: HTML de confianza
  return t.content.firstElementChild;
};

export const photoHref = (item) => `#/recuerdos?photo=${encodeURIComponent(String(item.id))}`;
const MAX_ALL = 120;                      // fotografías del listado completo de un lugar (hoja expandida); el resto, en Recuerdos
const DESKTOP_FIT_H = 160;                // tarjeta de escritorio: alto para las fotografías (una o dos filas; la tarjeta sigue siendo baja)
const FIT = { minRow: 64, maxRow: 150 };  // filas de la hoja intermedia: ni sellos diminutos ni una sola foto gigante

/** Miniatura real y optimizada (image-service: derivado v2 → transformación → original solo como último recurso). */
function thumb(item, size, cls) {
  const box = h('span', { class: cls });
  const s = thumbSource(item, size);
  if (!s.src) { box.classList.add('is-empty'); box.append(icon('image')); return box; }
  const img = h('img', { alt: '', loading: 'lazy', decoding: 'async', draggable: 'false', width: size, height: size });
  bindImage(img, s, { item, onGiveUp: () => { img.remove(); box.classList.add('is-empty'); box.append(icon('imageOff')); } });
  applySources(img, s);
  box.append(img);
  return box;
}

const dayLabel = (item) => shortDay(item?.date || item?.created_at);
const rowDay = (day) => shortDay(day).replace(/ de /g, ' ');          // «5 feb 2026»: en la lista estrecha no se parte en dos líneas
const photoLabel = (item, place) => `Abrir recuerdo${place ? ` de ${place}` : ''}${dayLabel(item) ? `, ${dayLabel(item)}` : ''}`;

const clampRatio = (r) => Math.min(1.8, Math.max(0.6, Number.isFinite(r) && r > 0 ? r : 0.75));

export function buildView() {
  let unbindTourImg = null;
  let fadeAnim = null;
  let browseScroll = 0;
  /* ── Cabecera ── */
  const searchInput = h('input', { class: 'pl-search__input', type: 'search', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search', 'aria-label': TEXT.searchLabel, placeholder: TEXT.searchPlaceholder, id: 'pl-search' });
  const searchClear = h('button', { class: 'pl-search__clear', type: 'button', 'data-act': 'clear-search', 'aria-label': TEXT.clearSearch, hidden: true }, icon('x'));
  const search = h('div', { class: 'pl-search', role: 'search' }, icon('search', 'pl-search__icon'), searchInput, searchClear);
  const head = h('header', { class: 'pl-head' },
    h('h1', { class: 'pl-title' }, 'Nuestros ', h('em', {}, 'lugares'), TEXT.titleEnd),
    h('p', { class: 'pl-sub' }, TEXT.subtitle),
    h('div', { class: 'pl-head__search', 'data-slot': 'head-search' }),
  );

  /* ── Panel: lista de lugares ── */
  const count = h('p', { class: 'pl-count', 'aria-live': 'polite' });
  const listEl = h('ul', { class: 'pl-list', role: 'list', 'aria-label': TEXT.listLabel });
  const pendingEl = h('section', { class: 'pl-pending', hidden: true });
  const stateBox = h('div', { class: 'pl-state', hidden: true });
  const listBox = h('div', { class: 'pl-listbox' }, count, stateBox, listEl, pendingEl);
  const panel = h('aside', { class: 'pl-panel', 'aria-label': 'Lista de lugares' }, h('div', { class: 'pl-panel__search', 'data-slot': 'panel-search' }), h('div', { class: 'pl-panel__list', 'data-slot': 'panel-list' }));

  /* ── Escenario: mapa, controles, avisos ── */
  const mapHost = h('div', { class: 'pl-map' });
  const veil = h('div', { class: 'pl-veil', role: 'status' }, h('span', { class: 'pl-veil__title' }, TEXT.loading), h('span', { class: 'pl-veil__hint' }));
  const ctl = (act, label, ...kids) => h('button', { class: 'pl-ctl', type: 'button', 'data-act': act, 'aria-label': label, title: label }, ...kids);
  const zoomIn = ctl('zoom-in', TEXT.zoomIn, h('span', { 'aria-hidden': 'true' }, '+'));
  const zoomOut = ctl('zoom-out', TEXT.zoomOut, h('span', { 'aria-hidden': 'true' }, '−'));
  const fit = ctl('fit', TEXT.fit, icon('maximize'));
  const back = ctl('return', TEXT.back, icon('locate'));
  back.hidden = true;
  const controls = h('div', { class: 'pl-controls', role: 'group', 'aria-label': 'Controles del mapa' }, zoomIn, zoomOut, fit, back);
  const note = h('div', { class: 'pl-note', role: 'status', hidden: true });

  /* ── Detalle del lugar (tarjeta en escritorio, contenido de la hoja en móvil) ──
   * Orden: «← Nuestros lugares» y cerrar · nombre · recuerdos y última fecha · puntos del mapa (+ «Ver todas») · fotografías · acciones. */
  const dBack = h('button', { class: 'pl-detail__back', type: 'button', 'data-act': 'back', 'aria-label': TEXT.backListLabel }, icon('arrowLeft', 'pl-detail__back-icon'), h('span', {}, TEXT.backList));
  const dName = h('h2', { class: 'pl-detail__name' });
  const dMeta = h('p', { class: 'pl-detail__meta' });
  const dClose = h('button', { class: 'pl-detail__close', type: 'button', 'data-act': 'close', 'aria-label': TEXT.close, title: TEXT.close }, icon('x'));
  const dHead = h('div', { class: 'pl-detail__head' }, h('div', { class: 'pl-detail__nav' }, dBack, dClose), h('div', { class: 'pl-detail__titles' }, dName, dMeta));
  const dWhere = h('p', { class: 'pl-detail__where' });
  const dToggleText = h('span', {});
  const dToggle = h('button', { class: 'pl-detail__toggle', type: 'button', 'data-act': 'toggle-all', 'aria-expanded': 'false', 'aria-controls': 'pl-detail-photos', hidden: true }, dToggleText, icon('chevronUp', 'pl-detail__toggle-chev'));
  const dPhotoHead = h('div', { class: 'pl-detail__photohead' }, dWhere, dToggle);
  const dThumbs = h('div', { class: 'pl-detail__thumbs', id: 'pl-detail-photos', role: 'group', 'aria-label': 'Fotografías de este lugar' });
  const dNotice = h('p', { class: 'pl-detail__notice', role: 'status', hidden: true });
  const dActions = h('div', { class: 'pl-detail__actions' });
  const dBody = h('div', { class: 'pl-detail__body' }, dPhotoHead, dThumbs, dNotice, dActions);
  const detail = h('section', { class: 'pl-detail', 'aria-label': 'Lugar seleccionado', hidden: true }, dHead, dBody);

  /* ── Fotografías del lugar: filas con la proporción natural de cada foto (photo-fit.js) ──
   * Los mosaicos se reutilizan mientras se mira el mismo lugar (cambiar de estado o de ancho solo recoloca: no se vuelve a pedir nada). */
  const tiles = new Map();          // id → <a.pl-thumb>
  let tilesKey = '';
  let photos = null;                // { items, label, spotlight, mode: 'fit'|'all', total, toggle }
  let photoSig = '';
  let photoRaf = 0;
  let photoRo = null;
  const schedulePhotos = () => {
    if (photoRaf || typeof requestAnimationFrame !== 'function') return;
    photoRaf = requestAnimationFrame(() => { photoRaf = 0; layoutPhotos(); });
  };
  function tileFor(item, label) {
    const id = String(item.id);
    let a = tiles.get(id);
    if (a) return a;
    a = h('a', { class: 'pl-thumb', href: photoHref(item), 'aria-label': photoLabel(item, label) });
    const box = h('span', { class: 'pl-thumb__img' });
    const s = cardSources(item, 200);                                   // miniatura con la foto entera (nunca el original salvo último recurso)
    if (!s.src) { a.classList.add('is-empty'); box.append(icon('image')); }
    else {
      const img = h('img', { alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' });
      bindImage(img, s, {
        item,
        onLoad: () => { const m = measure(item, img); if (m?.changed) { photoSig = ''; schedulePhotos(); } },   // llegó la proporción real: se recoloca
        onGiveUp: () => { img.remove(); a.classList.add('is-empty'); box.append(icon('imageOff')); },
      });
      applySources(img, s);
      box.append(img);
    }
    a.append(box);
    tiles.set(id, a);
    return a;
  }
  /**
   * Alto libre para las fotografías en la hoja intermedia: el del cuerpo menos lo que ocupan los demás bloques. Mientras la hoja encoge
   * su caja aún mide lo de antes (--pl-sheet-box): se cuenta con el alto FINAL (--pl-sheet-h) para no colocar de más y recolocar después.
   */
  function freeHeight() {
    const cs = getComputedStyle(dBody);
    const gap = parseFloat(cs.rowGap) || 0;
    const box = parseFloat(stage.style.getPropertyValue('--pl-sheet-box'));
    const end = parseFloat(stage.style.getPropertyValue('--pl-sheet-h'));
    let used = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0) + (box > end ? box - end : 0);
    let n = 0;
    for (const el of dBody.children) {
      if (el === dThumbs) continue;
      if (el.hidden || getComputedStyle(el).display === 'none') continue;
      used += el.offsetHeight; n += 1;
    }
    return dBody.clientHeight - used - gap * n;
  }
  function layoutPhotos() {
    if (!photos || detail.hidden) return;
    const bs = getComputedStyle(dBody);
    const width = Math.floor(dBody.clientWidth - (parseFloat(bs.paddingLeft) || 0) - (parseFloat(bs.paddingRight) || 0));   // el contenedor vacío no mide nada
    if (!(width > 0)) return;
    const gap = parseFloat(getComputedStyle(dThumbs).rowGap) || 0;
    const desktop = root.dataset.mode !== 'mobile';
    const ratios = photos.items.map((it) => ratioFor(it));
    const free = photos.mode === 'fit' && !desktop ? Math.floor(freeHeight()) : 0;
    const sig = [photos.mode, width, free, desktop, ratios.join()].join('|');
    if (sig === photoSig) return;
    photoSig = sig;
    const res = photos.mode === 'all'
      ? packRows(ratios, { width, gap, target: allRowTarget(width) })
      : fitRows(ratios, { width, gap, height: desktop ? DESKTOP_FIT_H : free, ...FIT, maxRows: desktop ? 2 : 6 });
    const rows = res.rows.map((r) => {
      const row = h('div', { class: 'pl-detail__row' });
      row.style.setProperty('--pl-row-h', `${r.h.toFixed(2)}px`);
      for (let k = r.start; k < r.start + r.count; k++) {
        const it = photos.items[k];
        const a = tileFor(it, photos.label);
        const real = knownRatio(it);
        const placed = layoutRatio(ratios[k]);
        a.style.setProperty('--pl-tw', `${(Math.floor(placed * r.h * 100) / 100).toFixed(2)}px`);
        a.classList.toggle('is-spotlight', photos.spotlight != null && String(it.id) === String(photos.spotlight));
        a.classList.toggle('is-contain', !real || Math.abs(placed - real) / real > 0.02);    // proporción aún sin medir o extrema: entera, sin recortar
        row.append(a);
      }
      return row;
    });
    dThumbs.replaceChildren(...rows);
    dThumbs.dataset.count = String(res.shown);
    dThumbs.dataset.hidden = String(photos.items.length - res.shown);
    // «Ver todas»: en la hoja del celular siempre que haya más de una foto (expandir también las enseña a todo el ancho); en la
    // tarjeta de escritorio solo si alguna no cabe. Nunca desaparece con el foco encima (el teclado no se queda sin sitio).
    const more = photos.total - res.shown;
    const showToggle = photos.toggle && (photos.mode === 'all' || more > 0 || (!desktop && photos.total > 1) || (!dToggle.hidden && document.activeElement === dToggle));
    dToggle.hidden = !showToggle;
    if (showToggle) {
      const open = photos.mode === 'all';
      dToggleText.textContent = open ? TEXT.photosLess : more > 0 ? `${TEXT.photosAll} (${photos.total})` : TEXT.photosBigger;   // ya se ven todas: solo se amplían
      dToggle.setAttribute('aria-expanded', String(open));
      dToggle.setAttribute('aria-label', open ? 'Ver menos fotografías de este lugar' : more > 0 ? `Ver las ${photos.total} fotografías de este lugar` : 'Ampliar las fotografías de este lugar');
    }
  }
  function setPhotos(next, key) {
    if (key !== tilesKey) { tiles.clear(); tilesKey = key; }
    photos = next;
    photoSig = '';
    if (!next || !next.items.length) { dThumbs.replaceChildren(); dToggle.hidden = true; return; }
    layoutPhotos();
  }

  /* ── Recorrido: etiqueta superior y tarjeta del recuerdo ── */
  const tbText = h('span', { class: 'pl-tourbar__text' }, TEXT.tourLabel);
  const tbHeart = icon('heart', 'pl-tourbar__heart');
  const tbBtn = h('button', { class: 'pl-tourbar__btn', type: 'button', 'data-act': 'tour-toggle', 'aria-label': TEXT.tourContinue, hidden: true }, TEXT.tourResume);
  const tourBar = h('div', { class: 'pl-tourbar', role: 'status', 'data-mode': 'off', hidden: true }, tbText, tbHeart, tbBtn);

  const tPhoto = h('div', { class: 'pl-tour__photo' });
  const tWhere = h('p', { class: 'pl-tour__where' });
  const tName = h('h2', { class: 'pl-tour__name' });
  const tMsg = h('p', { class: 'pl-tour__msg' });
  const tMore = h('button', { class: 'pl-tour__more', type: 'button', 'data-act': 'tour-more', 'aria-expanded': 'false', hidden: true }, TEXT.tourMore);
  const tText = h('div', { class: 'pl-tour__text' }, tName, tWhere, tMsg, tMore);
  const tMain = h('div', { class: 'pl-tour__main' }, tPhoto, tText);
  const tBtn = (act, label, ...kids) => h('button', { class: 'pl-tour__btn', type: 'button', 'data-act': act, 'aria-label': label, title: label }, ...kids);
  const tPrev = tBtn('tour-prev', TEXT.tourPrev, icon('skipBack'));
  const tToggle = tBtn('tour-toggle', TEXT.tourPause, icon('pause'));
  const tNext = tBtn('tour-next', TEXT.tourNext, icon('skipForward'));
  const tOpen = h('a', { class: 'pl-tour__open', href: '#/recuerdos', 'data-act': 'tour-open' }, icon('heart'), h('span', {}, 'Ver ', h('span', { class: 'pl-tour__open-x' }, 'recuerdo '), 'completo'));
  const tBar = h('div', { class: 'pl-tour__bar', role: 'group', 'aria-label': 'Controles del recorrido' }, tPrev, tToggle, tNext, tOpen);
  const tour = h('section', { class: 'pl-tour', 'aria-label': TEXT.tourCard, hidden: true, 'data-playing': 'false' }, tMain, tBar);

  /* ── Hoja inferior (móvil) ── */
  const handle = h('button', { class: 'pl-sheet__handle', type: 'button', 'aria-expanded': 'false', 'aria-label': TEXT.sheetMore }, h('span', { class: 'pl-sheet__grip', 'aria-hidden': 'true' }));
  const bTitle = h('p', { class: 'pl-browse__title' });
  const bHead = h('div', { class: 'pl-browse__head' }, bTitle, h('p', { class: 'pl-browse__hint' }, TEXT.sheetHint));
  const browse = h('div', { class: 'pl-browse' }, bHead, h('div', { class: 'pl-sheet__scroll', 'data-slot': 'browse-list' }));
  const sheet = h('section', { class: 'pl-sheet', 'data-state': 'compact', 'aria-label': 'Nuestros lugares' }, handle, h('div', { class: 'pl-sheet__content', 'data-slot': 'sheet-content' }, browse));

  const stage = h('section', { class: 'pl-stage', 'aria-label': TEXT.mapLabel }, mapHost, veil, controls, tourBar, note, sheet);
  const work = h('div', { class: 'pl-work' }, panel, stage);
  const root = h('div', { class: 'zg-container pl', 'data-state': 'loading', 'data-mode': 'desktop' }, head, work);

  const slot = (el, name) => el.querySelector(`[data-slot="${name}"]`);
  const slots = {
    headSearch: slot(head, 'head-search'), panelSearch: slot(panel, 'panel-search'), panelList: slot(panel, 'panel-list'),
    browseList: slot(browse, 'browse-list'), sheetContent: slot(sheet, 'sheet-content'),
  };
  slots.panelSearch.append(search);
  slots.panelList.append(listBox);

  /** Coloca las piezas compartidas según el modo: móvil → buscador bajo el título, lista y detalle en la hoja · escritorio → panel y tarjeta. */
  function place(mode) {
    root.dataset.mode = mode;
    if (mode === 'mobile') {
      slots.headSearch.append(search);
      slots.browseList.append(listBox);
      slots.sheetContent.append(detail, tour);
    } else {
      slots.panelSearch.append(search);
      slots.panelList.append(listBox);
      stage.append(detail, tour);
    }
  }
  place('desktop');

  /* ── Pintado ── */
  const ui = {
    root, head, search, searchInput, searchClear, panel, listBox, listEl, pendingEl, stateBox, count,
    stage, mapHost, veil, controls, ctl: { zoomIn, zoomOut, fit, back }, note,
    detail, dHead, dBody, dBack, sheet, handle, browse, bHead,
    tour, tourBar, tourMain: tMain, tourPhoto: tPhoto, tourMsg: tMsg, tourBtn: { prev: tPrev, toggle: tToggle, next: tNext, open: tOpen, more: tMore },
    place,

    setState(state) { root.dataset.state = state; },

    /** Velo del mapa (cargando / aún sin lugares en el mapa): título y pista, o nada. */
    setVeil(text, hint = '') {
      veil.hidden = !text;
      if (!text) return;
      veil.querySelector('.pl-veil__title').textContent = text;
      const hintEl = veil.querySelector('.pl-veil__hint');
      hintEl.textContent = hint;
      hintEl.hidden = !hint;
    },

    /** Aviso discreto sobre el mapa: { text, retry } o null. */
    setNote(n) {
      note.replaceChildren();
      note.hidden = !n;
      if (!n) return;
      note.append(h('span', {}, n.text));
      if (n.retry) note.append(h('button', { class: 'pl-note__btn', type: 'button', 'data-act': n.retry }, TEXT.retry));
    },

    setAway(on, label) {
      back.hidden = !on;
      if (label) { back.setAttribute('aria-label', label); back.title = label; }
    },

    /** ¿Hay un mapa utilizable? Sin él (error de carga, sin lugares con ubicación) los controles del mapa no se ofrecen. */
    setMapPresent(on) { stage.dataset.map = on ? 'ready' : 'none'; },

    /** Estado vacío / de error del panel (en lugar de la lista). */
    setPanelState(s) {
      stateBox.replaceChildren();
      stateBox.hidden = !s;
      listEl.hidden = !!s;
      if (!s) return;
      stateBox.append(h('p', { class: 'pl-state__title' }, s.title));
      if (s.hint) stateBox.append(h('p', { class: 'pl-state__hint' }, s.hint));
      if (s.action) stateBox.append(s.href
        ? h('a', { class: 'zg-btn zg-btn--secondary', href: s.href }, s.action)
        : h('button', { class: 'zg-btn zg-btn--secondary', type: 'button', 'data-act': s.act }, s.action));
    },

    /** Resumen real: «18 lugares · 214 recuerdos». */
    renderTotals(totals) {
      const text = totals ? `${placesText(totals.places)} · ${memoriesText(totals.memories)}` : '';
      count.textContent = text;
      bTitle.textContent = text;
    },

    /**
     * Lista de lugares. `rows` = lugares ya filtrados por la búsqueda; `pending` = los «por ubicar» (también filtrados).
     * Se reconstruye entera (decenas de filas): la selección se actualiza aparte con `markSelected`.
     */
    renderList({ located, pending, selectedKey, pendingOpen, searching }) {
      const row = (p, isPending) => {
        const meta = [memoriesText(p.count), isPending ? 'sin ubicación' : (rowDay(p.last) || null)].filter(Boolean).join(' · ');
        const btn = h('button', { class: 'pl-row__btn', type: 'button', 'data-act': 'select', 'data-key': p.key, 'aria-current': p.key === selectedKey ? 'true' : null },
          thumb(p.covers[0], 56, 'pl-row__cover'),
          h('span', { class: 'pl-row__text' }, h('span', { class: 'pl-row__name' }, p.name), h('span', { class: 'pl-row__meta' }, meta)),
          icon(isPending ? 'chevronRight' : 'mapPin', 'pl-row__end'),
        );
        return h('li', { class: `pl-row${isPending ? ' is-pending' : ''}${p.key === selectedKey ? ' is-selected' : ''}` }, btn);
      };
      listEl.replaceChildren(...located.map((p) => row(p, false)));
      pendingEl.replaceChildren();
      pendingEl.hidden = !pending.length;
      if (pending.length) {
        // Abierto y sin botón cuando no hay nada más que enseñar (ningún lugar con ubicación) o se está buscando: plegar no tendría sentido.
        const fixed = searching || !located.length;
        const open = pendingOpen || fixed;
        const label = [h('span', { class: 'pl-pending__label' }, TEXT.pendingTitle), h('span', { class: 'pl-pending__count' }, String(pending.length))];
        pendingEl.append(fixed
          ? h('h2', { class: 'pl-pending__toggle is-static' }, ...label)
          : h('button', { class: 'pl-pending__toggle', type: 'button', 'data-act': 'toggle-pending', 'aria-expanded': String(open), 'aria-controls': 'pl-pending-list' }, icon('chevronRight', 'pl-pending__chev'), ...label));
        if (open) {
          pendingEl.append(h('p', { class: 'pl-pending__hint' }, TEXT.pendingHint), h('ul', { class: 'pl-list pl-list--pending', role: 'list', id: 'pl-pending-list' }, ...pending.map((p) => row(p, true))));
        }
      }
    },

    /** Marca la fila seleccionada sin reconstruir la lista. */
    markSelected(key) {
      for (const li of listBox.querySelectorAll('.pl-row')) {
        const btn = li.firstElementChild;
        const on = !!key && btn.dataset.key === key;
        li.classList.toggle('is-selected', on);
        if (on) btn.setAttribute('aria-current', 'true'); else btn.removeAttribute('aria-current');
      }
    },

    /** Desplaza la lista para que la fila seleccionada se vea (solo si no está a la vista). */
    revealSelected() {
      const li = listBox.querySelector('.pl-row.is-selected');
      if (!li) return;
      const box = listBox.closest('.pl-panel__list, .pl-sheet__scroll') || listBox;
      const r = li.getBoundingClientRect();
      const b = box.getBoundingClientRect();
      if (r.top < b.top || r.bottom > b.bottom) li.scrollIntoView({ block: 'nearest' });
    },

    /**
     * Detalle del lugar seleccionado. `d` = { kind:'place'|'transient', place, point, itemId, canEdit, notice, showAll }.
     * Las miniaturas son enlaces al visor de Recuerdos (#/recuerdos?photo=ID): el visor existente se encarga de abrir y de volver.
     */
    renderDetail(d) {
      if (!d) { detail.hidden = true; setPhotos(null, ''); return; }
      detail.hidden = false;
      detail.dataset.kind = d.kind;
      detail.dataset.all = d.showAll ? 'true' : 'false';
      dActions.replaceChildren();
      if (d.kind === 'transient') {
        dName.textContent = d.label || 'Ubicación del recuerdo';
        dMeta.textContent = TEXT.transientMeta;
        dWhere.textContent = TEXT.onMap;
        dWhere.dataset.located = 'true';
        const items = d.item ? [d.item] : [];
        setPhotos({ items, label: d.label, spotlight: d.item?.id, mode: 'fit', total: items.length, toggle: false }, `t:${d.item?.id ?? ''}`);
        ui.setNotice('');
        return;
      }
      const { place, point } = d;
      // Primero las del punto elegido (y la foto pedida, si la hay), después las demás del lugar: cada foto una sola vez.
      const first = point ? point.items : place.items;
      const rest = point ? place.items.filter((x) => !first.includes(x)) : [];
      let ordered = [...first, ...rest];
      if (d.itemId) ordered = [...ordered.filter((x) => String(x.id) === String(d.itemId)), ...ordered.filter((x) => String(x.id) !== String(d.itemId))];
      dName.textContent = place.name;
      dMeta.textContent = [memoriesText(place.count), place.last ? `última: ${shortDay(place.last)}` : null].filter(Boolean).join(' · ');

      if (!place.isLocated) dWhere.textContent = TEXT.unlocated;
      else if (place.points.length > 1) dWhere.textContent = `${place.points.length} puntos en el mapa${point ? ` · ${memoriesText(point.count)} en este punto` : ''}`;
      else dWhere.textContent = TEXT.onMap;
      dWhere.dataset.located = place.isLocated ? 'true' : 'false';

      if (d.scopeable) dActions.append(h('button', { class: 'zg-btn zg-btn--primary zg-btn--pill pl-act', type: 'button', 'data-act': 'scope' }, icon('images'), TEXT.scope));
      const missing = place.unlocated.length;
      if (missing > 0) {
        const label = !place.isLocated ? TEXT.addLocation : `${TEXT.addLocation} a ${missing === 1 ? 'un recuerdo' : `${missing} recuerdos`}`;
        dActions.append(h('button', { class: 'zg-btn zg-btn--secondary zg-btn--pill pl-act', type: 'button', 'data-act': 'add-location', 'data-count': String(missing), disabled: d.busy ? true : null }, icon('mapPin'), label));
      }
      ui.setNotice(d.notice || '');
      setPhotos({
        items: d.showAll ? ordered.slice(0, MAX_ALL) : ordered,
        label: place.name,
        spotlight: d.itemId || null,
        mode: d.showAll ? 'all' : 'fit',
        total: ordered.length,
        toggle: true,
      }, `p:${place.key}`);
    },

    /** Recoloca las fotografías (cambio de estado de la hoja, de ancho o de modo). Barato si nada cambió. */
    layoutPhotos() { photoSig = ''; layoutPhotos(); },

    /** Observa el cuerpo del detalle mientras la vista está visible: su tamaño decide cuántas fotos caben. */
    observePhotos(on) {
      if (!on) {
        photoRo?.disconnect(); photoRo = null;
        if (photoRaf) cancelAnimationFrame(photoRaf);
        photoRaf = 0;
        return;
      }
      if (photoRo || typeof ResizeObserver !== 'function') return;
      photoRo = new ResizeObserver(schedulePhotos);
      photoRo.observe(dBody);
    },

    /** Alto de la hoja compacta con un lugar elegido: asa + cabecera del detalle (volver, nombre y recuerdos). */
    placeCompactPx() {
      const hh = handle.offsetHeight + dHead.offsetHeight;
      return hh > 40 ? hh + 2 : 0;
    },

    /**
     * Vuelve a enseñar la fila de un lugar en la lista (sin mover la página) y, si se pide, le da el foco.
     * Se usa al volver de un lugar a «Nuestros lugares».
     */
    showRow(key, { focus = false } = {}) {
      const btn = key ? [...listBox.querySelectorAll('.pl-row__btn')].find((b) => b.dataset.key === key) : null;
      if (!btn) return;
      const box = listBox.closest('.pl-panel__list, .pl-sheet__scroll');
      if (box) {
        const r = btn.getBoundingClientRect();
        const b = box.getBoundingClientRect();
        if (r.top < b.top) box.scrollTop -= b.top - r.top + 8;
        else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom + 8;
      }
      if (focus) btn.focus({ preventScroll: true });
    },

    setNotice(text) { dNotice.textContent = text || ''; dNotice.hidden = !text; },

    /**
     * Qué enseña la hoja móvil: 'place' (el detalle del lugar elegido), 'tour' (el recuerdo del recorrido) o 'browse' (el resumen y la lista).
     * El detalle se oculta solo con renderDetail(null) y la tarjeta del recorrido con setTourVisible(false).
     */
    setSheetMode(mode) {
      const scroller = slots.browseList;
      if (mode !== 'browse' && !browse.hidden) browseScroll = scroller.scrollTop;   // al volver a la lista se recupera donde estaba
      const back = mode === 'browse' && browse.hidden;
      browse.hidden = mode !== 'browse';
      sheet.dataset.mode = mode;
      if (back && browseScroll) scroller.scrollTop = browseScroll;
    },

    /* ── Recorrido ── */

    /**
     * Pinta el recuerdo del recorrido: foto, nombre, lugar y fecha, y su mensaje original. Todo del MISMO recuerdo y de una vez.
     * `v` = { id, name, where, message, alt, item, href } o null.
     */
    renderTour(v) {
      unbindTourImg?.(); unbindTourImg = null;
      tPhoto.replaceChildren();
      ui.setTourOpen(false);
      if (!v) { tour.dataset.id = ''; return; }
      tour.dataset.id = String(v.id);
      tWhere.textContent = v.where || ''; tWhere.hidden = !v.where;
      tName.textContent = v.name || ''; tName.hidden = !v.name;
      tMsg.textContent = v.message || ''; tMsg.hidden = !v.message;       // sin mensaje no se inventa ninguno
      tour.dataset.hasMessage = v.message ? 'true' : 'false';
      tOpen.href = v.href;
      tOpen.setAttribute('aria-label', `${TEXT.tourOpen}${v.name ? `: ${v.name}` : ''}`);
      const s = cardSources(v.item, 320);                               // miniatura optimizada (nunca el original salvo último recurso)
      tPhoto.style.setProperty('--pl-ratio', String(clampRatio(ratioFor(v.item))));
      tPhoto.classList.remove('is-empty');
      const empty = (name) => { tPhoto.classList.add('is-empty'); tPhoto.replaceChildren(icon(name)); };
      if (!s.src) empty('image');
      else {
        const img = h('img', { alt: v.alt || '', decoding: 'async', draggable: 'false' });
        unbindTourImg = bindImage(img, s, {
          item: v.item,
          onLoad: () => {
            img.classList.add('is-loaded');
            const m = measure(v.item, img);                                // proporción REAL de la foto: el marco la respeta (sin recortar caras)
            if (m) tPhoto.style.setProperty('--pl-ratio', String(clampRatio(m.ratio)));
          },
          onGiveUp: () => empty('imageOff'),
        });
        applySources(img, s);
        tPhoto.append(img);
      }
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => ui.fitTourMessage());
    },

    setTourVisible(on) { tour.hidden = !on; if (on) ui.fitTourMessage(); },

    /** Mensaje completo o extracto (el botón «Leer completo» solo aparece si el texto no cabe). */
    setTourOpen(on) {
      tour.dataset.open = on ? 'true' : 'false';
      tMore.setAttribute('aria-expanded', String(!!on));
      tMore.textContent = on ? TEXT.tourLess : TEXT.tourMore;
    },
    fitTourMessage() {
      if (tour.hidden || !tMsg.textContent) { tMore.hidden = true; return; }
      tMore.hidden = tour.dataset.open !== 'true' && !(tMsg.scrollHeight > tMsg.clientHeight + 1);
    },

    /** Etiqueta superior y controles: mode = 'playing' | 'paused' | 'off' (sin recorrido posible: nada se ofrece). */
    setTourState({ mode, hasPrev = false, canResume = true }) {
      const on = mode !== 'off';
      tourBar.hidden = !on;
      tourBar.dataset.mode = mode;
      stage.dataset.tour = mode;
      tbText.textContent = mode === 'paused' ? TEXT.tourFree : TEXT.tourLabel;
      tbHeart.toggleAttribute('hidden', mode === 'paused');       // es un <svg>: la propiedad `hidden` no refleja el atributo
      tbBtn.hidden = !(mode === 'paused' && canResume);
      const playing = mode === 'playing';
      tour.dataset.playing = String(playing);
      const label = playing ? TEXT.tourPause : TEXT.tourContinue;
      tToggle.replaceChildren(icon(playing ? 'pause' : 'play'));
      tToggle.setAttribute('aria-label', label); tToggle.title = label;
      tToggle.setAttribute('aria-pressed', String(!playing));
      tPrev.disabled = !hasPrev;
    },

    /** Suave desvanecimiento al cambiar de recuerdo (sin temporizadores: Web Animations). Devuelve una promesa que se resuelve al terminar. */
    tourFade(dir, ms = 160) {
      const prev = fadeAnim;                                      // el «out» anterior se mantiene (fill: forwards) hasta que empieza el «in»: ni parpadeo ni se queda a 0
      if (typeof tMain.animate !== 'function' || tour.hidden) { prev?.cancel(); fadeAnim = null; return Promise.resolve(); }
      const frames = dir === 'out' ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 0, transform: 'translateY(3px)' }, { opacity: 1, transform: 'none' }];
      const a = tMain.animate(frames, { duration: ms, easing: 'ease-out', fill: dir === 'out' ? 'forwards' : 'none' });
      fadeAnim = a;
      prev?.cancel();
      return a.finished.then(() => { if (dir === 'in' && fadeAnim === a) fadeAnim = null; }, () => {});
    },
    cancelTourFade() { fadeAnim?.cancel(); fadeAnim = null; },

    setSheetHandle(expanded) {
      handle.setAttribute('aria-expanded', String(expanded));
      handle.setAttribute('aria-label', expanded ? TEXT.sheetLess : TEXT.sheetMore);
    },
  };
  return ui;
}
