// Conservación de los mensajes históricos: tools/verify-letters.mjs frente a tests/fixtures/letters-baseline.json.
// Falla si cambia UN carácter de cualquier mensaje, su orden, su fecha o la cantidad (y se prueba que de verdad lo detecta).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildSnapshot, compareSnapshots, readSources, serialize, ROOT, BASELINE_PATH, addDays } from '../../tools/verify-letters.mjs';

const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
const TOOL = path.join(ROOT, 'tools', 'verify-letters.mjs');

test('node tools/verify-letters.mjs (sin flags) sale en verde con las fuentes actuales', () => {
  const r = spawnSync(process.execPath, [TOOL], { encoding: 'utf8', cwd: path.dirname(fileURLToPath(import.meta.url)) });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Conservación verificada: 603 mensajes en 6 colecciones/);
  assert.match(r.stdout, /chapter-one\s+365 mensajes, 2025-11-17 → 2026-11-16/);
});

test('la línea base: 603 mensajes, solo hashes y metadatos (NUNCA el texto), primer capítulo del 17-nov-2025 al 16-nov-2026', async () => {
  assert.equal(baseline.totals.letters, 603);
  assert.deepEqual(Object.entries(baseline.collections).map(([k, c]) => [k, c.count]), [['chapter-one', 365], ['months', 8], ['love-notes', 50], ['hugs', 50], ['reasons', 100], ['birthday', 30]]);
  const c1 = baseline.collections['chapter-one'];
  c1.items.forEach((it, i) => { assert.equal(it.id, `c1-${String(i + 1).padStart(3, '0')}`); assert.equal(it.date, addDays('2025-11-17', i)); assert.match(it.sha256, /^[0-9a-f]{64}$/); });
  assert.equal(c1.items[0].date, '2025-11-17');
  assert.equal(c1.items[364].date, '2026-11-16');
  assert.equal(c1.endDate, '2026-11-16');
  assert.match(baseline.globalHash, /^[0-9a-f]{64}$/);
  assert.equal(baseline.backend.dailyFromServerModuleMatches, true);
  // El archivo de la línea base no contiene ningún mensaje (ni siquiera un trozo de 30 caracteres de ellos).
  const raw = fs.readFileSync(BASELINE_PATH, 'utf8');
  const { mod, monthly } = await readSources();
  const texts = [...mod.dailyMessages, ...mod.loveNotes, ...mod.comfortMessages, ...mod.hundredReasons, ...mod.birthdayMessages, ...Object.values(monthly).map((m) => m.body)];
  for (const t of texts) assert.ok(!raw.includes(t.slice(0, 30)), `la línea base contiene texto: ${t.slice(0, 30)}`);
  assert.equal(raw, serialize(JSON.parse(raw)), 'el archivo está en el formato canónico (una línea por mensaje)');
});

/* ── Se detecta cualquier cambio: copias temporales con una alteración ───────────────────────────────────────────── */
const FILES = ['diarios.js', 'colecciones.js', 'mensuales.js'];
async function withTamperedCopy(mutate) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zamge-verify-'));
  try {
    fs.mkdirSync(path.join(dir, 'content', 'historico'), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'content', 'package.json'), path.join(dir, 'content', 'package.json'));
    for (const f of FILES) fs.writeFileSync(path.join(dir, 'content', 'historico', f), mutate(f, fs.readFileSync(path.join(ROOT, 'content', 'historico', f), 'utf8')));
    return compareSnapshots(baseline, await buildSnapshot(dir));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const same = (_f, s) => s;
const only = (file, fn) => (f, s) => (f === file ? fn(s) : s);
const changed = (before, after) => { assert.notEqual(after, before, 'la alteración de prueba no encontró el texto'); return after; };
const swap = (file, a, b) => only(file, (s) => changed(s, s.replace(a, b)));

