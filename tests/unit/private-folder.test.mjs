// La carpeta `private/` (grabación, carta, fotos, textos sin aprobar) no sale por ninguna puerta: ni la vista previa local en ninguna de sus
// variantes, ni el backend, ni la copia publicable, ni la exportación del código, ni git. Todo con archivos inventados en carpetas temporales.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createPreviewServer } from '../../tools/dev-static.mjs';
import { safeOutput } from '../../tools/export-private-content.mjs';
import { buildSite } from '../../tools/build-site.mjs';
import { isPackaged, listSource } from '../../tools/package-source.mjs';
import { privatePaths } from '../../tools/lib/private-paths.mjs';
import { backupData, listData } from '../../tools/respaldo-datos.mjs';

const require = createRequire(import.meta.url);
const { createApp } = require('../../server/app.js');
const { loadConfig } = require('../../server/config.js');
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MARK = 'CONTENIDO-PRIVADO-DE-PRUEBA';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zamge-private-'));
  const put = (rel, body = MARK) => { const f = path.join(root, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
  put('index.html', '<!doctype html><title>prueba</title>');
  put('app/main.js', 'export {};');
  put('private/LEEME.md');
  put('private/voz/original/nota.mp3');
  put('private/carta-voz/guion/fuente.txt');
  put('private/archivo-antiguo/Zamge.rar');
  put('Zamge.rar');
  put('private/carta-voz/paquete/guion.json', JSON.stringify({ audio: { file: 'voz.m4a' }, photos: [], nota: MARK }));
  put('private/carta-voz/paquete/voz.m4a');
  put('private/carta-voz/paquete/borrador.txt');
  put('private/content-drafts/segundo-capitulo/diarios.json', JSON.stringify({ nota: MARK }));
  put('private/content-drafts/segundo-capitulo/nota.mp3');
  put('private/content-drafts/notas.json');
  return root;
}

// Formas de pedirlo, incluidas las que Windows perdonaría (mayúsculas, puntos y espacios finales, nombre corto, barra invertida).
const ATTEMPTS = [
  '/private', '/private/', '/private/LEEME.md', '/private/voz/original/nota.mp3', '/PRIVATE/voz/original/nota.mp3', '/Private./voz/original/nota.mp3',
  '/private%20/voz/original/nota.mp3', '/%70rivate/voz/original/nota.mp3', '/private%2Fvoz%2Foriginal%2Fnota.mp3', '/private%5Cvoz%5Coriginal%5Cnota.mp3',
  '//private/voz/original/nota.mp3', '/app/../private/voz/original/nota.mp3', '/app/%2e%2e/private/voz/original/nota.mp3', '/app/..%2fprivate/LEEME.md',
  '/PRIVAT~1/voz/original/nota.mp3', '/private::$DATA/LEEME.md', '/private/carta-voz/paquete/guion.json', '/private/carta-voz/guion/fuente.txt', '/private/archivo-antiguo/Zamge.rar', '/Zamge.rar',
  '/private/content-drafts/segundo-capitulo/diarios.json', '/content-drafts/../private/LEEME.md', '/content-drafts/segundo-capitulo/..%2f..%2f..%2fLEEME.md',
  '/content-drafts/segundo-capitulo/nota.mp3', '/content-drafts/notas.json', '/__privado/carta/../guion/fuente.txt', '/__privado/carta/..%2fguion%2ffuente.txt',
  '/__privado/carta/borrador.txt', '/__privado/carta/%2e%2e/%2e%2e/voz/original/nota.mp3',
];

const get = (port, target, headers = {}) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: target, headers: { host: `localhost:${port}`, ...headers } }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
  }).on('error', reject);
});

async function serving(server, fn) {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try { await fn(server.address().port); } finally { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); }
}

async function nothingLeaks(port, label, allowed = []) {
  for (const target of ATTEMPTS) {
    if (allowed.includes(target)) continue;
    const res = await get(port, target);
    assert.ok(res.status >= 400, `${label}: ${target} → ${res.status}`);
    assert.ok(!res.body.includes(MARK), `${label}: ${target} entregó contenido privado`);
  }
}

