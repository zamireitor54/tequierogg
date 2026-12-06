// Fotos privadas: el cajón «recuerdos» está cerrado y el service worker (sw.js) firma cada foto con la sesión de quien mira.
// Aquí, en la página: registrarlo, darle la sesión cuando la pide y esperar a que controle la página antes de entregar la primera fila de
// fotos (así ninguna foto se pide antes de poder firmarla). Al cerrar sesión, le pide borrar las fotos guardadas en este dispositivo.
// Solo en el sitio publicado: en un equipo de desarrollo y en las pruebas las fotos son simuladas y no se registra nada.
import { SUPABASE } from '../config.js';
import { ENV } from '../env.js';

const CONTROL_WAIT_MS = 5000;
let ready = null;

/** El token guardado por supabase-js, si sigue vigente (no carga el SDK). */
function storedToken() {
  try {
    const s = JSON.parse(localStorage.getItem(SUPABASE.storageKey) || 'null');
    const expiresAt = Number(s?.expires_at || 0) * 1000;
    return s?.access_token && expiresAt > Date.now() + 60000 ? s.access_token : null;
  } catch { return null; }
}

/** Si el guardado caducó, el SDK lo renueva (solo entonces se carga). Sin sesión: null. */
async function currentToken() {
  const stored = storedToken();
  if (stored) return stored;
  try {
    const raw = localStorage.getItem(SUPABASE.storageKey);
    if (!raw) return null;
  } catch { return null; }
  try {
    const { photoService } = await import('../gallery/photo-service.js');
    const client = await photoService.getClient();
    const { data } = await client.auth.getSession();
    return data?.session?.access_token || null;
  } catch { return null; }
}

const within = (promise, ms) => Promise.race([promise, new Promise((resolve) => { setTimeout(resolve, ms); })]);

/** Resuelve true cuando el service worker ya puede firmar las fotos de esta página (false si no se puede: sin soporte o fuera del sitio). */
export function photoAccessReady() {
  if (ready) return ready;
  const sw = globalThis.navigator?.serviceWorker;
  if (ENV.name !== 'produccion' || !sw) {
    ready = Promise.resolve(false);
    return ready;
  }
  sw.addEventListener('message', (event) => {
    const port = event.ports?.[0];
    if (event.data?.type !== 'zg-photo-token' || !port) return;
    currentToken().then((token) => port.postMessage({ token }), () => port.postMessage({ token: null }));
  });
  sw.startMessages?.();
  globalThis.addEventListener?.('zg:session', (event) => {
    if (event.detail?.signedIn === false) sw.controller?.postMessage({ type: 'zg-photo-signout' });
  });
  ready = (async () => {
    try {
      await sw.register('sw.js', { scope: './' });
      if (sw.controller) return true;
      await within(new Promise((resolve) => { sw.addEventListener('controllerchange', resolve, { once: true }); }), CONTROL_WAIT_MS);
      return !!sw.controller;
    } catch { return false; }
  })();
  return ready;
}
