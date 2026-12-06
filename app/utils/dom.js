// Utilidades de DOM sin dependencias.

export const qs = (sel, root = document) => root.querySelector(sel);
export const qsa = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Escapa texto para insertarlo en HTML. Preferir siempre textContent; esto es el último recurso. */
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
}

/** Crea un elemento. Los hijos de tipo string se insertan como texto (nunca como HTML). */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (value === true) el.setAttribute(key, '');
    else el.setAttribute(key, String(value));
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

export function prefersReducedMotion() {
  return (
    document.documentElement.dataset.motion === 'reduce' ||
    (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)
  );
}

/** Anuncia un texto a lectores de pantalla (región aria-live de index.html). */
export function announce(text) {
  const live = document.getElementById('zg-live');
  if (!live) return;
  live.textContent = '';
  // Un cambio de texto en el siguiente frame asegura que se anuncie aunque sea el mismo mensaje.
  requestAnimationFrame(() => { live.textContent = text; });
}

/** Ejecuta fn cuando el navegador está ocioso (con tope de espera). */
export function onIdle(fn, timeout = 2000) {
  if ('requestIdleCallback' in window) return requestIdleCallback(fn, { timeout });
  return setTimeout(fn, 200);
}

/** Llama a cb una sola vez cuando el elemento está cerca de la pantalla. Devuelve una función para cancelar. */
export function whenNearViewport(el, cb, margin = '300px') {
  if (!el) return () => {};
  if (!('IntersectionObserver' in window)) { cb(); return () => {}; }
  const io = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) { io.disconnect(); cb(); }
  }, { rootMargin: margin });
  io.observe(el);
  return () => io.disconnect();
}
