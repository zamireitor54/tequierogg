// «Palabras para mi niña» + calendario + biblioteca de Inicio. UNA SOLA FUENTE DE ESTADO: la fecha elegida (`selected`). El calendario la elige, la
// tarjeta muestra lo que hay en esa fecha (`resolveDay`: carta, recuerdo de hoy, día sin carta o carta que aún no llega) y el lector inmersivo de
// Cartas se abre SOBRE Inicio solo cuando se pide («Leer mi mensajito»). Al volver del lector la selección sigue donde estaba (o se sincroniza con
// la última carta leída). Une lettersContent (textos originales), daily-letter.js, mini-calendar.js y letter-reader.js.
// El HTML estático de Inicio ya trae la tarjeta y el calendario; aquí solo se rellenan. Los textos entran con textContent.
// Los módulos pesados (textos 105 KB, lector y estilos de Cartas) se piden después del primer pintado y el lector solo al tocar.
import { bogotaDateKey } from '../letters/dates.js';
import { readState } from '../letters/read-state.js';
import { resolveDay, cardModelOf, CARD_LABEL, READ_CTA } from './daily-letter.js';
import { createMiniCalendar } from './mini-calendar.js';
import { createHomeReader, warmReader } from './letter-reader.js';
import { qs } from '../utils/dom.js';

const FALLBACK = Object.freeze({ title: 'Nuestras cartas', text: 'Todo lo que te escribí sigue aquí, esperándote.', cta: 'Ir a nuestras cartas' });
const FADE_OUT_MS = 150; // el fundido de salida; el de entrada (200 ms) lo hace el CSS
const RESIZE_MS = 200;   // la tarjeta cambia de alto con suavidad cuando el mensaje de la otra fecha es más corto o más largo

/**
 * @param {HTMLElement} root
 * @param {{ onDate?: (dateKey: string) => void }} [o]  se avisa de la fecha elegida (la foto impresa del mensaje la sigue)
 */
