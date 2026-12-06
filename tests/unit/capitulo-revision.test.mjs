// La página local para leer de corrido los borradores del segundo capítulo, con datos de PRUEBA.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPreviewServer } from '../../tools/dev-static.mjs';
import { REVIEW_PATH, readDrafts, reviewPage } from '../../tools/capitulo-revision.mjs';
import { chapterTwoFixture, chapterTwoPreviewFiles } from '../fixtures/chapter-two-fixture.mjs';

const withDrafts = (fn) => async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zamge-capitulo-'));
  try {
    for (const [rel, body] of Object.entries(chapterTwoPreviewFiles())) { const f = path.join(root, 'private', ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(body)); }
    await fn(root);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
};

test('muestra los 607 textos, también los futuros, sin JavaScript y con el texto escapado', () => {
  const data = chapterTwoFixture();
  data['love-notes'].items[0].text = '[PRUEBA] <script>alert(1)</script> y "comillas"';
  const html = reviewPage({ data }, '2026-12-04');
  assert.match(html, /607 textos/);
  assert.equal((html.match(/class="texto"/g) || []).length, 607);
  assert.ok(html.includes('Mensaje diario 365 del segundo capítulo'), 'los días que no han llegado también');
  assert.ok(!/<script/i.test(html));
  assert.ok(html.includes('&#60;script&#62;'));
  assert.match(html, /class="hoy"><p class="que">Día 18 · vie 4 de diciembre de 2026 · <strong>hoy/);
  assert.match(html, /<details open><summary>Diciembre 2026 <span>31<\/span>/);
});

test('sin archivos lo dice, y un archivo roto queda como aviso', withDrafts((root) => {
  const file = path.join(root, 'private', 'content-drafts', 'segundo-capitulo', 'abrazos.json');
  fs.writeFileSync(file, '{');
  const read = readDrafts(root);
  assert.deepEqual(read.problems, ['abrazos.json: no se pudo leer']);
  assert.match(reviewPage(read), /No hay archivo en este equipo/);
  assert.match(reviewPage(readDrafts(path.join(root, 'nada'))), /0 textos/);
}));

test('solo existe en la vista previa con borradores, solo lee y no responde a otras páginas', withDrafts(async (root) => {
  const start = async (drafts) => { const server = createPreviewServer({ root, drafts, log: () => {} }); await new Promise((ok) => server.listen(0, '127.0.0.1', ok)); return server; };
  const server = await start(true);
  const plain = await start(false);
  const url = (s) => `http://127.0.0.1:${s.address().port}${REVIEW_PATH}`;
  try {
    const ok = await fetch(url(server));
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get('content-security-policy'), /default-src 'none'/);
    assert.match(ok.headers.get('cache-control'), /no-store/);
    assert.equal((await fetch(url(server), { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
    assert.equal((await fetch(url(server), { method: 'POST' })).status, 405);
    assert.equal((await fetch(url(plain))).status, 404);
  } finally { for (const s of [server, plain]) { s.closeAllConnections?.(); s.close(); } }
}));
