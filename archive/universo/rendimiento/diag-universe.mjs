// Diagnóstico P01-E: qué anima el Universo (propiedades de cada animación en marcha), qué JavaScript corre por fotograma y desglose por trazas.
// Uso: node tests/perf/diag-universe.mjs [--profile=desktop] [--root=ruta] [--css=archivo] [--route=universo|cartas] [--ms=5000]
import fs from 'node:fs';
import { startLab, saveResult } from '../../../tests/perf/lib/lab.mjs';
const arg = Object.fromEntries(process.argv.slice(2).map((a) => { const m = /^--([^=]+)(?:=(.*))?$/.exec(a); return m ? [m[1], m[2] ?? '1'] : [a, '1']; }));
const route = arg.route || 'universo'; const ms = Number(arg.ms || 5000);
const lab = await startLab({ n: 54, v2: 0, years: 2, transforms: 'ok', profile: arg.profile || 'desktop', root: arg.root || undefined, extraCss: arg.css ? fs.readFileSync(arg.css, 'utf8') : '' });
const { pg } = lab;
const out = {};
try {
  await pg.goto(`/#/${route}`);
  await lab.timeUntil(`(() => { const v = document.querySelector('[data-view=${route}]'); return v && !v.hidden && !v.querySelector('.zg-loading'); })()`, 40000);
  await pg.sleep(Number(arg.settle || 12000));
  out.animations = await pg.eval(`(() => {
    const LAYOUT = /^(width|height|top|left|right|bottom|margin|padding|font|line|border-(top|left|right|bottom)?-?width|inset|flex|gap|max-|min-|grid)/;
    const groups = {};
    for (const a of document.getAnimations()) {
      if (a.playState !== 'running') continue;
      let props = []; try { props = [...new Set(a.effect.getKeyframes().flatMap((k) => Object.keys(k).filter((p) => !['offset', 'easing', 'composite', 'computedOffset'].includes(p))))]; } catch (e) {}
      const t = a.effect && a.effect.target; const sel = t ? (t.tagName.toLowerCase() + (t.className && typeof t.className === 'string' ? '.' + t.className.trim().split(/\s+/).slice(0, 2).join('.') : '')) : '?';
      const name = a.animationName || a.transitionProperty || 'waapi';
      const key = name + ' | ' + props.join(',');
      const g = groups[key] || (groups[key] = { name, props: props.join(','), count: 0, layoutProps: props.filter((p) => LAYOUT.test(p)), targets: new Set(), dur: 0 });
      g.count += 1; g.targets.add(sel); g.dur = a.effect.getComputedTiming().duration;
    }
    return Object.values(groups).map((g) => ({ ...g, targets: [...g.targets].slice(0, 3) })).sort((x, y) => y.count - x.count);
  })()`);
  await lab.traceStart();
  // Reinicia las animaciones CSS dentro de la traza: Chrome informa al INICIAR cada una de si pudo componerla (compositeFailed).
  if (arg.restart !== '0') await pg.eval(`(() => { const e = document.querySelector('.night-sky, [data-view=${route}]'); e.style.display = 'none'; void e.offsetHeight; e.style.display = ''; })()`);
  await pg.sleep(ms);
  out.trace = await lab.traceStop({ top: 14 });
} finally { await lab.close(); }
for (const g of out.animations) console.log(`${String(g.count).padStart(3)}× ${g.name.padEnd(22)} props=[${g.props}] ${g.layoutProps.length ? '⚠ LAYOUT:' + g.layoutProps : ''} dur=${g.dur}ms  ${g.targets.join(' ')}`);
console.log('hilo principal:'); for (const r of out.trace.main) console.log(`   ${r.name.padEnd(46)} ${String(r.ms).padStart(8)} ms ×${String(r.n).padStart(5)} máx ${r.max}`);
console.log('animaciones que NO corren en el compositor (motivo):'); for (const r of out.trace.compositeFailed) console.log(`   ${String(r.elements).padStart(4)} elem.  ${r.what}  ${r.who}`);
console.log('funciones JS:'); for (const r of out.trace.functions) console.log(`   ${String(r.ms).padStart(8)} ms ×${String(r.n).padStart(5)}  ${r.fn}`);
console.log('guardado en', saveResult(`diag-${route}_${arg.label || 'base'}`, out));
process.exit(0);
