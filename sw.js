self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function resolveScopedUrl(path = '') {
  return new URL(path, self.registration.scope).href;
}

self.addEventListener('push', (event) => {
  if (!event.data) return;

  let payload = {};
  try {
    payload = event.data.json();
  } catch (_error) {
    payload = { title: 'Tienes un mensaje nuevo 💌', body: event.data.text() };
  }

  const title = payload.title || 'Mensajito diario';
  const preferTextOnly = Boolean(payload.data?.preferTextOnly);
  const options = {
    body: payload.body || 'Abre la página para verlo.',
    icon: payload.icon || resolveScopedUrl('img/brand/icon-192.png'),
    badge: payload.badge || resolveScopedUrl('img/brand/badge-96.png'),
    image: preferTextOnly ? undefined : (payload.image || undefined),
    tag: payload.tag || 'zamge-daily-message',
    renotify: true,
    lang: 'es-CO',
    dir: 'auto',
    timestamp: Date.now(),
    data: payload.data || {}
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url
    ? resolveScopedUrl(event.notification.data.url)
    : self.registration.scope;

  event.waitUntil((async () => {
    const windowClients = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windowClients) {
      if ('focus' in client) {
        client.navigate(targetUrl);
        return client.focus();
      }
    }
    if (clients.openWindow) {
      return clients.openWindow(targetUrl);
    }
    return null;
  })());
});

/* ── Fotos privadas ─────────────────────────────────────────────────────────────────────────────────────────────────────────
 * El cajón «recuerdos» de Supabase es PRIVADO. La aplicación sigue pidiendo cada foto y cada miniatura con su dirección de siempre
 * (…/object/public/recuerdos/… o …/render/image/public/recuerdos/…); aquí se firma con la sesión de quien mira —se le pide a la propia
 * página, app/services/photo-access.js— y se entrega. Sin sesión no hay firma y Supabase no da nada. Lo ya visto se guarda en este
 * dispositivo (se borra al cerrar sesión). En un equipo de desarrollo no se toca nada: allí las fotos son simuladas.
 */
const SUPABASE_ORIGIN = 'https://zimiyyxsomgovctbnhdy.supabase.co';
const SUPABASE_KEY = 'sb_publishable_nzy_iz8qh-aGq_9u5-QQgQ_lLoh0QwI';
const PHOTO_PATH = /^\/storage\/v1\/(object|render\/image)\/public\/recuerdos\/(.+)$/;
const PHOTO_CACHE = 'zamge-fotos-v1';
const PHOTO_CACHE_MAX = 500;
const SIGN_SECONDS = 6 * 60 * 60;
const DEV_HOST = /^(localhost|127(\.\d{1,3}){3}|\[?::1\]?)$/i;
const signedPhotos = new Map();   // dirección pedida → { url, until }
let tokenCache = null;            // { value, until }
let tokenAsk = null;
const downloads = new Map();      // dirección pedida → descarga en curso (una sola por foto aunque la pidan a la vez la rejilla, el visor y Lugares)
// cache.keys() recorre todo el cajón: se recorta cada 25 fotos nuevas y en la primera de cada arranque (el navegador reinicia este
// trabajador a menudo y el contador se pierde; sin ese primer recorte el cajón podría crecer sin límite).
const TRIM_EVERY = 25;
let putsSinceTrim = TRIM_EVERY - 1;

function jwtExpiry(token) {
  try { return (JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp || 0) * 1000; } catch { return 0; }
}

function askClient(client) {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(null), 5000);
    channel.port1.onmessage = (event) => { clearTimeout(timer); resolve(event.data?.token || null); };
    try { client.postMessage({ type: 'zg-photo-token' }, [channel.port2]); } catch { clearTimeout(timer); resolve(null); }
  });
}

