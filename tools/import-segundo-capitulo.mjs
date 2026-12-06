#!/usr/bin/env node
// Importa el segundo capítulo desde un documento Markdown con anexos (A diarios, B cartas del día 11, C notitas, D abrazos, E razones,
// F cumpleaños) a los JSON privados de private/content-drafts/segundo-capitulo/. Los textos se copian TAL CUAL (solo se recortan los extremos).
// La aplicación conserva sus identificadores de siempre (c2-001, monthly-2026-12, note-y2-001…) para no romper enlaces ni lo ya leído;
// el identificador del documento queda en `sourceId`.
//
//   node tools/import-segundo-capitulo.mjs --origen <documento.md> --destino <carpeta>            solo comprueba y cuenta
//   node tools/import-segundo-capitulo.mjs --origen <documento.md> --destino <carpeta> --escribir  además escribe; lo que hubiera en la
//        carpeta se copia antes a <carpeta>/version-anterior-<n>/ y no se toca más.
//
// Solo imprime recuentos e identificadores: nunca el contenido.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CHAPTER_TWO, chapterDateKey } from '../app/letters/dates.js';
import { CHAPTER_TWO_PARTS, buildChapterTwoLetters } from '../app/letters/chapter-two.js';

const pad3 = (n) => String(n).padStart(3, '0');
export const COUNTS = Object.freeze({ daily: 365, months: 12, 'love-notes': 50, hugs: 50, reasons: 100, birthday: 30 });
const FLAT = Object.freeze({ nota: { key: 'love-notes', prefix: 'note-y2-' }, abrazo: { key: 'hugs', prefix: 'hug-y2-' }, razon: { key: 'reasons', prefix: 'reason-y2-' }, cumple: { key: 'birthday', prefix: 'birthday-y2-' } });
const ANNIVERSARY = '2027-01-11';

const DAILY_LINE = /^-\s+`c2-dia-(\d{3})`\s+\|\s+(\d{4}-\d{2}-\d{2})\s+\|\s+(.+)$/;
const MONTH_HEAD = /^###\s+`c2-mes-(\d{4}-\d{2})`\s+\|\s+(\d{4}-\d{2}-\d{2})\s+\|\s+(.+)$/;
const FLAT_LINE = /^-\s+`c2-(nota|abrazo|razon|cumple)-(\d{3})`\s+\|\s+(.+)$/;

/** Lee los anexos. Devuelve { parts: { daily: [...], months: [...], … }, problems: [] }; no valida cantidades (eso lo hace checkImport). */
export function parseDocument(markdown) {
  const parts = { daily: [], months: [], 'love-notes': [], hugs: [], reasons: [], birthday: [] };
  const problems = [];
  let month = null;
  const closeMonth = () => {
    if (!month) return;
    const text = month.lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    parts.months.push({ id: `monthly-${month.ym}`, sourceId: `c2-mes-${month.ym}`, number: parts.months.length + 1, dateKey: month.date, kind: month.date === ANNIVERSARY ? 'anniversary' : 'monthly', title: month.title, text });
    if (month.date.slice(0, 7) !== month.ym) problems.push(`c2-mes-${month.ym}: la fecha no corresponde a su mes`);
    month = null;
  };
  for (const raw of String(markdown).split(/\r?\n/)) {
    const line = raw.trimEnd();
    const head = MONTH_HEAD.exec(line);
    if (head) { closeMonth(); month = { ym: head[1], date: head[2], title: head[3].trim(), lines: [] }; continue; }
    if (/^#{1,3}\s/.test(line) || /^---\s*$/.test(line)) { closeMonth(); continue; }
    if (month) { month.lines.push(line.trim()); continue; }
    const daily = DAILY_LINE.exec(line);
    if (daily) {
      const n = Number(daily[1]);
      parts.daily.push({ id: `c2-${pad3(n)}`, sourceId: `c2-dia-${daily[1]}`, number: n, dateKey: daily[2], text: daily[3].trim() });
      continue;
    }
    const flat = FLAT_LINE.exec(line);
    if (flat) {
      const spec = FLAT[flat[1]];
      const n = Number(flat[2]);
      parts[spec.key].push({ id: `${spec.prefix}${flat[2]}`, sourceId: `c2-${flat[1]}-${flat[2]}`, number: n, text: flat[3].trim() });
    }
  }
  closeMonth();
  return { parts, problems };
}

const plain = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9ñ\s]/g, ' ').replace(/\s+/g, ' ').trim();

