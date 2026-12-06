// Pruebas de app/notebooks/core.js (módulo puro): libretas, búsqueda sin acentos, orden, agrupación por mes, autores, reglas de guardado y enlaces.
// Datos simulados. Uso: node --test "tests/unit/notebooks-core.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NOTEBOOKS, NOTEBOOK_IDS, notebookById, categoryOf, sameId, normalizeText, findMatchRanges, noteMatches, makeSnippet, sortNotes, groupByMonth,
  countByNotebook, latestOf, formatShortDate, formatLongDate, formatTime, resolveAuthor, authorPillText, labelFromEmail, contentToSave, validateDraft,
  isDirty, parseTarget, notebookHash,
} from '../../app/notebooks/core.js';

const Z = { timeZone: 'America/Bogota' };

test('las tres libretas conservan sus nombres y la relación con notes.category', () => {
  assert.deepEqual(NOTEBOOK_IDS, ['general', 'geral', 'zamir']);
  assert.deepEqual(NOTEBOOKS.map((n) => n.name), ['General', 'Geral', 'Zamir']);
  assert.equal(notebookById('geral').tagline, 'Para Geral');
  assert.equal(notebookById('zamir').tagline, 'Para Zamir');
  assert.equal(notebookById('otra'), null);
});

test('categoryOf: la categoría guardada; vacía = general (como contaba 1.0); desconocida = ninguna (no se muestra)', () => {
  assert.equal(categoryOf({ category: 'geral' }), 'geral');
  assert.equal(categoryOf({ category: 'zamir' }), 'zamir');
  assert.equal(categoryOf({ category: null }), 'general');
  assert.equal(categoryOf({}), 'general');
  assert.equal(categoryOf({ category: '  ' }), 'general');
  assert.equal(categoryOf({ category: 'secreto' }), null);
});

test('sameId compara ids numéricos y de texto', () => {
  assert.equal(sameId(7, '7'), true);
  assert.equal(sameId('a', 'b'), false);
  assert.equal(sameId(null, 0), false);
});

test('normalizeText: sin acentos, minúsculas, espacios y saltos colapsados; conserva ñ y emojis', () => {
  assert.equal(normalizeText('  Canción   de CUNA\n🌙 '), 'cancion de cuna 🌙');
  assert.equal(normalizeText('Ñandú'), 'ñandu');
  assert.notEqual(normalizeText('año'), normalizeText('ano'));
  assert.equal(normalizeText(null), '');
});

test('findMatchRanges: posiciones en el texto ORIGINAL aunque la búsqueda no lleve acentos', () => {
  const text = 'Mi canción favorita, la CANCIÓN de cuna';
  const ranges = findMatchRanges(text, 'cancion');
  assert.deepEqual(ranges.map(([s, e]) => text.slice(s, e)), ['canción', 'CANCIÓN']);
  assert.deepEqual(findMatchRanges('hola', ''), []);
  assert.deepEqual(findMatchRanges('hola', 'xyz'), []);
});

test('findMatchRanges: varias palabras y solapes se fusionan; los emojis no desalinean', () => {
  const text = '🌸🌸 hola mundo 🌸 hola';
  const r = findMatchRanges(text, 'hola');
  assert.deepEqual(r.map(([s, e]) => text.slice(s, e)), ['hola', 'hola']);
  const merged = findMatchRanges('abcdef', 'abc bcd');
  assert.deepEqual(merged, [[0, 4]]);
});

test('noteMatches: todas las palabras (en el texto o en el autor), sin acentos; búsqueda vacía acepta todo', () => {
  const n = { content: 'Qué lindo fue el domingo' };
  assert.equal(noteMatches(n, 'que lindo'), true);
  assert.equal(noteMatches(n, 'LINDO domingo'), true);
  assert.equal(noteMatches(n, 'lindo martes'), false);
  assert.equal(noteMatches(n, 'compañera', 'Compañera'), true);
  assert.equal(noteMatches(n, 'compañera', 'Otra'), false);
  assert.equal(noteMatches(n, '   '), true);
});

