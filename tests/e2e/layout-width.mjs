// Ancho general y cabecera consistentes (ZAMGE 2.0 · Layout). Uso:  bash tools/chrome-lock.sh node tests/e2e/layout-width.mjs
// Datos simulados (arnés). Para cada ruta y ancho, con carga limpia (como un enlace directo), mide con getBoundingClientRect y comprueba:
//   A. Cabecera: la x izquierda del logo y la x derecha del botón de perfil son las MISMAS en las 9 rutas (nada se mueve al cambiar de sección),
//      los márgenes exteriores están equilibrados y el contenido cabe sin desbordamiento horizontal.
//   B. Contenido: las vistas `wide` ocupan el mismo ancho que la cabecera (y que Inicio); `read`/`form` quedan centradas, con ancho de lectura
//      razonable (680–840 px) y dentro del contenedor `wide`; el atributo `data-layout` de la raíz de la vista y de <html> es el esperado.
//   C. Inicio no cambia: sus cajas son las mismas antes y después de visitar el resto de vistas (Inicio → Recuerdos → Cartas → Más →
//      Lugares → Inicio) y la cabecera no se mueve en ninguna de esas navegaciones.
//   D. API de variantes: ctx.router.setLayout en caliente (immersive/read/form/wide), modificadores del contenedor, valor inválido ignorado, restablecimiento al volver a la vista.
// Variables opcionales:  LAYOUT_LABEL=before|after (nombre de la salida, por defecto «after»), LAYOUT_SHOTS=1 (capturas de las 9 rutas a 390/1440/1920),
// LAYOUT_SNAPSHOT=1 (instantánea determinista de Inicio a 390/1440/1920: cajas + captura, para compararla entre versiones del CSS; «only» = solo eso),
// LAYOUT_PART=api (solo la parte D, rápida),
// LAYOUT_ROOT=<carpeta> (sirve otra copia del sitio, p. ej. `git archive HEAD` extraído, para sacar la instantánea «antes»).
// Salidas (ignoradas por git): .artifacts/runs/<ejecución>/layout/<label>/
import fs from 'node:fs';
import path from 'node:path';
import { launch, REPO, outDir } from './lib/harness.mjs';

const LABEL = process.env.LAYOUT_LABEL || 'after';
const SHOTS = process.env.LAYOUT_SHOTS === '1';
const SNAPSHOT = process.env.LAYOUT_SNAPSHOT === '1' || process.env.LAYOUT_SNAPSHOT === 'only';
const ONLY_SNAPSHOT = process.env.LAYOUT_SNAPSHOT === 'only';
const ONLY_API = process.env.LAYOUT_PART === 'api';
const OUT = outDir('layout', LABEL);

// `box`: elementos cuyo contenedor (caja de contenido) debe alinearse con el esperado para la variante de la ruta.
const ROUTES = [
  { hash: '', view: 'home', layout: 'wide', boxes: ['.home-wrap'] },
  { hash: '#/recuerdos', view: 'recuerdos', layout: 'wide', boxes: ['.gv'] },
  { hash: '#/cartas', view: 'cartas', layout: 'wide', boxes: ['.zg-container'] },
  { hash: '#/mas', view: 'mas', layout: 'wide', boxes: ['.zg-container'] },
  { hash: '#/lugares', view: 'lugares', layout: 'wide', boxes: ['.zg-container'] },
  { hash: '#/tiempo', view: 'tiempo', layout: 'read', boxes: ['.zg-container'] },
  { hash: '#/experiencias', view: 'experiencias', layout: 'read', boxes: ['.zg-container'] },
  { hash: '#/ajustes', view: 'ajustes', layout: 'form', boxes: ['.zg-container'] },
];
const SIZES = [[320, 640, true], [360, 780, true], [390, 844, true], [430, 932, true], [768, 1024, false], [1024, 768, false], [1280, 720, false], [1440, 900, false], [1920, 1080, false], [2560, 1300, false]];
const PAGE_MAX = 1840;
// Margen lateral de la vista wide (el de Inicio aprobado): 12 (< 340), 16 (< 768), 24 (< 1400), 32 (< 1700), 44.
const gutterFor = (w) => (w < 340 ? 12 : w < 768 ? 16 : w < 1400 ? 24 : w < 1700 ? 32 : 44);
const wideBox = (w) => { const g = gutterFor(w); const outer = Math.min(w, PAGE_MAX + 2 * g); const l = (w - outer) / 2 + g; return { l, r: w - l }; };

