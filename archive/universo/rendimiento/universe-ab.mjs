// Experimento P01-C: ¿qué parte del Universo en pantalla consume la CPU/GPU? A/B con CSS inyectado en tiempo de ejecución (no toca el repositorio).
// Uso:  node tests/perf/universe-ab.mjs [--profile=desktop|phone_mid] [--root=ruta] [--label=base] [--ms=5000]
// Cada variante añade una hoja <style id=ab> sobre el Universo ya cargado, espera a que se asiente y mide el REPOSO (sin interacción).
import fs from 'node:fs';
import { startLab, delta, saveResult, sleep } from '../../../tests/perf/lib/lab.mjs';

const arg = Object.fromEntries(process.argv.slice(2).map((a) => { const m = /^--([^=]+)(?:=(.*))?$/.exec(a); return m ? [m[1], m[2] ?? '1'] : [a, '1']; }));
const profile = arg.profile || 'desktop'; const label = arg.label || 'base'; const ms = Number(arg.ms || 5000);
const variantsFile = arg.variants || '';
const SKY = '.night-sky';
const VARIANTS = variantsFile ? JSON.parse(fs.readFileSync(variantsFile, 'utf8')) : [
  { name: 'control (sin cambios)', css: '' },
  { name: 'TODAS las animaciones off', css: `${SKY} *, ${SKY} *::before, ${SKY} *::after { animation: none !important; }` },
  { name: 'filtros off (drop-shadow/blur)', css: `${SKY} *, ${SKY} *::before, ${SKY} *::after { filter: none !important; backdrop-filter: none !important; }` },
  { name: 'estrellas de fondo (nsBgTwinkle) off', css: `.ns-bg-star { animation: none !important; }` },
  { name: 'estrellas-recuerdo (nsStarTwinkle) off', css: `.ns-star, .ns-star * { animation: none !important; }` },
  { name: 'partículas (nsParticleDrift) off', css: `.ns-active-particle, .ns-particle { animation: none !important; }` },
  { name: 'órbita (nsApOrbit) off', css: `[class*="ns-ap"], [class*="ns-ap"] * { animation: none !important; }` },
  { name: 'nebulosa/título/luna off', css: `[class*="nebula"], [class*="ns-title"], [class*="ns-moon"], [class*="ns-moon"] *, ${SKY}::before { animation: none !important; }` },
  { name: 'bg-stars: opacidad fija y sin filtro', css: `.ns-bg-star { animation: none !important; filter: none !important; }` },
];

const lab = await startLab({ n: 54, v2: 0, years: 2, transforms: 'ok', profile, root: arg.root || undefined });
const { pg } = lab;
const out = { profile, label, variants: [] };
try {
  await pg.goto('/#/universo');
  await lab.timeUntil(`(() => { const v = document.querySelector('[data-view=universo]'); return v && !v.hidden && !v.querySelector('.zg-loading'); })()`, 40000);
  await pg.sleep(Number(arg.settle || 12000));   // el brillo del título dura 10 s: se mide en régimen estable
  out.sky = await pg.eval(`({ stars: document.querySelectorAll('.ns-star').length, bg: document.querySelectorAll('.ns-bg-star').length, nodes: document.querySelectorAll('.night-sky *').length, anims: document.getAnimations().length })`);
  for (const v of VARIANTS) {
    await pg.eval(`(() => { let s = document.getElementById('ab'); if (!s) { s = document.createElement('style'); s.id = 'ab'; document.head.append(s); } s.textContent = ${JSON.stringify(v.css)}; })()`);
    await pg.sleep(2500);
    if (arg.frames) {   // modo bisección: cuenta fotogramas principales (UpdateLayoutTree) en una traza corta: determinista, a diferencia de los ms
      await lab.traceStart(); await sleep(ms); const tr = await lab.traceStop({ top: 8 });
      const g = (n) => tr.main.find((r) => r.name === n) || { ms: 0, n: 0 };
      const row = { name: v.name, mainFramesPerSec: +(g('UpdateLayoutTree').n / (ms / 1000)).toFixed(1), runTaskMsPerSec: +(g('RunTask').ms / (ms / 1000)).toFixed(0), commitsPerSec: +(g('Commit').n / (ms / 1000)).toFixed(1), failed: tr.compositeFailed.length };
      out.variants.push(row);
      console.log(`${v.name.padEnd(44)} fotogramas principales/s ${String(row.mainFramesPerSec).padStart(6)} · tarea ${String(row.runTaskMsPerSec).padStart(5)} ms/s · commits/s ${String(row.commitsPerSec).padStart(6)}`);
      continue;
    }
    const a = await lab.snap('a'); await sleep(ms); const b = await lab.snap('b');
    const d = delta(a, b); const sec = ms / 1000;
    const row = { name: v.name, taskMsPerSec: +(d.taskMs / sec).toFixed(1), layoutsPerSec: +(d.layouts / sec).toFixed(1), styleRecalcsPerSec: +(d.styleRecalcs / sec).toFixed(1), rendererCpuPct: +(100 * d.rendererCpuSec / sec).toFixed(1), gpuCpuPct: +(100 * d.gpuCpuSec / sec).toFixed(1), runningAnims: await pg.eval('document.getAnimations().filter((x) => x.playState === "running").length') };
    out.variants.push(row);
    console.log(`${v.name.padEnd(42)} tarea ${String(row.taskMsPerSec).padStart(6)} ms/s · layout ${String(row.layoutsPerSec).padStart(6)}/s · estilos ${String(row.styleRecalcsPerSec).padStart(6)}/s · CPU rend. ${String(row.rendererCpuPct).padStart(6)}% · GPU ${String(row.gpuCpuPct).padStart(6)}% · anim ${row.runningAnims}`);
  }
  out.system = await lab.system();
} finally { await lab.close(); }
console.log('cielo:', JSON.stringify(out.sky));
console.log('guardado en', saveResult(`universe-ab_${label}_${profile}`, out));
process.exit(0);
