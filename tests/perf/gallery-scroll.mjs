// Escenario P01-A: Recuerdos con N recuerdos — carga inicial, recorrido completo del mosaico y estado residual.
// Uso:  node tests/perf/gallery-scroll.mjs --n=200 --v2=0 --transforms=fail --profile=phone_mid --net=none --label=base [--root=ruta] [--speed=1800] [--maxMs=90000]
//   --transforms=fail  proyecto SIN transformaciones de imagen (las históricas caen al ORIGINAL de varios MB)
//   --v2=0.0..1        fracción de recuerdos con derivados propios (fotos subidas con 2.0)
// Mide: tiempo hasta la primera tarjeta visible y su imagen, bytes/peticiones de imágenes, CPU (tareas, scripts, layout, estilos, proceso
// del renderizador), fotogramas durante el recorrido, DOM, memoria y megapíxeles decodificados, y el residuo tras volver arriba + GC.
import fs from 'node:fs';
import { startLab, delta, saveResult } from './lib/lab.mjs';

const arg = Object.fromEntries(process.argv.slice(2).map((a) => { const m = /^--([^=]+)(?:=(.*))?$/.exec(a); return m ? [m[1], m[2] ?? '1'] : [a, '1']; }));
const num = (k, d) => (arg[k] === undefined ? d : Number(arg[k]));
const cfg = { n: num('n', 54), v2: num('v2', 0), transforms: arg.transforms || 'fail', profile: arg.profile || 'desktop', net: arg.net || 'none', label: arg.label || 'run', speed: num('speed', 1800), maxMs: num('maxMs', 90000), root: arg.root || undefined, years: num('years', 3), trace: arg.trace !== undefined, traceAfterMs: num('traceAfterMs', 10000), traceMs: num('traceMs', 6000), css: arg.css || '', js: arg.js || '', mix: arg.mix || 'phone' };

const lab = await startLab({ mix: cfg.mix, n: cfg.n, v2: cfg.v2, years: cfg.years, transforms: cfg.transforms, profile: cfg.profile, net: cfg.net, root: cfg.root, extraCss: cfg.css ? fs.readFileSync(cfg.css, 'utf8') : '', extraJs: cfg.js ? fs.readFileSync(cfg.js, 'utf8') : '' });
const { pg } = lab;
const out = { cfg, system: {}, phases: {} };
try {
  out.system.before = await lab.system();
  await pg.goto('/index.html#/recuerdos');
  const tFirstCard = await lab.timeUntil(`document.querySelector('.gg-grid .gg-card:not(.is-pending)')`, 60000);
  const tFirstImg = await lab.timeUntil(`[...document.querySelectorAll('.gg-grid .gg-card:not(.is-pending) img')].some((i) => i.complete && i.naturalWidth > 0)`, 60000);
  const tTwelve = await lab.timeUntil(`document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length >= 12`, 60000);
  await pg.sleep(2500);
  const s0 = await lab.snap('carga');
  out.phases.load = { tFirstCardMs: tFirstCard, tFirstImageMs: tFirstImg, tTwelveCardsMs: tTwelve, snap: s0 };

  // Recorrido completo (desplazamiento continuo a `speed` px/s hasta el final del mosaico montado; repite mientras se monten tandas nuevas).
  await lab.framesStart();
  const t0 = Date.now();
  const legs = [];
  let lastH = 0;
  let traced = null; let tracing = false; let traceT0 = 0;
  for (let i = 0; i < 400 && Date.now() - t0 < cfg.maxMs; i += 1) {
    if (cfg.trace && !tracing && !traced && Date.now() - t0 >= cfg.traceAfterMs) { await lab.traceStart(); tracing = true; traceT0 = Date.now(); }
    if (tracing && Date.now() - traceT0 >= cfg.traceMs) { traced = await lab.traceStop(); tracing = false; }
    const leg = await lab.autoScroll(cfg.speed, 1e9, Math.max(2000, cfg.maxMs - (Date.now() - t0)));
    legs.push(leg);
    await pg.sleep(350);                                  // deja montar la siguiente tanda
    const h = await pg.eval('document.documentElement.scrollHeight');
    if (h === lastH && leg.reached) break;                // ya no crece: es el final de la lista
    lastH = h;
  }
  if (tracing) { traced = await lab.traceStop(); tracing = false; }
  const frames = await lab.framesStop();
  await pg.sleep(2500);
  const s1 = await lab.snap('fin-del-recorrido');
  out.phases.scroll = { trace: traced, frames, wallMs: Date.now() - t0, legs: legs.length, scrolledPx: legs.at(-1)?.to, delta: delta(s0, s1), snap: s1 };

  // Residuo: volver arriba y recolectar basura.
  await lab.autoScroll(12000, 0, 8000);
  await pg.sleep(1500);
  await lab.gc();
  const s2 = await lab.snap('arriba+GC');
  out.phases.residual = { snap: s2 };
  out.store = lab.stats;
  out.system.after = await lab.system();
  out.console = pg.consoleLog.filter((c) => !/Failed to load resource/.test(c.text)).slice(0, 5);
} finally { await lab.close(); }

