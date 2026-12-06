// La carta de la lectura narrada: páginas que siguen a la voz, palabras que aparecen cuando se dicen (con sus realces de color) y todo lo ya
// leído a mano. La hoja mide lo que mide su página entera: las palabras que faltan ocupan su sitio sin verse (ni seleccionarse ni leerse en
// voz alta). Si la persona vuelve atrás (otra página o se desplaza lejos de lo que suena), no se la arrastra: aparece «Volver a la voz».
// El texto completo está en el DOM (todo con textContent) y «Leer toda la carta» lo muestra entero.
import { h } from '../utils/dom.js';
import { svgIcon } from './player.js';
import { unitsOf } from './reveal.js';
import { highlightClasses } from './highlights.js';
import { pageOfSegment, pagesOf } from './narration.js';

const HOLD_MS = 4000;      // tras tocar la carta, el desplazamiento automático espera
const SETTLE_MS = 220;     // el desplazamiento de la persona se evalúa cuando se calma

export function createLetterView({ def, reduced = false, maxChars, salutation = '', onRetry = () => {}, onReading = () => {} }) {
  const segments = def.narration.segments;
  const pages = pagesOf(segments, { maxChars });
  const words = segments.map((s) => []);
  const segEls = segments.map((s, i) => {
    const el = h('span', { class: 'nx-seg is-future', 'data-seg': s.id, 'data-s': 'is-future' });
    const units = unitsOf(s.text);
    const marks = highlightClasses(s, units.length);
    units.forEach((unit, k) => {
      const glyphs = unit.trimEnd();                                    // el espacio queda fuera: así ningún fondo ni subrayado lo arrastra
      const w = h('span', { class: marks[k] ? `nx-w ${marks[k]}` : 'nx-w' }, h('span', { class: 'nx-g' }, glyphs), unit.slice(glyphs.length));
      words[i].push(w);
      el.append(w);
    });
    return el;
  });
  const pageEls = pages.map(({ from, to }, k) => {
    const paras = [];
    for (let i = from; i <= to; i++) {
      if (i === from || segments[i].paragraph) paras.push(h('p', { class: 'nx-para' }));
      else paras.at(-1).append(' ');
      paras.at(-1).append(segEls[i]);
    }
    return h('section', { class: 'nx-page', 'data-page': String(k + 1), hidden: k > 0 }, paras);
  });

  const noticeText = h('span', { class: 'nx-notice__t' });
  const retry = h('button', { type: 'button', class: 'nx-notice__b', hidden: true, onClick: () => onRetry() }, 'Reintentar la voz');
  const notice = h('div', { class: 'nx-notice', role: 'status', hidden: true }, noticeText, retry);
  const done = h('p', { class: 'nx-done', hidden: true }, 'Eso es todo, por ahora. Puedes volver a escucharla cuando quieras.');
  const text = h('div', { class: 'nx-text', lang: 'es' }, pageEls);
  const sheet = h('div', { class: 'nx-sheet', tabindex: '0', 'aria-label': 'Texto de la carta' }, notice, text, done);
  const prev = h('button', { type: 'button', class: 'nx-pager__b nx-pager__b--prev', 'aria-label': 'Página anterior' }, svgIcon('chevronLeft'));
  const next = h('button', { type: 'button', class: 'nx-pager__b nx-pager__b--next', 'aria-label': 'Página siguiente' }, svgIcon('chevronRight'));
  const count = h('span', { class: 'nx-pager__t', 'aria-live': 'off' });
  const pager = h('div', { class: 'nx-pager', role: 'group', 'aria-label': 'Páginas de la carta', hidden: pages.length < 2 }, prev, count, next);
  const follow = h('button', { type: 'button', class: 'nx-follow', hidden: true }, 'Volver a la voz');
  const head = salutation ? h('header', { class: 'nx-paper__head' }, h('p', { class: 'nx-paper__to' }, salutation)) : null;
  const el = h('article', { class: 'nx-paper', 'aria-label': def.title }, head, sheet, h('div', { class: 'nx-foot' }, follow, pager));

  let current = -1;
  let shownWords = -1;
  let page = 0;
  let following = true;
  let all = false;
  let touched = 0;
  let settle = 0;
  let spy = 0;
  let dead = false;
  let now = null;           // la palabra que se está diciendo
  let overflowing = 0;

  /** Los bordes de la hoja solo se difuminan cuando de verdad hay más texto del que cabe. */
  function checkOverflow() {
    if (overflowing) return;
    overflowing = requestAnimationFrame(() => { overflowing = 0; if (!dead) sheet.dataset.over = sheet.scrollHeight > sheet.clientHeight + 2 ? 'true' : 'false'; });
  }
  const watch = typeof ResizeObserver === 'function' ? new ResizeObserver(checkOverflow) : null;
  watch?.observe(sheet);

  function markNow(node) {
    if (node === now) return;
    now?.classList.remove('is-now');
    now = node || null;
    now?.classList.add('is-now');
  }

  const voicePage = () => pageOfSegment(pages, Math.max(0, current));

  function updateChrome() {
    count.textContent = `Página ${page + 1} de ${pages.length}`;
    prev.disabled = page === 0;
    next.disabled = page >= voicePage();                     // lo que aún no ha dicho, aún no está («Leer sin sonido» lo muestra todo)
    follow.hidden = all || following;
  }

  function showPage(k) {
    if (all || k === page || !pageEls[k]) return;
    pageEls[page].hidden = true;
    pageEls[page].classList.remove('is-entering');
    pageEls[k].hidden = false;
    if (!reduced) pageEls[k].classList.add('is-entering');
    page = k;
    sheet.scrollTop = 0;
    updateChrome();
    checkOverflow();
  }

  const inView = (node) => { const box = sheet.getBoundingClientRect(); const r = node?.getClientRects()[0]; return !!r && r.bottom > box.top + 4 && r.top < box.bottom - 4; };

  function scrollTo(node, { force = false } = {}) {
    if (!node || (!force && Date.now() - touched < HOLD_MS) || sheet.scrollHeight <= sheet.clientHeight + 1) return;
    // Solo se desplaza la carta: el tramo que suena queda hacia el centro; si es muy alto, desde su comienzo.
    const box = sheet.getBoundingClientRect();
    const r = node.getBoundingClientRect();
    const delta = r.height > box.height * 0.7 ? r.top - box.top - 16 : (r.top + r.height / 2) - (box.top + box.height / 2);
    if (Math.abs(delta) > 6) sheet.scrollBy({ top: delta, behavior: reduced ? 'auto' : 'smooth' });
  }

  function paintStates(idx) {
    segEls.forEach((node, i) => {
      const state = i < idx ? 'is-past' : i === idx ? 'is-current' : 'is-future';
      if (node.dataset.s === state) return;
      node.className = `nx-seg ${state}`;
      node.dataset.s = state;
      if (state === 'is-future') words[i].forEach((w) => w.classList.remove('is-in'));   // al retroceder, lo que aún no se dice vuelve a ocultarse
    });
  }

  /** Tramo que está a media altura (en «leer toda la carta», las fotos acompañan la lectura). Búsqueda binaria: van en orden. */
  function segmentAtCenter() {
    const box = sheet.getBoundingClientRect();
    const middle = box.top + box.height * 0.45;
    let lo = 0; let hi = segEls.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const rects = segEls[mid].getClientRects();
      if ((rects[rects.length - 1]?.bottom ?? 0) < middle) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  function userMoved() {
    touched = Date.now();
    clearTimeout(settle);
    settle = setTimeout(() => {
      if (dead || all) return;
      following = page === voicePage() && (current < 0 || inView(segEls[current]));
      updateChrome();
    }, SETTLE_MS);
  }
  ['wheel', 'touchmove'].forEach((type) => sheet.addEventListener(type, userMoved, { passive: true }));
  sheet.addEventListener('keydown', (e) => { if (/^(Arrow(Up|Down)|Page(Up|Down)|Home|End)$/.test(e.key)) userMoved(); });
  sheet.addEventListener('scroll', () => {
    if (!all || spy) return;
    spy = setTimeout(() => { spy = 0; if (!dead && all) onReading(segmentAtCenter()); }, 180);
  }, { passive: true });

  const turn = (k) => { showPage(k); following = page === voicePage(); updateChrome(); };
  prev.addEventListener('click', () => turn(page - 1));
  next.addEventListener('click', () => turn(page + 1));
  follow.addEventListener('click', () => api.followVoice());

  const api = {
    el,
    sheet,
    pages,
    get following() { return following; },
    get page() { return page; },
    get all() { return all; },
    /** La voz va por el tramo `idx` (−1 antes del primero) y en él se han dicho `count` palabras. */
    paint(idx, count_) {
      if (idx !== current) {
        paintStates(idx);
        current = idx;
        shownWords = -1;
        if (following && !all) { showPage(voicePage()); scrollTo(segEls[idx]); }
        else updateChrome();
      }
      if (idx >= 0 && count_ !== shownWords) {
        words[idx].forEach((w, i) => w.classList.toggle('is-in', i < count_));
        shownWords = count_;
        markNow(count_ > 0 && !reduced ? words[idx][count_ - 1] : null);
        if (following && !all && sheet.dataset.over === 'true') scrollTo(words[idx][Math.max(0, count_ - 1)]);
      } else if (idx < 0) markNow(null);
    },
    finish() { paintStates(segments.length); current = segments.length - 1; markNow(null); },
    wordsOf: (i) => words[i]?.length || 0,
    followVoice() {
      following = true;
      touched = 0;
      showPage(voicePage());
      updateChrome();
      scrollTo(segEls[current], { force: true });
    },
    /** Leer toda la carta (sin voz): todas las páginas seguidas; al volver, se retoma la de la voz. */
    setAll(on) {
      all = on;
      markNow(null);
      shownWords = -1;
      el.dataset.all = on ? 'true' : 'false';
      pageEls.forEach((node, k) => { node.hidden = on ? false : k !== page; node.classList.remove('is-entering'); });
      pager.hidden = on || pages.length < 2;
      if (on) { updateChrome(); const node = segEls[Math.max(0, current)]; sheet.scrollTop += node.getBoundingClientRect().top - sheet.getBoundingClientRect().top - 24; }
      else api.followVoice();
      checkOverflow();
    },
    reset() { current = -2; shownWords = -1; following = true; touched = 0; sheet.scrollTop = 0; markNow(null); },
    /** Primer tramo de la página a la vista (para volver a ella tras recomponer las páginas). */
    get anchor() { return pages[page]?.from ?? 0; },
    /** Muestra la página de un tramo ya dicho sin que la voz arrastre de vuelta. */
    browseTo(i) { if (all) return; showPage(Math.min(pageOfSegment(pages, i), voicePage())); following = page === voicePage(); updateChrome(); },
    /** Tras girar el teléfono o cambiar de tamaño: lo que suena vuelve a verse, sin reconstruir nada. */
    refit() { if (following && !all) scrollTo(segEls[current], { force: true }); },
    notice(message, { canRetry = false } = {}) { noticeText.textContent = message || ''; retry.hidden = !canRetry; notice.hidden = !message; },
    showDone(on) { done.hidden = !on; if (on) scrollTo(done, { force: true }); },
    destroy() { dead = true; clearTimeout(settle); clearTimeout(spy); cancelAnimationFrame(overflowing); watch?.disconnect(); },
  };
  updateChrome();
  checkOverflow();
  return api;
}
