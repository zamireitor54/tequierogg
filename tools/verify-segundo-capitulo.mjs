// Verificador editorial del segundo capítulo (BORRADORES en private/content-drafts/segundo-capitulo/).
// Uso:  node tools/verify-segundo-capitulo.mjs [--final] [--quiet]
//   --final  exige los recuentos completos (365 / 12 / 50 / 50 / 100 / 30); sin él los lotes parciales solo avisan del avance.
//   --dir <carpeta>  revisa otra carpeta de borradores.
// En la edición escrita en el documento del autor (`edition: 'documento-del-autor'`) las reglas de estilo (variedad, parecido, ánimos) solo
// AVISAN: esos textos no se corrigen solos. La estructura, las fechas, los recuentos y los textos idénticos siguen siendo errores.
// Comprueba, SIN llamar a ningún servicio: esquema, identificadores, fechas, recuentos, variedad (aperturas, cierres, apodos, «Mi amor»,
// «te amo», temas cósmicos), distribución de estados de ánimo y formas, solapamiento con los textos ORIGINALES (content/historico/)
// y parecido entre textos nuevos. Termina con código 1 si hay errores. Los textos originales nunca se modifican.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readSources } from './verify-letters.mjs';
import { privatePaths } from './lib/private-paths.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const DIR = argv.includes('--dir') ? path.resolve(argv[argv.indexOf('--dir') + 1] || '.') : privatePaths(ROOT).chapterTwo;
const args = new Set(argv);
const FINAL = args.has('--final');
const QUIET = args.has('--quiet');

export const SPEC = {
  daily: { file: 'diarios.json', count: 365, idRe: /^c2-\d{3}$/, start: '2026-11-17', end: '2027-11-16', limits: { openRepeat: 4, closeRepeat: 4, miAmor: 0.04, anyNick: 0.12, teAmo: 0.05, cosmic: 0.04, mood: 0.14 } },
  months: { file: 'mensuales.json', count: 12, idRe: /^monthly-\d{4}-\d{2}$/, limits: { openRepeat: 1, closeRepeat: 1, miAmor: 0.1, anyNick: 0.4, teAmo: 0.5, cosmic: 0.3, mood: 0.5 } },
  'love-notes': { file: 'notitas.json', count: 50, idRe: /^note-y2-\d{3}$/, limits: { openRepeat: 3, closeRepeat: 3, miAmor: 0.06, anyNick: 0.15, teAmo: 0.08, cosmic: 0.05, mood: 0.2 } },
  hugs: { file: 'abrazos.json', count: 50, idRe: /^hug-y2-\d{3}$/, limits: { openRepeat: 3, closeRepeat: 3, miAmor: 0.06, anyNick: 0.15, teAmo: 0.08, cosmic: 0.05, mood: 0.3 } },
  reasons: { file: 'razones.json', count: 100, idRe: /^reason-y2-\d{3}$/, limits: { openRepeat: 100, closeRepeat: 3, miAmor: 0.02, anyNick: 0.1, teAmo: 0.05, cosmic: 0.05, mood: 0.2 } },
  birthday: { file: 'cumpleanos.json', count: 30, idRe: /^birthday-y2-\d{3}$/, limits: { openRepeat: 3, closeRepeat: 3, miAmor: 0.06, anyNick: 0.25, teAmo: 0.1, cosmic: 0.05, mood: 0.3 } },
};
const MOODS = new Set(['gratitud', 'admiración', 'ternura', 'compañía', 'alegría', 'nostalgia', 'complicidad', 'esperanza', 'apoyo', 'humor', 'ilusión', 'calma', 'deseo', 'cotidiano']);
const FORMS = new Set(['corto', 'medio', 'conversación', 'reflexión', 'carta']);
const STATUS = new Set(['draft', 'review', 'approved']);
const NICKS = ['mi niña', 'niña', 'fresita', 'gaticita', 'pingui', 'mi cielo', 'cielo', 'mija', 'mi vida', 'amor', 'mi amor', 'preciosa', 'hermosa', 'linda', 'bonita', 'mi princesa', 'princesa', 'corazón'];
const COSMIC = /\b(universo|estrellas?|luna|lunas|destino|cosmos|galaxias?|constelaci[oó]n(?:es)?|firmamento)\b/i;