const f = saveResult(`gallery-scroll_${cfg.label}_n${cfg.n}_${cfg.profile}_${cfg.transforms}_v${cfg.v2}`, out);
const L = out.phases.load; const S = out.phases.scroll; const R = out.phases.residual.snap;
console.log(`\n== ${cfg.label} · n=${cfg.n} v2=${cfg.v2} transforms=${cfg.transforms} perfil=${cfg.profile} red=${cfg.net}`);
console.log(`carga: 1ª tarjeta ${L.tFirstCardMs} ms · 1ª imagen ${L.tFirstImageMs} ms · 12 tarjetas ${L.tTwelveCardsMs} ms · imágenes ${L.snap.net.imageRequests} (${L.snap.net.imageMB} MB) · nodos ${L.snap.engine.nodes} · heap ${L.snap.engine.heapMB} MB`);
console.log(`recorrido: ${S.wallMs} ms · ${S.scrolledPx} px · fps ${S.frames.fps} (p95 ${S.frames.p95} ms, p99 ${S.frames.p99} ms, máx ${S.frames.max} ms, >50 ms: ${S.frames.over50}, descartados: ${S.frames.dropped})`);
console.log(`  trabajo: tareas ${S.delta.taskMs} ms · scripts ${S.delta.scriptMs} ms · layout ${S.delta.layoutMs} ms (${S.delta.layouts}×) · estilos ${S.delta.styleMs} ms (${S.delta.styleRecalcs}×) · CPU renderizador ${S.delta.rendererCpuSec} s · GPU ${S.delta.gpuCpuSec} s`);
console.log(`  imágenes: +${S.delta.imageRequests} peticiones, +${S.delta.imageMB} MB · nodos ${S.snap.engine.nodes} · escuchas ${S.snap.engine.listeners} · heap ${S.snap.engine.heapMB} MB · megapíxeles decodificables ${S.snap.dom.decodedPotentialMB} MB (${S.snap.dom.over4MP} imágenes > 4 MP)`);
if (S.trace) {
  console.log('traza (hilo principal, ms · veces · máx ms):');
  for (const r of S.trace.main) console.log(`   ${r.name.padEnd(46)} ${String(r.ms).padStart(8)} ${String(r.n).padStart(6)} ${String(r.max).padStart(7)}${r.objs ? '  objetos sucios ' + r.objs : ''}`);
  for (const r of S.trace.workers) console.log(`   [${r.thread}] ${r.name}: ${r.ms} ms ×${r.n}`);
}
console.log(`residuo (arriba+GC): heap ${R.engine.heapMB} MB · nodos ${R.engine.nodes} · proceso renderizador ${R.proc?.rendererPrivateMB ?? '?'} MB`);
console.log(`equipo: CPU ocupada ${out.system.before.cpuBusyPct}% → ${out.system.after.cpuBusyPct}% · RAM libre ${out.system.after.freeMemMB} MB`);
console.log('guardado en', f);
process.exit(0);