/** La sesión de quien mira (la página la da; aquí no se guarda nada en disco). */
function sessionToken(clientId) {
  if (tokenCache && tokenCache.until > Date.now()) return Promise.resolve(tokenCache.value);
  tokenAsk ||= (async () => {
    const first = clientId ? await self.clients.get(clientId) : null;
    const windows = await self.clients.matchAll({ type: 'window' });
    for (const client of [first, ...windows].filter(Boolean)) {
      const token = await askClient(client);
      if (token) { tokenCache = { value: token, until: jwtExpiry(token) - 60000 }; return token; }
    }
    return null;
  })().finally(() => { tokenAsk = null; });
  return tokenAsk;
}

function transformOf(params) {
  const t = {};
  for (const k of ['width', 'height', 'quality']) { const n = Number(params.get(k)); if (Number.isFinite(n) && n > 0) t[k] = Math.round(n); }
  const resize = params.get('resize');
  if (['cover', 'contain', 'fill'].includes(resize)) t.resize = resize;
  return Object.keys(t).length ? t : null;
}

async function signPhoto(key, clientId, path, transform) {
  const known = signedPhotos.get(key);
  if (known && known.until > Date.now()) return known.url;
  const token = await sessionToken(clientId);
  if (!token) return null;
  const res = await fetch(`${SUPABASE_ORIGIN}/storage/v1/object/sign/recuerdos/${path}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(transform ? { expiresIn: SIGN_SECONDS, transform } : { expiresIn: SIGN_SECONDS }),
  });
  if (!res.ok) { if (res.status === 400 || res.status === 401 || res.status === 403) tokenCache = null; return null; }
  const data = await res.json().catch(() => null);
  if (!data?.signedURL) return null;
  const url = encodeURI(`${SUPABASE_ORIGIN}/storage/v1${data.signedURL}`);
  signedPhotos.set(key, { url, until: Date.now() + (SIGN_SECONDS - 600) * 1000 });
  return url;
}

async function remember(key, response) {
  try {
    const cache = await caches.open(PHOTO_CACHE);
    await cache.put(key, response);
    putsSinceTrim += 1;
    if (putsSinceTrim < TRIM_EVERY) return;
    putsSinceTrim = 0;
    const keys = await cache.keys();
    for (const old of keys.slice(0, Math.max(0, keys.length - PHOTO_CACHE_MAX))) await cache.delete(old);
  } catch { /* sin espacio: se vuelve a pedir la próxima vez */ }
}

async function privatePhoto(event, url, match) {
  const { request } = event;
  const key = url.href;
  if (request.method === 'GET') {
    const hit = await caches.match(key, { cacheName: PHOTO_CACHE }).catch(() => null);
    if (hit) return hit;
  }
  const transform = match[1] === 'render/image' ? transformOf(url.searchParams) : null;
  const download = async () => {
    const signed = await signPhoto(key, event.clientId, match[2], transform).catch(() => null);
    if (!signed) return fetch(request);   // sin sesión: responde Supabase (con el cajón cerrado, sin la foto)
    const response = await fetch(signed, { method: request.method, credentials: 'omit' });
    if (response.ok && request.method === 'GET') event.waitUntil(remember(key, response.clone()));
    return response;
  };
  if (request.method !== 'GET') return download();
  // La misma foto pedida a la vez: una sola firma y una sola descarga; cada quien recibe su copia.
  let job = downloads.get(key);
  if (!job) { job = download().finally(() => downloads.delete(key)); downloads.set(key, job); }
  return (await job).clone();
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (DEV_HOST.test(self.location.hostname) || (request.method !== 'GET' && request.method !== 'HEAD')) return;
  if (!request.url.startsWith(`${SUPABASE_ORIGIN}/storage/v1/`)) return;
  const url = new URL(request.url);
  const match = PHOTO_PATH.exec(url.pathname);
  if (match) event.respondWith(privatePhoto(event, url, match));
});

self.addEventListener('message', (event) => {
  if (event.data?.type !== 'zg-photo-signout') return;
  tokenCache = null;
  signedPhotos.clear();
  event.waitUntil(caches.delete(PHOTO_CACHE));
});
