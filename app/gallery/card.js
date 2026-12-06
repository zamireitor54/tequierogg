// Tarjeta de recuerdo del mosaico (vista limpia / detallada). La foto es la protagonista: la información
// va en una franja inferior discreta (limpia) o fuera de la imagen (detallada). El mensaje nunca aparece aquí.
// Todo texto de usuario entra por textContent / atributos (h()); iconSvg() solo recibe nombres fijos.
import { h } from '../utils/dom.js';
import { iconSvg } from '../components/icons.js';
import { cardSources, bindImage, applySources, measure, knownRatio, PROVISIONAL_RATIO } from './image-service.js';
import { parseLocalDate, formatDateShort } from './filters-core.js';
import { titleOf } from './memory-names.js';

/* ── Fechas y textos (filters-core: «YYYY-MM-DD» es siempre un día local, nunca con desfase UTC) ─────────── */
/** Fecha del recuerdo como Date local: el día guardado; si falta, el alta (igual que Inicio). */
export function dayOf(item) {
  const d = parseLocalDate(item?.date);
  if (d) return d;
  const t = Date.parse(item?.created_at ?? '');
  return Number.isFinite(t) ? new Date(t) : null;
}
export const shortDateOf = (item) => formatDateShort(dayOf(item));
export const placeOf = (item) => String(item?.place || item?.map_location || '').trim();
/** Nombre propio del recuerdo (no el del álbum): `title` con el esquema nuevo; en el modo anterior el campo `album` sigue siendo el nombre. Sale del almacén (`_title`) cuando ya está calculado. */
export const nameOf = (item) => (typeof item?._title === 'string' ? item._title : titleOf(item));

/* ── Proporciones ─────────────────────────────────────────────────────────────────────────── */
/**
 * Límites de presentación: la FOTO decide la forma de su tarjeta (horizontal se ve horizontal, cuadrada cuadrada, vertical vertical).
 * Solo se acotan los extremos (tiras de más de ~2,4 veces el ancho o cintas muy bajas) y ahí la imagen sigue entera (`object-fit:
 * contain` sobre el fondo lavanda): no hay recorte ni zoom en ningún caso. El visor siempre muestra la foto completa.
 */
export const RATIO = Object.freeze({ min: 0.42, max: 3.0 });
/** Proporción real (ancho/alto) conocida (guardada o medida) o 0 si todavía no se conoce. Nunca inventa un valor. */
export const rawRatioOf = (item) => Number(knownRatio(item)) || 0;
/** ¿Se conoce ya la proporción real de la foto? */
export const hasRatio = (item) => rawRatioOf(item) > 0;
/** Proporción con la que se coloca la tarjeta: la real (acotada solo en los extremos) o, si aún no se conoce, la de reserva (tarjeta oculta). */
export const ratioOf = (item) => Math.min(RATIO.max, Math.max(RATIO.min, rawRatioOf(item) || PROVISIONAL_RATIO));

/** Texto accesible del recuerdo (sin el mensaje): nombre, lugar, fecha y tamaño del álbum. */
export function describe(item, albumCount = 0) {
  const parts = [];
  for (const v of [nameOf(item), placeOf(item), shortDateOf(item)]) if (v && !parts.includes(v)) parts.push(v);
  let text = parts.length ? parts.join(', ') : 'Recuerdo';
  if (albumCount > 1) text += `, álbum de ${albumCount} fotos`;
  return text;
}

export const photoHref = (item) => `#/recuerdos?photo=${encodeURIComponent(String(item.id))}`;

/* ── Imagen compartida (tarjetas, portadas de álbum y de lugar) ───────────────────────────── */
/**
 * Prepara un <img> con fuentes de miniatura (image-service), carga diferida y plan B sin reintentos infinitos.
 * onMeasured(item) se llama cuando la imagen terminó de cargar o falló (la proporción ya es la real o no habrá otra).
 * onSource(kind) avisa cuando la fuente efectiva cambia (p. ej. la transformación falló y se pasó al original).
 * `img.dataset.kind` = 'v2' | 'transform' | 'original' | 'none'.
 */
export function wirePhoto(img, item, width, { onMeasured, onBroken, onSource, measureRatio = true } = {}) {
  const sources = cardSources(item, Math.max(48, Math.round(width || 200)));
  img.decoding = 'async';
  img.loading = 'lazy';
  img.draggable = false;
  img.dataset.kind = sources.kind;
  if (sources.broken || !sources.src) { queueMicrotask(() => { onBroken?.(); onMeasured?.(item); }); return; }

  let settled = false;
  const done = () => {
    if (settled) return;
    settled = true;
    img.classList.add('is-loaded');
    if (measureRatio && img.naturalWidth) { try { measure(item, img); } catch { /* sin medición fiable: la tarjeta seguirá con la proporción de reserva y la imagen entera (contain) */ } }
    onMeasured?.(item);            // el mosaico ya conoce la proporción real (o no habrá otra): puede revelar la tarjeta y reajustar
  };
  bindImage(img, sources, {
    item,
    onLoad: done,
    onGiveUp: () => { settled = true; img.classList.remove('is-loaded'); onBroken?.(); onMeasured?.(item); },
    onFallback: () => { img.dataset.kind = 'original'; onSource?.('original'); },
  });
  applySources(img, sources);
  if (img.complete && img.naturalWidth) done();
}

/* ── Tarjeta ──────────────────────────────────────────────────────────────────────────────── */
/**
 * @param {object} item
 * @param {{ width?: number, count?: number, onMeasured?: (item:object)=>void, onSource?: (kind:string)=>void }} [opts]
 *   count = tamaño real del álbum/conjunto (la insignia solo aparece si es > 1)
 */
export function createCard(item, { width = 220, count = 0, onMeasured, onSource } = {}) {
  const place = placeOf(item);
  const name = nameOf(item);
  const date = shortDateOf(item);

  const img = h('img', { class: 'gg-card__img', alt: describe(item, count), width: Math.round(width), height: Math.round(width / ratioOf(item)) });
  const holder = h('span', { class: 'gg-card__ph', 'aria-hidden': 'true' });
  holder.innerHTML = iconSvg('imageOff'); // icono fijo de confianza

  const media = h('span', { class: 'gg-card__media' }, img, holder);
  if (count > 1) {
    const badge = h('span', { class: 'gg-card__count', 'aria-hidden': 'true' });
    badge.innerHTML = iconSvg('images');
    badge.append(document.createTextNode(String(count)));
    media.append(badge);
  }
  if (place || date) {
    media.append(h('span', { class: 'gg-card__band', 'aria-hidden': 'true' },
      place ? h('span', { class: 'gg-card__place' }, place) : null,
      date ? h('span', { class: place ? 'gg-card__date' : 'gg-card__place' }, date) : null));
  }

  // Vista detallada: la misma información FUERA de la imagen (la franja interior se oculta, no se duplica).
  const first = name || place || date;
  const second = name ? [place, date].filter(Boolean).join(' · ') : (place ? date : '');
  const meta = h('span', { class: 'gg-card__meta', 'aria-hidden': 'true' },
    first ? h('span', { class: 'gg-card__name' }, first) : null,
    second ? h('span', { class: 'gg-card__sub' }, second) : null);

  const card = h('a', { class: 'gg-card', href: photoHref(item), 'data-id': String(item.id) }, media, meta);
  wirePhoto(img, item, width, {
    onMeasured,
    onSource,
    onBroken: () => card.classList.add('is-broken'),
  });
  return card;
}
