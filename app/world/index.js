// Más · «Nuestro pequeño mundo.» (Misión 05). Vista nativa bajo demanda (ruta /mas): un Bento de cuatro tarjetas de tamaños distintos
// (lugares, cuadernos, tiempo juntos, experiencias) y una sección compacta «Tu espacio» (notificaciones, cuenta, configuración).
// Todo es navegación a las rutas que ya existían: no hay datos nuevos ni peticiones (el mapa es un dibujo, no Leaflet).
// Ciclo de vida: mount (una vez) · show (cada visita) · hide (para el único temporizador de un disparo del contador y los oyentes).
import { h } from '../utils/dom.js';
import { COUPLE_START } from '../config.js';
import { hasStoredSession } from '../services/photos.js';
import { getMotionPreference } from '../features/preferences.js';
import { worldStyles } from './styles.js';
import { placesArt, notebooksArt, giftsArt } from './illustrations.js';
import { timeSnapshot, msUntilNextDay, upcomingLine } from './time-model.js';
import { icon, paintParts, createOneShotClock } from './parts.js';

/** Acción de una tarjeta: texto + círculo con flecha (la tarjeta entera es el enlace). */
const action = (label) => h('span', { class: 'wd-action' }, label, h('span', { class: 'wd-action__chip' }, icon('chevronRight')));

const card = (cls, href, ...children) => h('a', { class: `wd-card ${cls}`, href }, ...children);

/* ── Tarjetas ────────────────────────────────────────────────────────────────────────────────── */

function placesCard() {
  return card(
    'wd-card--places', '#/lugares',
    h('div', { class: 'wd-places__map' }, placesArt()),
    h(
      'div', { class: 'wd-card__body' },
      h('h2', { class: 'wd-card__title' }, 'Nuestros lugares'),
      h('p', { class: 'wd-card__text' }, 'Cada lugar guarda un pedacito de nosotros.'),
      action('Explorar nuestro mapa'),
    ),
  );
}

function booksCard() {
  return card(
    'wd-card--books wd-card--stack', '#/cuadernos',
    h('div', { class: 'wd-card__art' }, notebooksArt()),
    h(
      'div', { class: 'wd-card__body' },
      h('h2', { class: 'wd-card__title' }, 'Nuestros cuadernos'),
      h('p', { class: 'wd-card__text' }, 'General, Geral y Zamir: un cuaderno para cada voz.'),
      action('Abrir nuestros diarios'),
    ),
  );
}

function giftsCard() {
  return card(
    'wd-card--gifts wd-card--stack', '#/experiencias',
    h('div', { class: 'wd-card__art' }, giftsArt()),
    h(
      'div', { class: 'wd-card__body' },
      h('h2', { class: 'wd-card__title' }, 'Experiencias especiales'),
      h('p', { class: 'wd-card__text' }, 'Regalos, cumpleaños, aniversarios y experiencias guardadas.'),
      action('Ver experiencias'),
    ),
  );
}

const SVG = 'http://www.w3.org/2000/svg';
const RING_R = 50;
const RING_C = 2 * Math.PI * RING_R;

