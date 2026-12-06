// Libera los textos APROBADOS del segundo capítulo hacia un único archivo público «liberado» (solo lo que ya llegó). NO se ejecuta solo ni
// publica nada: genera un archivo local; subirlo al sitio es una decisión aparte del autor.
//
// Uso:
//   node tools/release-segundo-capitulo.mjs --through 2026-12-10            (ensayo: no escribe nada, solo informa)
//   node tools/release-segundo-capitulo.mjs --through 2026-12-10 --write    (escribe content/segundo-capitulo/liberado.json)
//   --out <ruta>  otro destino (p. ej. el directorio temporal para ensayar)     --allow-draft  solo con --out (ensayos locales): admite borradores
//
// Reglas (todas verificadas antes de escribir):
//   · Cada archivo de private/content-drafts/segundo-capitulo/ debe tener status 'approved' y approvedBy (el autor aprobó). Sin eso NO hay liberación.
//   · Diarios y cartas del día 11: solo con fecha ≤ --through (los días futuros NO viajan en el archivo público; ese es el sentido de la liberación
//     por fechas). Notitas, abrazos, razones y cumpleaños no tienen fecha: se liberan completos al aprobarse.
//   · Pasa antes por tools/verify-segundo-capitulo.mjs --final (errores = no se libera).
//   · Después de subir el archivo, app/config.js › CHAPTER_TWO_RELEASE.url pasa a 'content/segundo-capitulo/liberado.json' (el script lo recuerda;
//     NO edita la configuración). Para publicar cada día sin repetir despliegues, usa mejor sql/segundo-capitulo.sql (RLS por fecha).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { privatePaths } from './lib/private-paths.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = privatePaths(ROOT).chapterTwo;
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const value = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };

const FILES = { daily: 'diarios.json', months: 'mensuales.json', 'love-notes': 'notitas.json', hugs: 'abrazos.json', reasons: 'razones.json', birthday: 'cumpleanos.json' };
const DATED = new Set(['daily', 'months']);
const isKey = (k) => /^\d{4}-\d{2}-\d{2}$/.test(k || '') && new Date(`${k}T00:00:00Z`).toISOString().slice(0, 10) === k;
const bogotaToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

const through = value('--through') || bogotaToday();
const write = flag('--write');
const allowDraft = flag('--allow-draft');
const out = path.resolve(value('--out') || path.join(ROOT, 'content', 'segundo-capitulo', 'liberado.json'));
const isDefaultOut = !value('--out');
const fail = (msg) => { console.error(`✖ ${msg}`); process.exit(1); };

if (!isKey(through)) fail(`--through debe ser una fecha AAAA-MM-DD (recibido «${through}»)`);
if (allowDraft && isDefaultOut) fail('--allow-draft solo se admite con --out hacia un destino de ensayo (nunca al archivo publicable)');

const check = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'verify-segundo-capitulo.mjs'), '--final', '--quiet'], { encoding: 'utf8' });
if (check.status !== 0) { process.stdout.write(check.stdout || ''); process.stderr.write(check.stderr || ''); fail('el verificador editorial encontró errores: no se libera nada'); }

const collections = {};
const report = [];
for (const [key, file] of Object.entries(FILES)) {
  const full = path.join(DIR, file);
  if (!fs.existsSync(full)) fail(`falta ${file}`);
  const data = JSON.parse(fs.readFileSync(full, 'utf8'));
  if (!allowDraft && (data.status !== 'approved' || !data.approvedBy)) fail(`${file}: status «${data.status}» sin aprobación del autor (approvedBy): no se libera`);
  const items = DATED.has(key) ? data.items.filter((it) => it.dateKey <= through) : data.items;
  collections[key] = { ...data, items };
  report.push(`${file.padEnd(16)} ${String(items.length).padStart(3)}/${data.items.length}${DATED.has(key) ? ` (hasta ${through})` : ''}`);
}

console.log(`Liberación del segundo capítulo hasta ${through}${allowDraft ? ' · ENSAYO CON BORRADORES' : ''}`);
for (const line of report) console.log(`  ${line}`);
const payload = { schema: 1, releasedThrough: through, generatedAt: new Date().toISOString(), collections };
const text = `${JSON.stringify(payload)}\n`;
console.log(`  tamaño ${(Buffer.byteLength(text) / 1024).toFixed(0)} KB → ${path.relative(ROOT, out)}`);
if (!write) { console.log('Ensayo: no se escribió nada (añade --write).'); process.exit(0); }
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, text);
console.log('Escrito. Pasos siguientes (decisión del autor): revisar el archivo, subirlo con el sitio y poner CHAPTER_TWO_RELEASE.url en app/config.js.');
