// «Palabras para mi niña»: la foto impresa (Polaroid) que acompaña al mensaje del día. Sustituye al sobre ilustrado.
//
// Qué foto se muestra (en este orden, y nunca se afirma lo que no es cierto):
//   1. Si la fecha elegida en el calendario tiene una foto REAL de ese día (galería: `photos.date`), se muestra esa y su pie dice la fecha.
//   2. Si no, un recuerdo nuestro de la colección curada (POLAROID_PHOTOS). El pie es una frase corta a mano y NO menciona ninguna fecha.
//      Estos recuerdos se alternan despacio (no es la foto del día: no pretende serlo).
//   Nunca es la misma foto que la portada de Inicio en ese momento (ni la que va a mostrar enseguida): `avoid()` entrega esos ids.
//
// Infraestructura compartida con la portada (una sola, con temporizadores controlados):
//   · la bolsa aleatoria y el coordinador de turnos de app/utils/rotation.js (el MISMO coordinador que la portada: nunca coinciden dos
//     transiciones fotográficas, comparten la pausa de la persona y la regla de «quietud»);
//   · mismas reglas de detención: Inicio oculto, fuera de pantalla, pestaña oculta, pausa, movimiento reducido o ahorro de datos.
//   · como máximo UN temporizador (el de la siguiente rotación) y solo cuando la foto en pantalla es un recuerdo (la foto de un día no rota).
// Dos capas <img> dentro de un marco de proporción fija: no hay saltos de diseño, la entrante se funde ENCIMA de la visible y la foto
// nueva se descarga y decodifica antes de empezar. Si una foto falla, se conserva la actual y se descarta la defectuosa.
import { createBag } from '../utils/rotation.js';

const FAIL_TIMEOUT_MS = 10000;
const FIRST_WAIT_MS = 1600;      // al abrir Inicio se espera (a lo sumo) a saber si el día tiene foto antes de mostrar un recuerdo
const QUIET_RETRY_MS = 1000;
const CACHE_MAX = 80;

/** Frases cortas, a mano, para el pie de un recuerdo (≤ 14 caracteres: caben en una línea incluso en pantallas de 320 px). */
export const POLAROID_NOTES = Object.freeze([
  'Tú y yo ♡', 'Nosotros', 'Mi niña ♡', 'Siempre tú', 'Qué bonita', 'Mi favorita', 'Contigo ♡', 'Nuestro rato',
  'Recuerdo ♡', 'Mi lugar ♡', 'Así te veo', 'Qué lindos', 'Mi sonrisa', 'Tú, siempre', 'Mi persona', 'Qué suerte ♡',
]);

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
/** «2026-03-27» → «27 mar 2026» (el pie manuscrito de la foto de un día). '' si no es una fecha válida. */
export function formatPolaroidDate(dateKey) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || ''));
  if (!m) return '';
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return '';
  return `${day} ${MONTHS[month - 1]} ${m[1]}`;
}

/** Siguiente día (AAAA-MM-DD), sin zonas horarias. */
export function nextDateKey(dateKey) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || ''));
  if (!m) return '';
  const t = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}

/**
 * Elige la foto de la tarjeta. Función pura (sin DOM ni red): la prueba unitaria comprueba aquí las reglas.
 * @param {object} o
 * @param {{url:string, date?:string, caption?:string}|null} [o.dayPhoto]  foto real del día elegido (si la hay)
 * @param {string} [o.dateKey]
 * @param {{next:(o?:{skip?:(id:string)=>boolean})=>object|undefined}} o.memories  bolsa de recuerdos (createMemoryPicker)
 * @param {string[]} [o.avoid]  ids de recuerdos que no deben salir ahora (la foto de la portada)
 * @param {(note:string)=>void} [o.onNote]
 * @returns {{ kind:'day'|'memory', photo:object, caption:string }|null}
 */
export function choosePolaroid({ dayPhoto = null, dateKey = '', memories, avoid = [], notes }) {
  if (dayPhoto && dayPhoto.url && formatPolaroidDate(dateKey)) return { kind: 'day', photo: dayPhoto, caption: formatPolaroidDate(dateKey) };
  const photo = memories?.next({ skip: (id) => avoid.includes(id) });
  if (!photo) return null;
  return { kind: 'memory', photo, caption: notes?.next() ?? '' };
}

