// Mensajitos diarios: habla con el backend de notificaciones y con el service worker. Sin DOM de interfaz; todo lo externo se puede
// inyectar para las pruebas. Los contratos son los de server/http/push-routes.js: todo lo que cambia algo viaja con el token de la sesión y
// el servidor decide de quién es.
import { ENV } from '../env.js';
import { SUPABASE } from '../config.js';

export const DAILY_TIME_LABEL = '6:00 a. m.';
const DAILY_HOUR = 6;
const DAILY_MINUTE = 0;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);
const API_OVERRIDE_KEY = 'zamge_push_api_base';
const CLAIMED_KEY = 'zamge.push.claimed.v1';

const NO_BACKEND = 'Los mensajitos diarios necesitan un backend de notificaciones. En GitHub Pages el diseño funciona, pero las notificaciones no se pueden guardar hasta conectar ese backend.';
export const SIGN_IN_FIRST = 'Para los mensajitos entra primero con tu cuenta (en Recuerdos) y vuelve aquí.';
const OFF_HERE = 'Vista previa local: aquí los avisos están desactivados. No se registra ni se envía nada.';

const problem = (message, extra = {}) => Object.assign(new Error(message), extra);

/** Token de la sesión actual (el mismo cliente de Supabase que usa el resto de la aplicación). */
async function currentToken() {
  const { photoService } = await import('../gallery/photo-service.js');
  const client = await photoService.getClient();
  const { data } = await client.auth.getSession();
  return data?.session?.access_token || null;
}

/** Primera dirección de backend utilizable. Una dirección local solo vale si la página también es local. */
export function pickApiBase(candidates, location) {
  const local = LOCAL_HOSTS.has(location.hostname);
  for (const raw of candidates) {
    const value = String(raw || '').trim();
    if (!value) continue;
    if (!local) {
      try { if (LOCAL_HOSTS.has(new URL(value, location.origin).hostname)) continue; } catch { /* no es una URL: se usa tal cual */ }
    }
    return value.replace(/\/+$/, '');
  }
  return local ? location.origin.replace(/\/+$/, '') : '';
}