/** Parejas de textos casi iguales (comparten casi todas sus palabras). Devuelve pares de identificadores. */
export function nearDuplicates(items, { threshold = 0.8 } = {}) {
  const sets = items.map((it) => ({ id: it.id, set: new Set(plain(it.text).split(' ').filter((w) => w.length > 2)) }));
  const out = [];
  for (let i = 0; i < sets.length; i++) {
    for (let j = i + 1; j < sets.length; j++) {
      const a = sets[i].set; const b = sets[j].set;
      if (Math.min(a.size, b.size) < 5) continue;
      let common = 0;
      for (const w of a) if (b.has(w)) common += 1;
      if (common / (a.size + b.size - common) >= threshold) out.push([sets[i].id, sets[j].id]);
    }
  }
  return out;
}

/** Lo que tiene que cumplirse para importar. `historic` (opcional): textos del primer año, para avisar de repeticiones exactas. */
export function checkImport(parts, { historic = [] } = {}) {
  const errors = [];
  const notes = [];
  const all = [];
  for (const [key, expected] of Object.entries(COUNTS)) {
    const list = parts[key] || [];
    if (list.length !== expected) errors.push(`${key}: ${list.length} textos (se esperaban ${expected})`);
    const ids = new Set(list.map((it) => it.id));
    if (ids.size !== list.length) errors.push(`${key}: hay identificadores repetidos`);
    list.forEach((it, i) => {
      if (!it.text || it.text.length < 8) errors.push(`${it.id}: texto vacío o demasiado corto`);
      if (/`|^\||<[a-z/]/i.test(it.text)) errors.push(`${it.id}: quedó marcado del documento dentro del texto`);
      if (key !== 'months' && it.number !== i + 1) errors.push(`${it.id}: numeración salteada`);
    });
    all.push(...list);
  }
  (parts.daily || []).forEach((it, i) => { if (it.dateKey !== chapterDateKey(i, CHAPTER_TWO)) errors.push(`${it.id}: fecha ${it.dateKey} fuera de secuencia`); });
  const months = (parts.months || []).map((m) => m.dateKey);
  months.forEach((d, i) => {
    const total = 2026 * 12 + 11 + i;   // diciembre de 2026 en adelante
    const want = `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}-11`;
    if (d !== want) errors.push(`carta del día 11 número ${i + 1}: ${d} (se esperaba ${want})`);
  });
  const seen = new Map();
  for (const it of all) {
    const key = plain(it.text);
    if (seen.has(key)) errors.push(`${it.id}: texto idéntico a ${seen.get(key)}`);
    else seen.set(key, it.id);
  }
  const old = new Set(historic.map(plain));
  const repeated = all.filter((it) => old.has(plain(it.text)));
  if (repeated.length) errors.push(`${repeated.length} textos son idénticos a uno del primer año: ${repeated.map((it) => it.id).join(', ')}`);
  const near = nearDuplicates(all);
  if (near.length) notes.push(`parejas muy parecidas para revisar: ${near.map((p) => p.join(' ≈ ')).join(' · ')}`);
  return { errors, notes, total: all.length };
}

const FILE_ORDER = Object.keys(CHAPTER_TWO_PARTS);

export function filesFor(parts, { sourceName, sha256, contentVersion }) {
  return Object.fromEntries(FILE_ORDER.map((key) => {
    const data = { schema: 1, collection: key, chapter: 2, status: 'draft', contentVersion, edition: 'documento-del-autor', source: { file: sourceName, sha256 }, items: parts[key] };
    if (key === 'daily') data.period = { start: CHAPTER_TWO.start, end: CHAPTER_TWO.end };
    return [CHAPTER_TWO_PARTS[key].file, data];
  }));
}

/** Copia lo que hubiera (los seis JSON y las notas) a una carpeta nueva «version-anterior-n». Devuelve su nombre o null si no había nada. */
export function backupExisting(dir) {
  const files = fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name) : [];
  if (!files.some((f) => f.endsWith('.json'))) return null;
  let n = 1;
  while (fs.existsSync(path.join(dir, `version-anterior-${n}`))) n += 1;
  const to = path.join(dir, `version-anterior-${n}`);
  fs.mkdirSync(to);
  for (const f of files) fs.copyFileSync(path.join(dir, f), path.join(to, f), fs.constants.COPYFILE_EXCL);
  return path.basename(to);
}

export function importChapterTwo({ source, target, write = false, historic = [] }) {
  const bytes = fs.readFileSync(source);
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  const { parts, problems } = parseDocument(bytes.toString('utf8'));
  const check = checkImport(parts, { historic });
  const errors = [...problems, ...check.errors];
  const current = path.join(target, CHAPTER_TWO_PARTS.daily.file);
  const previous = fs.existsSync(current) ? JSON.parse(fs.readFileSync(current, 'utf8')) : null;
  const sameSource = previous?.source?.sha256 === sha256;
  const contentVersion = previous ? (sameSource ? previous.contentVersion : (previous.contentVersion || 1) + 1) : 1;
  const files = filesFor(parts, { sourceName: path.basename(source), sha256, contentVersion });
  const built = buildChapterTwoLetters(Object.fromEntries(FILE_ORDER.map((k) => [k, files[CHAPTER_TWO_PARTS[k].file]])));
  errors.push(...built.problems);
  const result = { ok: !errors.length, errors, notes: check.notes, total: check.total, loaded: built.letters.length, contentVersion, sha256, written: false, backup: null, unchanged: sameSource };
  if (!write || !result.ok || sameSource) return result;
  fs.mkdirSync(target, { recursive: true });
  result.backup = backupExisting(target);
  for (const [name, data] of Object.entries(files)) {
    const tmp = path.join(target, `${name}.tmp`);
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, path.join(target, name));
  }
  result.written = true;
  return result;
}

async function historicTexts() {
  const { readSources } = await import('./verify-letters.mjs');
  const src = await readSources(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
  const texts = [];
  for (const key of ['dailyMessages', 'loveNotes', 'comfortMessages', 'hundredReasons', 'birthdayMessages']) for (const t of src.mod[key] || []) texts.push(String(t).replace(/^Día\s+\d+\s*:\s*/i, ''));
  for (const v of Object.values(src.monthly || {})) texts.push(String(v.body || ''));
  return texts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const value = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
  const source = value('--origen');
  const target = value('--destino');
  if (!source || !target) { console.error('Uso: node tools/import-segundo-capitulo.mjs --origen <documento.md> --destino <carpeta> [--escribir]'); process.exit(2); }
  const result = importChapterTwo({ source: path.resolve(source), target: path.resolve(target), write: args.includes('--escribir'), historic: await historicTexts() });
  console.log(`Documento: ${result.sha256.slice(0, 16)}… · ${result.total} textos leídos · ${result.loaded} válidos para la aplicación`);
  result.notes.forEach((n) => console.log(`Nota: ${n}`));
  if (!result.ok) { console.error(`No se importó (${result.errors.length} problemas):`); result.errors.slice(0, 20).forEach((e) => console.error(`  ${e}`)); process.exit(1); }
  if (result.written) console.log(`Escrito (versión ${result.contentVersion}, borrador).${result.backup ? ` La versión anterior quedó en ${result.backup}/.` : ''}`);
  else console.log(result.unchanged ? 'Esta edición ya estaba importada: no se cambia nada.' : 'Comprobación correcta. Añade --escribir para importarlo.');
}
