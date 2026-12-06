#!/usr/bin/env node
// Comprobación general sin navegador ni red (npm run check). No escribe nada.
//  1. sintaxis de todo el JavaScript   2. importaciones relativas que existen y límites entre capas
//  3. CSS generado e iconos al día     4. los 603 textos históricos intactos (y los borradores del segundo capítulo, si están)
//  5. el sitio publicable no contiene secretos     6. pruebas unitarias (--sin-pruebas las omite)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findImportProblems } from './lib/imports.mjs';
import { privatePaths } from './lib/private-paths.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(path.join(REPO, dir), { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) walk(rel, out);
    else if (/\.(js|mjs|cjs)$/.test(entry.name)) out.push(rel);
  }
  return out;
}

function step(title, run) {
  const problems = run() || [];
  console.log(`${problems.length ? 'FALLA' : 'ok   '} ${title}`);
  for (const p of problems.slice(0, 20)) console.log(`        ${p}`);
  if (problems.length) failures.push(title);
}

const node = (args) => {
  const r = spawnSync(process.execPath, args, { cwd: REPO, encoding: 'utf8' });
  return r.status === 0 ? [] : `${r.stdout}\n${r.stderr}`.split('\n').filter(Boolean).slice(-20);
};

const sources = ['server.js', 'sw.js', ...['app', 'content', 'server', 'tools', 'tests'].flatMap((d) => walk(d))];
step(`sintaxis (${sources.length} archivos)`, () => sources.flatMap((f) => node(['--check', f])));
step('importaciones y límites entre capas', () => findImportProblems(REPO, sources));
step('archivos que pide index.html', () => {
  const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
  const refs = [...html.matchAll(/(?:href|src)="((?:app|content|img)\/[^"?#]+|manifest\.webmanifest)/g)].map((m) => m[1]);
  return [...new Set(refs)].filter((r) => !fs.existsSync(path.join(REPO, r))).map((r) => `no existe ${r}`);
});
step('CSS generado al día', () => node(['tools/build-css.mjs', '--check']));
step('iconos de index.html al día', () => node(['tools/sync-icons.mjs', '--check']));
step('603 textos históricos intactos', () => node(['tools/verify-letters.mjs']));
if (fs.existsSync(privatePaths(REPO).chapterTwo)) {
  step('borradores del segundo capítulo', () => node(['tools/verify-segundo-capitulo.mjs', '--final', '--quiet']));
}
step('sitio publicable sin secretos', () => node(['tools/build-site.mjs', '--dry-run']));
if (!process.argv.includes('--sin-pruebas')) step('pruebas unitarias', () => node(['--test', '--test-reporter=dot', 'tests/unit/*.test.*']));

console.log(failures.length ? `\n${failures.length} comprobaciones fallaron.` : '\nTodo en orden. (Las pruebas de navegador son aparte: npm run test:e2e)');
process.exit(failures.length ? 1 : 0);