test('makeSnippet: recorta por caracteres Unicode (no parte emojis) y se centra en la coincidencia', () => {
  const content = `${'🌸'.repeat(300)} final secreto`;
  const s = makeSnippet(content, '', 50);
  assert.equal(Array.from(s.text).length, 50);
  assert.equal(s.truncatedEnd, true);
  assert.ok(!/[\uD800-\uDBFF]$/.test(s.text), 'no termina en media pareja sustituta');
  const found = makeSnippet(`${'palabra '.repeat(60)}tesoro escondido ${'más '.repeat(30)}`, 'tesoro', 90);
  assert.equal(found.truncatedStart, true);
  assert.ok(found.text.includes('tesoro'));
  assert.equal(found.marks.length, 1);
  assert.equal(found.text.slice(found.marks[0][0], found.marks[0][1]), 'tesoro');
  assert.equal(makeSnippet('corto\ncon salto', '').text, 'corto con salto');
});

test('sortNotes: recientes primero / antiguas primero; sin fecha al final; estable por id', () => {
  const notes = [
    { id: 1, created_at: '2026-02-01T10:00:00Z' },
    { id: 2, created_at: '2026-03-01T10:00:00Z' },
    { id: 3, created_at: 'no-es-fecha' },
    { id: 4, created_at: '2026-02-01T10:00:00Z' },
    { id: 5, created_at: null },
  ];
  assert.deepEqual(sortNotes(notes, 'recent').map((n) => n.id), [2, 4, 1, 5, 3]);
  assert.deepEqual(sortNotes(notes, 'old').map((n) => n.id), [1, 4, 2, 3, 5]);
  assert.deepEqual(notes.map((n) => n.id), [1, 2, 3, 4, 5], 'no muta la entrada');
});

test('groupByMonth: grupos contiguos con etiqueta en español y «Sin fecha»', () => {
  const sorted = sortNotes([
    { id: 1, created_at: '2026-02-03T20:00:00-05:00' }, { id: 2, created_at: '2026-02-20T12:00:00-05:00' },
    { id: 3, created_at: '2025-12-31T23:30:00-05:00' }, { id: 4, created_at: 'x' },
  ], 'recent');
  const g = groupByMonth(sorted, Z);
  assert.deepEqual(g.map((x) => [x.label, x.notes.map((n) => n.id)]), [['Febrero de 2026', [2, 1]], ['Diciembre de 2025', [3]], ['Sin fecha', [4]]]);
});

test('countByNotebook y latestOf', () => {
  const notes = [
    { id: 1, category: 'general', created_at: '2026-01-01T00:00:00Z' }, { id: 2, category: 'geral', created_at: '2026-02-01T00:00:00Z' },
    { id: 3, category: null, created_at: '2026-03-01T00:00:00Z' }, { id: 4, category: 'raro' }, { id: 5, category: 'geral', created_at: '2026-04-01T00:00:00Z' },
  ];
  assert.deepEqual(countByNotebook(notes), { general: 2, geral: 2, zamir: 0 });
  assert.equal(latestOf(notes, 'geral'), '2026-04-01T00:00:00Z');
  assert.equal(latestOf(notes, 'zamir'), null);
});

test('formatos de fecha en español de Colombia', () => {
  const iso = '2026-02-03T20:30:00-05:00';
  assert.equal(formatShortDate(iso, Z), '3 feb 2026');
  assert.equal(formatLongDate(iso, Z), 'martes, 3 de febrero de 2026');
  assert.equal(formatTime(iso, Z), '8:30 p. m.');
  // El texto sale de tablas propias (no del ICU de cada Node/navegador): medianoche, mediodía, cambio de día por zona horaria y septiembre.
  assert.equal(formatTime('2026-02-03T00:05:00-05:00', Z), '12:05 a. m.');
  assert.equal(formatTime('2026-02-03T12:00:00-05:00', Z), '12:00 p. m.');
  assert.equal(formatShortDate('2026-09-08T23:30:00-05:00', Z), '8 sept 2026');
  assert.equal(formatShortDate('2026-09-09T02:00:00Z', Z), '8 sept 2026', 'a las 2:00 UTC en Bogotá todavía es el día anterior');
  assert.equal(formatLongDate('2025-12-31T23:30:00-05:00', Z), 'miércoles, 31 de diciembre de 2025');
  assert.equal(formatShortDate('basura'), '');
  assert.equal(formatLongDate(null), '');
});

