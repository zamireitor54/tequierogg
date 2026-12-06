// Verifica que los mensajes históricos de ZAMGE siguen EXACTAMENTE como estaban (Misión 04 · Cartas 2.0).
//
// Lee las fuentes ACTUALES sin modificarlas: content/historico/ (diarios.js, colecciones.js, mensuales.js), la ÚNICA copia de los textos,
// que usan la aplicación y el servidor de notificaciones. También comprueba que server/repositories/messages.js entrega esos mismos 365.
//
// Línea base: tests/fixtures/letters-baseline.json. Guarda SOLO metadatos y hashes SHA-256 (nunca el texto de las cartas):
//   por colección → cantidad, ids, fecha asociada y SHA-256 del texto exacto de cada mensaje + un hash de la colección + un hash global.
//   Primer capítulo: mensaje i = 17-nov-2025 + i días (i = 0..364); el 365 es el 16-nov-2026.
//
//   node tools/verify-letters.mjs --write   crea/actualiza la línea base (hazlo SOLO antes de tocar los textos; una edición legítima de un
//                                           texto la cambiaría, y esa es justo la diferencia que hay que mirar con git diff)
//   node tools/verify-letters.mjs           compara las fuentes actuales con la línea base; sale con código 1 si algo difiere
//   node tools/verify-letters.mjs --list    imprime el resumen por colección (sin textos)
//
// Los ids de aquí son los mismos que produce app/letters/content.js (una prueba unitaria los compara).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BASELINE_PATH = path.join(ROOT, 'tests', 'fixtures', 'letters-baseline.json');

/** Primer capítulo: 17-nov-2025, 365 días (el último es el 16-nov-2026). Independiente de app/config.js a propósito: es el oráculo. */
export const CHAPTER_ONE = Object.freeze({ start: '2025-11-17', days: 365, end: '2026-11-16' });