/** Bolsa de recuerdos: `next({skip})` entrega el id→foto siguiente sin repetir hasta recorrerlos todos. `remove(id)` descarta uno defectuoso. */
export function createMemoryPicker(pool, { rand = Math.random } = {}) {
  const byId = new Map(pool.map((p) => [p.id, p]));
  const bag = createBag([...byId.keys()], { rand });
  return {
    get size() { return bag.size; },
    next({ skip } = {}) { const id = bag.next({ skip }); return id === undefined ? undefined : byId.get(id); },
    peek({ skip } = {}) { const id = bag.peek({ skip }); return id === undefined ? undefined : byId.get(id); },
    consume(id) { bag.consume(id); },
    remove(id) { bag.remove(id); },
  };
}

/** Frases del pie sin repetir hasta recorrerlas todas. */
export function createNotePicker(notes = POLAROID_NOTES, { rand = Math.random } = {}) {
  const bag = createBag(notes, { rand });
  return { next: () => bag.next() ?? '' };
}

/**
 * @param {object} o
 * @param {HTMLElement} o.root                 `.home-polaroid`
 * @param {readonly object[]} o.pool           POLAROID_PHOTOS
 * @param {{visibleMs:number|number[], fadeMs:number, firstMs?:number|number[]}} o.timing
 * @param {ReturnType<typeof import('../utils/rotation.js').createMotionCoordinator>} o.coordinator   el MISMO de la portada
 * @param {()=>string[]} [o.avoid]             ids de la portada (la actual y la siguiente)
 * @param {()=>string} [o.today]               «hoy» en Bogotá: un día futuro no puede tener fotos, así que no se consulta nada
 * @param {(dateKey:string, signal:AbortSignal)=>Promise<object[]>} [o.dayPhotos]   fotos reales de un día (solo lectura); sin esto no hay foto de día
 * @param {(photo:object)=>{src:string, srcset?:string, fallback?:string}} [o.sourcesOf]  URL mostrable de una foto de día (y la original, de reserva)
 * @param {()=>number} [o.rand]
 */
