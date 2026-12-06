// Las fotografías de la lectura narrada: cada momento es una «composición» (una foto, dos, la protagonista, un collage o solo la carta) y se
// cambia con un fundido. Respeta la forma real de cada foto (nunca recorta ni deforma), prepara solo la composición siguiente y suelta las
// imágenes de la anterior. Sin temporizadores propios: la pide quien lleva el tiempo (la voz).
import { h } from '../utils/dom.js';

const SWAP_MS = 1000;            // el fundido dura menos; esto es el seguro por si no llega `transitionend`
const DECODE_LIMIT_MS = 3500;    // una foto lenta o caída no detiene la carta
const HEART = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 20.5s-7.5-4.6-7.5-10.1A4.4 4.4 0 0 1 12 7.6a4.4 4.4 0 0 1 7.5 2.8c0 5.5-7.5 10.1-7.5 10.1Z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>';
const TILT = [-2.2, 1.8, -1.2, 2.4];

/** Cómo se reparten foto y carta en pantallas anchas (05-narrated.css): la carta en el centro, a un lado o junto a la foto protagonista. */
export function shapeOf(layout, count, side, paired) {
  if (layout === 'protagonista' && count) return `gran-${side}`;
  if (count === 1 || (count === 2 && paired)) return `foto-${side}`;
  return count ? 'lados' : 'centro';
}

/** Lugar de cada foto: en escritorio «a»/«c» quedan a la izquierda de la carta y «b»/«d» a la derecha; en teléfono van en fila. */
export function slotsFor(layout, count, side) {
  if (layout === 'dos') return ['a', 'b'];
  if (layout === 'collage') return ['a', 'b', 'c', 'd'].slice(0, count);
  if (count === 1) return [side === 'der' ? 'b' : 'a'];
  return [];
}

/**
 * @param {object} o
 * @param {() => number} [o.maxPhotos]   cuántas fotos admite la pantalla ahora (en un teléfono, dos)
 * @param {(shape: string) => void} [o.onSwap]   al poner una composición: para acomodar la carta
 */
export function createSceneView({ photos, reduced = false, maxPhotos = () => 4, onSwap = () => {} }) {
  const el = h('div', { class: 'nx-comp' });
  let shown = null;       // clave de la composición visible
  let wanted = null;
  let busy = false;
  let dead = false;
  let guard = 0;
  let ahead = [];         // imágenes precargadas de la composición siguiente
  let rotation = 0;

  const release = (node) => { node.querySelectorAll('img').forEach((img) => img.removeAttribute('src')); node.remove(); };

  function build(comp) {
    const side = comp.side || (comp.index % 2 ? 'der' : 'izq');
    const limit = maxPhotos();
    const layout = comp.photos.length > limit ? (limit >= 2 ? 'dos' : 'una') : comp.layout;
    const slots = slotsFor(layout, Math.min(comp.photos.length, limit), side);
    const ratio = (i) => (photos[i].width && photos[i].height ? photos[i].width / photos[i].height : 4 / 3);
    let picks = comp.photos.slice(0, slots.length);
    // En un collage de tres, la más alta ocupa el lugar grande.
    if (layout === 'collage' && picks.length === 3) picks = [...picks].sort((a, b) => ratio(a) - ratio(b));
    const shape = shapeOf(layout, slots.length, side, layout === 'dos' && !!comp.side);
    const set = h('div', { class: 'nx-set', 'data-layout': layout, 'data-count': String(slots.length), 'data-side': side, 'data-comp': shape, 'data-key': comp.key });
    const items = picks.map((index, i) => {
      const p = photos[index];
      const img = h('img', { alt: p.alt, decoding: 'async', draggable: 'false', width: p.width || null, height: p.height || null });
      img.src = p.src;
      const caption = i === 0 && comp.dedication ? h('figcaption', { class: 'nx-pic__cap' }, comp.dedication) : (p.caption && comp.layout === 'una' ? h('figcaption', { class: 'nx-pic__cap' }, p.caption) : null);
      const figure = h('figure', { class: `nx-pic${caption ? ' nx-pic--cap' : ''}` }, img, caption);
      figure.style.setProperty('--ar', String(p.width && p.height ? p.width / p.height : 4 / 3));
      figure.style.setProperty('--rot', `${TILT[(rotation + i) % TILT.length]}deg`);
      const slot = h('div', { class: 'nx-slot', 'data-slot': slots[i] }, figure);
      set.append(slot);
      return { img, slot, figure, size: !!(p.width && p.height) };
    });
    if (!items.length) {
      const mark = h('span', { class: 'nx-orn__heart', 'aria-hidden': 'true' });
      mark.innerHTML = HEART; // dibujo propio fijo
      set.append(h('div', { class: 'nx-orn' }, mark, comp.dedication ? h('p', { class: 'nx-orn__text' }, comp.dedication) : null));
    }
    rotation += 1;
    return { set, items, shape };
  }

  async function ready(items) {
    const decoded = Promise.all(items.map(async (it) => {
      try { await it.img.decode(); } catch { /* se decide abajo */ }
    }));
    await Promise.race([decoded, new Promise((ok) => { guard = setTimeout(ok, DECODE_LIMIT_MS); })]);
    clearTimeout(guard);
  }

  async function run() {
    if (busy) return;
    busy = true;
    try {
      while (!dead && wanted && wanted.key !== shown) {
        const comp = wanted;
        const { set, items, shape } = build(comp);
        await ready(items);
        if (dead) return;
        for (const it of items) {
          if (it.img.complete && !it.img.naturalWidth) it.slot.remove();       // una foto que no cargó no deja un hueco roto
          else if (!it.size && it.img.naturalWidth) it.figure.style.setProperty('--ar', String(it.img.naturalWidth / it.img.naturalHeight));
        }
        const old = [...el.children];
        const instant = reduced || shown === null || document.hidden;
        el.append(set);
        if (!instant) void set.offsetWidth;                                     // el navegador registra el estado inicial antes del fundido
        set.classList.add('is-on');
        shown = comp.key;
        el.dataset.layout = set.dataset.layout;
        onSwap(shape);
        if (instant) old.forEach(release);
        else {
          old.forEach((node) => { node.classList.remove('is-on'); node.classList.add('is-off'); });
          await new Promise((ok) => { guard = setTimeout(ok, SWAP_MS); });
          old.forEach(release);
        }
      }
    } finally { busy = false; }
  }

  return {
    el,
    get key() { return shown; },
    show(comp) { wanted = comp; if (comp.key !== shown) void run(); },
    /** Lo que está a la vista deja de valer (otro montaje, o la pantalla admite otras fotos): el siguiente `show` lo vuelve a componer. */
    invalidate() { if (shown !== null) shown = ''; },
    /** Prepara las fotos de la composición que viene (solo esas). */
    preload(comp) {
      const next = comp ? comp.photos.map((i) => photos[i]?.src).filter(Boolean) : [];
      ahead = next.map((src) => { const img = new Image(); img.decoding = 'async'; img.src = src; return img; });
    },
    get preloading() { return ahead.length; },
    destroy() {
      dead = true;
      clearTimeout(guard);
      ahead = [];
      [...el.children].forEach(release);
    },
  };
}