const errors = [];
const warns = [];
const err = (m) => errors.push(m);
const warn = (m) => warns.push(m);

const norm = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9ñ\s]/g, ' ').replace(/\s+/g, ' ').trim();
const words = (s) => norm(s).split(' ').filter(Boolean);
const grams = (ws, n) => { const out = new Set(); for (let i = 0; i + n <= ws.length; i++) out.add(ws.slice(i, i + n).join(' ')); return out; };
const wc = (s) => String(s).trim().split(/\s+/).filter(Boolean).length;
const isDateKey = (k) => /^\d{4}-\d{2}-\d{2}$/.test(k) && !Number.isNaN(Date.parse(`${k}T00:00:00Z`)) && new Date(`${k}T00:00:00Z`).toISOString().slice(0, 10) === k;
const addDays = (k, n) => new Date(Date.parse(`${k}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/* ── Originales (solo lectura): n-gramas para detectar reciclaje ───────────────────────────────────────────────────────────────────────── */
const GRAM_N = 5;
async function originalGrams() {
  const src = await readSources(ROOT);
  const texts = [];
  for (const key of ['dailyMessages', 'loveNotes', 'comfortMessages', 'hundredReasons', 'birthdayMessages']) {
    for (const t of src.mod[key] || []) texts.push(String(t).replace(/^Día\s+\d+\s*:\s*/i, ''));
  }
  for (const v of Object.values(src.monthly || {})) texts.push(String(v.body || ''), String(v.title || ''));
  const set = new Map();
  texts.forEach((t, idx) => { for (const g of grams(words(t), GRAM_N)) if (!set.has(g)) set.set(g, idx); });
  return { set, count: texts.length, texts };
}

/* ── Carga ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
const loaded = {};
const authored = (id) => loaded[id]?.edition === 'documento-del-autor';
/** Regla de estilo: error en los lotes redactados aquí; aviso en la edición del autor. */
const style = (id, m) => (authored(id) ? warn(m) : err(m));
for (const [id, spec] of Object.entries(SPEC)) {
  const file = path.join(DIR, spec.file);
  if (!fs.existsSync(file)) { (FINAL ? err : warn)(`${spec.file}: aún no existe`); continue; }
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { err(`${spec.file}: JSON inválido (${e.message})`); continue; }
  loaded[id] = data;
  if (data.schema !== 1) err(`${spec.file}: schema debe ser 1`);
  if (data.collection !== id) err(`${spec.file}: collection debe ser «${id}»`);
  if (data.chapter !== 2) err(`${spec.file}: chapter debe ser 2`);
  if (!STATUS.has(data.status)) err(`${spec.file}: status debe ser draft | review | approved`);
  if (!Number.isInteger(data.contentVersion) || data.contentVersion < 1) err(`${spec.file}: contentVersion debe ser un entero ≥ 1`);
  if (data.status !== 'approved' && data.approvedBy) err(`${spec.file}: approvedBy solo con status approved`);
  if (!Array.isArray(data.items)) { err(`${spec.file}: items debe ser una lista`); continue; }
  const n = data.items.length;
  if (n !== spec.count) (FINAL || n > spec.count ? err : warn)(`${spec.file}: ${n}/${spec.count} textos`);
}

/* ── Por colección ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
const all = [];
const orig = await originalGrams();
const summary = [];
for (const [id, data] of Object.entries(loaded)) {
  const spec = SPEC[id];
  const items = (data.items || []).filter(Boolean);
  const seenId = new Set();
  const seenDate = new Set();
  items.forEach((it, i) => {
    const where = `${spec.file} #${i + 1}${it?.id ? ` (${it.id})` : ''}`;
    if (!it || typeof it !== 'object') { err(`${where}: no es un objeto`); return; }
    if (typeof it.id !== 'string' || !spec.idRe.test(it.id)) err(`${where}: id inválido (esperado ${spec.idRe})`);
    else if (seenId.has(it.id)) err(`${where}: id repetido`); else seenId.add(it.id);
    if (it.number !== i + 1) err(`${where}: number debe ser ${i + 1} (es ${it.number})`);
    if (typeof it.text !== 'string' || it.text.trim().length < 8) err(`${where}: texto vacío o demasiado corto`);
    if (typeof it.text === 'string' && /^Día\s+\d+\s*:/i.test(it.text.trim())) err(`${where}: el texto no lleva el rótulo «Día N:» (lo pone la app)`);
    if (typeof it.text === 'string' && /[<>]|https?:\/\//.test(it.text)) err(`${where}: nada de HTML ni enlaces en los textos`);
    if (!(authored(id) && it.mood == null) && !MOODS.has(it.mood)) err(`${where}: mood «${it.mood}» no válido`);
    if (!(authored(id) && it.form == null) && !FORMS.has(it.form)) err(`${where}: form «${it.form}» no válida`);
    if (id === 'daily') {
      const expect = addDays(spec.start, i);
      if (it.dateKey !== expect) err(`${where}: dateKey debe ser ${expect} (es ${it.dateKey})`);
    } else if (id === 'months') {
      if (!isDateKey(it.dateKey) || !it.dateKey.endsWith('-11')) err(`${where}: dateKey debe ser un día 11 válido`);
      else if (it.dateKey < '2026-12-11' || it.dateKey > '2027-11-11') err(`${where}: fuera del segundo capítulo`);
      if (seenDate.has(it.dateKey)) err(`${where}: fecha repetida`); seenDate.add(it.dateKey);
      if (!it.title || typeof it.title !== 'string') err(`${where}: falta title`);
      if (!['monthly', 'anniversary'].includes(it.kind)) err(`${where}: kind debe ser monthly o anniversary`);
      if (it.dateKey === '2027-01-11' && it.kind !== 'anniversary') err(`${where}: el 11-ene-2027 es el primer aniversario (kind anniversary)`);
      if (it.dateKey !== '2027-01-11' && it.kind === 'anniversary') err(`${where}: solo el 11-ene-2027 es aniversario`);
      if (!authored(id) && typeof it.text === 'string' && (wc(it.text) < 150 || wc(it.text) > 450)) warn(`${where}: ${wc(it.text)} palabras (se esperan 180-380)`);
    }
    if (it.text) all.push({ id: it.id, coll: id, file: spec.file, text: it.text, ws: words(it.text) });
  });
  if (id === 'months') {
    const want = []; for (let m = 0; m < 12; m++) { const y = m < 1 ? 2026 : 2027; const mo = m < 1 ? 12 : m; want.push(`${y}-${String(mo).padStart(2, '0')}-11`); }
    const have = new Set(items.map((x) => x.dateKey));
    const missing = want.filter((d) => !have.has(d));
    if (missing.length && (FINAL || items.length === 12)) err(`${spec.file}: faltan las fechas ${missing.join(', ')}`);
  }

  // Variedad
  const L = spec.limits; const total = items.length || 1;
  const open = {}; const close = {}; let miAmor = 0; let anyNick = 0; let teAmo = 0; let cosmic = 0;
  const moods = {}; const forms = {};
  for (const it of items) {
    if (typeof it?.text !== 'string') continue;
    const ws = words(it.text);
    const o = ws.slice(0, 3).join(' '); const c = ws.slice(-3).join(' ');
    open[o] = (open[o] || 0) + 1; close[c] = (close[c] || 0) + 1;
    const head = norm(it.text).slice(0, 40);
    if (/^mi amor\b/.test(head)) miAmor++;
    if (NICKS.some((n) => head.startsWith(norm(n)))) anyNick++;
    if (/\b(te amo|te quiero)\W*$/i.test(it.text.trim().replace(/[\s♡❤️💜💕🥰😘.!…"»)]+$/u, ''))) teAmo++;
    if (COSMIC.test(it.text)) cosmic++;
    if (it.mood) moods[it.mood] = (moods[it.mood] || 0) + 1;
    if (it.form) forms[it.form] = (forms[it.form] || 0) + 1;
  }
  const rep = (dict, max, label) => { for (const [k, n] of Object.entries(dict)) if (n > max && k) style(id, `${spec.file}: ${label} «${k}» se repite ${n} veces (máx. ${max})`); };
  if (items.length >= 5) {
    rep(open, L.openRepeat, 'apertura'); rep(close, L.closeRepeat, 'cierre');
    if (miAmor / total > L.miAmor) style(id, `${spec.file}: ${(100 * miAmor / total).toFixed(1)} % empiezan con «Mi amor» (máx. ${100 * L.miAmor} %)`);
    if (anyNick / total > L.anyNick) style(id, `${spec.file}: ${(100 * anyNick / total).toFixed(1)} % empiezan con un apodo (máx. ${100 * L.anyNick} %)`);
    if (teAmo / total > L.teAmo) style(id, `${spec.file}: ${(100 * teAmo / total).toFixed(1)} % terminan con «te amo/te quiero» (máx. ${100 * L.teAmo} %)`);
    if (cosmic / total > L.cosmic) style(id, `${spec.file}: ${(100 * cosmic / total).toFixed(1)} % hablan de universo/estrellas/luna/destino (máx. ${100 * L.cosmic} %)`);
    for (const [m, n] of Object.entries(moods)) if (n / total > L.mood && items.length >= 20) style(id, `${spec.file}: el ánimo «${m}» ocupa ${(100 * n / total).toFixed(0)} % (máx. ${100 * L.mood} %)`);
  }
  summary.push(`${spec.file.padEnd(16)} ${String(items.length).padStart(3)}/${spec.count}  ánimos: ${Object.entries(moods).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ')}  ·  formas: ${Object.entries(forms).map(([k, n]) => `${k} ${n}`).join(', ')}  ·  «Mi amor»: ${miAmor}, apodo inicial: ${anyNick}, cierre «te amo»: ${teAmo}, cósmicos: ${cosmic}`);
}

/* ── Solapamiento con los originales ───────────────────────────────────────────────────────────────────────────────────────────────────── */
// Los 5-gramas de las razones empiezan por «porque …»: se admite hasta 1 compartido; en el resto, ≥ 2 o un 20 % es reciclaje.
for (const it of all) {
  const g = grams(it.ws, GRAM_N);
  if (!g.size) continue;
  let shared = 0; let sample = '';
  for (const x of g) if (orig.set.has(x)) { shared++; sample ||= x; }
  const allowed = it.coll === 'reasons' || it.ws.length < 12 ? 1 : 0;
  if (shared > allowed && (shared >= 2 || shared / g.size >= 0.2)) style(it.coll, `${it.file} ${it.id}: reutiliza frases de los textos originales («${sample}…», ${shared} tramos de ${GRAM_N} palabras)`);
}

/* ── Parecido entre textos nuevos (Jaccard de 4-gramas) ─────────────────────────────────────────────────────────────────────────────────── */
const g4 = all.map((it) => grams(it.ws, 4));
let dup = 0;
for (let i = 0; i < all.length && dup < 25; i++) {
  if (g4[i].size < 4) continue;
  for (let j = i + 1; j < all.length; j++) {
    if (g4[j].size < 4) continue;
    let inter = 0;
    for (const x of g4[i]) if (g4[j].has(x)) inter++;
    const jac = inter / (g4[i].size + g4[j].size - inter);
    if (jac >= 0.3 || inter >= 6) { style(all[i].coll, `textos demasiado parecidos: ${all[i].id} ↔ ${all[j].id} (Jaccard ${jac.toFixed(2)}, ${inter} tramos comunes)`); dup++; }
  }
}
// Texto idéntico
const byText = new Map();
for (const it of all) { const k = norm(it.text); if (byText.has(k)) err(`texto idéntico: ${byText.get(k)} y ${it.id}`); else byText.set(k, it.id); }

/* ── Informe ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────── */
if (!QUIET) { console.log(`Originales analizados: ${orig.count} textos · ${orig.set.size} tramos de ${GRAM_N} palabras\n`); summary.forEach((s) => console.log(s)); console.log(''); }
const limit = (list, n) => (list.length > n ? [...list.slice(0, n), `… y ${list.length - n} más`] : list);
if (warns.length) { console.log('AVISOS'); limit(warns, 15).forEach((w) => console.log('  ·', w)); }
if (errors.length) { console.log(`\nERRORES (${errors.length})`); limit(errors, 60).forEach((e) => console.log('  ✖', e)); }
console.log(`\n${errors.length ? 'FALLA' : 'OK'}: ${all.length} textos nuevos revisados · ${errors.length} error(es) · ${warns.length} aviso(s)${FINAL ? ' (modo final)' : ''}`);
process.exit(errors.length ? 1 : 0);
