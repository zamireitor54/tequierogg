#!/usr/bin/env node
// Copia LIMPIA del código en un ZIP (npm run package:source). Es una lista de lo que SÍ entra, no de lo que sobra: lo que no está en
// ROOT_FILES / ROOT_DIRS no se copia, y dentro de ellas se excluye lo privado y lo generado. Antes de comprimir se busca secretos y se
// aborta ante cualquier hallazgo.
//
// OJO: una copia del código NO es una copia de seguridad de los recuerdos (fotos y notas viven en Supabase; la grabación, fuera del proyecto).
//
// Sirve para que alguien revise el código SIN recibir nuestros datos personales: nunca lleva fotografías personales (img/*.jpg,
// img/home/) ni documentos personales (originales/documentos/); la aplicación mostrará huecos donde van las fotos. Solo se conserva la
// última copia: al crear una nueva se retiran las anteriores de dist/ (únicamente archivos ZAMGE-codigo-*.zip).
//
//   node tools/package-source.mjs               → dist/ZAMGE-codigo-<fecha>.zip
//   node tools/package-source.mjs --dry-run     solo el inventario
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findSecrets, TEXT_EXTENSIONS } from './lib/secrets.mjs';
import { createZip, readZip } from './lib/zip.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const ROOT_FILES = Object.freeze([
  'index.html', 'manifest.webmanifest', 'sw.js', 'server.js', 'package.json', 'package-lock.json', 'vercel.json',
  '.env.example', '.gitignore', '.gitattributes', '.nojekyll', '.vercelignore', 'README.md', 'CLAUDE.md',
]);
export const ROOT_DIRS = Object.freeze(['app', 'server', 'content', 'img', 'originales', 'archive', 'tests', 'tools', 'sql', 'docs', '.claude', '.github']);

const SEGMENTS_OUT = new Set(['node_modules', '.git', 'private', 'privado', 'transcripciones', '.artifacts', 'dist', '.out', 'content-drafts', 'data']);
const NAME_OUT = [
  /^\.env(?!\.example$)/i, /^voz/i, /\.(mp3|m4a|aac|wav|flac|ogg|opus|mkv|mp4|mov|webm|srt|vtt)$/i, /\.(transcripcion|transcript)\./i,
  /\.(bak|old|orig|log|tmp|zip|rar|7z|bundle)$/i, /607_mensajes/i, /^zamge_2\.0_mision_final/i, /\.local\.(md|json)$/i, /^push-subscriptions/i, /^(thumbs\.db|\.ds_store)$/i,
];
// Fotografías y documentos personales: fuera de la copia (solo una prueba puede pedir lo contrario con photos: true).
const PHOTOS = [/^img\/[^/]+\.(jpe?g|heic|webp)$/i, /^img\/home\//i, /^originales\/documentos\//i];
const OLD_COPY = /^ZAMGE-codigo-\d{8}-\d{4}(-sin-fotos)?\.zip$/;
// Rutas exactas que la regla «voz*» no debe llevarse: son guiones SQL, sin audio ni textos (misma excepción en .gitignore).
const SAFE_PATHS = new Set(['sql/voz-privada.sql', 'sql/voz-privada-rollback.sql']);

export function isPackaged(rel, { photos = false } = {}) {
  if (SAFE_PATHS.has(rel)) return true;
  const segments = rel.split('/');
  if (segments.length === 1 ? !ROOT_FILES.includes(rel) : !ROOT_DIRS.includes(segments[0])) return false;
  if (segments.some((s) => SEGMENTS_OUT.has(s.toLowerCase()))) return false;
  if (segments.slice(1).concat(segments.length === 1 ? segments : []).some((s) => NAME_OUT.some((re) => re.test(s)))) return false;
  return photos || !PHOTOS.some((re) => re.test(rel));
}

export function listSource(root = REPO, options = {}) {
  const out = [];
  const walk = (rel) => {
    for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) { if (!SEGMENTS_OUT.has(entry.name.toLowerCase())) walk(child); }
      else if (isPackaged(child, options)) out.push(child);
    }
  };
  for (const name of ROOT_FILES) if (fs.existsSync(path.join(root, name))) out.push(name);
  for (const dir of ROOT_DIRS) if (fs.existsSync(path.join(root, dir))) walk(dir);
  return out.sort();
}

