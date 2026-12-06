// Fechas: «Nuestra historia en el tiempo». Pinta los grupos mensuales dentro de sus años con el motor puro de dates-compose.js.
//
// · Cada mes es una superficie propia (fondo estable por mes) con su nombre, su cantidad real, fotos representativas y «Explorar mes».
// · Las posiciones salen de UNA pasada aritmética (layoutFlow: bandas en escritorio, empaquetado por el hueco más bajo en móvil) sobre alturas conocidas: sin medir el DOM, sin saltos.
// · «Frontera por bandas»: una banda de escritorio solo se muestra cuando se conocen las proporciones de los meses que su decisión mira
//   (hasta 8 meses de su año; `committed` de layoutFlow); así lo ya visible nunca se mueve. Mientras tanto, una superficie lavanda.
// · Miniaturas (wirePhoto → fitThumbUrl), nunca los originales; solo se descargan las fotos representativas (≤ 8 por mes).
// · Montaje por tandas (solo cuando la anterior terminó y el final está cerca), UN IntersectionObserver y UN ResizeObserver.
import { h } from '../utils/dom.js';
import { iconSvg } from '../components/icons.js';
import { wirePhoto, rawRatioOf, placeOf, describe, photoHref } from './card.js';
import { profileFor, colorOf, groupYears, pickReps, shownCount, FEATURED_FROM } from './dates-compose.js';
import { layoutFlow } from './dates-bands.js';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const TANDA = 60;                 // fotos individuales que se montan por tanda
const SKELETON_H = 220;
const GIVE_UP_MS = 12000;         // una foto que tarda más de esto no retiene al mes (se compone con la proporción de reserva)
const monthName = (g) => (g.undated ? 'Sin fecha' : String(g.label || '').replace(/ de \d{4}$/, ''));
const chevron = () => { const s = document.createElement('span'); s.className = 'gd-chev'; s.setAttribute('aria-hidden', 'true'); s.innerHTML = iconSvg('chevronRight'); return s; };

/**
 * @param {{ host:HTMLElement, months:object[], undated?:object|null, years?:number[], year?:string, onYear?:(y:string)=>void, onOpenMonth?:(g:object)=>void }} o
 */
