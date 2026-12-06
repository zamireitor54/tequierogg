// Nuestro tiempo juntos (Misión 08, parte del contador) · ruta /tiempo: el DETALLE de la tarjeta de Más.
// Tiempo total en grande (años, meses, días: el MISMO cálculo y la MISMA fecha de inicio que Inicio), el reloj en vivo (horas, minutos y
// segundos), los próximos mesversarios y aniversarios y, solo si existen, las fotos tomadas en nuestras fechas especiales.
// Ciclo de vida: el segundero (un temporizador de un disparo alineado al segundo) corre solo con la vista abierta y la pestaña visible:
// hide()/unmount() y la pestaña oculta lo detienen. Los datos de fotos se leen una vez (solo lectura) y se cancelan al salir.
import { h } from '../utils/dom.js';
import { formatDateKey, MONTH_NAMES } from '../letters/dates.js';
import { fetchRecentPhotos, thumbUrl, v2DerivativeUrl } from '../services/photos.js';
import { worldStyles } from './styles.js';
import { timeSnapshot, daysLeftLabel, photosOnSpecialDates } from './time-model.js';
import { icon, paintParts, createOneShotClock } from './parts.js';

const pad2 = (n) => String(n).padStart(2, '0');
const nf = new Intl.NumberFormat('es-CO');
const set = (node, text) => { if (node.textContent !== text) node.textContent = text; };

/** Una celda del reloj: número a dos cifras y su unidad. */
function tile(label) {
  const value = h('b', { class: 'wt-tile__v' }, '00');
  return { el: h('div', { class: 'wt-tile' }, value, h('span', { class: 'wt-tile__l' }, label)), value };
}

function eventItem(item) {
  const [, month, day] = item.dateKey.split('-').map(Number);
  return h(
    'li', { class: `wt-ev${item.kind === 'anniversary' ? ' wt-ev--annual' : ''}${item.isToday ? ' wt-ev--today' : ''}` },
    h('span', { class: 'wt-ev__date' }, h('b', {}, String(day)), h('i', {}, MONTH_NAMES[month - 1].slice(0, 3))),
    h('span', { class: 'wt-ev__text' }, h('strong', {}, item.label), h('small', {}, formatDateKey(item.dateKey, 'full'))),
    h('span', { class: 'wt-ev__when' }, daysLeftLabel(item.daysLeft)),
  );
}

function photoItem(entry) {
  const { photo } = entry;
  const original = photo.url;
  const thumb = v2DerivativeUrl(original, 'thumb') || thumbUrl(original, 480, 480);
  const img = h('img', { src: thumb, width: 240, height: 240, loading: 'lazy', decoding: 'async', alt: '' });
  let fellBack = false;
  img.addEventListener('error', () => { if (fellBack || img.src === original) { img.dataset.failed = 'true'; return; } fellBack = true; img.src = original; });
  const hasId = photo.id !== undefined && photo.id !== null && String(photo.id) !== '';
  return h(
    'li', {},
    h(
      'a', { class: 'wt-photo', href: hasId ? `#/recuerdos?photo=${encodeURIComponent(String(photo.id))}` : '#/recuerdos', 'aria-label': `${entry.label}, ${formatDateKey(entry.dateKey, 'long')}` },
      h('span', { class: 'wt-photo__frame' }, img),
      h('span', { class: 'wt-photo__cap' }, h('strong', {}, entry.label), h('small', {}, formatDateKey(entry.dateKey, 'short'))),
    ),
  );
}

let refs = null;
let clock = null;
let photosAbort = null;
let photosState = 'idle';   // 'idle' (sin pedir o cancelado) · 'loading' · 'done' (se pidió una vez; con o sin coincidencias)

function paint(now = new Date()) {
  if (!refs) return;
  const snap = timeSnapshot(now);
  set(refs.headline, snap.headline);
  if (!snap.started) {
    refs.big.dataset.parts = '';
    refs.big.replaceChildren(h('span', { class: 'wd-time__soon' }, 'Muy pronto'));
    refs.clock.hidden = true;
    refs.totals.hidden = true;
    return;
  }
  refs.clock.hidden = false;
  paintParts(refs.big, snap.parts);
  set(refs.hours.value, pad2(snap.diff.hours));
  set(refs.minutes.value, pad2(snap.diff.minutes));
  set(refs.seconds.value, pad2(snap.diff.seconds));
  refs.totals.hidden = false;
  set(refs.totals, `En total: ${nf.format(snap.totals.days)} ${snap.totals.days === 1 ? 'día' : 'días'} · ${nf.format(snap.totals.hours)} ${snap.totals.hours === 1 ? 'hora' : 'horas'}`);
  // La lista cambia como mucho una vez al día: se rehace solo cuando cambia la primera fecha.
  const firstKey = snap.upcoming[0]?.dateKey || '';
  if (refs.next.dataset.first !== `${firstKey}|${snap.upcoming[0]?.daysLeft}`) {
    refs.next.dataset.first = `${firstKey}|${snap.upcoming[0]?.daysLeft}`;
    refs.next.replaceChildren(...snap.upcoming.map(eventItem));
    refs.nextSection.hidden = snap.upcoming.length === 0;
  }
}