// Medición dentro de la página: cabecera + cajas de contenido de la vista visible.
const measure = (view, boxes) => `JSON.stringify((() => {
  const num = (v) => parseFloat(v) || 0;
  const root = document.querySelector('[data-view=${view}]');
  const cb = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); const c = getComputedStyle(e); return { l: r.left + num(c.paddingLeft) + num(c.borderLeftWidth), r: r.right - num(c.paddingRight) - num(c.borderRightWidth) }; };
  const rect = (s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, w: r.width }; };
  const cs = getComputedStyle(document.documentElement);
  const title = root && root.querySelector('h1, .gv-title, .home-title');
  return {
    logo: rect('.zg-logo__mark'), account: rect('#zg-btn-account'), bell: rect('#zg-btn-notifications'), nav: rect('.zg-nav-top'),
    barBox: cb(document.querySelector('.zg-header__bar')),
    boxes: ${JSON.stringify(boxes)}.map((s) => cb(root && root.querySelector(s))),
    title: title ? title.getBoundingClientRect().left : null,
    scrollW: document.documentElement.scrollWidth, innerW: innerWidth,
    layoutRoot: root ? root.dataset.layout || null : null, layoutHtml: document.documentElement.dataset.layout || null,
    readMax: num(cs.getPropertyValue('--zg-read-max')), formMax: num(cs.getPropertyValue('--zg-form-max')),
  };
})())`;

const viewReady = (view) => `document.querySelector('[data-view=${view}]') && !document.querySelector('[data-view=${view}]').hidden && !document.querySelector('[data-view=${view}] .zg-loading')`;
const homeReady = "document.querySelector('#home-msg:not([data-state=loading])') && document.querySelector('#home-time-sub').textContent.trim()";
const near = (a, b, tol = 1) => a != null && b != null && Math.abs(a - b) <= tol;

const pg = await launch({ gzip: true, ...(process.env.LAYOUT_ROOT ? { root: process.env.LAYOUT_ROOT } : {}) });
const problems = [];
let checks = 0;
const check = (ok, label) => { checks += 1; if (!ok) { problems.push(label); console.log('  ✗', label); } };
const table = {};   // «ruta@ancho» → mediciones (se guardan para comparar versiones)

