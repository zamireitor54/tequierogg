// Utilidades de rotación de Inicio (portada, dedicatorias y recuerdos): un solo motor, sin duplicados.
// · Azar sin repetición (Fisher–Yates + bolsa).  · Coordinación de turnos: como máximo una transición fotográfica activa.
// Van juntas en un solo archivo para no sumar peticiones al arranque de Inicio.

/* ── Azar sin repetición ───────────────────────────────────────────────────────────────── */
/** Fisher–Yates: devuelve una copia barajada (no modifica la lista original). `rand` debe devolver un número en [0, 1). */
export function shuffle(list, rand = Math.random) {
  const a = Array.from(list);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Bolsa aleatoria: recorre TODOS los elementos antes de repetir ninguno y baraja de nuevo al terminar cada ciclo.
 * Nunca entrega el mismo elemento dos veces seguidas, tampoco en el cambio de ciclo.
 *
 *   const bag = createBag([0, 1, 2, 3]);
 *   bag.peek();            // el próximo, sin consumirlo (estable hasta next/remove)
 *   bag.next();            // consume y devuelve el próximo
 *   bag.next({ skip });    // el primero que no cumpla skip(item) (p. ej. los que ya están a la vista)
 *   bag.consume(item);     // marca como ya mostrado (el arranque con una foto concreta)
 *   bag.remove(item);      // lo descarta para siempre (p. ej. una foto que no carga)
 */
export function createBag(items, { rand = Math.random } = {}) {
  const all = new Set(items);
  let pool = [];
  let last;
  let hasLast = false;

  const refill = () => {
    pool = shuffle([...all], rand);
    if (hasLast && pool.length > 1 && pool[0] === last) {
      const j = 1 + Math.floor(rand() * (pool.length - 1));
      [pool[0], pool[j]] = [pool[j], pool[0]];
    }
  };
  const find = (skip) => {
    if (!all.size) return -1;
    if (!pool.length) refill();
    let i = pool.findIndex((x) => !skip?.(x));
    if (i < 0) { refill(); i = pool.findIndex((x) => !skip?.(x)); }
    return i;
  };
  refill();

  return {
    get size() { return all.size; },
    peek({ skip } = {}) { const i = find(skip); return i < 0 ? undefined : pool[i]; },
    next({ skip } = {}) {
      const i = find(skip);
      if (i < 0) return undefined;
      const [item] = pool.splice(i, 1);
      last = item; hasLast = true;
      return item;
    },
    consume(item) {
      const i = pool.indexOf(item);
      if (i >= 0) pool.splice(i, 1);
      last = item; hasLast = true;
    },
    remove(item) {
      all.delete(item);
      const i = pool.indexOf(item);
      if (i >= 0) pool.splice(i, 1);
      if (hasLast && last === item) hasLast = false;
    },
  };
}

/* ── Coordinador de transiciones ───────────────────────────────────────────────────────── */
// Coordinador ligero de transiciones fotográficas de Inicio.
//
// Cada rotación fotográfica de Inicio (hoy solo la portada) pide el turno (`acquire`) antes de empezar una transición automática,
// de modo que nunca coincidan dos. Solo hay una activa y entre dos transiciones consecutivas se deja un respiro
// (`minGapMs`), para que la página no esté moviéndose todo el tiempo. Los cambios manuales no esperan turno.
// También guarda la pausa que la persona elige (afecta a todas las rotaciones de Inicio).
//
// Sin temporizadores permanentes: solo hay uno mientras alguien espera el respiro y un guardián (se cancela al liberar).
//
// «Quietud»: una transición automática nunca debe interrumpir a la persona. `quiet` es falso mientras se desplaza (o acaba de hacerlo), mantiene
// un dedo o el botón del ratón pulsado, escribe en un campo editable o hay una ventana abierta (lector, cuadernos, hoja, diálogo). Las rotaciones
// consultan `quiet` justo antes de empezar y, si no lo es, aplazan el cambio (no se pierde ni se consume nada). Sus escuchas (pasivas) solo existen
// mientras alguna rotación está atenta (`watchQuiet`).
const QUIET_MS = 900;
const EDITABLE = /^(INPUT|TEXTAREA|SELECT)$/;

export function createMotionCoordinator({ minGapMs: gap = 2200, maxHoldMs: hold = 6000 } = {}) {
  let minGapMs = gap;
  let maxHoldMs = hold;
  const queue = [];                 // { owner, resolve }
  let busy = null;                  // propietario con el turno
  let lastEnd = 0;
  let gapTimer = 0;
  let guard = 0;
  let paused = false;
  const listeners = new Set();

  // Quietud (ver arriba)
  let lastActivity = 0;
  let pointerDown = false;
  let watchers = 0;
  let detach = null;
  const markActivity = () => { lastActivity = Date.now(); };
  function attach() {
    const on = [
      ['scroll', markActivity, window], ['wheel', markActivity, window], ['touchmove', markActivity, window],
      ['pointerdown', () => { pointerDown = true; markActivity(); }, window],
      ['pointerup', () => { pointerDown = false; markActivity(); }, window],
      ['pointercancel', () => { pointerDown = false; markActivity(); }, window],
      ['keydown', markActivity, window],
    ];
    on.forEach(([type, fn, target]) => target.addEventListener(type, fn, { passive: true, capture: true }));
    detach = () => { on.forEach(([type, fn, target]) => target.removeEventListener(type, fn, { capture: true })); detach = null; pointerDown = false; };
  }
  function isQuiet() {
    if (pointerDown || Date.now() - lastActivity < QUIET_MS) return false;
    const a = document.activeElement;
    if (a && (a.isContentEditable || EDITABLE.test(a.tagName))) return false;
    return !document.querySelector('dialog[open], [aria-modal="true"]');
  }

  function pump() {
    if (busy || !queue.length || gapTimer) return;
    const wait = lastEnd + minGapMs - Date.now();
    if (wait > 0) { gapTimer = setTimeout(() => { gapTimer = 0; pump(); }, wait); return; }
    const waiter = queue.shift();
    busy = waiter.owner;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      clearTimeout(guard); guard = 0;
      if (busy === waiter.owner) busy = null;
      lastEnd = Date.now();
      pump();
    };
    guard = setTimeout(release, maxHoldMs);   // seguro contra una transición que no libere
    waiter.resolve(release);
  }

  return {
    /** Pide el turno. Resuelve con `release()` (llámala al terminar la transición) o con null si se canceló. */
    acquire(owner) {
      return new Promise((resolve) => { queue.push({ owner, resolve }); pump(); });
    },
    /** Retira las peticiones pendientes de un propietario (al pausar, ocultarse o destruirse). */
    cancel(owner) {
      for (let i = queue.length - 1; i >= 0; i--) {
        if (queue[i].owner === owner) { queue[i].resolve(null); queue.splice(i, 1); }
      }
      if (!queue.length && gapTimer) { clearTimeout(gapTimer); gapTimer = 0; }
    },
    get busyOwner() { return busy; },
    /** ¿Se puede cambiar una foto sin interrumpir a la persona? (ver «Quietud» arriba) */
    get quiet() { return isQuiet(); },
    /** Empieza a vigilar la actividad de la persona; devuelve la función que deja de hacerlo (varias rotaciones comparten las escuchas). */
    watchQuiet() {
      if (!watchers++ && typeof window !== 'undefined') attach();
      let done = false;
      return () => { if (done) return; done = true; if (!--watchers) detach?.(); };
    },
    /** Solo para pruebas y ajustes: cambia el respiro entre transiciones. */
    configure(o = {}) { if (o.minGapMs !== undefined) minGapMs = o.minGapMs; if (o.maxHoldMs !== undefined) maxHoldMs = o.maxHoldMs; },
    get paused() { return paused; },
    setPaused(value) {
      const next = !!value;
      if (next === paused) return;
      paused = next;
      listeners.forEach((fn) => fn(paused));
    },
    onPausedChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
