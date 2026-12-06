// Importador del segundo capítulo, con un documento FICTICIO que imita el formato de los anexos.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { COUNTS, checkImport, importChapterTwo, nearDuplicates, parseDocument } from '../../tools/import-segundo-capitulo.mjs';
import { CHAPTER_TWO, chapterDateKey } from '../../app/letters/dates.js';

const WORDS = ['lápiz', 'ventana', 'naranja', 'camino', 'reloj', 'cuaderno', 'jardín', 'puerta', 'taza', 'faro', 'puente', 'sendero', 'campana', 'molino', 'barco', 'cometa'];
const sentence = (kind, i) => `Ejemplo ${kind} ${i}: ${[0, 1, 2, 3, 4].map((k) => `${WORDS[(i * (k + 3) + k) % WORDS.length]}${(i * 7 + k * 13) % 97}`).join(' ')}.`;
const pad = (n) => String(n).padStart(3, '0');
const monthDate = (i) => { const t = 2026 * 12 + 11 + i; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}-11`; };

export function fictitiousDocument() {
  const lines = ['# Documento ficticio', '', 'Instrucciones que no son contenido: `c2-dia-001` es un ejemplo en prosa.', '', '## Anexo A — diarios', ''];
  for (let i = 0; i < COUNTS.daily; i++) {
    if (i % 30 === 0) lines.push('', `### Bloque ${i / 30 + 1}`, '');
    lines.push(`- \`c2-dia-${pad(i + 1)}\` | ${chapterDateKey(i, CHAPTER_TWO)} | ${sentence('diario', i)}`);
  }
  lines.push('', '## Anexo B — cartas', '');
  for (let i = 0; i < COUNTS.months; i++) {
    const date = monthDate(i);
    lines.push(`### \`c2-mes-${date.slice(0, 7)}\` | ${date} | Título ficticio ${i + 1}`, '', `${sentence('carta', 900 + i)} Segunda frase de la carta ficticia ${i}.`, '');
  }
  for (const [kind, count, title] of [['nota', 50, 'C'], ['abrazo', 50, 'D'], ['razon', 100, 'E'], ['cumple', 30, 'F']]) {
    lines.push('', `## Anexo ${title}`, '', 'Formato: `ID | texto`.', '');
    for (let i = 1; i <= count; i++) lines.push(`- \`c2-${kind}-${pad(i)}\` | ${sentence(kind, i + kind.length * 1000)}`);
  }
  lines.push('', '## Control de importación', '', '| Colección | Entradas |', '|---|---:|', '| Diarios | 365 |', '');
  return lines.join('\n');
}

test('lee los seis anexos y conserva los identificadores de la aplicación', () => {
  const { parts, problems } = parseDocument(fictitiousDocument());
  assert.deepEqual(problems, []);
  for (const [key, n] of Object.entries(COUNTS)) assert.equal(parts[key].length, n, key);
  assert.deepEqual([parts.daily[0].id, parts.daily[0].sourceId, parts.daily[0].dateKey], ['c2-001', 'c2-dia-001', '2026-11-17']);
  assert.equal(parts.daily[364].dateKey, '2027-11-16');
  assert.deepEqual([parts.months[0].id, parts.months[0].kind, parts.months[11].dateKey], ['monthly-2026-12', 'monthly', '2027-11-11']);
  assert.equal(parts.months[1].kind, 'anniversary');
  assert.match(parts.months[0].text, /^Ejemplo carta .*ficticia 0\.$/);
  assert.deepEqual([parts['love-notes'][0].id, parts.hugs[49].id, parts.reasons[99].id, parts.birthday[29].id], ['note-y2-001', 'hug-y2-050', 'reason-y2-100', 'birthday-y2-030']);
  const check = checkImport(parts);
  assert.deepEqual(check.errors, []);
  assert.equal(check.total, 607);
});

test('detecta huecos, repeticiones, copias del primer año y parecidos', () => {
  const { parts } = parseDocument(fictitiousDocument());
  const broken = structuredClone(parts);
  broken.daily[1].dateKey = '2026-11-30';
  broken.hugs.pop();
  broken.reasons[1].text = broken.reasons[0].text;
  const errors = checkImport(broken, { historic: [parts.birthday[0].text] }).errors.join('\n');
  assert.match(errors, /c2-002: fecha/);
  assert.match(errors, /hugs: 49 textos/);
  assert.match(errors, /reason-y2-002: texto idéntico a reason-y2-001/);
  assert.match(errors, /primer año: birthday-y2-001/);
  assert.deepEqual(nearDuplicates([{ id: 'a', text: 'uno dos tres cuatro cinco seis siete' }, { id: 'b', text: 'uno dos tres cuatro cinco seis siete ocho' }]), [['a', 'b']]);
});

test('importa a borrador, guarda la versión anterior y no repite la misma edición', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zamge-importar-'));
  try {
    const source = path.join(dir, 'doc.md');
    fs.writeFileSync(source, fictitiousDocument(), 'utf8');
    const target = path.join(dir, 'borradores');
    fs.mkdirSync(target);
    const old = '{"schema":1,"collection":"daily","contentVersion":1,"items":[]}';
    fs.writeFileSync(path.join(target, 'diarios.json'), old);
    assert.equal(importChapterTwo({ source, target }).written, false);
    assert.equal(fs.readFileSync(path.join(target, 'diarios.json'), 'utf8'), old);
    const done = importChapterTwo({ source, target, write: true });
    assert.deepEqual([done.ok, done.written, done.loaded, done.contentVersion, done.backup], [true, true, 607, 2, 'version-anterior-1']);
    assert.equal(fs.readFileSync(path.join(target, 'version-anterior-1', 'diarios.json'), 'utf8'), old);
    const daily = JSON.parse(fs.readFileSync(path.join(target, 'diarios.json'), 'utf8'));
    assert.deepEqual([daily.status, daily.edition, daily.items.length], ['draft', 'documento-del-autor', 365]);
    const again = importChapterTwo({ source, target, write: true });
    assert.deepEqual([again.written, again.unchanged, again.contentVersion], [false, true, 2]);
    assert.ok(!fs.existsSync(path.join(target, 'version-anterior-2')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('un documento incompleto no se importa', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zamge-importar-'));
  try {
    const source = path.join(dir, 'doc.md');
    fs.writeFileSync(source, fictitiousDocument().split('\n').filter((l) => !l.includes('c2-razon-050')).join('\n'));
    const result = importChapterTwo({ source, target: path.join(dir, 'borradores'), write: true });
    assert.equal(result.ok, false);
    assert.ok(!fs.existsSync(path.join(dir, 'borradores')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
