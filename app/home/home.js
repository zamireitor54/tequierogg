// Vista Inicio. El HTML ya viene en index.html (pinta sin esperar a JS); aquí solo se "hidrata":
// saludo, tiempo juntos, la portada (foto impresa que rota al azar), el mensaje del día con su calendario (app/home/letters-panel.js)
// y «Un recuerdo contigo ♡». La sección «Momentos que guardamos» ya no existe: Inicio no consulta la galería ni mantiene su rotación.
// Todo se detiene al salir de Inicio, con la pestaña oculta, fuera de pantalla, en pausa o con movimiento reducido; el reloj corre solo
// con Inicio visible (y de paso detecta el cambio de día de Bogotá para cambiar el mensaje). Sin temporizadores por foto.
import { HERO_PHOTOS, HERO_ROTATION, COUPLE_START, POLAROID_PHOTOS, POLAROID_ROTATION, POLAROID_DAY_PHOTOS } from '../config.js';
import { createHeroRotator, createDedicationPicker, withHeart } from './hero-rotator.js';
import { createMotionCoordinator } from '../utils/rotation.js';
import { greetingLine, togetherDiff, togetherSummary } from '../utils/time.js';
import { createLettersPanel } from './letters-panel.js';
import { qs } from '../utils/dom.js';
import { bogotaDateKey } from '../letters/dates.js';

/* ── Portada y rotaciones ────────────────────────────────────────────────────────────────── */
// Un solo coordinador para todo Inicio: máximo una transición fotográfica automática a la vez y una pausa compartida.
const coordinator = createMotionCoordinator();
let heroRotator = null;
let lettersPanel = null;
let polaroid = null;           // la foto impresa del mensaje (módulo aparte, se prepara tras el primer pintado)
let polaroidDate = '';         // última fecha elegida (la tarjeta la avisa antes de que el módulo de la foto esté listo)
let polaroidBoot = false;
let viewActive = false;
/** Controladores de las rotaciones (para pruebas y para el ciclo de vida de la vista). */
export function getHeroRotator() { return heroRotator; }
export function getLettersPanel() { return lettersPanel; }
export function getMotionCoordinator() { return coordinator; }
export function getPolaroid() { return polaroid; }

function setupHero(root) {
  const photo = qs('.home-photo', root);
  if (!photo || heroRotator) return;
  heroRotator = createHeroRotator({
    root: photo, photos: HERO_PHOTOS, timing: HERO_ROTATION, coordinator,
    dedications: createDedicationPicker(), formatCaption: withHeart,
    // La foto impresa del mensaje cede ante la portada: nunca muestran la misma foto (la portada conserva su orden de recorrido completo).
    onShown: (id, upcomingId) => polaroid?.notifyHero(id, upcomingId),
  });
}

/** Foto impresa (Polaroid) de «Palabras para mi niña». Va en su propio módulo y se prepara en un momento libre tras el primer pintado. */
function setupPolaroid(root) {
  const figure = qs('#home-polaroid', root);
  if (!figure || polaroid || polaroidBoot) return;
  polaroidBoot = true;
  const boot = async () => {
    try {
      const [{ createPolaroid }, photosApi] = await Promise.all([import('./polaroid.js'), import('../services/photos.js')]);
      if (polaroid || rootRef !== root) return;
      const lookup = POLAROID_DAY_PHOTOS.enabled && photosApi.hasStoredSession();
      polaroid = createPolaroid({
        root: figure, pool: POLAROID_PHOTOS, timing: POLAROID_ROTATION, coordinator,
        avoid: () => { const s = heroRotator?.state; return s ? [s.id, s.upcomingId].filter(Boolean) : []; },
        today: bogotaDateKey,
        dayPhotos: lookup ? (key, signal) => photosApi.fetchPhotosOnDate(key, { signal }) : null,
        sourcesOf: (p) => {
          const thumb = photosApi.v2DerivativeUrl(p.url, 'thumb');          // fotos subidas con 2.0: su derivado de 480 px
          return { src: thumb || photosApi.thumbUrl(p.url, 480, 528), fallback: p.url };
        },
      });
      if (viewActive) polaroid.start();
      polaroid.setDate(polaroidDate || bogotaDateKey());
    } catch (e) { console.warn('[inicio] no se pudo preparar la foto impresa:', e?.message || e); }
  };
  (window.requestIdleCallback ? (f) => window.requestIdleCallback(f, { timeout: 1200 }) : (f) => setTimeout(f, 250))(boot);
}

function paintGreeting(root) {
  const el = qs('#home-greeting', root);
  if (el) el.textContent = greetingLine(new Date());
}

/* ── Resumen del tiempo juntos: se refresca cada minuto y solo con Inicio visible ───────── */
let clock = null;
let rootRef = null;

function paintTime(root) {
  const el = qs('#home-time-sub', root);
  if (!el) return;
  const text = togetherSummary(togetherDiff(COUPLE_START, new Date()));
  if (el.textContent !== text) el.textContent = text;
}

function startClock() {
  stopClock();
  if (!rootRef || document.hidden) return;
  paintTime(rootRef);
  clock = setInterval(() => { paintTime(rootRef); lettersPanel?.refresh(); }, 60_000);
}

function stopClock() {
  if (clock) clearInterval(clock);
  clock = null;
}

const onVisibility = () => {
  if (document.hidden) stopClock();
  else if (rootRef && !rootRef.hidden) { paintGreeting(rootRef); lettersPanel?.refresh(); startClock(); }
};

/* ── Vista ───────────────────────────────────────────────────────────────────────────────── */
export default {
  id: 'home',
  native: true,
  title: 'Inicio',

  mount(root) {
    rootRef = root;
    setupHero(root);
    paintGreeting(root);
    paintTime(root);

    // «Un recuerdo contigo ♡» (delegación: un solo listener). Su hoja, su consulta de fotos y su código se descargan al tocar, no al abrir Inicio.
    root.addEventListener('click', (e) => {
      const trigger = e.target instanceof Element ? e.target.closest('[data-memory]') : null;
      if (!trigger) return;
      e.preventDefault();
      import('./memory.js')
        .then((m) => m.openMemory())
        .catch((err) => console.warn('[inicio] no se pudo abrir el recuerdo (¿sin conexión?)', err));
    });

    // El mensaje del día y el calendario se rellenan después del primer pintado (la portada y el saludo no esperan a los textos).
    lettersPanel = createLettersPanel(root, { onDate: (key) => { polaroidDate = key; polaroid?.setDate(key); } });
    lettersPanel?.start();
    setupPolaroid(root);
  },

  show() {
    if (!rootRef) return;
    paintGreeting(rootRef);
    lettersPanel?.refresh();
    document.addEventListener('visibilitychange', onVisibility);
    startClock();
    viewActive = true;
    heroRotator?.start();
    polaroid?.start();
  },

  hide() {
    document.removeEventListener('visibilitychange', onVisibility);
    stopClock();
    viewActive = false;
    heroRotator?.stop();
    polaroid?.stop();
    lettersPanel?.pause();
  },
};