/** Anillo del ciclo (del mesversario anterior al próximo): decorativo y con significado; el texto de la tarjeta ya dice lo mismo. */
function ringEl() {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 120 120');
  svg.setAttribute('class', 'wd-ring__svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const track = document.createElementNS(SVG, 'circle');
  const bar = document.createElementNS(SVG, 'circle');
  for (const [c, cls] of [[track, 'wd-ring__track'], [bar, 'wd-ring__bar']]) {
    c.setAttribute('class', cls); c.setAttribute('cx', '60'); c.setAttribute('cy', '60'); c.setAttribute('r', String(RING_R));
  }
  bar.setAttribute('transform', 'rotate(-90 60 60)');
  svg.append(track, bar);
  const big = h('b', {});
  const small = h('span', {});
  const el = h('div', { class: 'wd-ring', 'aria-hidden': 'true' }, svg, h('div', { class: 'wd-ring__txt' }, big, small));
  const paint = (cycle, item) => {
    if (!cycle || !item) { el.hidden = true; return; }
    el.hidden = false;
    const dash = `${(cycle.fraction * RING_C).toFixed(1)} ${RING_C.toFixed(1)}`;
    if (bar.getAttribute('stroke-dasharray') !== dash) bar.setAttribute('stroke-dasharray', dash);
    const bigText = item.isToday ? '♡' : String(item.daysLeft);
    const smallText = item.isToday ? 'hoy' : item.daysLeft === 1 ? 'día' : 'días';
    if (big.textContent !== bigText) big.textContent = bigText;
    if (small.textContent !== smallText) small.textContent = smallText;
  };
  return { el, paint };
}

/** Tarjeta del tiempo: el MISMO cálculo que Inicio (togetherDiff), con tipografía editorial; se repinta solo cuando cambia el valor. */
function timeCard() {
  const numbers = h('p', { class: 'wd-time__value' });
  const since = h('p', { class: 'wd-time__since' });
  const next = h('p', { class: 'wd-time__next' });
  const ring = ringEl();
  const el = card(
    'wd-card--time', '#/tiempo',
    h('h2', { class: 'wd-card__eyebrow' }, icon('heart', 'wd-time__heart'), 'Nuestro tiempo juntos'),
    numbers, since, next,
    action('Abrir nuestro tiempo'),
    ring.el,
  );
  const paint = (now = new Date()) => {
    const snap = timeSnapshot(now);
    if (!snap.started) {
      numbers.dataset.parts = '';
      numbers.replaceChildren(h('span', { class: 'wd-time__soon' }, 'Muy pronto'));
      since.textContent = `Desde el ${snap.sinceLabel}`;
      next.textContent = '';
      ring.paint(null, null);
      return;
    }
    paintParts(numbers, snap.parts);
    const text = `Desde el ${snap.sinceLabel}`;
    if (since.textContent !== text) since.textContent = text;
    const nextText = upcomingLine(snap.upcoming[0]);
    if (next.textContent !== nextText) next.textContent = nextText;
    ring.paint(snap.cycle, snap.upcoming[0]);
  };
  return { el, paint };
}

/* ── Tu espacio ──────────────────────────────────────────────────────────────────────────────── */

function notificationsHint() {
  try {
    if (typeof Notification === 'undefined') return 'Mensajitos diarios y hora de llegada';
    if (Notification.permission === 'denied') return 'Bloqueadas en este navegador';
    if (Notification.permission === 'granted') return 'Permitidas en este dispositivo';
  } catch { /* sin API de notificaciones */ }
  return 'Mensajitos diarios y hora de llegada';
}

function spaceRow({ href, iconName, title, rose = false, signedDot = false }) {
  const sub = h('span', { class: 'wd-row__sub' });
  const el = h(
    'a', { class: 'wd-row', href },
    h('span', { class: `wd-row__icon${rose ? ' wd-row__icon--rose' : ''}`, 'data-signed': signedDot ? 'false' : null }, icon(iconName)),
    h('span', { class: 'wd-row__text' }, h('span', { class: 'wd-row__title' }, title), sub),
    icon('chevronRight', 'wd-row__chev'),
  );
  return { el, sub };
}

function spaceSection() {
  const corner = spaceRow({ href: '#/rincon', iconName: 'heart', title: 'Mi pequeño rincón', rose: true });
  corner.sub.textContent = 'Lo que compartimos, tus palabras y los detalles';
  const notif = spaceRow({ href: '#/notificaciones', iconName: 'bell', title: 'Notificaciones' });
  const account = spaceRow({ href: '#/cuenta', iconName: 'userRound', title: 'Cuenta', rose: true, signedDot: true });
  const settings = spaceRow({ href: '#/ajustes', iconName: 'sliders', title: 'Configuración' });
  const el = h(
    'section', { class: 'wd-space', 'aria-labelledby': 'wd-space-title' },
    h('h2', { class: 'wd-space__title', id: 'wd-space-title' }, 'Tu espacio'),
    h('div', { class: 'wd-space__list' }, corner.el, notif.el, account.el, settings.el),
  );
  /** Estado real de este dispositivo (sin cargar nada): permiso de avisos, sesión guardada y preferencia de animaciones. */
  const paint = () => {
    notif.sub.textContent = notificationsHint();
    const signed = hasStoredSession();
    account.sub.textContent = signed ? 'Sesión iniciada en este dispositivo' : 'Iniciar o cerrar sesión';
    account.el.querySelector('.wd-row__icon').dataset.signed = signed ? 'true' : 'false';
    settings.sub.textContent = getMotionPreference() === 'reduce' ? 'Animaciones reducidas' : 'Animaciones y más';
  };
  return { el, paint };
}

/* ── Vista ───────────────────────────────────────────────────────────────────────────────────── */
let clock = null;
let paintAll = null;
let overlayWatch = null;

export default {
  native: true,
  title: 'Más',
  layout: 'wide',   // vista principal: mismo ancho que Inicio y la cabecera (el Bento ocupa todo el contenedor)

  async mount(root) {
    await worldStyles();
    const time = timeCard();
    const space = spaceSection();
    paintAll = () => { time.paint(); space.paint(); };
    clock = createOneShotClock(() => time.paint(), () => msUntilNextDay(new Date(), COUPLE_START) + 400);
    overlayWatch = () => space.paint();   // al cerrar Cuenta/Notificaciones el estado puede haber cambiado
    paintAll();
    root.replaceChildren(
      h(
        'div', { class: 'zg-container wd' },
        h('header', { class: 'wd-head' }, h('h1', { class: 'wd-title' }, 'Nuestro pequeño ', h('em', {}, 'mundo'), '.'), h('p', { class: 'wd-sub' }, 'Todo lo que hemos construido juntos, en un mismo lugar.')),
        h('div', { class: 'wd-bento' }, placesCard(), time.el, booksCard(), giftsCard()),
        space.el,
      ),
    );
  },

  show() {
    paintAll?.();
    window.addEventListener('zg:overlay-closed', overlayWatch);
    clock?.start();
  },

  hide() {
    window.removeEventListener('zg:overlay-closed', overlayWatch);
    clock?.stop();
  },

  unmount() { this.hide(); },

  /** Estado de los temporizadores (para las pruebas): `pending` = hay uno armado ahora mismo. */
  debugState() { return { pending: !!clock?.pending }; },
};
