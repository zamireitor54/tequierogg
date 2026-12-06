// Medición de rendimiento de la página de inicio con perfiles repetibles y datos simulados.
// Uso:  node tests/e2e/perf.mjs [carpeta-del-sitio] [etiqueta] [perfil]
//   carpeta-del-sitio  por defecto, este repositorio (para comparar con la versión anterior, apunta a una copia de ese commit)
// Perfiles (los mismos de la auditoría inicial): móvil gama media (CPU ×4, 4G lento), móvil gama baja (CPU ×6, 3G rápido), escritorio.
// Transferencia: se separa lo del sitio propio (comprimido con gzip, como lo serviría GitHub Pages) de las imágenes remotas
// simuladas (Supabase Storage responde aquí con el archivo original, sin redimensionar, así que NO es comparable con producción).
import path from 'node:path';
import fs from 'node:fs';
import { launch, REPO, outDir } from './lib/harness.mjs';

const ROOT = path.resolve(process.argv[2] || REPO);
const LABEL = process.argv[3] || 'run';
const ONLY = process.argv[4];
const PROFILES = {
  mobile390_cpu4_4G: { w: 390, h: 844, dpr: 3, mobile: true, cpu: 4, net: { lat: 150, down: (1.6 * 1024 * 1024) / 8, up: (750 * 1024) / 8 } },
  mobile360_cpu6_fast3G: { w: 360, h: 740, dpr: 3, mobile: true, cpu: 6, net: { lat: 150, down: (1.5 * 1024 * 1024) / 8, up: (750 * 1024) / 8 } },
  desktop1440_cpu1: { w: 1440, h: 900, dpr: 1, mobile: false, cpu: 1, net: null },
};
const REPEATS = Number(process.env.REPEATS || 3);
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

const out = {};
const pg = await launch({ root: ROOT, gzip: true });
try {
  for (const [name, p] of Object.entries(PROFILES)) {
    if (ONLY && ONLY !== name) continue;
    const runs = [];
    for (let i = 0; i < REPEATS; i++) {
      await pg.viewport(p.w, p.h, { dpr: p.dpr, mobile: p.mobile });
      await pg.throttle({ cpu: p.cpu, net: p.net });
      await pg.prepare({ session: { 'zamge-intro-seen': '1' } }); // la versión anterior mostraba una intro la primera vez de cada sesión
      await pg.goto('/index.html');
      await pg.sleep(1500);
      // Presupuesto de CARGA (< 35 peticiones): lo pedido hasta 1,5 s después de cargar. Lo que llega después es la vida de Inicio
      // (siguiente foto de portada y recuerdos que rotan: unas 2 imágenes por cada 10 s de permanencia), no el arranque.
      const atLoad = pg.finished.filter((r) => r.status && r.status < 400).length;
      await pg.sleep(4500); // deja correr lo diferido (cielo antiguo, huevos de pascua, rotaciones, etc.)
      const own = pg.finished.filter((r) => r.url.startsWith(pg.origin) && r.status && r.status < 400);
      const remote = pg.finished.filter((r) => !r.url.startsWith(pg.origin) && r.status && r.status < 400);
      const sum = (xs) => xs.reduce((s, r) => s + (r.bytes || 0), 0);
      const perf = await pg.eval('window.__perf');
      const m0 = await pg.metrics();
      await pg.sleep(5000); // CPU en reposo: tiempo de tareas consumido en 5 s sin interacción
      const m1 = await pg.metrics();
      const dom = await pg.eval(`({ nodes: document.getElementsByTagName('*').length, imgs: document.images.length, docH: document.documentElement.scrollHeight,
        anim: (() => { const a = document.getAnimations(); return { total: a.length, infinite: a.filter((x) => x.effect && x.effect.getComputedTiming().iterations === Infinity).length, running: a.filter((x) => x.playState === 'running').length }; })() })`);
      runs.push({
        requestsOwn: own.length, requestsRemote: remote.length, requestsTotal: own.length + remote.length, requestsAtLoad: atLoad,
        kbOwn: Math.round(sum(own) / 1024), kbRemoteMocked: Math.round(sum(remote) / 1024),
        lcp: perf.lcp, fcp: perf.fcp, cls: +perf.cls.toFixed(4),
        longTasks: perf.long.length, longTaskMs: perf.long.reduce((s, [, d]) => s + d, 0),
        heapMB: +(m1.JSHeapUsedSize / 1048576).toFixed(1),
        idleCpuMsPer5s: Math.round((m1.TaskDuration - m0.TaskDuration) * 1000),
        scriptSNow: +m1.ScriptDuration.toFixed(2),
        ...dom,
        topOwn: own.sort((a, b) => b.bytes - a.bytes).slice(0, 6).map((r) => `${Math.round(r.bytes / 1024)}KB ${r.url.replace(pg.origin, '').slice(0, 70)}`),
        externalHosts: [...new Set(pg.external.map((x) => `${x.host} (${x.action})`))],
        consoleErrors: pg.consoleLog.filter((c) => !/Failed to load resource/.test(c.text)).length,
      });
    }
    // Mediana de cada métrica numérica entre las repeticiones
    const med = {};
    for (const k of Object.keys(runs[0])) if (typeof runs[0][k] === 'number') med[k] = median(runs.map((r) => r[k]));
    out[name] = { median: med, last: { topOwn: runs.at(-1).topOwn, externalHosts: runs.at(-1).externalHosts, anim: runs.at(-1).anim }, runs: runs.map((r) => ({ lcp: r.lcp, kbOwn: r.kbOwn, requestsAtLoad: r.requestsAtLoad, requestsTotal: r.requestsTotal })) };
    console.log(`\n== ${LABEL} · ${name}`);
    console.log(JSON.stringify(out[name], null, 1));
  }
} finally { await pg.close(); }
const dest = path.join(outDir('perf'), `perf_${LABEL}.json`);
fs.writeFileSync(dest, JSON.stringify(out, null, 2));
console.log('\nGuardado en', dest);
