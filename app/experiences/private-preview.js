// Vista previa PRIVADA de la carta con voz en este equipo (npm run dev:carta): la carta real la sirve tools/private-preview.mjs desde una carpeta
// de fuera del proyecto. Solo se activa en localhost con ?previa=carta (la pestaña lo recuerda aunque la dirección pierda el parámetro; con otro
// valor, p. ej. ?previa=no, se olvida); en el sitio publicado esos archivos no existen y no se pide nada.
// El avance se guarda SOLO en este navegador, con un usuario de mentira: nunca cuenta como visto por quien la recibe. Sin DOM.
export const PREVIEW_PARAM = 'previa';
export const PREVIEW_SESSION_KEY = 'zamge.preview.carta';   // main.js usa la misma clave
export const PREVIEW_BASE = '__privado/carta/';
export const PREVIEW_USER = 'vista-previa';
export const PREVIEW_EXPERIENCE = Object.freeze({
  id: 'carta-previa', kind: 'welcome', title: 'Mi carta', summary: 'Vista previa privada: solo en este equipo', status: 'active', preview: true,
  privateContent: Object.freeze({ manifest: 'guion.json' }),
});

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;

const tabStore = () => { try { return globalThis.sessionStorage || null; } catch { return null; } };

export function isLocalPreview(loc = globalThis.location, store = tabStore()) {
  if (!loc || !LOCAL.test(loc.hostname)) return false;
  const asked = new URLSearchParams(loc.search).get(PREVIEW_PARAM);
  try {
    if (asked === 'carta') store?.setItem(PREVIEW_SESSION_KEY, '1');
    else if (asked !== null) store?.removeItem(PREVIEW_SESSION_KEY);
    else return store?.getItem(PREVIEW_SESSION_KEY) === '1';
  } catch { /* sin almacenamiento: manda la dirección */ }
  return asked === 'carta';
}

/** `?previa=carta&desde=cero`: empezar como la primera vez. Se consume (sale de la dirección) para que recargar después no borre el avance. */
export function takeFreshStart(loc = globalThis.location, history = globalThis.history) {
  if (!loc || !LOCAL.test(loc.hostname)) return false;
  const params = new URLSearchParams(loc.search);
  if (params.get(PREVIEW_PARAM) !== 'carta' || params.get('desde') !== 'cero') return false;
  params.delete('desde');
  history?.replaceState(history.state, '', `${loc.pathname}?${params}${loc.hash || ''}`);
  return true;
}

/** El mismo contrato que el cajón privado de Supabase (download y createSignedUrls), sobre los archivos locales de la vista previa. */
export function localPrivateClient({ baseUrl = globalThis.document?.baseURI, fetchImpl = (...a) => fetch(...a) } = {}) {
  const urlOf = (p) => new URL(PREVIEW_BASE + p.split('/').map(encodeURIComponent).join('/'), baseUrl).href;
  return {
    storage: {
      from: () => ({
        async download(path) {
          const res = await fetchImpl(urlOf(path), { cache: 'no-store' });
          return res.ok ? { data: await res.blob(), error: null } : { data: null, error: { status: res.status } };
        },
        async createSignedUrls(paths) {
          return { data: paths.map((p) => ({ signedUrl: urlOf(p), error: null })), error: null };
        },
      }),
    },
  };
}