test('sin alterar nada, la copia temporal coincide (la prueba negativa es válida)', async () => {
  const r = await withTamperedCopy(same);
  assert.equal(r.ok, true, r.errors.join('\n'));
});

test('detecta un carácter cambiado en un mensaje diario (ortografía «corregida», emoji quitado, etc.)', async () => {
  const r = await withTamperedCopy(swap('diarios.js', 'Día 200:', 'Día 200 :'));
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /el TEXTO de c1-200 cambió/.test(e)), r.errors.join('\n'));
});

test('detecta cambios en cumpleaños y cartas mensuales (texto y título)', async () => {
  const r = await withTamperedCopy((f, s) => {
    if (f === 'colecciones.js') return changed(s, s.replace('Feliz cumpleaños, mi fresita.', 'Feliz cumpleanos, mi fresita.'));
    if (f === 'mensuales.js') return changed(s, s.replace("title: 'Abril'", "title: 'Abril.'").replace('quería escribirte algo bonito porque sí', 'queria escribirte algo bonito porque si'));
    return s;
  });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /birthday-001/.test(e)), r.errors.join('\n'));
  assert.ok(r.errors.some((e) => /monthly-2026-04/.test(e)), r.errors.join('\n'));
});

test('detecta un mensaje borrado, uno añadido y dos intercambiados de sitio', async () => {
  const removed = await withTamperedCopy(only('diarios.js', (s) => changed(s, s.replace(/^\s*"Día 365:.*$/m, ''))));
  assert.equal(removed.ok, false);
  assert.ok(removed.errors.some((e) => /cantidad 365 → 364/.test(e) || /falta c1-365/.test(e)), removed.errors.join('\n'));

  const added = await withTamperedCopy(swap('colecciones.js', 'export const birthdayMessages = [', 'export const birthdayMessages = [\n  "Un mensaje nuevo que no estaba",'));
  assert.equal(added.ok, false);
  assert.ok(added.errors.some((e) => /birthday: cantidad 30 → 31/.test(e)));

  const swapped = await withTamperedCopy(only('colecciones.js', (s) => {
    const a = 'Gracias por existir y por cruzarte en mi camino.';
    const b = 'Que hoy te abrace la vida tan bonito como tú me abrazas el alma.';
    return changed(s, s.replace(a, '@@A@@').replace(b, a).replace('@@A@@', b));
  }));
  assert.equal(swapped.ok, false);
  assert.ok(swapped.errors.some((e) => /birthday-002/.test(e)) && swapped.errors.some((e) => /birthday-003/.test(e)));
});

test('detecta que el primer capítulo se salga de sus fechas (un mensaje 366 o uno menos)', async () => {
  const extra = await withTamperedCopy(only('diarios.js', (s) => changed(s, s.replace(/("Día 365:[^\n]*")(\r?\n\];)/, '$1,\n  "Día 366: de más"$2'))));
  assert.equal(extra.ok, false);
  assert.ok(extra.errors.some((e) => /chapter-one/.test(e)), extra.errors.join('\n'));
});

test('detecta que una colección deje de exportarse (la app y el servidor la perderían)', async () => {
  await assert.rejects(withTamperedCopy(swap('diarios.js', 'export const dailyMessages = [', 'const dailyMessages = [')), /ya no exporta dailyMessages/);
});

test('cambiar partes del archivo que NO son textos solo genera una nota informativa, no un fallo', async () => {
  const r = await withTamperedCopy(only('mensuales.js', (s) => `${s}\n// comentario nuevo\n`));
  assert.equal(r.ok, true);
  assert.ok(r.notes.some((n) => /mensuales\.js: el archivo cambió/.test(n)));
});

test('--write escribe un archivo reproducible (mismo contenido que el actual, salvo los hashes informativos de los archivos completos)', async () => {
  const current = await buildSnapshot();
  assert.equal(serialize({ ...current, sourceFiles: baseline.sourceFiles }), fs.readFileSync(BASELINE_PATH, 'utf8'));
});
