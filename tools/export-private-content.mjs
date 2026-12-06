#!/usr/bin/env node
// Prepara, en la carpeta privada, lo que habría que subir A MANO para publicar textos en privado (docs/privacidad.md). No sube nada, no
// llama a ningún servicio y no cambia los originales.
//
//   node tools/export-private-content.mjs [--salida <carpeta>]      (por omisión private\contenido-privado)
//
//   historico/*.json              → cajón privado «contenido», carpeta historico/ (modo privado: PRIVATE_TEXTS en app/config.js)
//   segundo-capitulo-carga.sql    → se pega en el editor SQL tras sql/segundo-capitulo.sql; SOLO lo APROBADO (status "approved")
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CHAPTER_TWO_PARTS, buildChapterTwoLetters } from '../app/letters/chapter-two.js';
import { readDrafts } from './capitulo-revision.mjs';
import { privatePaths } from './lib/private-paths.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HISTORIC = ['diarios', 'colecciones', 'mensuales'];

const within = (parent, dir) => { const rel = path.relative(parent, dir); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };

/** Dentro del proyecto solo se puede escribir en `private/`: en cualquier otra carpeta podría acabar en git o en la copia publicable. */
export const safeOutput = (dir, root = REPO) => !within(root, dir) || within(privatePaths(root).base, dir);

/** Los textos de siempre como JSON, comprobando que al releerlos son idénticos. Devuelve { archivo: huella }. */
export async function exportHistoric(out, { root = REPO } = {}) {
  const written = {};
  fs.mkdirSync(path.join(out, 'historico'), { recursive: true });
  for (const name of HISTORIC) {
    const module = await import(pathToFileURL(path.join(root, 'content', 'historico', `${name}.js`)).href);
    const body = JSON.stringify(Object.fromEntries(Object.entries(module)));
    const file = path.join(out, 'historico', `${name}.json`);
    fs.writeFileSync(file, body);
    if (JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8'))) !== body) throw new Error(`${name}.json no coincide al releerlo`);
    written[`historico/${name}.json`] = crypto.createHash('sha256').update(body).digest('hex');
  }
  return written;
}

const lit = (v) => (v === null || v === undefined || v === '' ? 'null' : `'${String(v).replace(/'/g, "''")}'`);

/** SQL de carga con lo aprobado. { sql: string|null, count, skipped: [partes sin aprobar] }. Con avisos de formato no genera nada. */
export function chapterTwoSql(data) {
  const approved = Object.fromEntries(Object.entries(data || {}).filter(([key, file]) => CHAPTER_TWO_PARTS[key] && file?.status === 'approved'));
  const skipped = Object.keys(data || {}).filter((key) => !approved[key]);
  const built = buildChapterTwoLetters(approved);
  if (built.problems.length) throw new Error(`Hay textos aprobados con problemas; no se genera nada:\n  ${built.problems.slice(0, 20).join('\n  ')}`);
  if (!built.letters.length) return { sql: null, count: 0, skipped };
  const approvedBy = (collection) => Object.entries(approved).find(([key]) => CHAPTER_TWO_PARTS[key].collection === collection)?.[1]?.approvedBy || null;
  const rows = built.letters.map((l) => `  (${[lit(l.id), lit(l.collection), l.number, lit(l.dateKey), lit(l.collection === 'months' ? l.title : null), lit(l.text), lit(l.mood), lit(l.form), lit(l.variant), l.contentVersion, "'approved'", lit(approvedBy(l.collection))].join(', ')})`);
  const sql = `-- Textos APROBADOS del segundo capítulo (${built.letters.length}). PRIVADO: no lo subas al repositorio. Requiere sql/segundo-capitulo.sql.\n`
    + 'begin;\ninsert into public.chapter_two_texts (id, collection, number, date_key, title, body, mood, form, variant, content_version, status, approved_by) values\n'
    + `${rows.join(',\n')}\non conflict (id) do nothing;\ncommit;\n`;
  return { sql, count: built.letters.length, skipped };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const at = process.argv.indexOf('--salida');
    const out = path.resolve(at > 0 && process.argv[at + 1] ? process.argv[at + 1] : privatePaths(REPO).contentExport);
    if (!safeOutput(out)) throw new Error('Dentro del proyecto la salida solo puede ir en private/: en otra carpeta podría acabar en el repositorio.');
    const files = Object.keys(await exportHistoric(out));
    console.log(`Textos de siempre preparados en ${out}: ${files.join(', ')}`);
    const drafts = readDrafts(REPO);
    if (drafts.problems.length) throw new Error(drafts.problems.join('; '));
    const two = chapterTwoSql(drafts.data);
    const target = path.join(out, 'segundo-capitulo-carga.sql');
    if (two.sql) { fs.writeFileSync(target, two.sql); console.log(`Segundo capítulo: ${two.count} textos aprobados en segundo-capitulo-carga.sql.`); }
    else console.log('Segundo capítulo: nada aprobado todavía; no se genera ningún SQL.');
    if (two.skipped.length) console.log(`Sin aprobar (no se exportan): ${two.skipped.join(', ')}.`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