/** Fotos tomadas EN una fecha especial (único vínculo real con el contador). Sin coincidencias, sin error o sin red: la sección sigue oculta. */
async function loadPhotos() {
  if (photosState !== 'idle' || !refs) return;
  photosState = 'loading';
  const ctl = new AbortController();
  photosAbort = ctl;
  try {
    const rows = await fetchRecentPhotos({ limit: 200, signal: ctl.signal });
    photosState = 'done';
    const found = photosOnSpecialDates(rows, timeSnapshot().todayKey, { limit: 4 });
    if (!refs || !found.length) return;
    refs.photoList.replaceChildren(...found.map(photoItem));
    refs.photosSection.hidden = false;
  } catch {
    photosState = 'idle';   // cancelado al salir o sin red: se reintenta en la próxima visita (nunca se muestra nada inventado)
  } finally {
    if (photosAbort === ctl) photosAbort = null;
  }
}

export default {
  native: true,
  title: 'Nuestro tiempo juntos',
  layout: 'read',   // columna de lectura centrada: es una página para mirar con calma

  async mount(root) {
    await worldStyles();
    const big = h('p', { class: 'wt-big wd-time__value', 'aria-live': 'off' });
    const headline = h('h2', { class: 'wt-headline', id: 'wt-headline' }, ' ');
    const hours = tile('horas');
    const minutes = tile('minutos');
    const seconds = tile('segundos');
    const clockEl = h('div', { class: 'wt-clock', role: 'timer', 'aria-label': 'Horas, minutos y segundos' }, hours.el, h('span', { class: 'wt-clock__sep', 'aria-hidden': 'true' }, ':'), minutes.el, h('span', { class: 'wt-clock__sep', 'aria-hidden': 'true' }, ':'), seconds.el);
    const totals = h('p', { class: 'wt-totals' });
    const next = h('ol', { class: 'wt-events' });
    const nextSection = h('section', { class: 'wt-block', 'aria-labelledby': 'wt-next-title' }, h('h2', { class: 'wt-block__title', id: 'wt-next-title' }, 'Lo que viene'), next);
    const photoList = h('ul', { class: 'wt-photos' });
    const photosSection = h('section', { class: 'wt-block', 'aria-labelledby': 'wt-photos-title', hidden: true }, h('h2', { class: 'wt-block__title', id: 'wt-photos-title' }, 'Fotos de nuestras fechas especiales'), photoList);
    refs = { big, headline, clock: clockEl, hours, minutes, seconds, totals, next, nextSection, photoList, photosSection };
    photosState = 'idle';

    const since = timeSnapshot().sinceLabel;
    root.replaceChildren(
      h(
        'div', { class: 'zg-container wt' },
        h(
          'header', { class: 'wt-head' },
          h('a', { class: 'zg-iconbtn wt-back', href: '#/mas', 'aria-label': 'Volver a Nuestro pequeño mundo' }, icon('arrowLeft')),
          h('div', {}, h('h1', { class: 'wt-title' }, 'Nuestro ', h('em', {}, 'tiempo'), ' juntos'), h('p', { class: 'wt-sub' }, `Desde el ${since}.`)),
        ),
        h('section', { class: 'wt-hero', 'aria-labelledby': 'wt-headline' }, h('div', { class: 'wt-orn', 'aria-hidden': 'true' }, icon('heart', 'wt-hero__heart')), headline, big, clockEl, totals, h('p', { class: 'wt-dedic' }, 'Cada día, contigo ♡')),
        nextSection,
        photosSection,
      ),
    );
    paint();
    clock = createOneShotClock(() => paint(), () => 1000 - (Date.now() % 1000) + 8);   // alineado al segundo; sin setInterval
  },

  show() {
    clock?.start();
    loadPhotos();
  },

  hide() {
    clock?.stop();
    photosAbort?.abort();   // si aún estaba leyendo, vuelve a 'idle' (lo gestiona el catch)
  },

  unmount() {
    this.hide();
    refs = null;
    clock = null;
  },

  /** Estado de los temporizadores y de la lectura de fotos (para las pruebas). */
  debugState() { return { pending: !!clock?.pending, photos: photosState }; },
};
