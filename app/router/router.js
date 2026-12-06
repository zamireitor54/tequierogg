// Router por hash (#/ruta) compatible con GitHub Pages, con ciclo de vida de vistas.
//
// Una vista es un objeto  { native?, title?, mount(root, ctx), show(ctx), hide(ctx) }:
//   · mount  → se llama UNA vez, la primera vez que se necesita (aquí se cargan sus recursos bajo demanda)
//   · show   → cada vez que pasa a ser la vista activa
//   · hide   → cada vez que deja de serlo (pausar temporizadores, animaciones, observadores…)
// Layout por propósito: la vista (o su entrada de ROUTES) puede declarar `layout: 'wide' | 'read' | 'form' | 'immersive'` (por defecto 'wide').
// El router lo escribe en data-layout de la raíz de la vista y de <html> en cada activación; layout.css decide el ancho del contenedor.
// La cabecera NO depende de él: siempre usa el contenedor de página. Ver docs/design-system.md «Layout y anchos».
// Una ruta "overlay" (cuadernos, notificaciones, cuenta) no cambia la vista de fondo: abre un modal encima y,
// al cerrarse el modal, el router vuelve atrás en el historial (o a Más si se entró directamente por enlace).
import { announce } from '../utils/dom.js';

const LAYOUTS = new Set(['wide', 'read', 'form', 'immersive']);
const DEFAULT_LAYOUT = 'wide';
/** Variante declarada por la vista (gana) o por su ruta; cualquier otro valor cae en la de por defecto. */
const layoutOf = (route, view) => {
  const declared = view?.layout ?? route.layout;
  return LAYOUTS.has(declared) ? declared : DEFAULT_LAYOUT;
};

