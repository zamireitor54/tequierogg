// Mediciones dirigidas de Cartas 2.0 (Misión 04). No es una prueba de aprobado/suspenso salvo por Inicio (no debe cargar la vista, el lector, los estilos ni el
// servicio de Cartas). Imprime números: peticiones y bytes al entrar en Cartas, nodos del DOM por pantalla, tiempo hasta pintar la portada,
// y temporizadores / observadores / oyentes que quedan vivos al salir de Cartas. Uso:
//   bash tools/chrome-lock.sh node tests/e2e/letters-measure.mjs
import { launch } from './lib/harness.mjs';

const NOW = '2026-12-02T20:00:00.000Z';
const SESSION = { 'zamge-intro-seen': '1' };
const COUNTERS = `
  (() => {
    const c = window.__c = { timeouts: new Set(), intervals: new Set(), raf: new Set(), io: 0, mo: 0, ro: 0, listeners: {} };
    const st = window.setTimeout, ct = window.clearTimeout, si = window.setInterval, ci = window.clearInterval, raf = window.requestAnimationFrame, caf = window.cancelAnimationFrame;
    window.setTimeout = (fn, ms, ...a) => { const id = st(() => { c.timeouts.delete(id); fn(...a); }, ms); c.timeouts.add(id); return id; };
    window.clearTimeout = (id) => { c.timeouts.delete(id); ct(id); };
    window.setInterval = (fn, ms, ...a) => { const id = si(fn, ms, ...a); c.intervals.add(id); return id; };
    window.clearInterval = (id) => { c.intervals.delete(id); ci(id); };
    window.requestAnimationFrame = (fn) => { const id = raf((t) => { c.raf.delete(id); fn(t); }); c.raf.add(id); return id; };
    window.cancelAnimationFrame = (id) => { c.raf.delete(id); caf(id); };
    for (const [name, key] of [['IntersectionObserver', 'io'], ['MutationObserver', 'mo'], ['ResizeObserver', 'ro']]) {
      const Orig = window[name]; if (!Orig) continue;
      window[name] = class extends Orig { constructor(...a) { super(...a); this.__live = true; c[key] += 1; } disconnect() { if (this.__live) { this.__live = false; c[key] -= 1; } super.disconnect(); } };
    }
    const add = EventTarget.prototype.addEventListener, rem = EventTarget.prototype.removeEventListener;
    const keyOf = (t, type) => (t === window ? 'window' : t === document ? 'document' : null) && (t === window ? 'window:' : 'document:') + type;
    const seen = new WeakMap();
    EventTarget.prototype.addEventListener = function (type, fn, opts) { const k = keyOf(this, type); if (k && fn) { const set = seen.get(this) || new Set(); const id = k + '|' + (fn.__id ||= Math.random()) + '|' + (typeof opts === 'object' ? !!opts.capture : !!opts); if (!set.has(id)) { set.add(id); seen.set(this, set); c.listeners[k] = (c.listeners[k] || 0) + 1; } } return add.call(this, type, fn, opts); };
    EventTarget.prototype.removeEventListener = function (type, fn, opts) { const k = keyOf(this, type); if (k && fn) { const set = seen.get(this); const id = k + '|' + fn.__id + '|' + (typeof opts === 'object' ? !!opts.capture : !!opts); if (set?.delete(id)) c.listeners[k] -= 1; } return rem.call(this, type, fn, opts); };
    window.__snap = () => ({ timeouts: c.timeouts.size, intervals: c.intervals.size, raf: c.raf.size, io: c.io, mo: c.mo, ro: c.ro, listeners: Object.fromEntries(Object.entries(c.listeners).filter(([, n]) => n > 0)) });
    new MutationObserver((_, o) => { const home = document.querySelector('section[data-view=cartas] .lt-home'); if (home && !window.__tHome) window.__tHome = Math.round(performance.now()); }).observe(document, { subtree: true, childList: true });
  })();`;

