// «Un recuerdo contigo ♡» (Inicio): un recuerdo REAL de la galería, en una hoja con forma de Polaroid.
//
// Qué muestra (solo lo que el recuerdo realmente tiene; nunca se inventa un dato):
//   · la foto, la fecha del recuerdo (`photos.date`; sin fecha no se escribe ninguna), el lugar si lo tiene y el mensaje asociado (`caption`) si lo tiene;
//   · una dedicatoria corta a mano (es del sitio, no del recuerdo);
//   · «Ver recuerdo completo» (abre el MISMO visor de Recuerdos y, al cerrarlo, se vuelve a Inicio) y «Mostrar otro recuerdo».
// Sin sesión (o si la galería no responde) se usan los recuerdos curados de Inicio (POLAROID_PHOTOS, fotos ya públicas): foto y dedicatoria, sin fecha ni
// lugar, y sin «Ver recuerdo completo» porque no están en la galería.
// Una sola consulta pequeña (la misma que usa Inicio para sus fotos), guardada 10 minutos; las siguientes pulsaciones no piden nada. Una bolsa aleatoria
// recorre todos los recuerdos antes de repetir uno, y el primero de una pasada nunca es el último de la anterior.
import { openSheet } from '../components/sheet.js';
import { iconSvg } from '../components/icons.js';
import { h } from '../utils/dom.js';
import { createBag } from '../utils/rotation.js';
import { MEMORY_DEDICATIONS, createDeck, describeMemory, usable } from './memory-model.js';
import { POLAROID_PHOTOS } from '../config.js';
import { fetchRecentPhotos, hasStoredSession, thumbUrl, v2DerivativeUrl } from '../services/photos.js';
import { getRouter } from '../router/router.js';

export const MEMORY_TITLE = 'Un recuerdo contigo ♡';
const POOL_TTL_MS = 10 * 60 * 1000;
const POOL_LIMIT = 200;
const IMG_TIMEOUT_MS = 12000;
const MAX_SKIPS = 4;                       // fotos que no cargan seguidas antes de rendirse

/** URL de la foto de la hoja: el derivado de 480 px de las fotos subidas con 2.0 o una miniatura cuadrada; `fallback` es el original. */
export function sourcesOfMemory(item) {
  if (item.curated) return { src: item.src, srcset: item.srcset || '', fallback: '' };
  const thumb = v2DerivativeUrl(item.url, 'thumb');
  return { src: thumb || thumbUrl(item.url, 640, 640), srcset: '', fallback: item.url };
}

/* ── Los recuerdos: una consulta, guardada unos minutos ─────────────────────────────────────────── */
let pool = null;      // { at, kind: 'real'|'curated', deck }
let loading = null;
let lastId = '';      // el último mostrado (también entre aperturas): la primera foto de una apertura no lo repite

async function loadPool() {
  if (pool && Date.now() - pool.at < POOL_TTL_MS) return pool;
  if (loading) return loading;
  loading = (async () => {
    let real = [];
    if (hasStoredSession()) {
      try { real = (await fetchRecentPhotos({ limit: POOL_LIMIT })).filter(usable); } catch { /* sin conexión o sin permiso: se usan los curados */ }
    }
    const kind = real.length ? 'real' : 'curated';
    pool = { at: Date.now(), kind, deck: createDeck(real.length ? real : POLAROID_PHOTOS.map((p) => ({ ...p, curated: true })), { lastId }) };
    return pool;
  })().finally(() => { loading = null; });
  return loading;
}

/* ── Hoja ────────────────────────────────────────────────────────────────────────────────────────── */
const dedications = createBag(MEMORY_DEDICATIONS);

/** Cierra la hoja y, cuando su entrada del historial ya se consumió, ejecuta `then` (así «Atrás» después no pasa por una hoja fantasma). */
function closeThen(sheet, then) {
  let done = false;
  const go = () => { if (done) return; done = true; window.removeEventListener('popstate', go); then(); };
  window.addEventListener('popstate', go, { once: true });
  setTimeout(go, 450);
  sheet.close();
}

