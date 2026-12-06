// Lectura y escritura en la carpeta PRIVADA de la carta (fuera del proyecto): …\carta-voz\{paquete, guion, fotos}. Solo se escribe
// guion/correcciones.json (guardando antes la versión anterior); ni el paquete construido, ni la fuente, ni la grabación se tocan.
import fs from 'node:fs';
import path from 'node:path';
import { validateExperience } from '../../app/experiences/registry.js';
import { applyCorrections, applyHighlights, cleanCorrections, emptyCorrections } from './apply.mjs';
import { cleanGroups } from './highlights.mjs';

const CODE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,40}$/;

export function pathsOf(packageDir) {
  const root = path.dirname(packageDir);
  const guion = path.join(root, 'guion');
  return {
    root, packageDir,
    manifest: path.join(packageDir, 'guion.json'),
    corrections: path.join(guion, 'correcciones.json'),
    history: path.join(guion, 'historial'),
    source: path.join(guion, 'fuente.txt'),
    report: path.join(guion, 'informe.txt'),
    phrases: path.join(root, 'realces-frases.json'),
    catalog: path.join(root, 'fotos', 'catalogo.json'),
    images: path.join(root, 'fotos', 'imagenes'),
  };
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
export const readText = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };

export function readCatalog(p) {
  try { return new Map(readJson(p.catalog).filter((e) => CODE.test(e.code)).map((e) => [e.code, { width: e.width, height: e.height }])); } catch { return new Map(); }
}

export function readCorrections(p) {
  if (!fs.existsSync(p.corrections)) return null;
  return cleanCorrections(readJson(p.corrections));      // si el archivo está roto, que se note: no se sustituye en silencio
}

/** Las expresiones propias de esta carta para los colores; sin el archivo, `undefined` (se usan las genéricas del código). */
export function readPhrases(p) {
  return fs.existsSync(p.phrases) ? cleanGroups(readJson(p.phrases)) : undefined;
}

/** El guion que se debe usar ahora: el construido más tus correcciones y los realces de color. `corrected`: ¿hay correcciones guardadas? */
export function currentManifest(packageDir) {
  const p = pathsOf(packageDir);
  const base = readJson(p.manifest);
  const corrections = readCorrections(p);
  const groups = readPhrases(p);
  if (!corrections) {
    const manifest = structuredClone(base);
    applyHighlights(manifest, emptyCorrections(), { groups });
    return { base, manifest, corrections: emptyCorrections(), problems: [], corrected: false };
  }
  const { manifest, problems } = applyCorrections(base, corrections, { catalog: readCatalog(p), groups });
  return { base, manifest, corrections, problems, corrected: true };
}

/** Errores que impedirían abrir la carta con ese guion (vacío = se puede usar). */
export function manifestErrors(manifest) {
  const def = {
    id: 'carta-previa', kind: 'welcome', title: 'Mi carta', summary: 'revisión', status: 'active',
    envelope: manifest.envelope,
    audio: { src: 'voz', durationMs: manifest.audio?.durationMs },
    photos: (manifest.photos || []).map((ph) => ({ id: ph.id, src: ph.file, alt: ph.alt, width: ph.width, height: ph.height })),
    narration: manifest.narration,
    finale: manifest.finale ?? null,
  };
  return validateExperience(def).errors;
}

/** Guarda las correcciones si el resultado se puede abrir. → { ok, errors, problems } */
export function saveCorrections(packageDir, given, { now = new Date() } = {}) {
  const p = pathsOf(packageDir);
  const clean = cleanCorrections(given);
  const { manifest, problems } = applyCorrections(readJson(p.manifest), clean, { catalog: readCatalog(p), groups: readPhrases(p) });
  const errors = manifestErrors(manifest);
  if (errors.length) return { ok: false, errors: errors.slice(0, 20), problems };
  fs.mkdirSync(path.dirname(p.corrections), { recursive: true });
  if (fs.existsSync(p.corrections)) {
    fs.mkdirSync(p.history, { recursive: true });
    fs.copyFileSync(p.corrections, path.join(p.history, `correcciones-${now.toISOString().replace(/[:.]/g, '-')}.json`));
  }
  const temp = `${p.corrections}.nuevo`;
  fs.writeFileSync(temp, `${JSON.stringify(clean, null, 1)}\n`, 'utf8');
  fs.renameSync(temp, p.corrections);
  return { ok: true, errors: [], problems };
}

/** Foto del catálogo local por su código, sin salir de la carpeta de imágenes; null si no está. */
export function catalogImage(packageDir, code) {
  const p = pathsOf(packageDir);
  if (!CODE.test(String(code)) || !readCatalog(p).has(code)) return null;
  const file = path.join(p.images, `${code}.webp`);
  try {
    if (!fs.realpathSync(file).startsWith(fs.realpathSync(p.images) + path.sep)) return null;
    return file;
  } catch { return null; }
}
