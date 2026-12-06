// Cargador perezoso: scripts, hojas de estilo y fragmentos HTML. Todo se memoiza por URL,
// de modo que cada recurso se pide como máximo una vez aunque varias vistas lo necesiten.

const scripts = new Map();
const styles = new Map();
const fragments = new Map();

/** Carga un <script> clásico (para los módulos antiguos y librerías UMD). Resuelve al terminar de ejecutarse. */
export function loadScript(src, { integrity, crossOrigin } = {}) {
  if (scripts.has(src)) return scripts.get(src);
  const promise = new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = src;
    el.async = false; // conserva el orden de ejecución entre scripts encadenados
    if (integrity) el.integrity = integrity;
    if (crossOrigin || integrity) el.crossOrigin = crossOrigin || 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => {
      el.remove();
      scripts.delete(src); // permite reintentar
      reject(new Error(`No se pudo cargar ${src}`));
    };
    document.head.append(el);
  });
  scripts.set(src, promise);
  return promise;
}

/** Carga una hoja de estilos. Resuelve cuando está aplicada. */
export function loadStyle(href, { integrity, crossOrigin } = {}) {
  if (styles.has(href)) return styles.get(href);
  const promise = new Promise((resolve, reject) => {
    const el = document.createElement('link');
    el.rel = 'stylesheet';
    el.href = href;
    if (integrity) el.integrity = integrity;
    if (crossOrigin || integrity) el.crossOrigin = crossOrigin || 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => {
      el.remove();
      styles.delete(href);
      reject(new Error(`No se pudo cargar ${href}`));
    };
    document.head.append(el);
  });
  styles.set(href, promise);
  return promise;
}

/** Descarga un fragmento HTML del propio sitio (contenido de confianza del repositorio). */
export function loadFragment(url) {
  if (fragments.has(url)) return fragments.get(url);
  const promise = fetch(url, { credentials: 'same-origin' }).then((res) => {
    if (!res.ok) throw new Error(`No se pudo cargar ${url} (${res.status})`);
    return res.text();
  });
  promise.catch(() => fragments.delete(url));
  fragments.set(url, promise);
  return promise;
}

/** Devuelve una función que ejecuta fn una sola vez y reutiliza su promesa (reintenta si falla). */
export function once(fn) {
  let promise = null;
  return (...args) => {
    if (!promise) {
      promise = Promise.resolve().then(() => fn(...args));
      promise.catch(() => { promise = null; });
    }
    return promise;
  };
}
