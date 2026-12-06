// Estudio P01-F: WebP vs AVIF vs JPEG optimizado para los derivados de fotos (peso, coste de codificar, coste de decodificar en Chrome real).
// Uso:  node tests/perf/formats.mjs [--reps=6] [--label=run]
// Los archivos salen de tools/perf/make-fixtures.py (19 fotos de 12 MP derivadas de las fotos públicas del repositorio). La decodificación se mide con
// createImageBitmap(blob) en Chrome, con CPU ×1 y ×4 (la limitación afecta al hilo principal; los decodificadores usan hilos aparte: es una cota baja).
import { startLab, fixtures, saveResult } from './lib/lab.mjs';

const arg = Object.fromEntries(process.argv.slice(2).map((a) => { const m = /^--([^=]+)(?:=(.*))?$/.exec(a); return m ? [m[1], m[2] ?? '1'] : [a, '1']; }));
const reps = Number(arg.reps || 6);
const fx = fixtures();
const KINDS = [['webp', 480], ['avif', 480], ['jpeg', 480], ['webp', 1440], ['avif', 1440], ['jpeg', 1440]];
const items = fx.items.slice(0, 10);
const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const med = (xs) => { const d = [...xs].sort((a, b) => a - b); return d[Math.floor(d.length / 2)]; };

const out = { reps, sizes: {}, encodeMs: {}, decodeMs: {} };
// Tamaños y tiempos de codificación (de todas las fotos del fixture).
for (const [fmt, w] of KINDS) {
  const key = `${fmt}${w}`;
  const files = fx.items.map((i) => i.files[key]);
  out.sizes[key] = { avgKB: +(avg(files.map((f) => f.bytes)) / 1024).toFixed(1), medKB: +(med(files.map((f) => f.bytes)) / 1024).toFixed(1), maxKB: +(Math.max(...files.map((f) => f.bytes)) / 1024).toFixed(1) };
  out.encodeMs[key] = Math.round(avg(fx.items.map((i) => i.encode[`${fmt}${w}_ms`] || 0)));
}

const lab = await startLab({ n: 12, v2: 0 });
const { pg } = lab;
try {
  await pg.goto('/index.html');
  await pg.sleep(1500);
  for (const cpu of [1, 4]) {
    await pg.throttle({ cpu });
    out.decodeMs[`cpu${cpu}`] = {};
    for (const [fmt, w] of KINDS) {
      const key = `${fmt}${w}`;
      const type = fmt === 'jpeg' ? 'image/jpeg' : `image/${fmt}`;
      const list = items.map((i) => fx.bytes(i.files[key].file).toString('base64'));
      const times = await pg.eval(`(async () => {
        const list = ${JSON.stringify(list)}; const out = [];
        for (let r = 0; r < ${reps}; r += 1) for (const b64 of list) {
          const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); const blob = new Blob([bytes], { type: ${JSON.stringify(type)} });
          const t = performance.now(); const bmp = await createImageBitmap(blob); out.push(performance.now() - t); bmp.close();
        }
        return out; })()`);
      out.decodeMs[`cpu${cpu}`][key] = { median: +med(times).toFixed(2), p90: +[...times].sort((a, b) => a - b)[Math.floor(times.length * 0.9)].toFixed(2) };
    }
  }
  out.avifSupported = await pg.eval(`createImageBitmap(new Blob([new Uint8Array(0)], { type: 'image/avif' })).then(() => true, () => 'decodifica (vacío rechazado)')`);
} finally { await lab.close(); }

console.log('formato   peso medio / mediana / máx (KB)   codificar (ms, Pillow)   decodificar mediana (ms): CPU×1 · CPU×4');
for (const [fmt, w] of KINDS) {
  const k = `${fmt}${w}`; const s = out.sizes[k];
  console.log(`${k.padEnd(9)} ${String(s.avgKB).padStart(7)} / ${String(s.medKB).padStart(7)} / ${String(s.maxKB).padStart(7)}        ${String(out.encodeMs[k]).padStart(6)}                ${String(out.decodeMs.cpu1[k].median).padStart(6)} · ${String(out.decodeMs.cpu4[k].median).padStart(6)}`);
}
console.log('guardado en', saveResult(`formats_${arg.label || 'run'}`, out));
process.exit(0);
