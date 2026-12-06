// Salidas generadas por pruebas y herramientas: SOLO en `.artifacts/` (ignorada por git y nunca publicada ni copiada).
//   .artifacts/runs/<fecha>-<pid>/…   una carpeta por ejecución, con marcador `.zamge-run.json`
//   .artifacts/cache/…                derivados caros y regenerables (p. ej. fotos de prueba del laboratorio de rendimiento)
//   .artifacts/keep/…                 evidencia que alguien decidió proteger: la limpieza NUNCA la toca
// La limpieza solo borra carpetas hijas directas de runs/ que tengan el marcador (y cache/ cuando se pide), jamás otra cosa.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const ARTIFACTS = path.join(REPO, '.artifacts');
export const RUN_MARKER = '.zamge-run.json';
export const DEFAULT_KEEP_RUNS = 5;
export const DEFAULT_MAX_MB = 300;

const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };

/** Crea (si falta) la estructura y se niega a trabajar si alguna carpeta es un enlace hacia otro sitio. */
function ensureLayout(root) {
  const runs = path.join(root, 'runs');
  for (const dir of [root, runs]) {
    if (isLink(dir)) throw new Error(`${dir} es un enlace: no se usa para salidas generadas`);
    fs.mkdirSync(dir, { recursive: true });
  }
  const readme = path.join(root, 'LEEME.txt');
  if (!fs.existsSync(readme)) fs.writeFileSync(readme, 'Salidas generadas por las pruebas de ZAMGE. Se pueden borrar con: npm run clean:artifacts\nLo que quieras conservar, cópialo a keep/.\n');
  return runs;
}

function dirBytes(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) total += dirBytes(p);
    else if (entry.isFile()) total += fs.statSync(p).size;
  }
  return total;
}

function readMarker(dir) {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(dir, RUN_MARKER), 'utf8'));
    return data && data.zamge === true ? data : null;
  } catch { return null; }
}

/** Ejecuciones reconocidas (carpetas con marcador), de la más nueva a la más antigua. */
export function listRuns(root = ARTIFACTS) {
  const runs = path.join(root, 'runs');
  if (isLink(root) || isLink(runs) || !fs.existsSync(runs)) return [];
  return fs.readdirSync(runs, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.isSymbolicLink())
    .map((e) => ({ dir: path.join(runs, e.name), name: e.name, marker: readMarker(path.join(runs, e.name)) }))
    .filter((r) => r.marker)
    .sort((a, b) => b.marker.created - a.marker.created || b.name.localeCompare(a.name))
    .map((r) => ({ ...r, bytes: dirBytes(r.dir) }));
}

/** Borra UNA ejecución tras comprobar que es una carpeta hija directa de runs/, real y con marcador. */
export function removeRun(dir, root = ARTIFACTS) {
  const runs = path.join(root, 'runs');
  if (path.dirname(path.resolve(dir)) !== path.resolve(runs)) throw new Error(`Fuera de ${runs}: ${dir}`);
  if (isLink(root) || isLink(runs) || isLink(dir)) throw new Error(`Es un enlace: ${dir}`);
  if (!readMarker(dir)) throw new Error(`Sin marcador de ejecución: ${dir}`);
  fs.rmSync(dir, { recursive: true, force: true });
}

/**
 * Retención: conserva las `keepRuns` ejecuciones más recientes y, además, no pasa de `maxMB` entre todas.
 * `protect` son carpetas que no se borran (la ejecución en curso). Devuelve las eliminadas.
 */
export function pruneRuns({ root = ARTIFACTS, keepRuns = Number(process.env.ZAMGE_KEEP_RUNS || DEFAULT_KEEP_RUNS), maxMB = Number(process.env.ZAMGE_ARTIFACTS_MB || DEFAULT_MAX_MB), protect = [], dryRun = false } = {}) {
  const safe = new Set(protect.map((p) => path.resolve(p)));
  const removed = [];
  let kept = 0; let bytes = 0;
  for (const run of listRuns(root)) {
    const protectedRun = safe.has(path.resolve(run.dir));
    // Una ejecución que sigue viva (menos de 6 h y su proceso existe) tampoco se toca.
    const alive = Date.now() - run.marker.created < 6 * 3600e3 && run.marker.pid !== process.pid && processAlive(run.marker.pid);
    if (protectedRun || alive || (kept < keepRuns && bytes + run.bytes <= maxMB * 1048576)) { kept += 1; bytes += run.bytes; continue; }
    if (!dryRun) removeRun(run.dir, root);
    removed.push(run);
  }
  return removed;
}

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

/** Crea la carpeta de una ejecución nueva (con marcador) y aplica la retención. */
export function createRun(label = 'run', { root = ARTIFACTS, prune = true } = {}) {
  const runs = ensureLayout(root);
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  let dir = path.join(runs, `${stamp}-${process.pid}`);
  for (let i = 2; fs.existsSync(dir); i += 1) dir = path.join(runs, `${stamp}-${process.pid}-${i}`);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, RUN_MARKER), JSON.stringify({ zamge: true, created: Date.now(), pid: process.pid, label }));
  if (prune) pruneRuns({ root, protect: [dir] });
  return dir;
}

let current = null;
/** Carpeta de la ejecución en curso: la que indique el lanzador (ZAMGE_RUN_DIR) o una nueva para este proceso. */
export function runDir() {
  if (current) return current;
  const given = process.env.ZAMGE_RUN_DIR;
  if (given && readMarker(given) && path.dirname(path.resolve(given)) === path.join(ARTIFACTS, 'runs')) current = path.resolve(given);
  else current = createRun(path.basename(process.argv[1] || 'node'));
  return current;
}

/** Subcarpeta de salida (se crea) dentro de la ejecución en curso: outDir('galeria'), outDir('perf', 'etiqueta'). */
export function outDir(...parts) {
  const dir = path.join(runDir(), ...parts);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Caché regenerable que sobrevive entre ejecuciones. */
export function cacheDir(...parts) {
  const dir = path.join(ARTIFACTS, 'cache', ...parts);
  ensureLayout(ARTIFACTS);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