try {
  /* ── A + B: 9 rutas × anchos ─────────────────────────────────────────────────────────────── */
  for (const [w, h, mobile] of ONLY_SNAPSHOT || ONLY_API ? [] : SIZES) {
    await pg.viewport(w, h, { dpr: 1, mobile });
    await pg.prepare({});
    let ref = null;   // cabecera de la primera ruta de este ancho
    const wide = wideBox(w);
    for (const r of ROUTES) {
      const tag = `${w}px ${r.hash || '#/'}`;
      await pg.goto(`/${r.hash}`);
      await pg.waitFor(r.view === 'home' ? homeReady : viewReady(r.view), 20000).catch(() => {});
      await pg.sleep(r.view === 'home' ? 500 : 800);
      const m = JSON.parse(await pg.eval(measure(r.view, r.boxes)));
      table[`${r.view}@${w}`] = m;
      if (!m.logo || !m.account) { check(false, `${tag}: no se encontró la cabecera`); continue; }
      check(m.scrollW <= m.innerW, `${tag}: desbordamiento horizontal (scrollWidth ${m.scrollW} > ${m.innerW})`);
      // A. cabecera estable y equilibrada
      ref ||= m;
      check(near(m.logo.l, ref.logo.l) && near(m.account.r, ref.account.r) && near(m.bell.l, ref.bell.l), `${tag}: la cabecera se mueve respecto a Inicio (logo ${m.logo.l} vs ${ref.logo.l}, perfil ${m.account.r} vs ${ref.account.r})`);
      if (m.nav && ref.nav && w >= 1024) check(near(m.nav.l, ref.nav.l) && near(m.nav.r, ref.nav.r), `${tag}: la navegación superior se mueve (${m.nav.l}-${m.nav.r} vs ${ref.nav.l}-${ref.nav.r})`);
      check(near(m.logo.l, w - m.account.r), `${tag}: márgenes de la cabecera desiguales (izq ${m.logo.l}, der ${w - m.account.r})`);
      check(near(m.logo.l, wide.l) && near(m.account.r, wide.r), `${tag}: la cabecera no usa el contenedor wide (${m.logo.l}…${m.account.r} vs ${wide.l}…${wide.r})`);
      // B. contenido según la variante
      check(m.layoutRoot === r.layout && m.layoutHtml === r.layout, `${tag}: data-layout = ${m.layoutRoot}/${m.layoutHtml} (esperada ${r.layout})`);
      if (r.layout !== 'wide') check(m.readMax >= 680 && m.formMax >= 680 && m.readMax <= 840 && m.formMax <= 840, `${tag}: ancho de lectura fuera de 680–840 (read ${m.readMax}, form ${m.formMax})`);
      const max = r.layout === 'read' ? m.readMax : r.layout === 'form' ? m.formMax : PAGE_MAX;
      const exp = r.layout === 'wide' ? wide : (() => { const cw = Math.min(wide.r - wide.l, max); const c = w / 2; return { l: c - cw / 2, r: c + cw / 2 }; })();
      r.boxes.forEach((sel, i) => {
        const b = m.boxes[i];
        check(!!b, `${tag}: no existe ${sel}`);
        if (!b) return;
        check(near(b.l, exp.l) && near(b.r, exp.r), `${tag}: ${sel} ocupa ${b.l.toFixed(1)}…${b.r.toFixed(1)} y debería ocupar ${exp.l.toFixed(1)}…${exp.r.toFixed(1)} (${r.layout})`);
        if (r.layout !== 'wide') check(near(b.l, w - b.r), `${tag}: ${sel} no está centrado (izq ${b.l.toFixed(1)}, der ${(w - b.r).toFixed(1)})`);
      });
      if (SHOTS && [390, 1440, 1920].includes(w)) await pg.shot(path.join(OUT, `${r.view}-${w}.png`), { force: true });
    }
    console.log(`${w}px: hecho`);
  }

  /* ── C. Inicio no cambia al visitar otras vistas ──────────────────────────────────────────── */
  const HOME_SELS = ['.home-wrap', '.home-bento', '.home-top', '.home-msg', '.home-cal', '.home-hero', '.home-photo__frame', '.home-side', '.home-time', '.home-world', '.home-books', '.home-details', '.home-footer'];
  const homeBoxes = async () => JSON.parse(await pg.eval(`JSON.stringify(${JSON.stringify(HOME_SELS)}.map((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return [s, r.left + scrollX, r.top + scrollY, r.width, r.height]; }))`));
  const headerNow = async () => JSON.parse(await pg.eval(`JSON.stringify({ l: document.querySelector('.zg-logo__mark').getBoundingClientRect().left, r: document.querySelector('#zg-btn-account').getBoundingClientRect().right })`));
  const SEQ = ['#/recuerdos', '#/cartas', '#/mas', '#/lugares', '#/'];
  for (const [w, h, mobile] of ONLY_SNAPSHOT || ONLY_API ? [] : [[1440, 900, false], [1920, 1080, false], [390, 844, true]]) {
    await pg.viewport(w, h, { dpr: 1, mobile });
    await pg.prepare({ reducedMotion: true });
    await pg.goto('/');
    await pg.waitFor(homeReady, 20000);
    await pg.sleep(500);
    const first = await homeBoxes();
    const hdr0 = await headerNow();
    for (const hash of SEQ) {
      await pg.eval(`location.hash = ${JSON.stringify(hash)}`);
      const view = hash === '#/' ? 'home' : hash.slice(2);
      await pg.waitFor(view === 'home' ? homeReady : viewReady(view), 20000).catch(() => {});
      await pg.sleep(700);
      const hdr = await headerNow();
      check(near(hdr.l, hdr0.l) && near(hdr.r, hdr0.r), `${w}px Inicio → … → ${hash}: la cabecera se movió (${hdr.l}…${hdr.r} vs ${hdr0.l}…${hdr0.r})`);
    }
    const last = await homeBoxes();
    const diffs = first.map((a, i) => { const b = last[i]; if (!a || !b) return a || b ? `${(a || b)[0]}: falta` : null; const d = [1, 2, 3, 4].some((k) => Math.abs(a[k] - b[k]) > 0.5); return d ? `${a[0]}: ${a.slice(1).map((n) => n.toFixed(1))} → ${b.slice(1).map((n) => n.toFixed(1))}` : null; }).filter(Boolean);
    check(diffs.length === 0, `${w}px Inicio cambió tras visitar otras vistas: ${diffs.join(' | ')}`);
    const wrap = last[0];
    check(wrap && wrap[3] <= PAGE_MAX + 2 * gutterFor(w) + 0.5, `${w}px Inicio supera el ancho máximo (${wrap && wrap[3]})`);
    console.log(`${w}px: Inicio estable tras la secuencia completa`);
  }

  /* ── D. API de variantes (router.setLayout, modificadores, restablecimiento) ───────────────── */
  if (!ONLY_SNAPSHOT) {
    const [w, h] = [1440, 900];
    await pg.viewport(w, h, { dpr: 1 });
    await pg.prepare({});
    await pg.goto('/#/mas');
    await pg.waitFor(viewReady('mas'), 20000);
    await pg.sleep(400);
    const setLayout = (v) => pg.eval(`import('/app/router/router.js').then((m) => m.getRouter().setLayout(${JSON.stringify(v)}))`).then(() => pg.sleep(120));
    const state = async () => JSON.parse(await pg.eval(`JSON.stringify((() => {
      const e = document.querySelector('[data-view=mas] .zg-container'); const r = e.getBoundingClientRect(); const c = getComputedStyle(e); const cs = getComputedStyle(document.documentElement);
      return { l: r.left + parseFloat(c.paddingLeft), r: r.right - parseFloat(c.paddingRight), root: document.querySelector('[data-view=mas]').dataset.layout, html: document.documentElement.dataset.layout,
        logo: document.querySelector('.zg-logo__mark').getBoundingClientRect().left, account: document.querySelector('#zg-btn-account').getBoundingClientRect().right, read: parseFloat(cs.getPropertyValue('--zg-read-max')), form: parseFloat(cs.getPropertyValue('--zg-form-max')) };
    })())`));
    const wide = wideBox(w);
    const cases = [['immersive', { l: 0, r: w }], ['read', null], ['form', null], ['wide', wide]];
    for (const [variant, exp0] of cases) {
      await setLayout(variant);
      const st = await state();
      const max = variant === 'read' ? st.read : st.form;
      const exp = exp0 || { l: w / 2 - max / 2, r: w / 2 + max / 2 };
      check(st.root === variant && st.html === variant, `setLayout('${variant}'): data-layout = ${st.root}/${st.html}`);
      check(near(st.l, exp.l) && near(st.r, exp.r), `setLayout('${variant}'): el contenedor ocupa ${st.l.toFixed(1)}…${st.r.toFixed(1)} y debería ocupar ${exp.l.toFixed(1)}…${exp.r.toFixed(1)}`);
      check(near(st.logo, wide.l) && near(st.account, wide.r), `setLayout('${variant}'): la cabecera se movió (${st.logo}…${st.account})`);
    }
    // Una pieza de una vista inmersiva puede alinearse con la cabecera con el modificador --wide
    await setLayout('immersive');
    await pg.eval(`document.querySelector('[data-view=mas] .zg-container').classList.add('zg-container--wide')`);
    const forced = await state();
    check(near(forced.l, wide.l) && near(forced.r, wide.r), `zg-container--wide dentro de immersive: ${forced.l}…${forced.r} (esperado ${wide.l}…${wide.r})`);
    await pg.eval(`document.querySelector('[data-view=mas] .zg-container').classList.remove('zg-container--wide')`);
    // Un valor desconocido se ignora
    await setLayout('inventada');
    check((await state()).root === 'immersive', 'setLayout con un valor desconocido no cambia la variante');
    // Al volver a mostrar la vista se restablece la variante declarada (Más = wide)
    await pg.eval("location.hash = '#/ajustes'"); await pg.waitFor(viewReady('ajustes'), 20000); await pg.sleep(300);
    check((await pg.eval("document.documentElement.dataset.layout")) === 'form', 'Configuración declara form');
    await pg.eval("location.hash = '#/mas'"); await pg.waitFor(viewReady('mas'), 20000); await pg.sleep(300);
    const back = await state();
    check(back.root === 'wide' && back.html === 'wide' && near(back.l, wide.l) && near(back.r, wide.r), `al volver a Más se restablece wide (${back.root}/${back.html}, ${back.l}…${back.r})`);
    console.log('API de variantes: hecho');
  }

  /* ── Instantánea determinista de Inicio (comparar entre versiones: ver LAYOUT_SNAPSHOT) ───────── */
  if (SNAPSHOT) {
    const frozen = `(() => { const R = Date, T = Date.UTC(2026, 5, 15, 20, 30, 0); class D extends R { constructor(...a) { if (a.length === 0) super(T); else super(...a); } static now() { return T; } } window.Date = D;
      try { localStorage.removeItem('zamge.hero.last'); } catch (e) {}
      let s = 20260615; Math.random = () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; })();`;
    const snap = {};
    for (const [w, h, mobile] of [[1440, 900, false], [1920, 1080, false], [390, 844, true]]) {
      await pg.viewport(w, h, { dpr: 1, mobile });
      await pg.prepare({ reducedMotion: true, script: frozen });
      await pg.goto('/');
      await pg.waitFor(homeReady, 20000);
      await pg.sleep(1800);
      snap[w] = await homeBoxes();
      snap[`${w}-header`] = await headerNow();
      await pg.shot(path.join(OUT, `home-${w}.png`), { force: true });
    }
    fs.writeFileSync(path.join(OUT, 'home-boxes.json'), JSON.stringify(snap, null, 1));
    console.log('Instantánea de Inicio guardada en', OUT);
  }
} finally { await pg.close(); }

fs.writeFileSync(path.join(OUT, 'measure.json'), JSON.stringify(table));
console.log(`\n${checks} comprobaciones, ${problems.length} problema(s).`);
process.exit(problems.length ? 1 : 0);
