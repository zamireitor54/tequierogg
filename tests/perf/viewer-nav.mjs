// Escenario P01-D: el visor de fotos — apertura, navegación rápida y ciclos de abrir/cerrar (fugas).
// Uso:  node tests/perf/viewer-nav.mjs [--n=54] [--mix=real|phone] [--transforms=ok|fail] [--v2=0.1] [--profile=phone_mid] [--net=slow4g|none]
//                                      [--presses=25] [--gap=140] [--cycles=12] [--label=base] [--root=ruta]
// Mide: tiempo desde el toque hasta que el visor aparece y hasta que su foto principal está dibujada; peticiones/bytes de imágenes durante la
// apertura y durante la navegación rápida (cuántas son de fotos ya superadas); fotogramas y tareas largas; y la deriva de nodos/escuchas/heap
// tras N aperturas y cierres.
import { startLab, delta, saveResult, sleep } from './lib/lab.mjs';

const arg = Object.fromEntries(process.argv.slice(2).map((a) => { const m = /^--([^=]+)(?:=(.*))?$/.exec(a); return m ? [m[1], m[2] ?? '1'] : [a, '1']; }));
const num = (k, d) => (arg[k] === undefined ? d : Number(arg[k]));
const cfg = { n: num('n', 54), mix: arg.mix || 'real', transforms: arg.transforms || 'ok', v2: num('v2', 0.1), profile: arg.profile || 'desktop', net: arg.net || 'none', presses: num('presses', 25), gap: num('gap', 140), cycles: num('cycles', 12), label: arg.label || 'run', root: arg.root || undefined };

