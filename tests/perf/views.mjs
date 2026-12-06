// Escenario P01-B: coste en REPOSO de cada vista y deriva (fugas) tras navegar muchas veces por toda la app.
// Uso:  node tests/perf/views.mjs --mode=idle|soak [--profile=phone_mid] [--cycles=12] [--n=54] [--label=base] [--root=ruta] [--idleMs=7000]
//   idle: para cada ruta (carga limpia, enlace directo), 3 s de asentamiento + `idleMs` en reposo → CPU (tareas, renderizador, GPU),
//         animaciones en marcha (y cuántas infinitas), nodos, escuchas, reglas CSS cargadas. Al final vuelve a Inicio: ¿queda coste residual?
//   soak: navega dentro de la app (hash, sin recargar) por las 8 vistas `cycles` veces; en cada vuelta mide nodos, escuchas, heap tras GC,
//         documentos, hojas de estilo, animaciones y CPU en reposo. Pendiente positiva = fuga.
import { startLab, delta, saveResult, sleep } from './lib/lab.mjs';

const arg = Object.fromEntries(process.argv.slice(2).map((a) => { const m = /^--([^=]+)(?:=(.*))?$/.exec(a); return m ? [m[1], m[2] ?? '1'] : [a, '1']; }));
const num = (k, d) => (arg[k] === undefined ? d : Number(arg[k]));
const cfg = { mode: arg.mode || 'idle', profile: arg.profile || 'desktop', n: num('n', 54), cycles: num('cycles', 12), label: arg.label || 'run', root: arg.root || undefined, idleMs: num('idleMs', 7000), net: arg.net || 'none' };

const ROUTES = [
  { hash: '', view: 'home' }, { hash: '#/recuerdos', view: 'recuerdos' }, { hash: '#/cartas', view: 'cartas' },
  { hash: '#/mas', view: 'mas' }, { hash: '#/lugares', view: 'lugares' }, { hash: '#/tiempo', view: 'tiempo' }, { hash: '#/experiencias', view: 'experiencias' }, { hash: '#/ajustes', view: 'ajustes' },
];
const READY = (view) => `(() => { const v = document.querySelector('[data-view=${view}]'); return v && !v.hidden && !v.querySelector('.zg-loading'); })()`;
const ANIM = `(() => { const a = document.getAnimations(); const inf = a.filter((x) => { try { return x.effect.getComputedTiming().iterations === Infinity; } catch (e) { return false; } });
  const names = {}; for (const x of a.filter((y) => y.playState === 'running')) { const k = x.animationName || x.transitionProperty || 'waapi'; names[k] = (names[k] || 0) + 1; }
  return { total: a.length, running: a.filter((x) => x.playState === 'running').length, infinite: inf.length, infiniteRunning: inf.filter((x) => x.playState === 'running').length,
    top: Object.entries(names).sort((p, q) => q[1] - p[1]).slice(0, 4) }; })()`;
const SHEETS = `(() => { let rules = 0; let n = 0; for (const s of document.styleSheets) { n += 1; try { rules += s.cssRules.length; } catch (e) {} } return { sheets: n, rules }; })()`;

/** CPU en reposo durante `ms`: motor (tareas/scripts/layout/estilos) y procesos (renderizador, GPU, navegador). */
async function idleWindow(lab, ms) {
  const a = await lab.snap('a');
  await sleep(ms);
  const b = await lab.snap('b');
  const d = delta(a, b);
  const sec = ms / 1000;
  return {
    taskMsPerSec: +(d.taskMs / sec).toFixed(1), scriptMsPerSec: +(d.scriptMs / sec).toFixed(1), layoutsPerSec: +(d.layouts / sec).toFixed(2), styleRecalcsPerSec: +(d.styleRecalcs / sec).toFixed(2),
    rendererCpuPct: d.rendererCpuSec === null ? null : +(100 * d.rendererCpuSec / sec).toFixed(1), gpuCpuPct: d.gpuCpuSec === null ? null : +(100 * d.gpuCpuSec / sec).toFixed(1),
    snap: b,
  };
}

