// Limpieza segura de las salidas generadas (npm run clean:artifacts). Solo actúa dentro de `.artifacts/`:
//   (sin opciones)   aplica la retención (últimas 5 ejecuciones, máx. 300 MB)
//   --all            borra todas las ejecuciones y la caché regenerable
//   --dry-run        dice qué borraría, sin borrar
// `.artifacts/keep/` y todo lo demás del proyecto no se tocan nunca.
import fs from 'node:fs';
import path from 'node:path';
import { ARTIFACTS, listRuns, pruneRuns } from './lib/artifacts.mjs';

const args = new Set(process.argv.slice(2));
const unknown = [...args].filter((a) => a !== '--all' && a !== '--dry-run');
if (unknown.length) { console.error(`Opciones no reconocidas: ${unknown.join(' ')}`); process.exit(2); }
const dryRun = args.has('--dry-run');
const all = args.has('--all');
const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;

const before = listRuns();
const removed = pruneRuns(all ? { keepRuns: 0, maxMB: 0, dryRun } : { dryRun });
let freed = removed.reduce((s, r) => s + r.bytes, 0);
for (const r of removed) console.log(`${dryRun ? 'se borraría' : 'borrada'}  .artifacts/runs/${r.name}  (${mb(r.bytes)})`);

const cache = path.join(ARTIFACTS, 'cache');
if (all && fs.existsSync(cache) && !fs.lstatSync(cache).isSymbolicLink() && !fs.lstatSync(ARTIFACTS).isSymbolicLink()) {
  const size = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((s, e) => s + (e.isDirectory() ? size(path.join(dir, e.name)) : e.isFile() ? fs.statSync(path.join(dir, e.name)).size : 0), 0);
  const bytes = size(cache);
  if (!dryRun) fs.rmSync(cache, { recursive: true, force: true });
  freed += bytes;
  console.log(`${dryRun ? 'se borraría' : 'borrada'}  .artifacts/cache  (${mb(bytes)})`);
}
console.log(`${dryRun ? 'Liberaría' : 'Liberados'} ${mb(freed)}; ${before.length - removed.length} ejecución(es) conservada(s). keep/ intacta.`);