test('resolveAuthor: el perfil manda sobre el nombre guardado; correo y uuid como respaldo; «es mía»', () => {
  const profiles = { byId: { u1: 'Prueba', u2: 'Compañera' }, byEmail: { 'otra@example.com': 'Compañera' } };
  const me = { userId: 'u1', email: 'prueba@example.com' };
  const a = resolveAuthor({ author_id: 'u2', author_name: 'Nombre viejo' }, profiles, me);
  assert.equal(a.label, 'Compañera');
  assert.equal(a.isMine, false);
  const mine = resolveAuthor({ author_id: 'u1' }, profiles, me);
  assert.equal(mine.label, 'Prueba');
  assert.equal(mine.isMine, true);
  assert.equal(resolveAuthor({ author_email: 'Ana.Maria@x.com' }, { byId: {}, byEmail: {} }, null).label, 'Ana Maria');
  assert.equal(resolveAuthor({ author_id: 'zz' }, { byId: {}, byEmail: {} }, me).label, 'Otra persona');
  assert.equal(resolveAuthor({ author_id: 'u1' }, { byId: {}, byEmail: {} }, me).label, 'Tú');
  assert.equal(resolveAuthor({}, undefined, me).label, 'Nuestro cuadernito');
  assert.equal(resolveAuthor({ created_by: 'x@y.com' }, undefined, { email: 'X@y.com' }).isMine, true);
  assert.equal(resolveAuthor({ author_name: 'Solo nombre' }).label, 'Solo nombre');
});

test('authorPillText: añade «· tú» solo cuando el nombre es real', () => {
  assert.equal(authorPillText({ label: 'Prueba', isMine: true }), 'Prueba · tú');
  assert.equal(authorPillText({ label: 'Tú', isMine: true }), 'Tú');
  assert.equal(authorPillText({ label: 'Compañera', isMine: false }), 'Compañera');
  assert.equal(labelFromEmail('ana_maria-lopez@x.com'), 'Ana Maria Lopez');
});

test('contentToSave: nueva = recortada; editada = EXACTA (no se arregla nada); fin de línea unificado', () => {
  assert.equal(contentToSave('  hola\n\n', { isNew: true }), 'hola');
  assert.equal(contentToSave('  hola \n', { isNew: false }), '  hola \n');
  assert.equal(contentToSave('a\r\nb\rc', { isNew: false }), 'a\nb\nc');
  assert.equal(contentToSave('🌸 línea 1\nlínea 2 ñ', { isNew: false }), '🌸 línea 1\nlínea 2 ñ');
});

test('validateDraft e isDirty', () => {
  assert.equal(validateDraft('   \n').ok, false);
  assert.equal(validateDraft('hola').ok, true);
  assert.equal(isDirty({ mode: 'new', draft: '' }), false);
  assert.equal(isDirty({ mode: 'new', draft: '   ' }), false);
  assert.equal(isDirty({ mode: 'new', draft: 'a' }), true);
  assert.equal(isDirty({ mode: 'edit', original: 'hola', draft: 'hola' }), false);
  assert.equal(isDirty({ mode: 'edit', original: 'hola', draft: 'hola ' }), true);
  assert.equal(isDirty({ mode: 'edit', original: 'a\r\nb', draft: 'a\nb' }), false);
  assert.equal(isDirty({ mode: 'read', original: 'x', draft: 'y' }), false);
});

test('parseTarget / notebookHash: enlaces profundos de Universo', () => {
  assert.deepEqual(parseTarget({ notebook: 'geral', noteId: 12 }), { notebook: 'geral', noteId: '12' });
  assert.deepEqual(parseTarget({ params: { libreta: 'zamir', nota: '7' } }), { notebook: 'zamir', noteId: '7' });
  assert.deepEqual(parseTarget({ params: { libreta: 'nada' } }), { notebook: null, noteId: null });
  assert.deepEqual(parseTarget(), { notebook: null, noteId: null });
  assert.equal(notebookHash({ notebook: 'geral', noteId: 12 }), '#/cuadernos?libreta=geral&nota=12');
  assert.equal(notebookHash({ notebook: 'otra' }), '#/cuadernos');
  assert.equal(notebookHash(), '#/cuadernos');
  assert.deepEqual(parseTarget({ params: Object.fromEntries(new URLSearchParams(notebookHash({ notebook: 'general', noteId: 'ab-1' }).split('?')[1])) }), { notebook: 'general', noteId: 'ab-1' });
});
