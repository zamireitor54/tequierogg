// Publicación y copia del código: lo privado no entra, los secretos abortan, y las carpetas ajenas no se vacían.
// Todo con árboles sintéticos en una carpeta temporal.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { buildSite, SITE_MARKER } from '../../tools/build-site.mjs';
import { isPackaged, listSource, packageSource, ROOT_DIRS } from '../../tools/package-source.mjs';
import { findSecrets } from '../../tools/lib/secrets.mjs';
import { readZip } from '../../tools/lib/zip.mjs';
import { findImportProblems } from '../../tools/lib/imports.mjs';

const { listPublicFiles } = createRequire(import.meta.url)('../../server/public-files.js');
const REPO = fileURLToPath(new URL('../..', import.meta.url));

function tree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zamge-pack-'));
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  return root;
}
const remove = (root) => fs.rmSync(root, { recursive: true, force: true }); // carpeta temporal creada por la propia prueba

const PRIVATE = [
  '.env', '.env.local', 'data/push-subscriptions.json', 'VOZ CARTA VOZ.mp3', 'app/voz.mp3', 'img/nota.m4a', 'docs/private/riesgos.md',
  'content-drafts/segundo-capitulo/diarios.json', 'private/content-drafts/segundo-capitulo/diarios.json', 'private/carta-voz/paquete/guion.json',
  'private/LEEME.md', 'private/archivo-antiguo/Zamge.rar', 'Zamge.rar', 'docs/copia.7z', 'tests/e2e/.out/captura.png', '.artifacts/runs/x/a.png', '.claude/settings.local.json',
  'app/viejo.js.bak', 'docs/charla.transcripcion.txt', 'node_modules/x/index.js', 'RECOVERY.local.md', 'suelto.txt', 'privado/foto.jpg',
];
const PUBLIC = { 'index.html': '<!doctype html>', 'sw.js': '', 'manifest.webmanifest': '{}', 'app/main.js': 'export {};', 'content/historico/diarios.js': 'export {};', 'img/img 2.jpg': 'jpg', 'img/brand/icon.png': 'png' };
// Fotografías y documentos personales: se publican en el sitio, pero la copia para revisar el código nunca los lleva.
const PERSONAL = ['img/img 2.jpg', 'img/home/hero-roja-640.webp', 'img/foto.heic', 'originales/documentos/certificado.png'];
const secret = () => ['sb', 'secret', 'A'.repeat(24)].join('_');
const jwt = (role) => ['{"alg":"HS256"}', `{"role":"${role}","iss":"supabase"}`].map((s) => Buffer.from(s).toString('base64url')).join('.') + '.firmaDeMentira123';

test('copia del código: lista de lo que sí entra', () => {
  for (const rel of PRIVATE) assert.equal(isPackaged(rel), false, rel);
  for (const rel of [...Object.keys(PUBLIC).filter((r) => !PERSONAL.includes(r)), '.env.example', 'server.js', 'server/app.js', 'tests/unit/a.test.mjs', 'docs/architecture.md', 'originales/marca/Logo Zamge.png', 'img/zg-chrome-logo.png']) assert.equal(isPackaged(rel), true, rel);
  for (const rel of PERSONAL) assert.equal(isPackaged(rel), false, rel);
  assert.equal(isPackaged('img/img 2.jpg', { photos: true }), true);
  assert.equal(isPackaged('img/brand/icon.png'), true);
  assert.ok(!ROOT_DIRS.includes('data') && !ROOT_DIRS.includes('content-drafts'));
});

test('la regla «voz*» no se lleva los guiones SQL (ni en la copia ni en git), pero sí cualquier otra cosa de voz', () => {
  for (const rel of ['sql/voz-privada.sql', 'sql/voz-privada-rollback.sql']) {
    assert.equal(isPackaged(rel), true, rel);
    assert.ok(listSource(REPO).includes(rel), rel);
    assert.ok(fs.readFileSync(path.join(REPO, '.gitignore'), 'utf8').split(/\r?\n/).includes(`!${rel}`), `${rel} debe poder versionarse`);
  }
  for (const rel of ['sql/voz.sql', 'sql/VOZ CARTA VOZ.txt', 'docs/voz-privada.sql', 'app/voz-privada.sql']) assert.equal(isPackaged(rel), false, rel);
});

test('copia del código: el ZIP se relee, trae huellas correctas y nada privado', () => {
  const root = tree({ ...PUBLIC, '.env.example': 'CRON_SECRET=replace_me', 'archive/zamge-section/mi niña/index.html': 'hola', ...Object.fromEntries(PRIVATE.map((p) => [p, 'privado'])) });
  try {
    const result = packageSource({ root, outFile: path.join(root, 'dist', 'copia.zip') });
    const entries = new Map(readZip(fs.readFileSync(result.target)).map((e) => [e.name, e.data]));
    for (const rel of PRIVATE) assert.ok(!entries.has(`ZAMGE/${rel}`), rel);
    assert.ok(!entries.has('ZAMGE/img/img 2.jpg'), 'sin fotografías personales');
    assert.ok(entries.has('ZAMGE/img/brand/icon.png'), 'con la marca');
    assert.ok(entries.has('ZAMGE/archive/zamge-section/mi niña/index.html'), 'nombres con eñe');
    const inventory = entries.get('ZAMGE/INVENTARIO.sha256').toString('utf8').trim().split('\n');
    assert.equal(inventory.length, result.files.length);
    for (const line of inventory) {
      const [hash, rel] = line.split('  ');
      assert.equal(crypto.createHash('sha256').update(entries.get(`ZAMGE/${rel}`)).digest('hex'), hash, rel);
    }
    assert.throws(() => packageSource({ root, outFile: result.target }), /EEXIST/, 'no sobrescribe una copia existente');
  } finally { remove(root); }
});