export function base64UrlToBytes(value, decode = atob) {
  const padded = (value + '='.repeat((4 - (value.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from([...decode(padded)].map((c) => c.charCodeAt(0)));
}

/**
 * @param {object} [deps]
 * @param {Window} [deps.win]        window (service worker, permisos, localStorage)
 * @param {Function} [deps.fetch]
 * @param {string} [deps.metaBase]   contenido de <meta name="push-api-base">
 * @param {() => Promise<string|null>} [deps.token]  token de la sesión actual
 * @param {object} [deps.env]        app/env.js (en un equipo de desarrollo los avisos no existen)
 */
export function createPushClient(deps = {}) {
  const win = deps.win || window;
  const fetchImpl = deps.fetch || ((...a) => win.fetch(...a));
  const isLocal = LOCAL_HOSTS.has(win.location.hostname);
  let stored = '';
  try { stored = win.localStorage.getItem(API_OVERRIDE_KEY) || ''; } catch { /* sin almacenamiento */ }
  const metaBase = deps.metaBase ?? win.document?.querySelector('meta[name="push-api-base"]')?.getAttribute('content');
  const env = deps.env || ENV;
  const apiBase = env.push ? pickApiBase([env.pushApiBase, metaBase, stored], win.location) : '';
  const sessionToken = deps.token || currentToken;
  let registration = null;
  let availability = null;

  const unavailableMessage = () => {
    if (!env.push) return OFF_HERE;
    return isLocal
      ? 'Los mensajitos diarios no funcionarán desde Live Server. Para probarlos en tu PC abre esta página con `npm start` para levantar el backend.'
      : 'Los mensajitos diarios necesitan un backend de notificaciones aparte. En GitHub Pages el diseño sí sirve, pero para activar avisos hay que conectar ese backend.';
  };

  /** ¿Responde el backend? Se pregunta una vez. */
  async function isAvailable() {
    if (availability === null) {
      availability = false;
      if (apiBase) {
        try { availability = (await fetchImpl(`${apiBase}/api/push/public-key`, { method: 'GET' })).ok; } catch { /* sin conexión */ }
      }
    }
    return availability;
  }

  async function publicKey() {
    if (!apiBase) throw new Error(unavailableMessage());
    let res;
    try { res = await fetchImpl(`${apiBase}/api/push/public-key`); } catch { throw new Error(NO_BACKEND); }
    if (res.status === 404) throw new Error('Los mensajitos diarios necesitan un backend de notificaciones. En esta URL no está configurado todavía.');
    if (!res.ok) throw new Error('No se pudo preparar la activación de los mensajitos diarios.');
    return (await res.json()).publicKey;
  }

  async function requireToken() {
    let token = null;
    try { token = await sessionToken(); } catch { /* sin sesión utilizable */ }
    if (!token) throw problem(SIGN_IN_FIRST, { code: 'sin_sesion', status: 401 });
    return token;
  }

  async function post(path, body) {
    if (!apiBase) throw new Error(unavailableMessage());
    const token = await requireToken();
    let res;
    try {
      res = await fetchImpl(`${apiBase}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    } catch {
      throw new Error('No pude guardar esto porque el backend de notificaciones no está conectado en esta versión publicada.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw problem(data.error || 'No se pudo completar la configuración de los mensajitos.', { status: res.status, code: data.code });
    return data;
  }

  async function register() {
    if (!('serviceWorker' in win.navigator)) return null;
    registration ||= await win.navigator.serviceWorker.register('sw.js', { scope: './' });
    return registration;
  }

  async function currentSubscription() {
    const reg = await register();
    return reg?.pushManager ? reg.pushManager.getSubscription() : null;
  }

  const settingsBody = (endpoint, enabled) => ({ endpoint, enabled, preferredHour: DAILY_HOUR, preferredMinute: DAILY_MINUTE });

  /** ¿La suscripción del navegador se creó con la clave que hoy publica el servidor? Si el navegador no lo dice, no se toca. */
  function madeWith(subscription, key) {
    const had = subscription.options?.applicationServerKey;
    if (!had) return true;
    const bytes = new Uint8Array(had);
    return bytes.length === key.length && bytes.every((b, i) => b === key[i]);
  }

  const serverKey = async () => base64UrlToBytes(await publicKey(), (v) => win.atob(v));

  /**
   * Este dispositivo: { hasSubscription, registered (a tu cuenta), stale (el servidor cambió de clave: hay que volver a guardar), enabled }.
   */
  async function readSettings() {
    const subscription = await currentSubscription();
    if (!subscription) return { hasSubscription: false, registered: false, stale: false, enabled: false };
    const data = await post('/api/push/settings/read', { endpoint: subscription.endpoint });
    let stale = false;
    try { stale = !madeWith(subscription, await serverKey()); } catch { /* sin la clave no se puede saber: no se inventa */ }
    const registered = !!data.settings;
    return { hasSubscription: true, registered, stale, enabled: registered && !stale && data.settings.is_active !== false };
  }

  /** Pide permiso, suscribe este dispositivo y, si ya pasó la hora de hoy, pide el mensajito de una vez. → { immediate } */
  async function enable() {
    if (!('Notification' in win) || !('PushManager' in win)) throw new Error('Tu navegador no soporta notificaciones push.');
    const reg = await register();
    if (!reg) throw new Error('No se pudo registrar el service worker.');
    if ((await win.Notification.requestPermission()) !== 'granted') throw new Error('No se concedió el permiso para notificaciones.');
    if (!apiBase) throw new Error(unavailableMessage());
    await requireToken();   // sin sesión no se crea ninguna suscripción en el navegador
    const key = await serverKey();
    const subscribeAnew = () => reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const save = (sub) => post('/api/push/subscribe', { subscription: sub.toJSON(), enabled: true, preferredHour: DAILY_HOUR, preferredMinute: DAILY_MINUTE });
    let subscription = await reg.pushManager.getSubscription();
    if (subscription && !madeWith(subscription, key)) {
      // Se cambió la clave del servidor: la suscripción anterior ya no puede recibir nada y el navegador no deja reutilizarla.
      const old = subscription.endpoint;
      await subscription.unsubscribe();
      subscription = null;
      try { await post('/api/push/unsubscribe', { endpoint: old }); } catch { /* si falla, la antigua queda sin poder entregar */ }
    }
    subscription ||= await subscribeAnew();
    try { await save(subscription); } catch (error) {
      if (error.code !== 'otro_usuario') throw error;
      // Este teléfono estaba registrado con la otra cuenta: se pide una dirección nueva, solo para la sesión actual (la anterior caduca sola).
      await subscription.unsubscribe();
      subscription = await subscribeAnew();
      await save(subscription);
    }
    await post('/api/push/settings', settingsBody(subscription.endpoint, true));
    let immediate = false;
    try {
      const data = await post('/api/push/send-now', { endpoint: subscription.endpoint });
      immediate = (data.result?.sent || []).some((item) => item.status === 'sent');
    } catch { /* el envío inmediato es un extra: si falla, llegará mañana */ }
    return { immediate };
  }

  /** Pausa los avisos de este dispositivo. */
  async function disable() {
    const subscription = await currentSubscription();
    if (!subscription) throw new Error('Primero debes activar las notificaciones.');
    try { await post('/api/push/settings', settingsBody(subscription.endpoint, false)); } catch (error) {
      if (error.code !== 'no_registrado') throw error;   // nada registrado con tu cuenta: ya está como querías
    }
  }

  /** Asigna a la cuenta de la sesión la suscripción de este dispositivo si aún no tiene dueño (el servidor decide). → { claimed, registered } */
  async function claimEndpoint(endpoint) {
    const data = await post('/api/push/claim', { endpoint });
    return { claimed: !!data.claimed, registered: !!data.registered };
  }

  return { apiBase, isLocal, offHere: !env.push, isAvailable, unavailableMessage, readSettings, enable, disable, claimEndpoint, permission: () => win.Notification?.permission };
}

/**
 * Dispositivos que ya recibían los mensajitos antes de que cada suscripción tuviera dueño (sql/avisos-propietario.sql): al abrir ZAMGE con
 * sesión, este dispositivo se asigna a la cuenta de quien lo usa, sin preguntar ni cambiar nada más. Una sola vez por suscripción; sin
 * permiso de avisos, sin sesión guardada o sin suscripción no se pide nada (ni se registra ningún service worker).
 */
export async function claimThisDevice(deps = {}) {
  const win = deps.win || window;
  if (win.Notification?.permission !== 'granted' || !win.navigator?.serviceWorker?.getRegistration) return null;
  try { if (!win.localStorage.getItem(SUPABASE.storageKey)) return null; } catch { return null; }
  const registration = await win.navigator.serviceWorker.getRegistration('./');
  const subscription = await registration?.pushManager?.getSubscription();
  if (!subscription?.endpoint) return null;
  try { if (win.localStorage.getItem(CLAIMED_KEY) === subscription.endpoint) return null; } catch { /* sin almacenamiento: se pregunta */ }
  const result = await createPushClient(deps).claimEndpoint(subscription.endpoint);
  try { win.localStorage.setItem(CLAIMED_KEY, subscription.endpoint); } catch { /* se volverá a preguntar */ }
  return result;
}