const lab = await startLab({ n: cfg.n, v2: cfg.v2, mix: cfg.mix, years: 2, transforms: cfg.transforms, profile: cfg.profile, net: cfg.net, root: cfg.root });
const { pg } = lab;
const out = { cfg };
const imgReqs = () => pg.finished.filter((r) => /image\//.test(r.mime || '') && r.status < 400);
const VIEWER = `document.querySelector('dialog.gw[open]')`;
const MAIN_IMG = `(() => { const d = document.querySelector('dialog.gw[open]'); const i = d && d.querySelector('.gw__stage .gw__img, .gw__pic img, img.gw__img'); return i && i.complete && i.naturalWidth > 0 ? i : null; })()`;
const openCard = (nth) => `(() => { const c = [...document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)')][${nth}]; window.__tc = performance.now(); c.click(); return c.dataset.id; })()`;
try {
  await pg.goto('/#/recuerdos');
  await lab.timeUntil(`document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length >= 12`, 40000);
  await pg.sleep(2500);
  await lab.gc();
  const base = await lab.snap('antes');

  // 1) Apertura
  const n0 = imgReqs().length; const b0 = imgReqs().reduce((s, r) => s + r.bytes, 0);
  const id = await pg.eval(openCard(6));
  const tOpen = await lab.timeUntil(VIEWER, 20000);
  const tc = await pg.eval('window.__tc');
  const tImg = await lab.timeUntil(MAIN_IMG, 40000);
  const imgInfo = await pg.eval(`(() => { const i = ${MAIN_IMG}; return i ? { nat: i.naturalWidth + 'x' + i.naturalHeight, src: (i.currentSrc || '').replace(/^https?:\\/\\/[^/]+/, '').slice(0, 90) } : null; })()`);
  await pg.sleep(1500);
  out.open = { photoId: id, toDialogMs: tOpen === null ? null : Math.round(tOpen - tc), toMainImageMs: tImg === null ? null : Math.round(tImg - tc), mainImage: imgInfo, requests: imgReqs().length - n0, MB: +((imgReqs().reduce((s, r) => s + r.bytes, 0) - b0) / 1048576).toFixed(2) };

  // 2) Navegación rápida
  const s1 = await lab.snap('antes-nav');
  const n1 = imgReqs().length; const b1 = imgReqs().reduce((s, r) => s + r.bytes, 0);
  await lab.framesStart();
  const t0 = Date.now();
  for (let i = 0; i < cfg.presses; i += 1) { await pg.press('ArrowRight', { code: 'ArrowRight', vk: 39 }); await sleep(cfg.gap); }
  const navMs = Date.now() - t0;
  await pg.sleep(2500);
  const frames = await lab.framesStop();
  const s2 = await lab.snap('despues-nav');
  out.nav = { presses: cfg.presses, gapMs: cfg.gap, wallMs: navMs, frames, requests: imgReqs().length - n1, MB: +((imgReqs().reduce((s, r) => s + r.bytes, 0) - b1) / 1048576).toFixed(2), requestsPerPress: +((imgReqs().length - n1) / cfg.presses).toFixed(2), delta: delta(s1, s2), longTasks: s2.page.long - s1.page.long, domNodes: s2.engine.nodes };

  // 3) Abrir/cerrar
  await pg.press('Escape', { code: 'Escape', vk: 27 }); await pg.sleep(600);
  await lab.gc(); const c0 = await lab.snap('ciclos-0');
  const cycles = [];
  for (let c = 0; c < cfg.cycles; c += 1) {
    await pg.eval(openCard(c % 10));
    await lab.timeUntil(VIEWER, 20000); await lab.timeUntil(MAIN_IMG, 40000);
    await pg.press('ArrowRight', { code: 'ArrowRight', vk: 39 }); await pg.sleep(500);
    await pg.press('Escape', { code: 'Escape', vk: 27 }); await pg.sleep(500);
    if (c % 3 === 2 || c === cfg.cycles - 1) { await lab.gc(); const s = await lab.snap(`ciclo-${c + 1}`); cycles.push({ cycle: c + 1, nodes: s.engine.nodes, listeners: s.engine.listeners, documents: s.engine.documents, heapMB: s.engine.heapMB, rendererMB: s.proc?.rendererPrivateMB ?? null }); }
  }
  out.cycles = { baseline: { nodes: c0.engine.nodes, listeners: c0.engine.listeners, heapMB: c0.engine.heapMB, rendererMB: c0.proc?.rendererPrivateMB ?? null }, samples: cycles };
  out.system = await lab.system();
  out.console = pg.consoleLog.filter((c) => !/Failed to load resource/.test(c.text)).slice(0, 6);
} finally { await lab.close(); }

const f = saveResult(`viewer-nav_${cfg.label}_${cfg.profile}_${cfg.transforms}_${cfg.mix}`, out);
console.log(`\n== ${cfg.label} · visor · n=${cfg.n} mezcla=${cfg.mix} transformaciones=${cfg.transforms} v2=${cfg.v2} perfil=${cfg.profile} red=${cfg.net}`);
console.log(`apertura: diálogo ${out.open.toDialogMs} ms · foto principal dibujada ${out.open.toMainImageMs} ms (${out.open.mainImage?.nat} ${out.open.mainImage?.src}) · ${out.open.requests} peticiones de imagen, ${out.open.MB} MB`);
console.log(`navegación (${cfg.presses} flechas cada ${cfg.gap} ms): ${out.nav.requests} peticiones (${out.nav.requestsPerPress}/paso), ${out.nav.MB} MB · fps ${out.nav.frames.fps} (p95 ${out.nav.frames.p95} ms, máx ${out.nav.frames.max} ms, >50 ms: ${out.nav.frames.over50}) · tareas largas ${out.nav.longTasks} · tareas ${out.nav.delta.taskMs} ms · CPU rend. ${out.nav.delta.rendererCpuSec} s`);
console.log(`ciclos abrir/cerrar (tras GC): base nodos ${out.cycles.baseline.nodes}, escuchas ${out.cycles.baseline.listeners}, heap ${out.cycles.baseline.heapMB} MB →`, out.cycles.samples.map((s) => `${s.cycle}:${s.nodes}n/${s.listeners}e/${s.heapMB}MB`).join('  '));
console.log('guardado en', f);
process.exit(0);
