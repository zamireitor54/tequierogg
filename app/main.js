// Punto de entrada de ZAMGE 2.0.
import { ROUTES, REDIRECTS } from './router/routes.js';
import { createRouter } from './router/router.js';
import { initShell } from './shell/shell.js';
import { WELCOME_ID } from './config.js';
import { ENV } from './env.js';

/**
 * Enlace profundo de las notificaciones: /?calendarDay=N&openCalendar=1 → #/cartas abriendo ese día.
 * Se limpia la query de la URL (igual que hacía la versión anterior) y el día se entrega a Cartas al mostrarse.
 */
function readNotificationDeepLink() {
  const url = new URL(location.href);
  const raw = url.searchParams.get('calendarDay');
  if (raw === null) return null;
  const text = raw.trim();
  // «2:N» = día N del segundo capítulo (lo envía el servidor desde el 17-nov-2026); también una fecha YYYY-MM-DD (app/letters/dates.js).
  const day = /^2:\d{1,3}$|^\d{4}-\d{2}-\d{2}$/.test(text) ? text : (text === '' ? NaN : Number(text)); // un `calendarDay=` vacío no es el día 0
  const openCalendar = url.searchParams.get('openCalendar') === '1';
  url.searchParams.delete('calendarDay');
  url.searchParams.delete('openCalendar');
  history.replaceState(history.state, '', `${url.pathname}${url.search}#/cartas`);
  return typeof day === 'string' || Number.isFinite(day) ? { calendarDay: day, openCalendar } : null;
}

const shell = initShell();
const router = createRouter({
  routes: ROUTES,
  redirects: REDIRECTS,
  main: document.getElementById('zg-main'),
  onChange: shell.onRouteChange,
});

const deepLink = readNotificationDeepLink();
if (deepLink) router.setDeepLink(deepLink);

router.start();

// Solo en el sitio publicado: las fotos son privadas (el service worker las firma con la sesión, app/services/photo-access.js) y cada
// dispositivo que ya recibía los mensajitos se asigna solo a la cuenta de quien lo usa. Sin sesión no se pide nada.
if (ENV.name === 'produccion') {
  void import('./services/photo-access.js').then((m) => m.photoAccessReady()).catch(() => {});
  const claim = () => void import('./notifications/push-client.js').then((m) => m.claimThisDevice()).catch(() => {});
  (globalThis.requestIdleCallback || ((fn) => setTimeout(fn, 3000)))(claim);
  window.addEventListener('zg:session', (event) => { if (event.detail?.signedIn) claim(); });
  // «Qué días entro a ZAMGE»: una marca por día, SOLO si esa cuenta lo comparte en su rincón (si no, no se escribe nada).
  const visit = () => void Promise.all([import('./services/shared-activity.js'), import('./letters/dates.js')]).then(([m, d]) => m.shareVisitToday(d.bogotaToday())).catch(() => {});
  (globalThis.requestIdleCallback || ((fn) => setTimeout(fn, 4000)))(visit);
  window.addEventListener('zg:session', (event) => { if (event.detail?.signedIn) visit(); });
}

// La carta de bienvenida: solo si está configurada (hoy no) o en la vista previa privada de este equipo (localhost ?previa=carta, que la
// pestaña recuerda). Deja su aviso en Inicio; sola, solo se abre la primera vez y entrando directamente a Inicio, sin enlace profundo.
// Mientras no haya nada que mostrar, Inicio no pide ni un archivo de más.
const tabRemembersPreview = () => { try { return sessionStorage.getItem('zamge.preview.carta') === '1'; } catch { return false; } };
const localPreview = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && (/[?&]previa=carta(&|$)/.test(location.search) || tabRemembersPreview());
if (WELCOME_ID || localPreview) {
  const autoOpen = !deepLink && /^(#\/?)?$/.test(location.hash);
  const welcome = () => import('./experiences/welcome.js').then((m) => m.startWelcome({ id: WELCOME_ID, autoOpen })).catch(() => {});
  void welcome();
  window.addEventListener('zg:session', () => void welcome());
}

// Pequeños huevos de pascua (Konami, "teamo", título de pestaña): no cuentan en la carga inicial.
// Se descargan con la primera tecla o cuando la pestaña pasa a segundo plano, y reciben ese primer evento para no perderlo.
const queuedEvents = [];
const queueEvent = (event) => queuedEvents.push(event);
const wakeEasterEggs = (event) => {
  document.removeEventListener('keydown', wakeEasterEggs);
  document.removeEventListener('visibilitychange', wakeEasterEggs);
  queuedEvents.push(event);
  document.addEventListener('keydown', queueEvent); // teclas que lleguen mientras se descarga el módulo
  import('./features/easter-eggs.js').then((m) => {
    document.removeEventListener('keydown', queueEvent);
    m.installEasterEggs(queuedEvents);
  });
};
document.addEventListener('keydown', wakeEasterEggs);
document.addEventListener('visibilitychange', wakeEasterEggs);