const fmt = (n) => `${(n / 1024).toFixed(1)} KB`;
let pg = await launch({ gzip: true });
let exit = 0;
try {
  await pg.viewport(1440, 900, { dpr: 1 });

  /* 1. Inicio no carga la vista, el lector, los estilos ni el servicio de Cartas (solo sus módulos sin DOM) */
  await pg.prepare({ now: NOW, session: SESSION });
  await pg.goto('/');
  await pg.waitFor("document.querySelector('#home-msg:not([data-state=loading])')", 15000).catch(() => {});
  await pg.sleep(1500);
  const home = pg.network();
  const fromLetters = home.list.filter((r) => /\/app\/(letters\/|design-system\/letters)/.test(r.url));
  console.log(`Inicio: ${home.requests} peticiones, ${fmt(home.bytes)}; de Cartas: ${fromLetters.map((r) => r.url.replace(/^.*\/app\//, 'app/')).join(', ') || 'ninguna'}`);
  // Inicio puede usar los módulos SIN DOM de Cartas (fechas, contenido, catálogo, modelo del lector y el cargador de cartas nuevas) pero NO la vista,
  // el lector, los estilos, el servicio de cartas nuevas ni su vista/editor: eso solo se pide al entrar en Cartas o al abrir una carta.
  const heavy = fromLetters.filter((r) => /\/app\/letters\/(index|reader|reader-overlay|styles|letter-service|new-letters-data|new-letters-view|editor|home-view|calendar-view|collection-view|results-view)\.js|design-system\/letters/.test(r.url));
  console.log(`  ${heavy.length ? 'FALLO' : 'OK'}  Inicio no carga la vista, el lector, los estilos ni el servicio de Cartas${heavy.length ? `: ${heavy.map((r) => r.url.replace(/^.*\/app\//, 'app/')).join(', ')}` : ''}`);
  if (heavy.length) exit = 1;

  /* 2. Entrar en Cartas desde Inicio (navegación de la aplicación, como el usuario) */
  await pg.prepare({ now: NOW, session: SESSION, script: COUNTERS });
  await pg.goto('/');
  await pg.waitFor("document.querySelector('#home-msg:not([data-state=loading])')", 15000).catch(() => {});
  await pg.sleep(2000);
  const before = await pg.eval('window.__snap()');
  const baseline = pg.network().list.length;
  const baseNodes = await pg.eval('document.querySelectorAll("*").length');
  pg.clearRequests();
  await pg.eval('window.__tHome = 0; window.__tClick = performance.now()');
  await pg.click('.zg-nav-top [data-nav=cartas]');
  await pg.waitFor("document.querySelector('section[data-view=cartas] .lt-home')", 15000);
  const paintMs = (await pg.eval('window.__tHome')) - (await pg.eval('window.__tClick'));
  await pg.sleep(1200);
  const net = pg.network();
  const added = net.list.slice(baseline).filter((r) => r.url.startsWith(pg.origin));
  const letters = added.filter((r) => /\/app\/(letters\/|design-system\/letters)/.test(r.url));
  const bytes = (list) => list.reduce((s, r) => s + (r.bytes || 0), 0);
  console.log(`Entrar en Cartas desde Inicio: ${added.length} peticiones nuevas, ${fmt(bytes(added))} (gzip); de ellas Cartas: ${letters.length} (${fmt(bytes(letters))})`);
  for (const r of letters) console.log(`    ${r.url.replace(/^.*\/app\//, 'app/').padEnd(48)} ${fmt(r.bytes || 0)}`);
  console.log(`  tiempo desde el clic hasta que la portada existe en el DOM: ≈ ${paintMs} ms (sin limitar CPU ni red; incluye el desplazamiento y el envío del clic de la prueba)`);
  console.log(`  peticiones a Supabase desde el clic (sin sesión): ${pg.requests.filter((r) => /(rest|auth|storage)\/v1/.test(r.url || r.path || '')).length}`);

  /* 3. Nodos del DOM por pantalla */
  const nodes = async (label, hash, sel) => {
    await pg.goto('/' + hash);
    await pg.waitFor(`document.querySelector(${JSON.stringify(sel)})`, 15000);
    await pg.sleep(500);
    const n = await pg.eval("document.querySelectorAll('section[data-view=cartas] *').length");
    const all = await pg.eval('document.querySelectorAll("*").length');
    console.log(`  DOM · ${label.padEnd(28)} ${String(n).padStart(5)} nodos en la vista (${all} en todo el documento)`);
  };
  console.log(`DOM: Inicio ${baseNodes} nodos en todo el documento`);
  await nodes('portada', '#/cartas', 'section[data-view=cartas] .lt-home');
  await nodes('calendario', '#/cartas?col=chapter-one', 'section[data-view=cartas] .lt-cal');
  await nodes('lista primer capítulo (365)', '#/cartas?col=chapter-one&v=lista', 'section[data-view=cartas] .lt-chapter-list');
  await nodes('100 razones', '#/cartas?col=reasons', 'section[data-view=cartas] .lt-reason');
  await nodes('notitas (50)', '#/cartas?col=love-notes', 'section[data-view=cartas] .lt-note');

  /* 4. Tiempo hasta pintar la portada (carga directa) + LCP/CLS */
  const samples = [];
  for (let i = 0; i < 3; i += 1) {
    await pg.prepare({ now: NOW, session: SESSION, script: COUNTERS });
    await pg.goto('/#/cartas');
    await pg.waitFor("document.querySelector('section[data-view=cartas] .lt-home')", 15000);
    await pg.sleep(800);
    const m = JSON.parse(await pg.eval('JSON.stringify({ home: window.__tHome, fcp: window.__perf.fcp, lcp: window.__perf.lcp, cls: window.__perf.cls, long: window.__perf.long.length })'));
    samples.push(m);
  }
  await pg.prepare({ now: NOW, session: SESSION, script: COUNTERS });
  await pg.goto('/');
  await pg.sleep(1500);
  const homeCls = await pg.eval('window.__perf.cls');
  console.log(`Referencia: Inicio, CLS ${homeCls.toFixed(3)}`);
  console.log(`Portada en carga directa (3 muestras; sin limitar CPU ni red): ${samples.map((s) => `portada ${s.home} ms · FCP ${s.fcp} · LCP ${s.lcp} · CLS ${s.cls.toFixed(3)} · tareas largas ${s.long}`).join(' | ')}`);

  /* 5. Lo que queda vivo al salir de Cartas */
  await pg.prepare({ now: NOW, session: SESSION, script: COUNTERS });
  await pg.goto('/');
  await pg.waitFor("document.querySelector('#home-msg:not([data-state=loading])')", 15000).catch(() => {});
  await pg.sleep(1500);
  const homeBefore = await pg.eval('window.__snap()');
  await pg.click('.zg-nav-top [data-nav=cartas]');
  await pg.waitFor("document.querySelector('section[data-view=cartas] .lt-home')", 15000);
  await pg.sleep(500);
  await pg.click('section[data-view=cartas] [data-chapter-cta="chapter-one"]');
  await pg.waitFor("document.querySelector('section[data-view=cartas] .lt-cal')", 8000);
  await pg.click('section[data-view=cartas] [data-date="2026-11-10"]');
  await pg.sleep(400);
  const inside = await pg.eval('window.__snap()');
  await pg.click('.zg-nav-top [data-nav=home]');
  await pg.waitFor("!document.querySelector('section[data-view=cartas]') || document.querySelector('section[data-view=cartas]').hidden", 8000);
  await pg.sleep(3500);
  const after = await pg.eval('window.__snap()');
  const diff = (a, b) => JSON.stringify(Object.fromEntries(Object.keys({ ...a, ...b }).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => [k, `${JSON.stringify(a[k])} → ${JSON.stringify(b[k])}`])));
  console.log(`Estado vivo en Inicio antes de entrar: ${JSON.stringify(homeBefore)}`);
  console.log(`Estado vivo dentro de Cartas (calendario):  ${JSON.stringify(inside)}`);
  console.log(`Estado vivo de vuelta en Inicio (3,5 s):    ${JSON.stringify(after)}`);
  console.log(`  diferencia (Inicio antes → Inicio después de visitar Cartas): ${diff(homeBefore, after)}`);
  console.log(`  consola: ${JSON.stringify(pg.consoleLog.filter((c) => ['exception', 'error', 'log-error'].includes(c.kind)).slice(0, 3))}`);
} finally { await pg.close(); }
process.exit(exit);