const sha256 = (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex');
const pad = (n, w) => String(n).padStart(w, '0');

/** Suma días a una fecha 'YYYY-MM-DD' con aritmética UTC (sin husos horarios escondidos). */
export function addDays(dateKey, n) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1, 2)}-${pad(t.getUTCDate(), 2)}`;
}

/* ── Lectura de las fuentes actuales (sin modificarlas) ─────────────────────────────────────────────────────────────── */

export const SOURCE_FILES = Object.freeze({
  'content/historico/diarios.js': ['dailyMessages'],
  'content/historico/colecciones.js': ['birthdayMessages', 'comfortMessages', 'loveNotes', 'hundredReasons'],
  'content/historico/mensuales.js': ['monthlyElevenMessages'],
});

/** Importa los módulos de `root` (la huella en la consulta evita reutilizar una versión anterior en memoria). */
export async function readSources(root = ROOT) {
  const files = {};
  const mod = {};
  for (const [file, names] of Object.entries(SOURCE_FILES)) {
    const full = path.join(root, ...file.split('/'));
    files[file] = fs.readFileSync(full, 'utf8');
    const loaded = await import(`${pathToFileURL(full).href}?h=${sha256(files[file]).slice(0, 16)}`);
    for (const name of names) {
      if (loaded[name] === undefined) throw new Error(`${file} ya no exporta ${name}`);
      mod[name] = loaded[name];
    }
  }
  const { monthlyElevenMessages: monthly, ...messages } = mod;
  if (!monthly || typeof monthly !== 'object') throw new Error('content/historico/mensuales.js ya no define las cartas mensuales');

  // Lo que envía el servidor (solo tiene sentido para el proyecto real: su ruta de importación es fija).
  const backendDaily = path.resolve(root) === ROOT ? await createRequire(import.meta.url)('../server/repositories/messages.js').loadDailyMessages() : messages.dailyMessages;

  return { mod: messages, monthly, backendDaily, files };
}

/* ── Instantánea: metadatos + hashes ────────────────────────────────────────────────────────────────────────────── */

const COLLECTIONS = [
  { key: 'chapter-one', source: 'content/historico/diarios.js#dailyMessages', prefix: 'c1-', width: 3 },
  { key: 'months', source: 'content/historico/mensuales.js#monthlyElevenMessages', prefix: 'monthly-' },
  { key: 'love-notes', source: 'content/historico/colecciones.js#loveNotes', prefix: 'note-', width: 3 },
  { key: 'hugs', source: 'content/historico/colecciones.js#comfortMessages', prefix: 'hug-', width: 3 },
  { key: 'reasons', source: 'content/historico/colecciones.js#hundredReasons', prefix: 'reason-', width: 3 },
  { key: 'birthday', source: 'content/historico/colecciones.js#birthdayMessages', prefix: 'birthday-', width: 3 },
];

const lineOf = (collection, item) => [collection, item.id, item.date || '', item.sha256, item.titleSha256 || '', item.dayLabel ?? ''].join('\t') + '\n';

function finishCollection(def, items, extra = {}) {
  const hash = sha256(items.map((it) => lineOf(def.key, it)).join(''));
  return { source: def.source, count: items.length, ...extra, items, hash };
}

export async function buildSnapshot(root = ROOT) {
  const { mod, monthly, backendDaily, files } = await readSources(root);
  const collections = {};

  // Primer capítulo: el mensaje i es del día 17-nov-2025 + i. «dayLabel» = el N de su prefijo original «Día N:» (null si no lo trae).
  const daily = mod.dailyMessages;
  collections['chapter-one'] = finishCollection(COLLECTIONS[0], daily.map((text, i) => {
    const label = String(text).match(/^Día\s+(\d+)\s*:/i);
    return { id: `c1-${pad(i + 1, 3)}`, index: i, date: addDays(CHAPTER_ONE.start, i), sha256: sha256(text), dayLabel: label ? Number(label[1]) : null };
  }), { startDate: CHAPTER_ONE.start, endDate: addDays(CHAPTER_ONE.start, daily.length - 1) });

  // Cartas mensuales: una por fecha (clave 'YYYY-MM-DD'), en orden de fecha. Se hashean el texto Y el título original.
  const keys = Object.keys(monthly).sort();
  collections.months = finishCollection(COLLECTIONS[1], keys.map((key, i) => ({
    id: `monthly-${key.slice(0, 7)}`, index: i, date: key, sha256: sha256(monthly[key].body), titleSha256: sha256(monthly[key].title),
  })));

  const flat = [['love-notes', mod.loveNotes, 2], ['hugs', mod.comfortMessages, 3], ['reasons', mod.hundredReasons, 4], ['birthday', mod.birthdayMessages, 5]];
  for (const [key, list, defIndex] of flat) {
    const def = COLLECTIONS[defIndex];
    collections[key] = finishCollection(def, list.map((text, i) => ({ id: `${def.prefix}${pad(i + 1, def.width)}`, index: i, sha256: sha256(text) })));
  }

  const globalHash = sha256(COLLECTIONS.map((c) => `${c.key}:${collections[c.key].hash}\n`).join(''));
  const dailyHash = sha256(daily.map((t) => sha256(t)).join('\n'));
  const backendDailyHash = sha256(backendDaily.map((t) => sha256(t)).join('\n'));

  return {
    schema: 1,
    note: 'Solo metadatos y hashes SHA-256 del texto exacto (UTF-8, sin normalizar). Nunca contiene el texto de las cartas. Regenerar solo con --write.',
    chapterOne: { start: CHAPTER_ONE.start, days: CHAPTER_ONE.days, end: CHAPTER_ONE.end },
    // Lo que envía el servidor de notificaciones (server/repositories/messages.js) debe ser exactamente lo mismo.
    backend: { dailyFromServerModuleMatches: backendDailyHash === dailyHash, dailyHash },
    // Informativo (no falla la comprobación): los archivos pueden cambiar en partes que no son textos (comentarios).
    sourceFiles: Object.fromEntries(Object.entries(files).map(([name, src]) => [name, { bytes: Buffer.byteLength(src, 'utf8'), sha256: sha256(src) }])),
    totals: { collections: COLLECTIONS.length, letters: COLLECTIONS.reduce((n, c) => n + collections[c.key].count, 0) },
    globalHash,
    collections,
  };
}

/* ── Comparación ───────────────────────────────────────────────────────────────────────────────────────────────── */

/** @returns {{ ok:boolean, errors:string[], notes:string[] }} */
export function compareSnapshots(baseline, current) {
  const errors = [];
  const notes = [];
  if (baseline.schema !== current.schema) errors.push(`versión de la línea base distinta (${baseline.schema} ≠ ${current.schema})`);

  for (const def of COLLECTIONS) {
    const a = baseline.collections?.[def.key];
    const b = current.collections?.[def.key];
    if (!a) { errors.push(`${def.key}: no existe en la línea base`); continue; }
    if (!b) { errors.push(`${def.key}: ya no se puede leer de ${def.source}`); continue; }
    if (a.count !== b.count) errors.push(`${def.key}: cantidad ${a.count} → ${b.count}`);
    const byId = new Map(b.items.map((it) => [it.id, it]));
    const baseIds = new Set(a.items.map((it) => it.id));
    for (const it of a.items) {
      const cur = byId.get(it.id);
      if (!cur) { errors.push(`${def.key}: falta ${it.id}`); continue; }
      if ((it.date || '') !== (cur.date || '')) errors.push(`${def.key}: ${it.id} cambió de fecha ${it.date || '—'} → ${cur.date || '—'}`);
      if (it.index !== cur.index) errors.push(`${def.key}: ${it.id} cambió de posición ${it.index} → ${cur.index}`);
      if (it.sha256 !== cur.sha256) errors.push(`${def.key}: el TEXTO de ${it.id} cambió (hash ${it.sha256.slice(0, 12)}… → ${cur.sha256.slice(0, 12)}…)`);
      if ((it.titleSha256 || '') !== (cur.titleSha256 || '')) errors.push(`${def.key}: el TÍTULO de ${it.id} cambió`);
      if ((it.dayLabel ?? null) !== (cur.dayLabel ?? null)) errors.push(`${def.key}: la etiqueta «Día N» de ${it.id} cambió ${it.dayLabel} → ${cur.dayLabel}`);
    }
    for (const it of b.items) if (!baseIds.has(it.id)) errors.push(`${def.key}: hay un mensaje nuevo que no estaba en la línea base (${it.id})`);
    if (a.hash !== b.hash && !errors.some((e) => e.startsWith(`${def.key}:`))) errors.push(`${def.key}: el hash de la colección difiere`);
    if (def.key === 'chapter-one' && (a.startDate !== b.startDate || a.endDate !== b.endDate)) errors.push(`chapter-one: periodo ${a.startDate}…${a.endDate} → ${b.startDate}…${b.endDate}`);
  }

  if (!current.backend.dailyFromServerModuleMatches) errors.push('servidor: server/repositories/messages.js ya no entrega los mismos 365 mensajes');
  if (baseline.backend?.dailyHash !== current.backend.dailyHash) errors.push('backend: el hash de los 365 mensajes que lee el servidor cambió');
  if (baseline.globalHash !== current.globalHash && !errors.length) errors.push('el hash global difiere');

  for (const f of Object.keys(current.sourceFiles)) {
    if (baseline.sourceFiles?.[f]?.sha256 !== current.sourceFiles[f].sha256) notes.push(`${f}: el archivo cambió (informativo; lo que cuenta es que los textos no cambien)`);
  }
  return { ok: errors.length === 0, errors, notes };
}

/* ── Escritura legible: un mensaje por línea ───────────────────────────────────────────────────────────────────── */

export function serialize(snapshot) {
  const { collections, ...rest } = snapshot;
  const head = JSON.stringify(rest, null, 2).replace(/\n}$/, '');
  const parts = Object.entries(collections).map(([key, c]) => {
    const { items, ...meta } = c;
    const lines = items.map((it) => '      ' + JSON.stringify(it)).join(',\n');
    return `    ${JSON.stringify(key)}: {\n${Object.entries(meta).map(([k, v]) => `      ${JSON.stringify(k)}: ${JSON.stringify(v)},`).join('\n')}\n      "items": [\n${lines}\n      ]\n    }`;
  });
  return `${head},\n  "collections": {\n${parts.join(',\n')}\n  }\n}\n`;
}

export function summary(snapshot) {
  return COLLECTIONS.map((c) => {
    const col = snapshot.collections[c.key];
    const range = col.items[0]?.date ? `, ${col.items[0].date} → ${col.items[col.items.length - 1].date}` : '';
    return `${c.key.padEnd(12)} ${String(col.count).padStart(3)} mensajes${range}  [${c.source}]  hash ${col.hash.slice(0, 16)}…`;
  }).join('\n');
}

/* ── CLI ───────────────────────────────────────────────────────────────────────────────────────────────────── */

async function main(argv) {
  const write = argv.includes('--write');
  const list = argv.includes('--list');
  const snapshot = await buildSnapshot();

  // Invariantes que el propio oráculo exige antes de aceptar escribir nada.
  const c1 = snapshot.collections['chapter-one'];
  if (c1.count !== CHAPTER_ONE.days || c1.endDate !== CHAPTER_ONE.end) {
    console.error(`✗ El primer capítulo debe tener ${CHAPTER_ONE.days} mensajes y terminar el ${CHAPTER_ONE.end} (hay ${c1.count}, termina el ${c1.endDate}).`);
    return 1;
  }

  if (write) {
    fs.mkdirSync(path.dirname(BASELINE_PATH), { recursive: true });
    fs.writeFileSync(BASELINE_PATH, serialize(snapshot), 'utf8');
    console.log(`Línea base escrita en ${path.relative(ROOT, BASELINE_PATH)} (${snapshot.totals.letters} mensajes en ${snapshot.totals.collections} colecciones).`);
    console.log(summary(snapshot));
    console.log(`Hash global: ${snapshot.globalHash}`);
    return 0;
  }
  if (list) { console.log(summary(snapshot)); console.log(`Hash global: ${snapshot.globalHash}`); return 0; }

  if (!fs.existsSync(BASELINE_PATH)) {
    console.error(`✗ No existe la línea base (${path.relative(ROOT, BASELINE_PATH)}). Créala con: node tools/verify-letters.mjs --write`);
    return 2;
  }
  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  const result = compareSnapshots(baseline, snapshot);
  console.log(summary(snapshot));
  for (const n of result.notes) console.log(`· ${n}`);
  if (!result.ok) {
    console.error(`\n✗ Los mensajes históricos NO coinciden con la línea base (${result.errors.length} diferencias):`);
    for (const e of result.errors.slice(0, 40)) console.error(`  - ${e}`);
    if (result.errors.length > 40) console.error(`  … y ${result.errors.length - 40} más`);
    return 1;
  }
  console.log(`\n✓ Conservación verificada: ${snapshot.totals.letters} mensajes en ${snapshot.totals.collections} colecciones, ids, fechas y hashes idénticos a la línea base.`);
  console.log(`  Hash global ${snapshot.globalHash}`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