export function createDatesView({ host, months, undated = null, years = [], year = '', onYear, onOpenMonth }) {
  let dead = false;
  let raf = 0;
  let io = null;
  let ro = null;
  let near = false;
  let lastSig = '';
  let lastWidth = 0;
  const timers = new Set();

  const sections = groupYears(months, undated);
  const entries = [];
  for (const s of sections) {
    entries.push({ type: 'year', label: s.label, undated: !!s.undated, mounted: false, ready: true, el: null });
    for (const g of s.months) entries.push({ type: 'month', g: s.undated ? { ...g, undated: true } : g, n: g.count ?? g.items.length, mounted: false, ready: false, K: 0, reps: [], tiles: [], more: null, section: null, ratios: [], waiting: 0, key: s.undated ? '-' : g.key });
  }
  let next = 0;                                       // entradas montadas

  /* ── Parte superior: identificación secundaria + selector de año ─────────────────────────── */
  const chips = h('div', { class: 'gd-years', role: 'group', 'aria-label': 'Ver un año' });
  const chip = (label, value) => h('button', { class: 'gd-yearchip', type: 'button', 'aria-pressed': String(String(year || '') === value), onClick: () => { if (String(year || '') !== value) onYear?.(value); } }, label);
  if (years.length) chips.append(chip('Todos los años', ''), ...years.map((y) => chip(String(y), String(y))));
  const top = h('div', { class: 'gd-top' }, h('p', { class: 'gd-kicker' }, 'Nuestra historia en el tiempo'), years.length ? chips : null);
  const flow = h('div', { class: 'gd-flow' });
  const skeleton = h('div', { class: 'gd-skeleton', 'aria-hidden': 'true' });
  const sentinel = h('div', { class: 'gd-sentinel', 'aria-hidden': 'true' });
  const root = h('div', { class: 'gd' }, top, flow, sentinel);
  host.append(root);
  flow.append(skeleton);

  /* ── Montaje de años y meses ──────────────────────────────────────────────────────────────── */
  const schedule = () => { if (!raf && !dead) raf = requestAnimationFrame(layout); };

  function settle(e) {
    e.waiting = Math.max(0, e.waiting - 1);
    if (!e.waiting && !e.ready) { e.ready = true; schedule(); }
  }

  function buildTiles(e, K) {
    for (const t of e.tiles) t.remove();
    e.more?.remove(); e.more = null;
    e.K = K;
    const idx = pickReps(e.g.items, K);
    e.reps = idx.map((i) => e.g.items[i]);
    e.waiting = 0; e.ready = false;
    const body = e.section.querySelector('.gd-month__body');
    const mobile = window.innerWidth < 640;
    const hidden = e.n - K;
    e.tiles = e.reps.map((item, i) => {
      const img = h('img', { class: 'gd-photo__img', alt: '' });
      const place = placeOf(item);
      const label = `${describe(item)}${i === K - 1 && hidden > 0 && e.g.undated ? `, y ${plural(hidden, 'recuerdo más', 'recuerdos más')}` : ''}`;
      const a = h('a', { class: 'gd-photo', href: photoHref(item), 'data-id': String(item.id), 'aria-label': label }, img,
        place ? h('span', { class: 'gd-photo__tag', 'aria-hidden': 'true' }, place) : null,
        i === K - 1 && hidden > 0 && e.g.undated ? h('span', { class: 'gd-more gd-more--in', 'aria-hidden': 'true' }, `+${hidden}`) : null);
      const known = rawRatioOf(item) > 0;
      if (!known) e.waiting += 1;
      let counted = known;
      const done = () => { if (!counted) { counted = true; settle(e); } };
      wirePhoto(img, item, mobile ? 300 : 380, { onMeasured: done, onBroken: () => { a.classList.add('is-broken'); done(); } });
      img.loading = 'eager';                                  // solo hay una tanda en curso: así la proporción llega aunque el mes aún no esté colocado
      return a;
    });
    body.append(...e.tiles);
    if (hidden > 0 && !e.g.undated) {
      e.more = h('button', { class: 'gd-more', type: 'button', 'aria-label': `Explorar ${e.g.label}: ${plural(hidden, 'recuerdo más', 'recuerdos más')}`, onClick: () => onOpenMonth?.(e.g) }, `+${hidden}`);
      body.append(e.more);
    }
    if (!e.waiting) e.ready = true;
    else {
      const t = setTimeout(() => { timers.delete(t); if (!dead && !e.ready) { e.waiting = 0; e.ready = true; schedule(); } }, GIVE_UP_MS);
      timers.add(t);
    }
  }

  function mountMonth(e, P) {
    const g = e.g;
    const name = monthName(g);
    const featured = e.n >= FEATURED_FROM;
    const count = featured ? `${e.n} recuerdos juntos` : plural(e.n, 'recuerdo', 'recuerdos');
    const go = g.undated ? null : h('button', { class: 'gd-month__go', type: 'button', 'aria-label': `Explorar ${g.label}: ${plural(e.n, 'recuerdo', 'recuerdos')}`, onClick: () => onOpenMonth?.(g) },
      h('span', { class: 'gd-go__txt' }, 'Explorar mes'), chevron());
    const head = h('header', { class: 'gd-month__head' }, h('h3', { class: 'gd-month__title' }, name), h('span', { class: 'gd-month__count' }, count), go);
    e.section = h('section', { class: 'gd-month is-pending', role: 'group', 'aria-label': `${g.undated ? 'Sin fecha' : g.label}, ${plural(e.n, 'recuerdo', 'recuerdos')}`, 'data-ctx': e.key, 'data-color': String(g.undated ? 0 : colorOf(g.key)) }, head, h('div', { class: 'gd-month__body' }));
    flow.append(e.section);
    buildTiles(e, shownCount(e.n, P));
  }

  function mountYear(e) {
    e.el = h('h2', { class: 'gd-year is-pending' }, h('span', { class: 'gd-year__label' }, e.label));
    flow.append(e.el);
  }

  let shownMounted = 0;
  const pendingMonths = () => entries.some((e) => e.type === 'month' && e.mounted && !e.ready);
  function mountMore() {
    if (dead || next >= entries.length) return;
    const P = profileFor(Math.floor(flow.clientWidth) || (window.innerWidth - 24));
    shownMounted = 0;
    while (next < entries.length && (shownMounted === 0 || shownMounted < TANDA)) {
      const e = entries[next];
      if (e.type === 'year') mountYear(e); else { mountMonth(e, P); shownMounted += e.K; }
      e.mounted = true; next += 1;
    }
    // un encabezado de año nunca queda al final de una tanda sin su primer mes
    while (next < entries.length && entries[next - 1].type === 'year') { const e = entries[next]; mountMonth(e, P); e.mounted = true; next += 1; }
    schedule();
  }
  /* Restauración de posición: Fechas monta por tandas, así que al volver de «Explorar mes» la página aún es más corta que el punto guardado.
     fillTo(px, cb) sigue montando (sin esperar al observador) hasta que la página llega a `px` o no queda nada, y entonces avisa una sola vez. */
  let want = 0;
  let onWant = null;
  function checkWant() {                                   // solo tras una pasada de colocación: antes la altura de la página aún no existe
    if (!want || pendingMonths()) return;
    if (next >= entries.length || flow.getBoundingClientRect().top + window.scrollY + flow.offsetHeight >= want) { const cb = onWant; want = 0; onWant = null; cb?.(); }
  }
  function maybeMore() { if ((near || want) && next < entries.length && !pendingMonths()) mountMore(); }

  /* ── Colocación (una sola pasada aritmética por cambio) ───────────────────────────────────── */
  function layout() {
    raf = 0;
    if (dead) return;
    const width = Math.floor(flow.clientWidth);
    if (width < 200) return;                               // oculto o sin medidas: el ResizeObserver avisará
    const P = profileFor(width);
    for (const e of entries) if (e.type === 'month' && e.mounted) { const K = shownCount(e.n, P); if (K !== e.K) buildTiles(e, K); }
    let lastReady = -1;
    for (let i = 0; i < entries.length; i += 1) { const e = entries[i]; if (!e.mounted || (e.type === 'month' && !e.ready)) break; lastReady = i; }
    const finalAll = lastReady === entries.length - 1;
    const blocks = [];
    for (let i = 0; i <= lastReady; i += 1) {
      const e = entries[i];
      blocks.push(e.type === 'year' ? { type: 'year', label: e.label } : { type: 'month', key: e.key, n: e.n, ratios: e.reps.map((it) => rawRatioOf(it) || 0) });
    }
    const sig = `${width}|${blocks.length}|${finalAll}|${entries.map((e) => (e.type === 'month' ? e.K : 0)).join('')}`;
    if (sig === lastSig) { checkWant(); maybeMore(); return; }
    lastSig = sig; lastWidth = width;
    const { placed, committed } = layoutFlow(blocks, P, { final: finalAll });
    const upto = committed;                                  // lo ya colocado es definitivo (la banda o el mes se deciden con los siguientes a la vista)
    let bottom = 0;
    for (let i = 0; i < entries.length; i += 1) {
      const e = entries[i];
      const el = e.type === 'year' ? e.el : e.section;
      if (!el) continue;
      const p = i < upto ? placed[i] : null;
      if (!p) {                                                  // aún sin colocar: oculto junto a lo último colocado, con tamaño nominal
        el.classList.add('is-pending');
        el.style.transform = `translate(0px, ${bottom}px)`; el.style.width = `${width}px`; el.style.height = '160px';
        if (e.type === 'month') for (const t of e.tiles) { t.style.left = '0px'; t.style.top = '0px'; t.style.width = '120px'; t.style.height = '90px'; }
        continue;
      }
      el.classList.remove('is-pending');
      el.style.transform = `translate(${p.x}px, ${p.y}px)`;
      el.style.width = `${p.w}px`;
      el.style.height = `${p.h}px`;
      bottom = Math.max(bottom, p.y + p.h);
      if (e.type === 'year') continue;
      el.dataset.kind = p.kind; el.dataset.span = String(p.span);
      el.style.setProperty('--gd-head', `${p.head}px`);
      el.style.setProperty('--gd-pad', `${P.pad}px`);
      el.style.setProperty('--gd-pg', `${P.pg}px`);
      el.dataset.size = p.inner < 250 ? 'narrow' : 'wide';
      const base = p.kind === 'strip' ? P.pad : P.pad + p.head;
      if (p.kind === 'strip') el.style.setProperty('--gd-strip', `${p.rects[0].w + 2 * P.pad}px`);
      for (const r of p.rects) {
        const t = e.tiles[r.i];
        if (!t) continue;
        t.style.left = `${P.pad + r.x}px`; t.style.top = `${base + r.y}px`; t.style.width = `${r.w}px`; t.style.height = `${r.h}px`;
        if (r.w >= 140 && r.h >= 90) t.dataset.tag = '1'; else delete t.dataset.tag;
        const pic = t.firstElementChild;                      // una foto más ancha que la miniatura (480 px) pide la versión grande, no una miniatura ampliada
        if (pic && pic.srcset && r.w > 440) { const sz = `${Math.round(r.w)}px`; if (pic.getAttribute('sizes') !== sz) pic.sizes = sz; }
        if (e.more && r.i === e.tiles.length - 1) { const m = e.more.style; m.left = t.style.left; m.top = t.style.top; m.width = t.style.width; m.height = t.style.height; }
      }
    }
    const more = !finalAll || upto < entries.length;
    skeleton.style.display = more ? '' : 'none';
    if (more) { skeleton.style.transform = `translateY(${bottom + (bottom ? P.gap : 0)}px)`; skeleton.style.height = `${SKELETON_H}px`; }
    flow.style.height = `${bottom + (more ? (bottom ? P.gap : 0) + SKELETON_H : 0)}px`;
    checkWant();
    maybeMore();
  }

  /* ── Observadores ─────────────────────────────────────────────────────────────────────────── */
  function connect() {
    if (typeof ResizeObserver === 'function' && !ro) {
      ro = new ResizeObserver(() => { if (Math.floor(flow.clientWidth) !== lastWidth) { lastSig = ''; schedule(); } });
      ro.observe(flow);
    }
    if (typeof IntersectionObserver === 'function' && !io) {
      io = new IntersectionObserver((list) => { near = list.some((x) => x.isIntersecting); if (near) maybeMore(); }, { rootMargin: '0px 0px 1200px 0px' });
      io.observe(sentinel);
    }
  }
  function disconnect() { io?.disconnect(); io = null; ro?.disconnect(); ro = null; }

  connect();
  near = true;                                             // la primera tanda se monta sin esperar al observador
  mountMore();

  const find = (id) => root.querySelector(`a.gd-photo[data-id="${CSS.escape(String(id))}"]`);
  return {
    pause() { disconnect(); if (raf) { cancelAnimationFrame(raf); raf = 0; } },
    resume() { connect(); lastSig = ''; schedule(); },
    getCard: find,
    revealItem: find,
    fillTo(px, cb) {
      if (dead) return;
      want = px; onWant = cb || null;
      const t = setTimeout(() => { timers.delete(t); if (want === px && onWant === (cb || null)) { const f = onWant; want = 0; onWant = null; f?.(); } }, 8000);   // tope: nunca queda esperando
      timers.add(t);
      schedule();
    },
    destroy() {
      dead = true; disconnect();
      if (raf) cancelAnimationFrame(raf);
      for (const t of timers) clearTimeout(t);
      timers.clear();
      root.remove();
    },
  };
}
