#!/usr/bin/env node
// Ejecuta las pruebas de navegador de tests/e2e, UNA a una y con un solo Chrome en el equipo (mismo candado que tools/chrome-lock.sh,
// así que no lo envuelvas con ese script). Datos y red simulados. Todo lo generado va a una sola carpeta de .artifacts/runs/.
//
//   npm run test:e2e                      todas
//   npm run test:e2e -- home letters      solo esas
//   npm run test:e2e -- --shots           guarda además las capturas (por defecto solo al repetir una que falló)
//   npm run test:e2e -- --sin-repetir     no repite las que fallan
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRun } from './lib/artifacts.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SUITES_DIR = path.join(REPO, 'tests', 'e2e');
const MEASUREMENTS = new Set(['perf']); // miden, no aprueban: se ejecutan a mano (ver docs/performance.md)
const TIMEOUT_MS = Number(process.env.ZAMGE_E2E_TIMEOUT || 600000);
const LOCK = process.env.ZAMGE_SHARED_CHROME_LOCK || path.join(os.tmpdir(), 'zamge-chrome.lockdir');

const args = process.argv.slice(2);
const shots = args.includes('--shots');
const retry = !args.includes('--sin-repetir');
const wanted = args.filter((a) => !a.startsWith('--')).map((a) => path.basename(a, '.mjs'));
const all = fs.readdirSync(SUITES_DIR).filter((n) => n.endsWith('.mjs')).map((n) => n.slice(0, -4))
  .filter((n) => !MEASUREMENTS.has(n) && (shots || n !== 'screens')) // «screens» solo hace capturas: entra con --shots o pidiéndola
  .sort();
const unknown = wanted.filter((n) => !fs.existsSync(path.join(SUITES_DIR, `${n}.mjs`)));
if (unknown.length) { console.error(`No existen: ${unknown.join(', ')}\nDisponibles: ${all.join(', ')}`); process.exit(2); }
const suites = wanted.length ? wanted : all;

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function acquireLock() {
  for (let waited = 0; ; waited += 3) {
    try { fs.mkdirSync(LOCK); return; } catch (error) { if (error.code !== 'EEXIST') throw error; }
    try { if (Date.now() - fs.statSync(LOCK).mtimeMs > 20 * 60000) { fs.rmdirSync(LOCK); continue; } } catch { continue; }
    if (waited === 0) console.log(`Otro proceso está usando Chrome; esperando (${LOCK})…`);
    if (waited > 1500) throw new Error('Espera excesiva por el candado de Chrome');
    await pause(3000);
  }
}

const run = createRun('e2e');
let locked = false;
const release = () => { if (locked) { locked = false; try { fs.rmdirSync(LOCK); } catch { /* ya no está */ } } };
process.on('exit', release);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(130));

function execute(name, withShots) {
  const logFile = path.join(run, `${name}${withShots && !shots ? '.repeticion' : ''}.log`);
  return new Promise((resolve) => {
    const log = fs.createWriteStream(logFile);
    const env = { ...process.env, ZAMGE_RUN_DIR: run, ...(withShots ? { ZAMGE_SHOTS: '1' } : {}) };
    const child = spawn(process.execPath, [path.join(SUITES_DIR, `${name}.mjs`)], { cwd: REPO, env });
    let tail = '';
    const collect = (chunk) => { log.write(chunk); tail = (tail + chunk).slice(-6000); };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    const timer = setTimeout(() => { collect('\nTIEMPO AGOTADO\n'); child.kill('SIGKILL'); }, TIMEOUT_MS);
    const beat = setInterval(() => { try { const now = new Date(); fs.utimesSync(LOCK, now, now); } catch { /* sin candado */ } }, 60000);
    child.on('close', (code) => { clearTimeout(timer); clearInterval(beat); log.end(); resolve({ ok: code === 0, tail, logFile }); });
  });
}

await acquireLock();
locked = true;
const failed = [];
const flaky = [];
console.log(`${suites.length} pruebas · salida en ${path.relative(REPO, run)}\n`);
for (const name of suites) {
  const start = Date.now();
  let result = await execute(name, shots);
  let note = '';
  if (!result.ok && retry) {
    const again = await execute(name, true);
    if (again.ok) { flaky.push(name); note = ' (falló la primera vez y pasó al repetir)'; }
    result = again;
  }
  console.log(`${result.ok ? 'ok  ' : 'FALLA'} ${name.padEnd(22)} ${((Date.now() - start) / 1000).toFixed(0).padStart(4)} s${note}`);
  if (!result.ok) {
    failed.push(name);
    console.log(result.tail.split('\n').filter((l) => /FAIL|FALL|Error|✗|TIEMPO/.test(l)).slice(-12).map((l) => `        ${l.slice(0, 220)}`).join('\n'));
    console.log(`        registro: ${path.relative(REPO, result.logFile)}`);
  }
}
release();
console.log(`\n${suites.length - failed.length}/${suites.length} en orden.${flaky.length ? ` Inestables: ${flaky.join(', ')}.` : ''}${failed.length ? ` Fallan: ${failed.join(', ')}.` : ''}`);
process.exit(failed.length ? 1 : 0);
