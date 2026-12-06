// Capturas comparables (misma semilla de datos, mismo viewport) de varias vistas para la inspección visual antes/después.
// Uso: node tests/perf/shots-compare.mjs --label=base|new [--root=ruta] [--profile=phone_mid|desktop] [--routes=recuerdos,cartas,lugares]
import path from 'node:path';
import { startLab, OUT } from './lib/lab.mjs';
const arg = Object.fromEntries(process.argv.slice(2).map((a) => { const m = /^--([^=]+)(?:=(.*))?$/.exec(a); return m ? [m[1], m[2] ?? '1'] : [a, '1']; }));
const label = arg.label || 'new'; const profile = arg.profile || 'desktop';
const routes = String(arg.routes || 'recuerdos,cartas,lugares').split(',');
// Math.random fijo: con la misma semilla las dos capturas son comparables.
const SEED = `(() => { let s = 12345; Math.random = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; })();`;
const lab = await startLab({ n: 54, v2: 0, years: 2, transforms: 'ok', profile, root: arg.root || undefined });
const { pg } = lab;
try {
  await pg.prepare({ session: { 'zamge-intro-seen': '1' }, script: SEED });
  for (const r of routes) {
    await pg.goto(`/#/${r}`);
    await lab.timeUntil(`(() => { const v = document.querySelector('[data-view=${r}]'); return v && !v.hidden && !v.querySelector('.zg-loading'); })()`, 40000);
    await pg.sleep(2500);
    const f = path.join(OUT, 'shots', label, `${r}-${profile}.png`);
    await pg.shot(f, { force: true });
    console.log('captura', f);
  }
} finally { await lab.close(); }
process.exit(0);
