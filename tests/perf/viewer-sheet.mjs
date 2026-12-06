// Escenario de fluidez del visor en móvil: gestos TÁCTILES reales (Input.dispatchTouchEvent) sobre la hoja inferior del visor y su contenido.
// Uso:  node tests/perf/viewer-sheet.mjs [--from=recuerdos|lugares] [--profile=phone_mid|phone_low] [--n=54] [--label=base] [--trace]
// Mide, por gesto (subir la hoja a «intermedio», a «expandido», desplazar su texto, bajarla): fotogramas (fps, p95, máx, >50 ms),
// tiempo del hilo principal (tareas, scripts, estilo, layout), nº de layouts y recálculos de estilo, tareas largas, peticiones de red
// (de qué tipo) y memoria; con --trace, el desglose por tipo de evento del hilo principal y las animaciones que NO van al compositor.
// Todo con datos simulados y fotos de prueba (python tools/perf/make-fixtures.py); un solo Chrome vía candado.
import { startLab, delta, saveResult, sleep } from './lib/lab.mjs';

const arg = Object.fromEntries(process.argv.slice(2).map((a) => { const m = /^--([^=]+)(?:=(.*))?$/.exec(a); return m ? [m[1], m[2] ?? '1'] : [a, '1']; }));
const num = (k, d) => (arg[k] === undefined ? d : Number(arg[k]));
const cfg = { from: arg.from || 'recuerdos', profile: arg.profile || 'phone_mid', n: num('n', 54), label: arg.label || 'run', trace: arg.trace !== undefined, reps: num('reps', 3), mix: arg.mix || 'real', transforms: arg.transforms || 'ok', root: arg.root || undefined };

const lab = await startLab({ n: cfg.n, mix: cfg.mix, years: 2, transforms: cfg.transforms, profile: cfg.profile, net: 'none', root: cfg.root });
const { pg } = lab;
const out = { cfg, gestures: [] };
const VIEWER = `document.querySelector('dialog.gw[open]')`;
const MAIN_IMG = `(() => { const d = document.querySelector('dialog.gw[open]'); const i = d && d.querySelector('.gw__img, .gw__pic img'); return i && i.complete && i.naturalWidth > 0 ? i : null; })()`;