export function parseHash(hash = location.hash) {
  const raw = (hash || '').replace(/^#/, '');
  const [pathPart, queryPart = ''] = raw.split('?');
  let path = pathPart.startsWith('/') ? pathPart : `/${pathPart}`;
  if (path.length > 1) path = path.replace(/\/+$/, '');
  return { path: path || '/', params: Object.fromEntries(new URLSearchParams(queryPart)) };
}

// Referencia compartida al router para que servicios y vistas puedan pedirle cosas sin dependencias circulares.
let currentRouter = null;
export function getRouter() {
  if (!currentRouter) throw new Error('El router aún no está inicializado');
  return currentRouter;
}

export function createRouter({ routes, main, onChange, redirects = {} }) {
  const byId = new Map(routes.map((r) => [r.id, r]));
  const byPath = new Map(routes.map((r) => [r.path, r]));
  const entries = new Map();     // id → { route, root, view, mounting, ready }
  const scrollPos = new Map();   // id → scrollY al salir
  let currentId = null;          // vista base visible
  let overlay = null;            // { route, handle }
  let token = 0;                 // la última navegación gana
  let intent = null;             // 'push' si la navegación la inició un enlace/código de la app
  let depth = 0;                 // navegaciones internas realizadas (¿es seguro history.back()?)
  let started = false;
  let deepLink = null;           // { calendarDay, openCalendar } pendiente de consumir

  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

  const ctxFor = (route, params = {}) => ({ router: api, route, params });

  function ensureEntry(id) {
    let e = entries.get(id);
    if (e) return e;
    const route = byId.get(id);
    if (!route) throw new Error(`Ruta desconocida: ${id}`);
    let root = route.root ? document.querySelector(route.root) : null;
    if (!root) {
      root = document.createElement('section');
      root.className = 'zg-view';
      root.dataset.view = id;
      root.hidden = true;
      main.append(root);
    }
    root.dataset.layout = layoutOf(route);
    e = { route, root, view: null, mounting: null };
    entries.set(id, e);
    return e;
  }

  function mountEntry(e, params) {
    if (e.mounting) return e.mounting;
    const { route, root } = e;
    e.mounting = (async () => {
      if (!root.firstElementChild) {
        const p = document.createElement('p');
        p.className = 'zg-empty zg-loading';
        p.textContent = 'Cargando…';
        root.append(p);
      }
      const view = await route.load();
      e.view = view;
      root.dataset.layout = layoutOf(route, view);
      if (currentId === route.id) document.documentElement.dataset.layout = root.dataset.layout;
      if (view.native) root.classList.add('zg-native');
      await view.mount?.(root, ctxFor(route, params));      // `params` de la navegación que provoca el montaje (una vista puede evitar pintar lo que va a quedar tapado)
      root.querySelector(':scope > .zg-loading')?.remove();
      root.removeAttribute('aria-busy');
    })();
    e.mounting.catch((err) => {
      console.error(`No se pudo montar la vista ${route.id}:`, err);
      e.mounting = null;
      e.view = null;
      root.replaceChildren(errorBlock(() => { mountEntry(e).then(() => { if (currentId === route.id) e.view?.show?.(ctxFor(route)); }); }));
    });
    return e.mounting;
  }

  function errorBlock(retry) {
    const box = document.createElement('div');
    box.className = 'zg-empty';
    const p = document.createElement('p');
    p.textContent = 'No pudimos cargar esta parte. Revisa tu conexión e inténtalo de nuevo.';
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'zg-btn zg-btn--primary';
    b.textContent = 'Reintentar';
    b.addEventListener('click', () => { box.remove(); retry(); });
    box.append(p, b);
    return box;
  }

  async function activateView(id, { params, direction, first }) {
    const my = token;
    const e = ensureEntry(id);
    const prevId = currentId;

    if (prevId && prevId !== id) {
      scrollPos.set(prevId, window.scrollY);
      const prev = entries.get(prevId);
      prev?.view?.hide?.(ctxFor(prev.route));
      if (prev) prev.root.hidden = true;
    }

    // Primera vista de la sesión: las raíces que ya vienen en el HTML (Inicio) no pueden quedar visibles
    // debajo de otra ruta cuando se entra por un enlace directo, una recarga o una notificación.
    if (first) {
      for (const r of routes) {
        if (r.root && r.id !== id) { const staticRoot = document.querySelector(r.root); if (staticRoot) staticRoot.hidden = true; }
      }
    }

    e.root.hidden = false;
    currentId = id;
    e.root.dataset.layout = layoutOf(e.route, e.view);   // restablece la variante declarada (una vista pudo cambiarla con setLayout)
    document.documentElement.dataset.layout = e.root.dataset.layout;
    if (!first && prevId !== id) {
      e.root.classList.remove('is-entering');
      void e.root.offsetWidth; // reinicia la animación de entrada
      e.root.classList.add('is-entering');
      e.root.addEventListener('animationend', () => e.root.classList.remove('is-entering'), { once: true });
    }

    await mountEntry(e, params).catch(() => {});
    if (my !== token) return; // otra navegación se adelantó

    // El scroll se resuelve antes de show(): una vista puede desplazarse a propósito (enlace de una notificación)
    // y ese desplazamiento no debe deshacerse después.
    if (direction === 'pop' && scrollPos.has(id)) window.scrollTo(0, scrollPos.get(id));
    else if (prevId !== id || direction === 'push') window.scrollTo(0, 0);

    if (e.view) {
      e.view.show?.(ctxFor(e.route, params));
      window.dispatchEvent(new CustomEvent('zg:view-shown', { detail: { id } }));
    }

    document.title = id === 'home' ? 'ZAMGE' : `${e.route.title} · ZAMGE`;
    document.documentElement.dataset.view = id;
    onChange?.({ route: e.route, base: e.route });
    if (!first && prevId !== id) {
      announce(e.route.title);
      // Foco al contenedor principal: los lectores de pantalla empiezan arriba de la vista nueva.
      main.focus({ preventScroll: true });
    }
  }

  function closeOverlayUI() {
    if (!overlay) return;
    const { route, handle } = overlay;
    overlay.cancelled = true;
    overlay = null;
    try { handle?.close?.(); } catch (err) { console.error(err); }
    window.dispatchEvent(new CustomEvent('zg:overlay-closed', { detail: { id: route.id } }));
  }

  async function openOverlay(route, params) {
    if (overlay && overlay.route.id !== route.id) closeOverlayUI();
    const my = token;
    const baseId = currentId || route.base || 'mas';
    if (!currentId) await activateView(baseId, { params: {}, direction: 'init', first: true });
    if (my !== token) return;
    const base = entries.get(currentId).route;
    onChange?.({ route, base });
    document.title = `${route.title} · ZAMGE`;
    let handle;
    const state = { route, handle: null, cancelled: false };
    overlay = state;
    try {
      handle = await route.overlay.open({
        ...ctxFor(route, params),
        // Los módulos llaman a esto cuando el usuario cierra el modal por su cuenta.
        requestClose: () => { if (overlay === state) { overlay = null; leaveOverlayRoute(base); } },
      });
    } catch (err) {
      console.error(`No se pudo abrir ${route.id}:`, err);
      if (overlay === state) { overlay = null; leaveOverlayRoute(base); }
      announce('No se pudo abrir. Inténtalo de nuevo.');
      return;
    }
    state.handle = handle;
    if (state.cancelled) {
      // Se navegó a otra parte mientras el modal cargaba: ciérralo para que no quede abierto sobre otra ruta.
      try { handle?.close?.(); } catch (err) { console.error(err); }
      return;
    }
    if (my !== token && overlay === state) closeOverlayUI();
  }

  /** El modal ya se cerró: salimos de la ruta overlay sin dejar una entrada de historial inútil. */
  function leaveOverlayRoute(baseRoute) {
    window.dispatchEvent(new CustomEvent('zg:overlay-closed'));
    if (depth > 0) { intent = 'pop'; history.back(); }
    else { intent = null; location.replace(`#${baseRoute.path === '/' ? '/' : baseRoute.path}`); }
  }

  async function handleLocation(direction) {
    const { path, params } = parseHash();
    let route = byPath.get(path);
    if (!route && Object.hasOwn(redirects, path)) {
      // Ruta retirada: se limpia la URL y se muestra el destino SIN montar nada de la vista antigua.
      const to = redirects[path];
      history.replaceState(history.state, '', `#${to}`);
      route = byPath.get(to);
    }
    if (!route) {
      route = byPath.get('/');
      history.replaceState(history.state, '', '#/');
    }
    token += 1;
    if (route.overlay) {
      await openOverlay(route, params);
    } else {
      if (overlay) closeOverlayUI();
      await activateView(route.id, { params, direction, first: direction === 'init' });
    }
  }

  function onHashChange() {
    const direction = intent === 'push' ? 'push' : 'pop';
    if (direction === 'push') depth += 1;
    else depth = Math.max(0, depth - 1);
    intent = null;
    handleLocation(direction);
  }

  function onClick(e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target instanceof Element ? e.target.closest('a[href^="#/"]') : null;
    if (!a) return;
    if (a.hash === location.hash) { window.scrollTo(0, 0); return; } // tocar la pestaña actual = ir arriba
    intent = 'push';
  }

  const api = {
    /** Navega a una ruta (por path, p. ej. '/lugares'). */
    navigate(path) {
      intent = 'push';
      location.hash = `#${path}`;
    },
    /** Cambia la variante de layout de la vista visible mientras está abierta (p. ej. lector inmersivo). Se restablece al volver a mostrarla. */
    setLayout(layout) {
      const entry = entries.get(currentId);
      if (!entry || !LAYOUTS.has(layout)) return;
      entry.root.dataset.layout = layout;
      document.documentElement.dataset.layout = layout;
    },
    /** Monta una vista sin mostrarla (la usan servicios que necesitan su DOM, p. ej. los datos de fotos). */
    ensureMounted(id) {
      return mountEntry(ensureEntry(id));
    },
    getView: (id) => entries.get(id)?.view || null,
    get current() { return currentId; },
    setDeepLink(value) { deepLink = value; },
    consumeDeepLink() { const d = deepLink; deepLink = null; return d; },
    start() {
      if (started) return;
      started = true;
      window.addEventListener('hashchange', onHashChange);
      document.addEventListener('click', onClick);
      return handleLocation('init');
    },
  };
  currentRouter = api;
  return api;
}