export function createPolaroid({ root, pool, timing: timingIn, coordinator, avoid = () => [], today = () => '9999-12-31', dayPhotos = null, sourcesOf = (p) => ({ src: p.url }), rand = Math.random }) {
  const stage = root?.querySelector('.home-polaroid__photo');
  const note = root?.querySelector('.home-polaroid__note');
  const noop = { start() {}, stop() {}, destroy() {}, setDate() {}, notifyHero() {}, get state() { return { kind: null, id: null }; } };
  if (!root || !stage || !pool?.length) return noop;

  const timing = { ...timingIn };
  const reduceMq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const memories = createMemoryPicker(pool, { rand });
  const notes = createNotePicker(POLAROID_NOTES, { rand });
  const dayCache = new Map();        // dateKey → foto de ese día | null (sin foto) ; una consulta por fecha
  const dayFailed = new Set();       // urls de fotos de día que no cargaron
  const inflight = new Map();        // dateKey → consulta en vuelo (una sola por fecha)
  const cleanups = [];
  let layers = [];                   // [visible, entrante] (se crean al mostrar la primera foto)
  let current = null;                // { kind, id, dateKey? }
  let busy = false;
  let active = false;
  let inView = true;
  let destroyed = false;
  let timer = 0;
  let waiting = false;
  let io = null;
  let unwatch = null;
  let seq = 0;                       // descarta respuestas de fechas que ya no son la elegida
  let wantDate = '';
  let lastDate = '';
  let pendingKey = '';               // fecha cuya foto se está resolviendo ahora mismo
  let ctl = null;                    // AbortController de la consulta en curso
  let firstTimer = 0;
  let yielding = false;              // ya hay una cesión de turno a la portada en curso

  const reduced = () => !!reduceMq?.matches;
  const saveData = () => !!navigator.connection?.saveData;
  const fadeMs = () => (reduced() ? 0 : timing.fadeMs);
  const pick = (spec) => (Array.isArray(spec) ? Math.round(spec[0] + rand() * (spec[1] - spec[0])) : spec);
  const canPlay = () => active && !destroyed && !coordinator.paused && !reduced() && !saveData() && inView && !document.hidden && memories.size > 1;
  const setState = (s) => { root.dataset.state = s; };

  /* ── Capas ────────────────────────────────────────────────────────────────────────────────── */
  function ensureLayers() {
    if (layers.length) return;
    const make = (cls) => {
      const img = document.createElement('img');
      img.className = cls;
      img.alt = '';
      img.decoding = 'async';
      img.draggable = false;
      img.width = 600; img.height = 650;
      img.setAttribute('aria-hidden', 'true');
      stage.append(img);
      return img;
    };
    layers = [make('is-front'), make('is-back')];
  }

  const sourcesFor = (entry) => (entry.kind === 'day' ? sourcesOf(entry.photo) : { src: entry.photo.src, srcset: entry.photo.srcset });
  const altFor = (entry) => (entry.kind === 'day'
    ? (entry.photo.caption ? `Foto de ese día: ${entry.photo.caption}` : `Una foto de ese día, ${formatPolaroidDate(entry.dateKey)}`)
    : entry.photo.alt || 'Un recuerdo nuestro');

  function loadOne(s) {
    const img = new Image();
    if (s.srcset) { img.sizes = stage.dataset.sizes || '(min-width: 1024px) 230px, 140px'; img.srcset = s.srcset; }
    img.src = s.src;
    const decoded = img.decode ? img.decode() : new Promise((ok, no) => { img.onload = ok; img.onerror = no; });
    return Promise.race([decoded, new Promise((_, no) => setTimeout(() => no(new Error('tiempo agotado')), FAIL_TIMEOUT_MS))]).then(() => s);
  }
  /** Descarga y decodifica. Una foto de día que no carga en su miniatura se intenta una vez con la original antes de darla por perdida. */
  async function load(entry) {
    const s = sourcesFor(entry);
    try { return await loadOne(s); } catch (e) { if (s.fallback) return loadOne({ src: s.fallback }); throw e; }
  }

  function swapNote(text) {
    if (!note) return;
    if (note.textContent === text) return;
    if (reduced() || timing.fadeMs <= 0 || !note.textContent) { note.textContent = text; note.classList.remove('is-swapping'); return; }
    note.classList.add('is-swapping');
    const t = setTimeout(() => { note.textContent = text; note.classList.remove('is-swapping'); }, Math.min(450, timing.fadeMs / 2));
    cleanups.push(() => clearTimeout(t));
  }

  /** Muestra la foto elegida con un fundido sobre la visible. @returns {Promise<boolean>} */
  async function present(entry) {
    if (destroyed || busy) return false;
    busy = true;
    try {
      let s;
      try { s = await load(entry); } catch { return false; }
      if (destroyed) return false;
      ensureLayers();
      const [front, back] = layers;
      back.srcset = s.srcset || '';
      if (!s.srcset) back.removeAttribute('srcset');
      back.src = s.src;
      back.alt = altFor(entry);
      back.removeAttribute('aria-hidden');
      try { await back.decode(); } catch { /* ya está en caché: se continúa */ }
      if (destroyed) return false;
      const first = !current;
      swapNote(entry.caption);
      root.dataset.kind = entry.kind;
      const instant = first || fadeMs() <= 0 || document.hidden;
      root.style.setProperty('--zg-polaroid-fade', `${fadeMs()}ms`);
      back.classList.remove('is-back');
      back.classList.add('is-incoming');
      if (!instant) {
        await new Promise((ok) => {
          let done = false;
          const fin = () => { if (done) return; done = true; back.removeEventListener('transitionend', onEnd); clearTimeout(guard); ok(); };
          const onEnd = (e) => { if (e.target === back && e.propertyName === 'opacity') fin(); };
          const guard = setTimeout(fin, fadeMs() + 250);
          back.addEventListener('transitionend', onEnd);
        });
      }
      back.classList.remove('is-incoming');
      back.classList.add('is-front');
      front.classList.remove('is-front');
      front.classList.add('is-back');
      front.setAttribute('aria-hidden', 'true');
      layers = [back, front];
      current = { kind: entry.kind, id: entry.kind === 'memory' ? entry.photo.id : entry.photo.id ?? entry.photo.url, dateKey: entry.dateKey };
      setState('ready');
      return true;
    } finally { busy = false; }
  }

  /* ── Elección ─────────────────────────────────────────────────────────────────────────────── */
  async function showMemory({ force = false } = {}) {
    // Si ya hay un recuerdo en pantalla y la fecha nueva no tiene foto propia, no hay motivo para cambiarlo (la foto no «reacciona» sin razón).
    if (current?.kind === 'memory' && !force) return true;
    for (let tries = 0; tries < pool.length; tries++) {
      if (busy || destroyed) return false;               // otra transición en curso: no es un fallo de la foto, no se descarta nada
      const entry = choosePolaroid({ memories, avoid: [...avoid(), current?.id].filter(Boolean), notes });
      if (!entry) return false;
      const ok = await present(entry);
      if (ok || destroyed) return ok;
      memories.remove(entry.photo.id);               // la defectuosa no vuelve a salir
    }
    return false;
  }

  function dayPhotoOf(dateKey) {
    if (!dayPhotos || dateKey > today()) return Promise.resolve(null);
    if (dayCache.has(dateKey)) return Promise.resolve(dayCache.get(dateKey));
    if (inflight.has(dateKey)) return inflight.get(dateKey);     // la misma fecha pedida dos veces seguidas comparte UNA sola consulta
    ctl?.abort();                                                // una fecha nueva cancela la consulta de la anterior (que ya no es la elegida)
    const mine = new AbortController();
    ctl = mine;
    const run = (async () => {
      try {
        const rows = await dayPhotos(dateKey, mine.signal);
        const found = (rows || []).find((r) => r && typeof r.url === 'string' && !dayFailed.has(r.url)) || null;
        if (dayCache.size >= CACHE_MAX) dayCache.delete(dayCache.keys().next().value);
        dayCache.set(dateKey, found);
        return found;
      } catch {
        return null;                                 // sin red, sin permiso o cancelada: se queda con los recuerdos (no se guarda: se podrá reintentar)
      } finally { if (ctl === mine) ctl = null; inflight.delete(dateKey); }
    })();
    inflight.set(dateKey, run);
    return run;
  }

  /** La fecha elegida en el calendario cambió (o es la inicial). Solo cambia la foto si hay una foto real de ese día o si la actual ya no corresponde. */
  async function setDate(dateKey) {
    if (destroyed || !dateKey) return;
    if (dateKey === lastDate && (current || pendingKey === dateKey)) return;   // el mismo día (p. ej. un repintado de la tarjeta): nada cambia ni se repite la consulta
    lastDate = dateKey;
    pendingKey = dateKey;
    wantDate = dateKey;
    const mine = ++seq;
    clearTimeout(firstTimer);
    const first = !current;
    let day = dayCache.has(dateKey) ? dayCache.get(dateKey) : undefined;
    if (day === undefined) {
      // Al abrir Inicio no se muestra un recuerdo para cambiarlo medio segundo después: se espera (poco) a saber si hay foto de ese día.
      const query = dayPhotoOf(dateKey);
      day = first ? await Promise.race([query, new Promise((ok) => { firstTimer = setTimeout(() => ok(undefined), FIRST_WAIT_MS); })]) : await query;
      if (mine !== seq || destroyed) return;
      if (day === undefined) {                       // la consulta tardó: se muestra un recuerdo y, si luego llega la foto del día, se cambia una sola vez
        pendingKey = '';
        await showMemory();
        query.then((late) => { if (late && mine === seq && !destroyed && wantDate === dateKey) { lastDate = ''; void setDate(dateKey); } });
        reschedule();
        return;
      }
    }
    if (mine !== seq || destroyed) return;
    if (day && !(current?.kind === 'day' && current.dateKey === dateKey)) {
      const ok = await present({ kind: 'day', photo: day, dateKey, caption: formatPolaroidDate(dateKey) });
      if (mine !== seq || destroyed) return;
      if (!ok) { dayFailed.add(day.url); dayCache.set(dateKey, null); await showMemory({ force: current?.kind === 'day' }); }
    } else if (!day) {
      await showMemory({ force: current?.kind === 'day' });   // la foto de otro día ya no corresponde: vuelve un recuerdo
    }
    if (mine === seq) { pendingKey = ''; reschedule(); }
  }

  /* ── Rotación lenta de los recuerdos ──────────────────────────────────────────────────────── */
  function clearTimers() {
    clearTimeout(timer); timer = 0;
    if (waiting || yielding) { coordinator.cancel('polaroid'); waiting = false; }
  }
  function reschedule(spec = timing.visibleMs) {
    clearTimers();
    if (!canPlay() || current?.kind !== 'memory') return;     // la foto de un día no rota
    timer = setTimeout(advance, pick(spec));
  }
  async function advance() {
    timer = 0;
    if (!canPlay() || busy || current?.kind !== 'memory') return;
    if (!coordinator.quiet) { timer = setTimeout(advance, QUIET_RETRY_MS); return; }
    waiting = true;
    const release = await coordinator.acquire('polaroid');
    waiting = false;
    if (!release) return;
    try {
      if (!canPlay() || busy || current?.kind !== 'memory' || !coordinator.quiet) return;
      await showMemory({ force: true });
    } finally { release(); reschedule(); }
  }

  /** La portada va a mostrar (o ya muestra) el recuerdo de esta tarjeta: la tarjeta cambia de recuerdo esperando su turno como cualquier transición. */
  async function yieldToHero() {
    if (yielding) return;
    yielding = true;
    try {
      const release = await coordinator.acquire('polaroid');
      if (!release) return;
      try {
        const taken = () => { const ids = avoid(); return current?.kind === 'memory' && ids.includes(current.id); };
        if (!destroyed && taken()) await showMemory({ force: true });
      } finally { release(); reschedule(); }
    } finally { yielding = false; }
  }

  /* ── Entradas externas ────────────────────────────────────────────────────────────────────── */
  if ('IntersectionObserver' in window) {
    io = new IntersectionObserver((entries) => {
      const now = !!entries[entries.length - 1]?.isIntersecting;
      if (now === inView) return;
      inView = now;
      if (inView) reschedule(); else clearTimers();
    }, { threshold: 0.2 });
    io.observe(root);
  }
  const onVisibility = () => { if (document.hidden) clearTimers(); else reschedule(); };
  document.addEventListener('visibilitychange', onVisibility);
  cleanups.push(() => document.removeEventListener('visibilitychange', onVisibility));
  const onReduce = () => { if (reduced()) clearTimers(); else reschedule(); };
  reduceMq?.addEventListener?.('change', onReduce);
  cleanups.push(() => reduceMq?.removeEventListener?.('change', onReduce));
  cleanups.push(coordinator.onPausedChange(() => { if (coordinator.paused) clearTimers(); else reschedule(); }));

  setState('empty');

  return {
    /** Inicio pasa a estar visible. La primera rotación llega pasados unos segundos y desfasada de la portada. */
    start() {
      active = true;
      unwatch ??= coordinator.watchQuiet?.() ?? null;
      if (current?.kind === 'memory') reschedule(timing.firstMs ?? timing.visibleMs);
    },
    /** Inicio se oculta: sin temporizadores ni escuchas de trabajo. */
    stop() { active = false; clearTimers(); clearTimeout(firstTimer); ctl?.abort(); unwatch?.(); unwatch = null; },
    setDate,
    /** Solo para pruebas y ajustes: cambia el ritmo en caliente. */
    configure(t = {}) { Object.assign(timing, t); reschedule(t.firstMs ?? timing.visibleMs); },
    /** La portada mostró la foto `id` y mostrará `upcomingId` después: si el recuerdo en pantalla es una de las dos, cede (con la misma cola de turnos). */
    notifyHero(id, upcomingId = null) {
      if (destroyed || current?.kind !== 'memory' || (current.id !== id && current.id !== upcomingId)) return;
      void yieldToHero();
    },
    destroy() {
      destroyed = true; active = false; clearTimers(); clearTimeout(firstTimer); ctl?.abort();
      unwatch?.(); unwatch = null; io?.disconnect(); io = null;
      cleanups.forEach((f) => f()); cleanups.length = 0;
      layers.forEach((l) => l.remove()); layers = [];
    },
    get state() { return { kind: current?.kind ?? null, id: current?.id ?? null, dateKey: current?.dateKey ?? null, busy, playing: !!timer, cache: dayCache.size }; },
  };
}