/** Un dedo: baja en (x, y0), se mueve a y1 en `ms` ms con fotogramas de ~16 ms (curva suave) y se levanta. Devuelve cuántos eventos envió. */
async function drag(x, y0, y1, ms = 360) {
  const cdp = pg.cdp;
  const send = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }] });
  await send('touchStart', y0);
  const steps = Math.max(3, Math.round(ms / 16));
  const t0 = Date.now();
  for (let i = 1; i <= steps; i += 1) {
    const k = i / steps; const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    await send('touchMove', Math.round(y0 + (y1 - y0) * e));
    const wait = t0 + (i * ms) / steps - Date.now();
    if (wait > 0) await sleep(wait);
  }
  await send('touchEnd', y1);
  return steps;
}
const rectOf = (sel) => pg.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, top: r.top, bottom: r.bottom, h: r.height, w: r.width }; })()`);
const sheetState = () => pg.eval(`document.querySelector('dialog.gw[open]')?.dataset.sheet || null`);
const netSince = (i) => {
  const rows = pg.finished.slice(i);
  const by = {};
  for (const r of rows) { const k = /\.(js|mjs)(\?|$)/.test(r.url) ? 'js' : /image\//.test(r.mime || '') ? 'imagen' : /tile|openstreetmap|\/\d+\/\d+\/\d+\.(png|jpg)/.test(r.url) ? 'tesela' : 'otro'; by[k] = by[k] || { n: 0, KB: 0 }; by[k].n += 1; by[k].KB += Math.round((r.bytes || 0) / 1024); }
  return { total: rows.length, by, urls: rows.slice(0, 8).map((r) => r.url.replace(/^https?:\/\/[^/]+/, '').slice(0, 70)) };
};

async function measure(name, gesture, { settle = 700 } = {}) {
  await pg.sleep(400);
  const s0 = await lab.snap(`${name}-antes`);
  const n0 = pg.finished.length;
  const state0 = await sheetState();
  await lab.framesStart();
  if (cfg.trace) await lab.traceStart();
  const t0 = Date.now();
  const info = await gesture();
  await pg.sleep(settle);
  const wallMs = Date.now() - t0;
  const trace = cfg.trace ? await lab.traceStop({ top: 14 }) : null;
  const frames = await lab.framesStop();
  const s1 = await lab.snap(`${name}-despues`);
  const d = delta(s0, s1);
  const g = { name, state: `${state0} → ${await sheetState()}`, wallMs, ...info, frames, mainThread: { taskMs: d.taskMs, scriptMs: d.scriptMs, styleMs: d.styleMs, layoutMs: d.layoutMs, layouts: d.layouts, styleRecalcs: d.styleRecalcs }, longTasks: s1.page.long - s0.page.long, longMs: s1.page.longMs - s0.page.longMs, rendererCpuSec: d.rendererCpuSec, gpuCpuSec: d.gpuCpuSec, heapMB: d.heapMB, nodes: d.nodes, listeners: d.listeners, net: netSince(n0), ...(trace ? { trace } : {}) };
  out.gestures.push(g);
  return g;
}

try {
  let openClick;
  if (cfg.from === 'lugares') {
    await pg.goto('/#/lugares');
    await lab.timeUntil(`document.querySelector('.pl')?.dataset.state === 'ready'`, 40000);
    await pg.sleep(2500);
    // elegir un lugar con fotos y abrir su primera miniatura (así llega un usuario real al visor desde Lugares)
    await pg.eval(`document.querySelector('.pl-row__btn[data-act="select"]')?.click()`);
    await lab.timeUntil(`document.querySelector('.pl-thumb')`, 20000);
    await pg.sleep(1200);
    openClick = `document.querySelector('.pl-thumb')?.click()`;
  } else {
    await pg.goto('/#/recuerdos');
    await lab.timeUntil(`document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length >= 12`, 40000);
    await pg.sleep(2000);
    openClick = `[...document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)')][6].click()`;
  }
  // 0) ABRIR la foto: del toque al visor con la foto pintada (lo que se nota primero en el móvil)
  await measure('abrir foto', async () => {
    const t0 = Date.now();
    await pg.eval(openClick);
    const tOpen = await lab.timeUntil(VIEWER, 25000);
    const tImg = await lab.timeUntil(MAIN_IMG, 40000);
    return { dialogAtMs: tOpen, imageAtMs: tImg, toImageMs: Date.now() - t0 };
  }, { settle: 1200 });
  out.open = { layout: await pg.eval(`document.querySelector('dialog.gw[open]')?.dataset.layout`), hash: await pg.eval('location.hash') };
  await pg.sleep(2000);
  await lab.gc();
  out.base = await lab.snap('visor-abierto');
  // contenido largo para poder desplazar de verdad (los datos de prueba son cortos)
  await pg.eval(`(() => { const sc = document.querySelector('.gw__story-main') || document.querySelector('.gw__story-scroll'); if (!sc) return; for (let i = 0; i < 14; i += 1) { const p = document.createElement('p'); p.textContent = 'Un recuerdo largo para poder desplazar el contenido de la hoja con el dedo. '.repeat(4); sc.appendChild(p); } })()`);
  await pg.sleep(300);

  for (let rep = 0; rep < cfg.reps; rep += 1) {
    const tag = (s) => (cfg.reps > 1 ? `${s}#${rep + 1}` : s);
    // 1) compacto → intermedio: arrastrar el indicador de la hoja 70 px hacia arriba
    let grab = await rectOf('.gw__grab');
    await measure(tag('subir hoja a intermedio'), async () => ({ steps: await drag(grab.x, grab.y, grab.y - 70, 300) }));
    // 2) intermedio → expandido
    grab = await rectOf('.gw__grab');
    await measure(tag('subir hoja a expandido'), async () => ({ steps: await drag(grab.x, grab.y, grab.y - 110, 320) }));
    // 3) desplazar el contenido de la hoja (texto/ubicación) con el dedo: 260 px hacia arriba y de vuelta
    const sc = await rectOf('.gw__story-scroll');
    const x = sc.x; const yTop = Math.round(sc.top + sc.h * 0.8); const yBot = Math.round(sc.top + sc.h * 0.25);
    await measure(tag('desplazar contenido (subir dedo)'), async () => ({ steps: await drag(x, yTop, yBot, 420), scrollTop: await pg.eval(`document.querySelector('.gw__story-scroll').scrollTop`) }));
    await measure(tag('desplazar contenido (bajar dedo)'), async () => ({ steps: await drag(x, yBot, yTop, 420), scrollTop: await pg.eval(`document.querySelector('.gw__story-scroll').scrollTop`) }));
    // 4) bajar la hoja a compacto con un arrastre largo
    grab = await rectOf('.gw__grab');
    await measure(tag('bajar hoja a compacto'), async () => ({ steps: await drag(grab.x, grab.y, grab.y + 160, 340) }));
  }
  out.system = await lab.system();
  out.console = pg.consoleLog.filter((c) => !/Failed to load resource/.test(c.text)).slice(0, 6);
} finally { await lab.close(); }

const f = saveResult(`viewer-sheet_${cfg.label}_${cfg.from}_${cfg.profile}`, out);
const f1 = (x) => (x === undefined || x === null ? '—' : x);
console.log(`\n== ${cfg.label} · visor móvil desde ${cfg.from} · perfil ${cfg.profile} (CPU ×${cfg.profile === 'phone_low' ? 6 : 4}) · n=${cfg.n}`);
console.log(`apertura: layout ${out.open.layout} · ${out.open.hash}`);
for (const g of out.gestures) {
  console.log(`- ${g.name} [${g.state}]${g.toImageMs !== undefined ? ` toque→foto ${g.toImageMs} ms (diálogo ${g.dialogAtMs}, foto ${g.imageAtMs})` : ''} fps ${g.frames.fps} p95 ${g.frames.p95} ms máx ${g.frames.max} ms >50: ${g.frames.over50} caídos ${g.frames.dropped} | principal: tareas ${g.mainThread.taskMs} ms (js ${g.mainThread.scriptMs}, estilo ${g.mainThread.styleMs}, layout ${g.mainThread.layoutMs}) · layouts ${g.mainThread.layouts} · recálculos ${g.mainThread.styleRecalcs} · tareas largas ${g.longTasks} (${g.longMs} ms) | red ${g.net.total} ${JSON.stringify(g.net.by)} | nodos ${g.nodes >= 0 ? '+' : ''}${g.nodes} escuchas ${g.listeners >= 0 ? '+' : ''}${g.listeners} heap ${g.heapMB >= 0 ? '+' : ''}${g.heapMB} MB${g.scrollTop !== undefined ? ` · scrollTop ${g.scrollTop}` : ''}`);
  if (g.trace) { console.log('    hilo principal:', g.trace.main.slice(0, 8).map((r) => `${r.name} ${r.ms} ms ×${r.n}`).join(' · ')); if (g.trace.compositeFailed.length) console.log('    animaciones fuera del compositor:', g.trace.compositeFailed.map((c) => `${c.what} (${c.who})`).join(' | ')); }
  if (g.net.total) console.log('    peticiones:', g.net.urls.join(' | '));
}
console.log('guardado en', f);
process.exit(0);
