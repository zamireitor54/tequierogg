// La limpieza automática solo borra ejecuciones generadas y marcadas; nunca keep/, carpetas ajenas ni nada fuera de su raíz.
// Se prueba en una carpeta temporal.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRun, listRuns, pruneRuns, removeRun, RUN_MARKER } from '../../tools/lib/artifacts.mjs';

function temp(run) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'zamge-art-'));
  try { return run(path.join(base, '.artifacts'), base); } finally { fs.rmSync(base, { recursive: true, force: true }); }
}
const write = (file, bytes = 10) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.alloc(bytes)); };

test('cada ejecución tiene carpeta propia y marcador; la retención deja las más recientes', () => temp((root) => {
  const dirs = [];
  for (let i = 0; i < 7; i += 1) {
    const dir = createRun('prueba', { root, prune: false });
    write(path.join(dir, 'salida.txt'));
    fs.writeFileSync(path.join(dir, RUN_MARKER), JSON.stringify({ zamge: true, created: 1000 + i, pid: process.pid }));
    dirs.push(dir);
  }
  assert.equal(new Set(dirs).size, 7);
  assert.equal(pruneRuns({ root, keepRuns: 3, maxMB: 100, dryRun: true }).length, 4);
  assert.equal(listRuns(root).length, 7);
  pruneRuns({ root, keepRuns: 3, maxMB: 100 });
  assert.deepEqual(listRuns(root).map((r) => r.dir), [dirs[6], dirs[5], dirs[4]]);
}));

test('el límite de tamaño también descarta, y la ejecución protegida se conserva', () => temp((root) => {
  const old = createRun('vieja', { root, prune: false });
  write(path.join(old, 'grande.bin'), 2 * 1048576);
  const removed = pruneRuns({ root, keepRuns: 5, maxMB: 1, protect: [] });
  assert.equal(removed.length, 1);
  const current = createRun('actual', { root, prune: false });
  write(path.join(current, 'grande.bin'), 2 * 1048576);
  assert.equal(pruneRuns({ root, keepRuns: 0, maxMB: 0, protect: [current] }).length, 0);
}));

test('keep/ y las carpetas sin marcador no se tocan nunca', () => temp((root, base) => {
  createRun('x', { root, prune: false });
  write(path.join(root, 'keep', 'evidencia.png'));
  write(path.join(root, 'runs', 'carpeta-a-mano', 'foto.jpg'));
  write(path.join(base, 'fuera', 'recuerdo.jpg'));
  pruneRuns({ root, keepRuns: 0, maxMB: 0 });
  assert.ok(fs.existsSync(path.join(root, 'keep', 'evidencia.png')));
  assert.ok(fs.existsSync(path.join(root, 'runs', 'carpeta-a-mano', 'foto.jpg')));
  assert.throws(() => removeRun(path.join(root, 'runs', 'carpeta-a-mano'), root), /marcador/);
  assert.throws(() => removeRun(path.join(base, 'fuera'), root), /Fuera de/);
  assert.throws(() => removeRun(path.join(root, 'runs', '..', 'keep'), root), /Fuera de/);
  assert.ok(fs.existsSync(path.join(base, 'fuera', 'recuerdo.jpg')));
}));

test('un enlace dentro de runs/ hacia otra carpeta no se sigue', (t) => temp((root, base) => {
  createRun('x', { root, prune: false });
  const outside = path.join(base, 'personal');
  write(path.join(outside, 'recuerdo.jpg'));
  fs.writeFileSync(path.join(outside, RUN_MARKER), JSON.stringify({ zamge: true, created: 1, pid: 0 }));
  try { fs.symlinkSync(outside, path.join(root, 'runs', 'enlace'), 'junction'); } catch { return t.skip('sin permiso para crear enlaces'); }
  pruneRuns({ root, keepRuns: 0, maxMB: 0 });
  assert.throws(() => removeRun(path.join(root, 'runs', 'enlace'), root), /enlace/);
  assert.ok(fs.existsSync(path.join(outside, 'recuerdo.jpg')));
  return undefined;
}));