export function inventory(root, files) {
  const groups = new Map();
  for (const rel of files) {
    const key = rel.includes('/') ? rel.split('/')[0] : '(raíz)';
    const g = groups.get(key) || { files: 0, bytes: 0 };
    g.files += 1; g.bytes += fs.statSync(path.join(root, rel)).size;
    groups.set(key, g);
  }
  return [...groups].sort((a, b) => b[1].bytes - a[1].bytes);
}

const NOTE = (photos) => `Copia del CÓDIGO de ZAMGE para revisarlo. Contiene nuestros textos históricos${photos ? ' y las fotografías de img/' : ' (sin fotografías ni documentos personales: la aplicación mostrará huecos)'}: trátala como privada.

No incluye (a propósito): historial de git, node_modules, .env y claves, suscripciones push, borradores, la grabación de voz ni sus derivados,
documentos privados, respaldos ni salidas de pruebas. No es una copia de seguridad de los recuerdos: fotos y notas viven en Supabase.

Puesta en marcha: npm ci · npm run check · npm run test:unit · npm run dev  (ver README.md)
INVENTARIO.sha256 lista cada archivo con su huella.
`;

export function packageSource({ root = REPO, photos = false, now = new Date(), outFile } = {}) {
  const files = listSource(root, { photos });
  const findings = [];
  const entries = [];
  const hashes = [];
  for (const rel of files) {
    const file = path.join(root, rel);
    const data = fs.readFileSync(file);
    if (TEXT_EXTENSIONS.has(path.extname(rel).toLowerCase())) for (const name of findSecrets(data.toString('utf8'))) findings.push(`${rel}: ${name}`);
    entries.push({ name: `ZAMGE/${rel}`, data, mtime: fs.statSync(file).mtime });
    hashes.push(`${crypto.createHash('sha256').update(data).digest('hex')}  ${rel}`);
  }
  if (findings.length) throw new Error(`Posibles secretos; no se crea la copia:\n  ${findings.join('\n  ')}`);
  entries.push({ name: 'ZAMGE/LEEME-ESTA-COPIA.txt', data: Buffer.from(NOTE(photos)), mtime: now });
  entries.push({ name: 'ZAMGE/INVENTARIO.sha256', data: Buffer.from(`${hashes.join('\n')}\n`), mtime: now });
  const zip = createZip(entries);
  if (readZip(zip).length !== entries.length) throw new Error('El ZIP no se pudo releer');
  const stamp = now.toISOString().replace(/[-:]/g, '').slice(0, 13).replace('T', '-');
  const target = outFile || path.join(root, 'dist', `ZAMGE-codigo-${stamp}.zip`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, zip, { flag: 'wx' });
  // Solo la última: ya escrita y releída la nueva, se retiran las copias anteriores de dist/ (solo el nombre exacto de este comando).
  const removed = [];
  if (!outFile) {
    for (const name of fs.readdirSync(path.dirname(target))) {
      if (OLD_COPY.test(name) && name !== path.basename(target)) { fs.rmSync(path.join(path.dirname(target), name)); removed.push(name); }
    }
  }
  return { target, files, bytes: zip.length, sha256: crypto.createHash('sha256').update(zip).digest('hex'), removed };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const files = listSource(REPO);
    console.log('Inventario de lo que entra en la copia:');
    for (const [dir, g] of inventory(REPO, files)) console.log(`  ${dir.padEnd(12)} ${String(g.files).padStart(4)} archivos  ${(g.bytes / 1048576).toFixed(2).padStart(7)} MB`);
    if (!process.argv.includes('--dry-run')) {
      const result = packageSource();
      console.log(`\n${path.relative(REPO, result.target)}  (${result.files.length} archivos, ${(result.bytes / 1048576).toFixed(2)} MB)\nsha256 ${result.sha256}`);
      if (result.removed.length) console.log(`Copias anteriores retiradas de dist/: ${result.removed.join(', ')}`);
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