const lab = await startLab({ n: cfg.n, v2: 0, years: 2, transforms: 'ok', profile: cfg.profile, net: cfg.net, root: cfg.root });
const { pg } = lab;
const out = { cfg, system: {} };
try {
  out.system.before = await lab.system();
  if (cfg.mode === 'idle') {
    out.views = [];
    // Referencia: Inicio recién cargado.
    for (const r of [...ROUTES, ROUTES[0]]) {
      const homeAgain = out.views.length === ROUTES.length;
      await pg.goto(`/${r.hash}`);
      await lab.timeUntil(READY(r.view), 30000);
      await pg.sleep(3000);
      const w = await idleWindow(lab, cfg.idleMs);
      const anim = await pg.eval(ANIM);
      const sheets = await pg.eval(SHEETS);
      const e = w.snap.engine;
      out.views.push({ view: r.view + (homeAgain ? ' (final)' : ''), ...{ taskMsPerSec: w.taskMsPerSec, scriptMsPerSec: w.scriptMsPerSec, layoutsPerSec: w.layoutsPerSec, styleRecalcsPerSec: w.styleRecalcsPerSec, rendererCpuPct: w.rendererCpuPct, gpuCpuPct: w.gpuCpuPct }, nodes: e.nodes, listeners: e.listeners, heapMB: e.heapMB, anim, sheets, requests: w.snap.net.imageRequests });
    }
    // Residuo: tras visitar la vista más pesada SIN recargar, volver a Inicio por hash.
    await pg.eval(`location.hash = '#/lugares'`); await lab.timeUntil(READY('lugares'), 30000); await pg.sleep(2500);
    await pg.eval(`location.hash = ''`); await lab.timeUntil(READY('home'), 30000); await pg.sleep(3000);
    const res = await idleWindow(lab, cfg.idleMs);
    out.afterPlacesThenHome = { taskMsPerSec: res.taskMsPerSec, rendererCpuPct: res.rendererCpuPct, gpuCpuPct: res.gpuCpuPct, anim: await pg.eval(ANIM), nodes: res.snap.engine.nodes };
  } else {
    // Uso prolongado: navegación interna por hash, `cycles` vueltas por las 8 vistas.
    out.cycles = [];
    await pg.goto('/');
    await lab.timeUntil(READY('home'), 30000);
    await pg.sleep(2500);
    for (let c = 0; c < cfg.cycles; c += 1) {
      const t0 = Date.now();
      for (const r of ROUTES) {
        await pg.eval(`location.hash = ${JSON.stringify(r.hash || '#/')}`);
        const ok = await lab.timeUntil(READY(r.view), 30000);
        if (!ok) console.log(`  (aviso) vuelta ${c} ${r.view}: no quedó lista`);
        await pg.sleep(900);
      }
      await pg.eval(`location.hash = '#/'`); await pg.sleep(1500);
      await lab.gc();
      const s = await lab.snap(`vuelta ${c + 1}`);
      const idle = await idleWindow(lab, 3000);
      out.cycles.push({
        cycle: c + 1, wallSec: Math.round((Date.now() - t0) / 1000), nodes: s.engine.nodes, listeners: s.engine.listeners, documents: s.engine.documents, heapMB: s.engine.heapMB,
        rendererPrivateMB: s.proc?.rendererPrivateMB ?? null, rendererCpuSecTotal: s.proc?.rendererCpuSec ?? null, sheets: (await pg.eval(SHEETS)), anim: await pg.eval(ANIM),
        idleTaskMsPerSec: idle.taskMsPerSec, idleRendererCpuPct: idle.rendererCpuPct, idleGpuCpuPct: idle.gpuCpuPct, longTasks: s.page.long, longMs: s.page.longMs,
      });
      const k = out.cycles.at(-1);
      console.log(`  vuelta ${k.cycle}: nodos ${k.nodes} · escuchas ${k.listeners} · docs ${k.documents} · heap ${k.heapMB} MB · renderizador ${k.rendererPrivateMB} MB · hojas ${k.sheets.sheets}/${k.sheets.rules} reglas · anim infinitas ${k.anim.infiniteRunning} · reposo ${k.idleTaskMsPerSec} ms/s`);
    }
  }
  out.system.after = await lab.system();
  out.console = pg.consoleLog.filter((c) => !/Failed to load resource/.test(c.text)).slice(0, 8);
} finally { await lab.close(); }

const file = saveResult(`views-${cfg.mode}_${cfg.label}_${cfg.profile}`, out);
if (cfg.mode === 'idle') {
  console.log(`\n== ${cfg.label} · reposo por vista · perfil ${cfg.profile} (CPU del renderizador y de la GPU en % de un núcleo; ${cfg.idleMs / 1000} s de reposo)`);
  console.log('vista'.padEnd(20), 'tarea ms/s', 'script ms/s', 'layout/s', 'estilos/s', 'CPU rend.%', 'CPU GPU%', 'nodos', 'escuchas', 'anim en marcha (infinitas)', 'reglas CSS');
  for (const v of out.views) console.log(v.view.padEnd(20), String(v.taskMsPerSec).padStart(10), String(v.scriptMsPerSec).padStart(11), String(v.layoutsPerSec).padStart(8), String(v.styleRecalcsPerSec).padStart(9), String(v.rendererCpuPct).padStart(10), String(v.gpuCpuPct).padStart(8), String(v.nodes).padStart(5), String(v.listeners).padStart(8), `${v.anim.running} (${v.anim.infiniteRunning})`.padStart(24), v.sheets.rules);
  console.log('tras Lugares → Inicio (sin recargar):', JSON.stringify(out.afterPlacesThenHome));
}
console.log('equipo:', JSON.stringify(out.system.before), '→', JSON.stringify(out.system.after));
console.log('guardado en', file);
process.exit(0);