export function createLettersPanel(root, { onDate } = {}) {
  const card = qs('#home-msg', root);
  const cal = qs('#home-cal', root);
  if (!card || !cal) return null;
  const el = {
    label: qs('.home-msg__label', card), title: qs('#home-msg-title', card), chip: qs('#home-msg-chip', card), date: qs('#home-msg-date', card),
    read: qs('#home-msg-read', card), text: qs('#home-msg-text', card), note: qs('#home-msg-note', card), more: qs('#home-msg-more', card),
    cta: qs('#home-msg-cta', card), goto: qs('#home-msg-goto', card), back: qs('#home-msg-back', card), newChip: qs('#home-chip-new', cal),
  };
  const today = () => bogotaDateKey();
  const narrow = window.matchMedia?.('(max-width: 767px)');
  const wide = window.matchMedia?.('(min-width: 1600px)');
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  let content = null;
  let reader = null;
  let calendar = null;
  let selected = today();        // LA fecha elegida: la comparten el calendario y la tarjeta
  let pinnedId = null;           // carta elegida cuando un mismo día tiene varias
  let pickedDay = selected;      // el día de Bogotá en que se eligió «hoy» (para cambiar de día a medianoche)
  let painted = false;           // ya se pintó contenido real (la primera vez no hay fundido)
  let swapTimer = 0;
  let resizeTimer = 0;
  let started = false;
  let destroyed = false;
  let newLoaded = false;
  const disposers = [];

  const listen = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); disposers.push(() => target.removeEventListener(type, fn, opts)); };
  const setText = (node, text) => { if (node) node.textContent = text; };
  const show = (node, on) => { if (node) node.hidden = !on; };
  const para = (text) => Object.assign(document.createElement('p'), { textContent: text });

  const maxChars = () => (narrow?.matches ? 240 : wide?.matches ? 520 : 320);
  const modelNow = () => (content ? cardModelOf(resolveDay(content, selected, today(), { pinnedId }), { maxChars: maxChars(), isRead: (id) => readState.isRead(id) }) : null);

  /* ── Pintado ─────────────────────────────────────────────────────────────────────────────── */

  function paintFallback() {
    card.dataset.state = 'fallback';
    card.removeAttribute('aria-busy');
    setText(el.label, CARD_LABEL);
    setText(el.title, FALLBACK.title);
    show(el.chip, false); show(el.date, false); show(el.read, false); show(el.note, false); show(el.more, false); show(el.goto, false); show(el.back, false);
    el.text.classList.remove('is-short');
    el.text.replaceChildren(para(FALLBACK.text));
    show(el.cta, true);
    setText(el.cta, FALLBACK.cta);
    el.cta.setAttribute('href', '#/cartas');
    delete el.cta.dataset.letter;
  }

  function paintRead(m) {
    show(el.read, m.read !== null && !!m.id);
    if (m.read === null || !m.id) return;
    el.read.textContent = m.read ? 'Leída' : 'Por leer';
    el.read.classList.toggle('is-read', !!m.read);
  }

  function paintModel(m) {
    if (!m) { paintFallback(); return; }
    card.dataset.state = m.kind;
    card.removeAttribute('aria-busy');
    setText(el.label, CARD_LABEL);
    setText(el.title, m.title);
    const hasLetter = m.kind === 'letter' || m.kind === 'memory';
    setText(el.chip, m.chip); show(el.chip, !!m.chip);
    setText(el.date, m.date); show(el.date, !!m.date);
    if (m.dateKey) el.date.setAttribute('datetime', m.dateKey); else el.date.removeAttribute('datetime');
    paintRead(m);
    if (hasLetter) {
      const paras = m.paragraphs.map(para);
      // Señal discreta de que hay más: «…» solo cuando el último párrafo se cortó por dentro (nunca a mitad de palabra).
      if (m.partial && paras.length && !paras[paras.length - 1].textContent.endsWith('…')) paras[paras.length - 1].classList.add('has-more');
      el.text.replaceChildren(...paras);
      el.text.classList.toggle('is-short', !m.truncated && m.paragraphs.length === 1 && m.paragraphs[0].length <= 130);
      setText(el.note, m.note); show(el.note, !!m.note);
    } else {
      // Día sin carta o carta que aún no llega: la frase de Cartas 2.0 (nunca se rellena con otra carta).
      el.text.replaceChildren(para(m.note));
      el.text.classList.add('is-short');
      setText(el.note, m.hint || ''); show(el.note, !!m.hint);
    }
    // Varias cartas el mismo día
    if (m.siblings.length) {
      el.more.replaceChildren(...m.siblings.map((s) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'home-msg__pick';
        b.dataset.letter = s.id;
        b.setAttribute('aria-pressed', String(s.active));
        b.textContent = s.label;
        return b;
      }));
    } else el.more.replaceChildren();
    show(el.more, m.siblings.length > 0);
    // Acciones
    show(el.cta, hasLetter);
    if (hasLetter) { setText(el.cta, m.cta || READ_CTA); el.cta.setAttribute('href', `#/cartas?letter=${encodeURIComponent(m.id)}`); el.cta.dataset.letter = m.id; } else delete el.cta.dataset.letter;
    show(el.goto, !!m.goto);
    if (m.goto) { setText(el.goto, m.goto.label); el.goto.dataset.date = m.goto.dateKey; el.goto.setAttribute('aria-label', m.goto.aria || m.goto.label); }
    show(el.back, !!m.back);
    if (m.back) setText(el.back, m.back);
    painted = true;
  }

  /**
   * Pinta el modelo y, si la tarjeta cambia de alto (mensaje más corto o más largo), la lleva de la altura anterior a la nueva en ~200 ms: lo que hay
   * debajo (el calendario) se acomoda con suavidad en lugar de saltar, y la tarjeta nunca guarda un hueco de más (altura siempre = contenido).
   */
  function paintAnimated(model, animate) {
    const from = card.getBoundingClientRect().height;
    paintModel(model);
    clearTimeout(resizeTimer);
    card.style.height = ''; card.style.transition = ''; card.style.overflow = '';
    if (!animate || reduced?.matches || !from) return;
    const to = card.getBoundingClientRect().height;
    if (Math.abs(to - from) < 2) return;
    card.style.height = `${from}px`;
    card.style.overflow = 'hidden';
    void card.offsetHeight;
    card.style.transition = `height ${RESIZE_MS}ms ease`;
    card.style.height = `${to}px`;
    resizeTimer = setTimeout(() => { card.style.height = ''; card.style.transition = ''; card.style.overflow = ''; }, RESIZE_MS + 40);
  }

  /** Repinta lo que ahora corresponde a la fecha elegida, con un fundido delicado de opacidad (sin reconstruir la tarjeta ni moverla). */
  function repaint({ animate = true, focusTitle = false } = {}) {
    clearTimeout(swapTimer);
    try { onDate?.(selected); } catch { /* la foto nunca rompe el mensaje */ }
    const run = () => {
      paintAnimated(modelNow(), animate && painted && !card.closest('[hidden]'));
      if (focusTitle) el.title.focus({ preventScroll: true });
      requestAnimationFrame(() => card.classList.remove('is-swapping'));
    };
    if (!animate || !painted || reduced?.matches || card.closest('[hidden]')) { card.classList.remove('is-swapping'); run(); return; }
    card.classList.add('is-swapping');
    swapTimer = setTimeout(run, FADE_OUT_MS);
  }

  /* ── Estado: una sola fecha elegida ──────────────────────────────────────────────────────── */

  /** Elige una fecha: el calendario la muestra y la tarjeta cambia a lo que hay ese día. */
  function selectDate(key, { fromCalendar = false, pin = null, animate = true, focusTitle = false } = {}) {
    if (!key) return;
    selected = key;
    pinnedId = pin;
    if (!fromCalendar) calendar?.select(key);
    if (content) repaint({ animate, focusTitle });
  }

  /** Si la tarjeta quedó fuera de la pantalla (móvil, mes expandido), se trae a la vista con suavidad: se lee sin recorrer todo Inicio. */
  function ensureCardVisible() {
    if (!narrow?.matches) return;
    const r = card.getBoundingClientRect();
    if (r.top >= 0) return;
    const header = document.querySelector('.zg-header, header.zg-topbar, .zg-app-header');
    const offset = (header?.getBoundingClientRect().height || 56) + 8;
    window.scrollTo({ top: Math.max(0, window.scrollY + r.top - offset), behavior: reduced?.matches ? 'auto' : 'smooth' });
  }

  /* ── Carga ───────────────────────────────────────────────────────────────────────────────── */

  let loading = null;
  function load() {
    loading ??= (async () => {
      try {
        const { lettersContent } = await import('../letters/content.js');
        const res = await lettersContent.load();
        if (destroyed) return;
        if (!lettersContent.isLoaded() || (res && !res.ok && !lettersContent.letters().length)) throw new Error('los textos no están disponibles');
        content = lettersContent;
        reader ??= createHomeReader({ content, today, onClosed: onReaderClosed });
        calendar?.setContent(content);
        repaint({ animate: false });
        loadNewLetters();
      } catch (e) {
        console.warn('[inicio] no se pudieron cargar los textos de las cartas:', e?.message || e);
        if (!destroyed) { content = null; paintFallback(); }
      } finally { loading = null; }
    })();
    return loading;
  }

  /** Cartas nuevas (solo con sesión y con el esquema habilitado): pueden aportar la carta de un día y los corazones del calendario. */
  async function loadNewLetters() {
    if (newLoaded || destroyed || !content) return;
    try {
      const { loadNewLettersOnce } = await import('../letters/new-letters-loader.js');
      const res = await loadNewLettersOnce({ content });
      if (destroyed || !res?.available) return;
      newLoaded = !!res.loaded;
      if (el.newChip) el.newChip.hidden = false;
      repaint({ animate: false });
      calendar?.refresh();
    } catch { /* sin módulo, sin sesión o sin esquema: se queda con las cartas históricas */ }
  }

  /* ── Lector ──────────────────────────────────────────────────────────────────────────────── */

  /**
   * El lector se cerró. Inicio queda exactamente como estaba; si dentro del lector se navegó a otra carta, la selección se sincroniza con ella
   * (su fecha y, si ese día tiene varias, esa carta). El «Leída» de la tarjeta se actualiza.
   */
  function onReaderClosed(last) {
    if (last?.dateKey && (last.dateKey !== selected || (pinnedId && pinnedId !== last.id))) selectDate(last.dateKey, { pin: last.id, animate: false });
    else repaint({ animate: false });
    requestAnimationFrame(() => { if (!document.activeElement || document.activeElement === document.body) calendar?.focusDay(); });
  }

  async function openLetter(id) {
    if (!reader) return false;
    try { return await reader.open(id); } catch (e) { console.warn('[inicio] no se pudo abrir el lector:', e?.message || e); return false; }
  }

  /* ── Arranque ────────────────────────────────────────────────────────────────────────────── */

  function start() {
    if (started) return;
    started = true;
    calendar = createMiniCalendar(cal, {
      today,
      onSelect: (key, { source }) => {
        selectDate(key, { fromCalendar: true });
        if (source === 'pointer' || source === 'step' || source === 'today') ensureCardVisible();
      },
    });
    // Abrir el mensaje: el enlace sigue siendo válido (#/cartas) si JavaScript o los textos no cargaron.
    listen(el.cta, 'click', (e) => {
      const id = el.cta.dataset.letter;
      if (!id || !reader) return;
      e.preventDefault();
      openLetter(id);
    });
    listen(el.goto, 'click', () => { const key = el.goto.dataset.date; if (key) selectDate(key, { focusTitle: true }); });
    listen(el.back, 'click', () => selectDate(today(), { focusTitle: true }));
    listen(el.more, 'click', (e) => {
      const b = e.target instanceof Element ? e.target.closest('[data-letter]') : null;
      if (!b || b.getAttribute('aria-pressed') === 'true') return;
      pinnedId = b.dataset.letter;
      repaint();
    });
    // Intención de lectura: se calientan lector y estilos (sin pedirlos en la carga de Inicio).
    const warm = () => { warmReader().catch(() => {}); };
    for (const target of [card, cal]) { listen(target, 'pointerenter', warm, { once: true }); listen(target, 'focusin', warm, { once: true }); listen(target, 'touchstart', warm, { once: true, passive: true }); }
    // Cambio de ancho: la altura reservada de móvil se recalcula; el extracto se acorta o alarga según el ancho.
    const onBreak = () => { if (content) repaint({ animate: false }); };
    for (const mq of [narrow, wide]) if (mq?.addEventListener) { mq.addEventListener('change', onBreak); disposers.push(() => mq.removeEventListener('change', onBreak)); }
    // Lectura marcada (aquí o en Cartas): se actualiza el rótulo «Leída» sin repintar la tarjeta.
    disposers.push(readState.subscribe(() => { if (content) { const m = modelNow(); if (m) paintRead(m); } }));
    // Entrar o salir de la cuenta estando en Inicio: el segundo capítulo (privado) se pide o se olvida sin recargar la página.
    if (typeof window !== 'undefined') listen(window, 'zg:session', (e) => { if (content?.sessionChanged?.(!!e.detail?.signedIn)) load(); });
    load();
  }

  return {
    start,
    /** Inicio vuelve a mostrarse: si cambió el día de Bogotá, hoy y su carta; si no, la selección sigue donde estaba. */
    refresh() {
      if (!started || destroyed) return;
      if (pickedDay !== today()) {
        pickedDay = today();
        selected = pickedDay; pinnedId = null;
        calendar?.refresh({ goToday: true });
        if (content) repaint({ animate: false });
        load(); // el texto del nuevo día solo existe en la base desde su medianoche (Bogotá): se pide ahora y se repinta al llegar
      } else if (!content) load();
    },
    /** Inicio deja de verse: si el lector estaba abierto se cierra. */
    pause() { reader?.dismiss(); },
    get selectedDate() { return selected; },
    get isReaderOpen() { return !!reader?.isOpen; },
    destroy() { destroyed = true; clearTimeout(swapTimer); clearTimeout(resizeTimer); disposers.forEach((fn) => fn()); calendar?.destroy(); reader?.destroy(); },
  };
}
