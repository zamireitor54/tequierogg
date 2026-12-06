#!/usr/bin/env node
// Construye el sitio PUBLICABLE en dist/site/ copiando exactamente la lista de archivos públicos (server/public-files.js).
// Nada más entra: ni datos, ni documentos, ni pruebas, ni borradores, ni grabaciones. No publica nada: solo prepara la carpeta.
// Después compila los módulos de esa copia (tools/bundle-site.mjs; necesita `npm install`). El código fuente no se toca.
//
//   node tools/build-site.mjs                 (npm run build:site)
//   node tools/build-site.mjs --sin-compilar  deja la copia tal cual, con los módulos sueltos
//   node tools/build-site.mjs --dry-run       revisa lo que se publicaría (y busca secretos) sin escribir
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PRIVATE_TEXTS } from '../app/config.js';
import { findSecrets, TEXT_EXTENSIONS } from './lib/secrets.mjs';

const require = createRequire(import.meta.url);
const { listPublicFiles } = require('../server/public-files.js');
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SITE_MARKER = '.zamge-build';

export function buildSite({ root = REPO, out = path.join(root, 'dist', 'site'), dryRun = false, privateTexts = PRIVATE_TEXTS.enabled } = {}) {
  // En modo privado los textos de siempre no se publican: la aplicación los lee del cajón privado (app/services/private-texts.js).
  const files = listPublicFiles(root).filter((rel) => !(privateTexts && rel.startsWith('content/historico/')));
  if (!files.includes('index.html')) throw new Error('No se encontró index.html entre los archivos públicos');
  const findings = [];
  let bytes = 0;
  for (const rel of files) {
    const file = path.join(root, ...rel.split('/'));
    bytes += fs.statSync(file).size;
    if (TEXT_EXTENSIONS.has(path.extname(rel).toLowerCase())) {
      for (const name of findSecrets(fs.readFileSync(file, 'utf8'))) findings.push(`${rel}: ${name}`);
    }
  }
  if (findings.length) throw new Error(`Hay posibles secretos en archivos públicos; no se construye nada:\n  ${findings.join('\n  ')}`);
  if (!dryRun) {
    // Solo se vacía una carpeta que creó esta herramienta (tiene el marcador) o que aún no existe.
    if (fs.existsSync(out)) {
      if (fs.lstatSync(out).isSymbolicLink() || !fs.existsSync(path.join(out, SITE_MARKER))) throw new Error(`${out} existe y no la creó esta herramienta: no se toca`);
      fs.rmSync(out, { recursive: true, force: true });
    }
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, SITE_MARKER), 'Carpeta generada por tools/build-site.mjs; se vacía en cada construcción.\n');
    for (const rel of files) {
      const target = path.join(out, ...rel.split('/'));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(root, ...rel.split('/')), target);
    }
    // GitHub Pages no debe pasar el sitio por Jekyll (ignoraría carpetas y archivos).
    fs.writeFileSync(path.join(out, '.nojekyll'), '');
  }
  return { files, bytes, out };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const dryRun = process.argv.includes('--dry-run');
    const { files, bytes, out } = buildSite({ dryRun });
    console.log(`${dryRun ? 'Se publicarían' : 'Sitio construido:'} ${files.length} archivos, ${(bytes / 1048576).toFixed(2)} MB${dryRun ? '' : ` en ${path.relative(REPO, out)}`}`);
    if (!dryRun && !process.argv.includes('--sin-compilar')) {
      const { bundleSite } = await import('./bundle-site.mjs');
      const built = await bundleSite(out).catch((error) => {
        if (error.code === 'ERR_MODULE_NOT_FOUND') throw new Error('Falta el compilador: ejecuta `npm install` y repite (o usa --sin-compilar).');
        throw error;
      });
      console.log(`Compilado: ${built.chunks} trozos (${Math.round(built.bytes / 1024)} KB sin comprimir), ${built.preloads} adelantados, ${built.removed} módulos sueltos retirados.`);
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