export function openMemory() {
  const frame = h('div', { class: 'zg-memory__photo', 'data-state': 'loading' });
  const dedic = h('figcaption', { class: 'zg-memory__dedic' }, ' ');
  const date = h('p', { class: 'zg-memory__date' });
  const placeTxt = h('span');
  const place = h('p', { class: 'zg-memory__place' });
  place.innerHTML = iconSvg('mapPin', { cls: 'zg-icon' });
  place.append(placeTxt);
  const msg = h('blockquote', { class: 'zg-memory__msg' });
  const empty = h('p', { class: 'zg-memory__empty', hidden: true });
  const art = h('figure', { class: 'zg-memory__art' }, h('div', { class: 'zg-memory__card' }, frame, dedic));
  const info = h('div', { class: 'zg-memory__info', 'aria-live': 'polite' }, date, place, msg, empty);

  const again = h('button', { class: 'zg-btn zg-btn--secondary', type: 'button', disabled: true }, 'Mostrar otro recuerdo');
  const full = h('button', { class: 'zg-btn zg-btn--primary', type: 'button', disabled: true }, 'Ver recuerdo completo');
  const sheet = openSheet({ title: MEMORY_TITLE, body: [art, info], footer: [again, full] });
  sheet.dialog.classList.add('zg-sheet--memory');

  let alive = true;
  let seq = 0;
  let current = null;
  sheet.dialog.addEventListener('close', () => { alive = false; seq += 1; });

  function showInfo(d) {
    date.textContent = d.date; date.hidden = !d.date;
    placeTxt.textContent = d.place; place.hidden = !d.place;
    msg.textContent = d.message; msg.hidden = !d.message;
    empty.hidden = true;
    full.hidden = !d.viewable;
  }

  /** Descarga y decodifica la foto ANTES de ponerla (no hay saltos ni medias imágenes); si falla, prueba con el original. */
  function loadImage(item, d) {
    const { src, srcset, fallback } = sourcesOfMemory(item);
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = 'async';
      img.alt = d.alt;
      img.width = 480; img.height = 480;
      let tried = false;
      const timer = setTimeout(() => reject(new Error('tiempo')), IMG_TIMEOUT_MS);
      const ok = () => { clearTimeout(timer); (img.decode ? img.decode().catch(() => {}) : Promise.resolve()).then(() => resolve(img)); };
      img.onload = ok;
      img.onerror = () => {
        if (!tried && fallback && fallback !== img.src) { tried = true; img.srcset = ''; img.src = fallback; return; }
        clearTimeout(timer); reject(new Error('imagen'));
      };
      if (srcset) img.srcset = srcset;
      img.src = src;
    });
  }

  async function show(skips = 0) {
    const mine = ++seq;
    again.disabled = true; full.disabled = true;
    const p = await loadPool();
    if (!alive || mine !== seq) return;
    const item = p.deck.next();
    if (item) lastId = p.deck.lastId;
    if (!item) { empty.textContent = 'Todavía no encuentro un recuerdo para mostrarte.'; empty.hidden = false; frame.dataset.state = 'empty'; return; }
    const d = describeMemory(item);
    let img;
    try { img = await loadImage(item, d); } catch {
      if (!alive || mine !== seq) return;
      p.deck.drop(item.id);
      if (skips < MAX_SKIPS && p.deck.size) return show(skips + 1);
      empty.textContent = 'No pude abrir ese recuerdo ahora. Inténtalo de nuevo en un momento.'; empty.hidden = false; frame.dataset.state = 'empty'; again.disabled = false;
      return;
    }
    if (!alive || mine !== seq) return;
    current = { item, d };
    frame.replaceChildren(img);
    frame.dataset.state = 'ready';
    dedic.textContent = dedications.next() || MEMORY_DEDICATIONS[0];
    showInfo(d);
    again.disabled = p.deck.size < 2;     // con un solo recuerdo no hay «otro»
    full.disabled = !d.viewable;
  }

  again.addEventListener('click', () => { show(); });
  full.addEventListener('click', () => {
    if (!current?.d.viewable) return;
    const id = current.d.id;
    closeThen(sheet, () => {
      try { getRouter().navigate(`/recuerdos?photo=${encodeURIComponent(id)}`); } catch { location.hash = `#/recuerdos?photo=${encodeURIComponent(id)}`; }
    });
  });

  show();
  return sheet;
}

/** Solo para pruebas: olvida los recuerdos guardados. */
export function resetMemory() { pool = null; loading = null; lastId = ''; }