test('vista previa local (npm run dev, dev:borradores y dev:carta): nada de private/ por su ruta', async () => {
  const root = fixture();
  try {
    await serving(createPreviewServer({ root }), async (port) => {
      await nothingLeaks(port, 'dev');
      for (const target of ['/content-drafts/segundo-capitulo/diarios.json', '/__privado/carta/guion.json', '/__privado/carta/voz.m4a']) assert.equal((await get(port, target)).status, 404, `dev: ${target}`);
    });
    await serving(createPreviewServer({ root, drafts: true }), async (port) => {
      await nothingLeaks(port, 'dev:borradores');
      assert.equal((await get(port, '/content-drafts/segundo-capitulo/diarios.json')).status, 200, 'los borradores solo con --borradores');
      assert.equal((await get(port, '/content-drafts/segundo-capitulo/diarios.json', { host: 'otra.example' })).status, 421);
    });
    await serving(createPreviewServer({ root, drafts: true, privateDir: privatePaths(root).letterPackage }), async (port) => {
      await nothingLeaks(port, 'dev:carta');
      assert.equal((await get(port, '/__privado/carta/guion.json')).status, 200);
      assert.equal((await get(port, '/__privado/carta/voz.m4a')).status, 200);
      assert.equal((await get(port, '/__privado/carta/voz.m4a', { 'sec-fetch-site': 'cross-site' })).status, 403);
      assert.equal((await get(port, '/__privado/carta/voz.m4a', { host: 'otra.example' })).status, 421);
    });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('backend (normal y «sitio privado»): private/ no existe para nadie', async () => {
  const root = fixture();
  try {
    for (const env of [{}, { ZAMGE_PRIVATE_SITE: '1' }]) {
      const app = createApp({ config: loadConfig(env, root), subscriptions: {}, notifier: {}, authenticator: {}, root, log: console });
      await serving(http.createServer(app), async (port) => {
        await nothingLeaks(port, `backend ${env.ZAMGE_PRIVATE_SITE ? 'privado' : 'normal'}`);
        assert.equal((await get(port, '/__privado/carta/guion.json')).body.includes(MARK), false);
        assert.equal((await get(port, '/content-drafts/segundo-capitulo/diarios.json')).body.includes(MARK), false);
      });
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('copia publicable, exportación del código y git: private/ queda fuera', (t) => {
  assert.ok(!buildSite({ dryRun: true }).files.some((f) => /^private\//i.test(f)));
  assert.ok(!listSource(REPO).some((f) => /(^|\/)private\//i.test(f)));
  assert.equal(isPackaged('private/carta-voz/paquete/guion.json'), false);
  const lines = (name) => fs.readFileSync(path.join(REPO, name), 'utf8').split(/\r?\n/);
  assert.ok(lines('.gitignore').includes('/private/'));
  assert.ok(lines('.vercelignore').includes('private/'));
  if (!fs.existsSync(path.join(REPO, '.git'))) return t.diagnostic('copia sin git: no se consulta check-ignore');
  const ignored = execFileSync('git', ['-C', REPO, 'check-ignore', 'private/voz/original/nota.mp3', 'private/carta-voz/guion/fuente.txt', 'private/LEEME.md'], { encoding: 'utf8' });
  assert.equal(ignored.trim().split('\n').length, 3);
  assert.equal(execFileSync('git', ['-C', REPO, 'ls-files', 'private'], { encoding: 'utf8' }).trim(), '', 'nada de private/ está versionado');
  return undefined;
});

test('lo preparado para publicar a mano solo puede escribirse en private/ o fuera del proyecto', () => {
  assert.equal(safeOutput(privatePaths(REPO).contentExport), true);
  assert.equal(safeOutput(path.join(os.tmpdir(), 'fuera')), true);
  for (const dir of [REPO, path.join(REPO, 'content'), path.join(REPO, 'img', 'x'), path.join(REPO, 'dist'), path.join(REPO, 'privado-no')]) assert.equal(safeOutput(dir), false, dir);
});

test('respaldo de datos: fuera del proyecto, en solo lectura, sin sobrescribir nunca; lo regenerable no se copia', () => {
  const root = fixture();
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'zamge-respaldo-'));
  const put = (rel, body) => { const f = path.join(root, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
  put('.env', 'CLAVE=inventada');
  put('private/carta-voz/herramientas/dll/grande.dll', 'x');
  put('private/carta-voz/capturas/1.png', 'x');
  try {
    assert.throws(() => backupData({ root, target: path.join(root, 'dentro') }), /FUERA/);
    assert.equal(backupData({ root, target, write: false }).ok, false);
    const first = backupData({ root, target, now: new Date('2026-12-04T10:00:00Z') });
    assert.ok(first.ok);
    assert.equal(first.copied, listData(root).length);
    assert.ok(!listData(root).some((f) => /dll|capturas/.test(f)));
    const copy = path.join(target, '.env');
    assert.equal(fs.statSync(copy).mode & 0o222, 0, 'la copia queda en solo lectura');
    put('.env', 'CLAVE=otra');
    const second = backupData({ root, target, now: new Date('2026-12-04T11:00:00Z') });
    assert.deepEqual([second.copied, second.versions], [0, 1]);
    assert.equal(fs.readFileSync(copy, 'utf8'), 'CLAVE=inventada', 'la copia anterior no se pisa');
    assert.equal(fs.readFileSync(path.join(target, '.env.20261204-110000'), 'utf8'), 'CLAVE=otra');
    assert.ok(backupData({ root, target, write: false }).ok);
  } finally {
    for (const dir of [root, target]) {
      for (const f of fs.readdirSync(dir, { recursive: true })) { try { fs.chmodSync(path.join(dir, f), 0o666); } catch { /* carpeta */ } }
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});