test('copia del código: se conserva solo la última de dist/ y nada ajeno se borra', () => {
  const root = tree({ ...PUBLIC, 'dist/ZAMGE-codigo-20261205-0419.zip': 'vieja', 'dist/ZAMGE-codigo-20261205-0726-sin-fotos.zip': 'vieja', 'dist/otra.zip': 'ajena', 'dist/site/index.html': 'sitio' });
  try {
    const result = packageSource({ root, now: new Date('2026-12-06T12:00:00Z') });
    assert.deepEqual(result.removed.sort(), ['ZAMGE-codigo-20261205-0419.zip', 'ZAMGE-codigo-20261205-0726-sin-fotos.zip']);
    assert.deepEqual(fs.readdirSync(path.join(root, 'dist')).sort(), ['ZAMGE-codigo-20261206-1200.zip', 'otra.zip', 'site']);
  } finally { remove(root); }
});

test('un secreto aborta la copia y la construcción del sitio', () => {
  const root = tree({ ...PUBLIC, 'app/config.js': `export const K = '${secret()}';` });
  try {
    assert.throws(() => packageSource({ root, outFile: path.join(root, 'dist', 'c.zip') }), /Posibles secretos/);
    assert.throws(() => buildSite({ root }), /posibles secretos/);
    assert.equal(fs.existsSync(path.join(root, 'dist')), false);
  } finally { remove(root); }
});

test('detección de secretos: la clave anónima es pública; la de servicio no', () => {
  assert.deepEqual(findSecrets(`const anon = '${jwt('anon')}';`), []);
  assert.equal(findSecrets(`const k = '${jwt('service_role')}';`).length, 1);
  assert.deepEqual(findSecrets('VAPID_PRIVATE_KEY=replace_me\nCRON_SECRET=replace_me\nSUPABASE_SERVICE_ROLE_KEY=replace_me'), []);
});

test('sitio publicable: solo lo público, y nunca vacía una carpeta que no creó', () => {
  const root = tree({ ...PUBLIC, ...Object.fromEntries(PRIVATE.map((p) => [p, 'privado'])), 'ajena/importante.txt': 'no tocar' });
  try {
    const first = buildSite({ root });
    assert.deepEqual(first.files, ['app/main.js', 'content/historico/diarios.js', 'img/brand/icon.png', 'img/img 2.jpg', 'index.html', 'manifest.webmanifest', 'sw.js']);
    for (const rel of PRIVATE) assert.equal(fs.existsSync(path.join(first.out, rel)), false, rel);
    assert.ok(fs.existsSync(path.join(first.out, '.nojekyll')) && fs.existsSync(path.join(first.out, SITE_MARKER)));
    buildSite({ root }); // reconstruir sobre la propia salida sí
    assert.throws(() => buildSite({ root, out: path.join(root, 'ajena') }), /no la creó/);
    assert.equal(fs.readFileSync(path.join(root, 'ajena', 'importante.txt'), 'utf8'), 'no tocar');
  } finally { remove(root); }
});

test('.vercelignore no deja fuera nada público y sí las zonas privadas', () => {
  const lines = fs.readFileSync(path.join(REPO, '.vercelignore'), 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#'));
  const folders = lines.filter((l) => l.endsWith('/'));
  for (const rel of listPublicFiles(REPO)) {
    assert.ok(!folders.some((f) => rel.startsWith(f)), `${rel} es público y está excluido`);
  }
  for (const needed of ['private/', 'content-drafts/', 'docs/', 'tests/', 'archive/', 'originales/', '.artifacts/', '*.mp3', '.env', 'VOZ*']) assert.ok(lines.includes(needed), needed);
  assert.ok(!lines.includes('server/') && !lines.includes('content/') && !lines.includes('data/'));
});

test('importaciones: rutas rotas, capas y ciclos estáticos', () => {
  const root = tree({
    'app/a.js': "import { b } from './b.js';\nimport x from '../server/x.js';\nimport './falta.js';",
    'app/b.js': "import {\n  a,\n} from './a.js';\nexport async function lazy() { return import('./c.js'); }",
    'app/c.js': "import { lazy } from './b.js';\nimport t from '../content/historico/diarios.js';",
    'server/x.js': "const y = require('./y');",
    'server/y.js': 'module.exports = 1;',
    'content/historico/diarios.js': 'export default 1;',
  });
  try {
    const problems = findImportProblems(root, ['app/a.js', 'app/b.js', 'app/c.js', 'server/x.js', 'server/y.js', 'content/historico/diarios.js']).join('\n');
    assert.match(problems, /no existe «\.\/falta\.js»/);
    assert.match(problems, /app no puede importar server\/x\.js/);
    assert.match(problems, /ciclo: app\/a\.js → app\/b\.js → app\/a\.js/);
    assert.match(problems, /app\/c\.js: los textos se piden a app\/services\/historic\.js/);
    assert.doesNotMatch(problems, /app\/b\.js → app\/c\.js/, 'una carga perezosa no es un ciclo');
  } finally { remove(root); }
});

test('la copia del repositorio real no lleva datos ni grabaciones', () => {
  const files = listSource(REPO);
  assert.ok(files.includes('app/main.js'));
  assert.deepEqual(files.filter((f) => /\.mp3$|^data\/|(^|\/)\.env($|\.(?!example))|docs\/private|^private\/|content-drafts|\.bak$/i.test(f)), []);
});
