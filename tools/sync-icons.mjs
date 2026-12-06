#!/usr/bin/env node
// Regenera el sprite SVG inline de index.html a partir de app/components/icons.js (única fuente de verdad).
// Uso: node tools/sync-icons.mjs          (escribe index.html)
//      node tools/sync-icons.mjs --check  (solo comprueba; sale con código 1 si está desincronizado)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { PATHS } = await import(pathToFileURL(path.join(root, 'app/components/icons.js')).href);
const file = path.join(root, 'index.html');
const raw = fs.readFileSync(file, 'utf8');
// Se compara y se escribe respetando los finales de línea del archivo (git en Windows los deja en CRLF).
const eol = raw.includes('\r\n') ? '\r\n' : '\n';
const html = raw.replace(/\r\n/g, '\n');
const START = '<!-- sprite:start -->';
const END = '<!-- sprite:end -->';
const a = html.indexOf(START);
const b = html.indexOf(END);
if (a < 0 || b < 0) {
  console.error('Faltan los marcadores sprite:start / sprite:end en index.html');
  process.exit(2);
}

const symbols = Object.entries(PATHS)
  .map(([name, body]) => `<symbol id="zg-i-${name}" viewBox="0 0 24 24">${body}</symbol>`)
  .join('\n');
const block = `${START}\n<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false">\n${symbols}\n</svg>\n${END}`;
const next = html.slice(0, a) + block + html.slice(b + END.length);

if (process.argv.includes('--check')) {
  if (next !== html) {
    console.error('El sprite de index.html está desactualizado: ejecuta node tools/sync-icons.mjs');
    process.exit(1);
  }
  console.log('Sprite sincronizado.');
} else if (next !== html) {
  fs.writeFileSync(file, next.replace(/\n/g, eol));
  console.log(`Sprite actualizado (${Object.keys(PATHS).length} iconos).`);
} else {
  console.log('Sin cambios.');
}
