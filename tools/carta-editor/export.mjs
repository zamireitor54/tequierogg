#!/usr/bin/env node
// Prepara la carpeta lista para subir el día que autorices la activación: guion con tus correcciones, tu voz y solo las fotos que usa.
// Crea SIEMPRE una carpeta nueva con fecha (no sobrescribe ni borra nada). No sube nada. Solo muestra recuentos.
//
//   node tools/carta-editor/export.mjs [carpeta del paquete]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { catalogImage, currentManifest, manifestErrors, pathsOf } from './files.mjs';
import { privatePaths } from '../lib/private-paths.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DEFAULT_PACKAGE = privatePaths(ROOT).letterPackage;

export function exportLetter(packageDir = DEFAULT_PACKAGE, { now = new Date() } = {}) {
  const p = pathsOf(packageDir);
  const { manifest, problems } = currentManifest(packageDir);
  const errors = [...manifestErrors(manifest), ...problems];
  if (errors.length) return { ok: false, errors };
  const target = path.join(p.root, `entrega-${now.toISOString().slice(0, 19).replace(/[-:T]/g, '')}`);
  if (fs.existsSync(target)) return { ok: false, errors: ['La carpeta de entrega ya existe; vuelve a intentarlo.'] };
  fs.mkdirSync(path.join(target, 'fotos'), { recursive: true });
  const from = (rel) => {
    const inPackage = path.join(packageDir, ...rel.split('/'));
    if (fs.existsSync(inPackage)) return inPackage;
    const image = /^fotos\/([^/]+)\.webp$/.exec(rel);
    const found = image && catalogImage(packageDir, image[1]);
    if (!found) throw new Error(`Falta un archivo del guion (${rel.split('/')[0]}).`);
    return found;
  };
  for (const rel of [manifest.audio.file, ...manifest.photos.map((ph) => ph.file)]) fs.copyFileSync(from(rel), path.join(target, ...rel.split('/')), fs.constants.COPYFILE_EXCL);
  fs.writeFileSync(path.join(target, 'guion.json'), JSON.stringify(manifest), { flag: 'wx' });
  return { ok: true, errors: [], target, counts: { tramos: manifest.narration.segments.length, escenas: manifest.narration.scenes?.length || 0, fotos: manifest.photos.length } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = exportLetter(process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_PACKAGE);
  if (!result.ok) { console.error(`No se preparó la entrega:\n- ${result.errors.join('\n- ')}`); process.exit(1); }
  console.log(`Entrega preparada en ${result.target}\n${Object.entries(result.counts).map(([k, v]) => `${v} ${k}`).join(' · ')}. No se ha subido nada.`);
}
