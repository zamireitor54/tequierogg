#!/usr/bin/env node
// Respaldo independiente de lo IRREEMPLAZABLE (no del proyecto): lo privado (grabación, carta, fotos, textos sin aprobar), los documentos de
// seguridad, .env, las suscripciones push y un bundle del historial de git. Va FUERA del proyecto, en solo lectura, y nunca borra ni
// sobrescribe: lo que cambió se guarda como un archivo nuevo con fecha. Solo imprime recuentos.
//
//   node tools/respaldo-datos.mjs                 copia lo que falte y comprueba
//   node tools/respaldo-datos.mjs --comprobar     no escribe nada; termina con error si algo no tiene copia idéntica
//   --destino <carpeta>                           por omisión %USERPROFILE%\Documents\Respaldo-ZAMGE-datos
//
// El código no hace falta copiarlo: lo guarda git. Esto está en el mismo equipo: para protegerlo de una avería, llevadlo a un disco externo.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_TARGET = path.join(os.homedir(), 'Documents', 'Respaldo-ZAMGE-datos');
const SOURCES = ['private', 'docs/private', '.env', 'data/push-subscriptions.json'];
// No hace falta copiarlo: se puede volver a generar (descargas, cachés, capturas, carpetas preparadas desde el paquete) o es una copia
// antigua del proyecto entero (archivo-antiguo/), y aquí no se guardan copias del proyecto.
const REGENERABLE = [/^private\/archivo-antiguo(\/|$)/, /(^|\/)__pycache__(\/|$)/, /^private\/carta-voz\/herramientas\/dll(\/|$)/, /^private\/carta-voz\/capturas(\/|$)/, /^private\/carta-voz\/entrega-[^/]+(\/|$)/, /^private\/contenido-privado(\/|$)/];

const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const within = (parent, dir) => { const rel = path.relative(parent, dir); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };

export function listData(root = REPO) {
  const out = [];
  const walk = (rel) => {
    if (REGENERABLE.some((re) => re.test(rel))) return;
    const full = path.join(root, ...rel.split('/'));
    let st;
    try { st = fs.lstatSync(full); } catch { return; }
    if (st.isSymbolicLink()) return;
    if (st.isDirectory()) for (const name of fs.readdirSync(full)) walk(`${rel}/${name}`);
    else out.push(rel);
  };
  for (const source of SOURCES) walk(source);
  return out.sort();
}

/** Copias que hay en el respaldo de un archivo: él mismo y sus versiones con fecha. */
function copiesOf(target, rel) {
  const dir = path.join(target, path.posix.dirname(rel));
  const ext = path.posix.extname(rel);
  const stem = path.posix.basename(rel, ext);
  if (!fs.existsSync(dir)) return [];
  const dated = new RegExp(`^${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\.\\d{8}-\\d{6})?${ext.replace(/\./g, '\\.')}$`);
  return fs.readdirSync(dir).filter((n) => dated.test(n)).map((n) => path.join(dir, n));
}

function history(root, target, stamp, write) {
  if (!fs.existsSync(path.join(root, '.git'))) return { skipped: true, ok: true };
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  const refs = git('for-each-ref', '--format=%(objectname) %(refname)', 'refs/heads', 'refs/tags').trim();
  const mark = crypto.createHash('sha256').update(refs).digest('hex').slice(0, 12);
  const dir = path.join(target, 'historial');
  const found = fs.existsSync(dir) ? fs.readdirSync(dir).find((n) => n.endsWith(`-${mark}.bundle`)) : null;
  if (found) { git('bundle', 'verify', path.join(dir, found)); return { ok: true, name: found, written: false }; }
  if (!write) return { ok: false };
  fs.mkdirSync(dir, { recursive: true });
  const name = `zamge-${stamp}-${mark}.bundle`;
  git('bundle', 'create', path.join(dir, name), '--branches', '--tags', 'HEAD');
  git('bundle', 'verify', path.join(dir, name));
  fs.chmodSync(path.join(dir, name), 0o444);
  return { ok: true, name, written: true };
}

export function backupData({ root = REPO, target = DEFAULT_TARGET, write = true, now = new Date() } = {}) {
  if (within(root, path.resolve(target))) throw new Error('El respaldo tiene que estar FUERA del proyecto.');
  const stamp = now.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
  const files = listData(root);
  const result = { target, total: files.length, copied: 0, versions: 0, already: 0, missing: [], manifest: [] };
  for (const rel of files) {
    const source = path.join(root, ...rel.split('/'));
    const digest = sha(source);
    const existing = copiesOf(target, rel);
    let copy = existing.find((file) => sha(file) === digest);
    if (copy) result.already += 1;
    else if (!write) { result.missing.push(rel); continue; }
    else {
      const ext = path.posix.extname(rel);
      copy = existing.length ? path.join(target, path.posix.dirname(rel), `${path.posix.basename(rel, ext)}.${stamp}${ext}`) : path.join(target, ...rel.split('/'));
      fs.mkdirSync(path.dirname(copy), { recursive: true });
      fs.copyFileSync(source, copy, fs.constants.COPYFILE_EXCL);
      if (sha(copy) !== digest) throw new Error(`La copia de ${rel} no coincide con el original.`);
      fs.chmodSync(copy, 0o444);
      if (existing.length) result.versions += 1; else result.copied += 1;
    }
    result.manifest.push(`${digest}  ${path.relative(target, copy).split(path.sep).join('/')}`);
  }
  result.history = history(root, target, stamp, write);
  result.ok = !result.missing.length && result.history.ok;
  if (write && (result.copied || result.versions || result.history.written)) {
    const file = path.join(target, `MANIFIESTO-${stamp}.sha256`);
    fs.writeFileSync(file, `${result.manifest.join('\n')}\n`, { flag: 'wx' });
    fs.chmodSync(file, 0o444);
    const readme = path.join(target, 'LEEME.md');
    if (!fs.existsSync(readme)) fs.writeFileSync(readme, '# Respaldo de los datos irreemplazables de ZAMGE — PRIVADO\n\nGrabación, carta, fotos privadas, textos sin aprobar, documentos de seguridad, claves (.env), suscripciones push e historial de git.\nNo es una copia del proyecto ni de las fotos y notas que viven en Supabase. No lo publiques ni lo compartas.\n\nSe actualiza desde el proyecto con `node tools/respaldo-datos.mjs`; nunca borra ni sobrescribe. Cada MANIFIESTO lista las huellas.\nConviene tener además una copia en un disco externo.\n', { flag: 'wx' });
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--destino');
  const target = path.resolve(at >= 0 && args[at + 1] ? args[at + 1] : DEFAULT_TARGET);
  const write = !args.includes('--comprobar');
  try {
    const r = backupData({ target, write });
    console.log(`Datos irreemplazables: ${r.total} archivos · ya respaldados ${r.already} · copiados ahora ${r.copied} · versiones nuevas ${r.versions}`);
    console.log(r.history.skipped ? 'Historial: aquí no hay git.' : r.history.ok ? `Historial: ${r.history.written ? 'bundle nuevo' : 'bundle al día'} y verificado.` : 'Historial: falta el bundle del estado actual.');
    console.log(`Respaldo en ${r.target}`);
    if (!r.ok) { console.error(`Sin copia idéntica: ${r.missing.length} archivos. Ejecuta sin --comprobar.`); process.exit(1); }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
