// Segundo capítulo (17-nov-2026 → 16-nov-2027): fechas, validación de los archivos, cargador (vista previa local / liberado / nada), integración con
// el motor de Cartas y conservación absoluta del primer año. Usa datos de PRUEBA (tests/fixtures/chapter-two-fixture.mjs), no los borradores reales.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as D from '../../app/letters/dates.js';
import { createLettersContent } from '../../app/letters/content.js';
import { buildChapterTwoLetters, loadChapterTwoSource, isPreviewHost, PREVIEW_BASE } from '../../app/letters/chapter-two.js';
import { chapterSummary } from '../../app/letters/catalog.js';
import { chapterTwoFixture, chapterTwoPreviewFiles } from '../fixtures/chapter-two-fixture.mjs';
import { readSources, BASELINE_PATH } from '../../tools/verify-letters.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const src = await readSources(ROOT);

const loaders = (over = {}) => ({ loadMessages: async () => src.mod, loadMonthly: async () => src.monthly, today: () => '2026-12-03', loadChapterTwo: async () => ({ source: 'preview', data: chapterTwoFixture() }), ...over });
async function ready(over) { const c = createLettersContent(loaders(over)); await c.load(); return c; }

/* ── Fechas ───────────────────────────────────────────────────────────────────────────────────────── */

test('fechas: el segundo capítulo empieza justo cuando termina el primero y dura 365 días (17-nov-2026 → 16-nov-2027)', () => {
  assert.deepEqual({ ...D.CHAPTER_TWO }, { number: 2, start: '2026-11-17', days: 365, end: '2027-11-16' });
  assert.equal(D.addDays(D.CHAPTER_ONE.end, 1), D.CHAPTER_TWO.start);
  assert.deepEqual(D.CHAPTERS.map((c) => c.number), [1, 2]);
  assert.equal(D.chapterNumberOfCollection('chapter-two'), 2);
  assert.equal(D.chapterNumberOfCollection('months'), null);
});

test('fechas: cada capítulo cuenta su propio día; el 3-dic-2026 es el Día 17 del segundo y el primero ya no lo reclama', () => {
  assert.equal(D.chapterDay('2026-12-03'), null, 'comportamiento histórico: sin capítulo, busca solo en el primero');
  const day = D.chapterDay('2026-12-03', D.CHAPTER_TWO);
  assert.deepEqual({ ...day }, { chapter: 2, index: 16, number: 17, dateKey: '2026-12-03' });
  assert.deepEqual({ ...D.chapterAt('2026-12-03') }, { chapter: 2, index: 16, number: 17, dateKey: '2026-12-03' });
  assert.equal(D.chapterAt('2026-11-16').chapter, 1);
  assert.equal(D.chapterAt('2026-11-16').number, 365);
  assert.equal(D.chapterAt('2026-11-17').chapter, 2);
  assert.equal(D.chapterAt('2026-11-17').number, 1);
  assert.equal(D.chapterAt('2027-11-16').number, 365);
  assert.equal(D.chapterAt('2027-11-17'), null, 'sin recortar: el día 366 del segundo capítulo no es de ningún capítulo');
  assert.equal(D.chapterAt('2025-11-16'), null);
  assert.equal(D.chapterState('2026-12-03', D.CHAPTER_TWO), 'daily');
  assert.equal(D.chapterState('2026-11-16', D.CHAPTER_TWO), 'upcoming');
  assert.equal(D.chapterState('2027-11-17', D.CHAPTER_TWO), 'archive');
  assert.equal(D.chapterDateKey(0, D.CHAPTER_TWO), '2026-11-17');
  assert.equal(D.chapterDateKey(364, D.CHAPTER_TWO), '2027-11-16');
  assert.equal(D.chapterDateKey(365, D.CHAPTER_TWO), null);
  assert.deepEqual({ ...D.chapterStatus('2026-12-03', D.CHAPTER_TWO) }, { state: 'daily', dayIndex: 16, chapter: 2 });
  assert.equal(D.chapterStatus('2026-03-01').chapter, 1);
});

test('fechas: año de la historia (1 hasta el 16-nov-2026, 2 hasta el 16-nov-2027, después 3…)', () => {
  assert.equal(D.storyYearOf('2025-11-17'), 1);
  assert.equal(D.storyYearOf('2026-11-16'), 1);
  assert.equal(D.storyYearOf('2026-11-17'), 2);
  assert.equal(D.storyYearOf('2027-01-11'), 2);
  assert.equal(D.storyYearOf('2027-11-16'), 2);
  assert.equal(D.storyYearOf('2027-11-17'), 3);
  assert.equal(D.storyYearOf('2025-01-01'), 1, 'antes del primer capítulo no se recorta');
  assert.equal(D.storyYearOf('nope'), null);
});

test('marcadores: el segundo capítulo solo marca los días con texto cargado; el día 11 con diario + carta trae dos contenidos', () => {
  const second = ['2026-12-03', '2026-12-11'];
  const m = (k, extra = {}) => D.dayMarker(k, { today: '2026-12-11', chapterTwoDates: second, monthlyDates: ['2026-12-11'], ...extra });
  assert.deepEqual({ ...m('2026-12-03') }.kinds, ['chapter-two']);
  assert.equal(m('2026-12-03').chapter, 2);
  assert.deepEqual(m('2026-12-11').kinds, ['chapter-two', 'monthly']);
  assert.equal(m('2026-12-11').count, 2, 'dos contenidos distintos: el calendario puede mostrar un indicador extra');
  assert.equal(m('2026-12-04').hasLetter, false, 'sin texto cargado no hay carta que prometer');
  assert.equal(m('2026-12-20').locked, false, 'sin texto cargado tampoco hay candado');
  const future = D.dayMarker('2026-12-20', { today: '2026-12-11', chapterTwoDates: ['2026-12-20'] });
  assert.equal(future.locked, true, 'con texto cargado y fecha futura: preparado, sin revelar nada');
  assert.equal(D.dayMarker('2026-11-16', { today: '2026-12-11' }).kind, 'chapter-one', 'el primer capítulo sigue siendo estructural');
});

test('rejilla: el calendario es el mismo para los dos capítulos (diciembre de 2026 marca el segundo, noviembre de 2026 los dos)', () => {
  const dates = chapterTwoFixture().daily.items.map((i) => i.dateKey);
  const dec = D.monthGrid('2026-12', { today: '2026-12-03', chapterTwoDates: dates });
  const cells = dec.weeks.flat().filter((c) => c.inMonth);
  assert.equal(cells.length, 31);
  assert.ok(cells.every((c) => c.marker.kind === 'chapter-two' || c.marker.kinds.includes('chapter-two')));
  assert.equal(cells.find((c) => c.dateKey === '2026-12-03').isToday, true);
  const nov = D.monthGrid('2026-11', { today: '2026-12-03', chapterTwoDates: dates });
  const kind = (d) => nov.weeks.flat().find((c) => c.dateKey === d).marker.kind;
  assert.equal(kind('2026-11-16'), 'chapter-one');
  assert.equal(kind('2026-11-17'), 'chapter-two');
});

/* ── Validación y normalización ─────────────────────────────────────────────────────────────────── */

test('normalización: 365 diarios + 12 cartas + 50 + 50 + 100 + 30 con ids, fechas y numeración propias; cada capítulo es independiente', () => {
  const r = buildChapterTwoLetters(chapterTwoFixture(), { months: 8, 'love-notes': 50 });
  assert.deepEqual(r.problems, []);
  const by = (c) => r.letters.filter((l) => l.collection === c);
  assert.deepEqual(['chapter-two', 'months', 'love-notes', 'hugs', 'reasons', 'birthday'].map((c) => by(c).length), [365, 12, 50, 50, 100, 30]);
  assert.equal(r.letters.length, 607);
  assert.equal(new Set(r.letters.map((l) => l.id)).size, 607, 'ids únicos');
  const d17 = r.letters.find((l) => l.id === 'c2-017');
  assert.equal(d17.dateKey, '2026-12-03');
  assert.equal(d17.title, 'Día 17');
  assert.equal(d17.number, 17);
  assert.equal(d17.year, 2);
  assert.equal(d17.chapter, 2);
  assert.equal(d17.draft, true);
  assert.equal(d17.contentVersion, 1);
  assert.equal(by('chapter-two')[364].dateKey, '2027-11-16');
  assert.equal(by('months')[0].order, 8, 'el orden del segundo año continúa después del primero');
  assert.equal(by('months')[0].number, 1, 'y el número cuenta dentro del segundo año');
  assert.equal(by('love-notes')[0].order, 50);
  assert.equal(by('hugs')[0].order, 0, 'sin primer año en el ejemplo (offsets vacíos): empieza en 0');
  assert.ok(by('months').every((l) => l.year === 2));
  assert.equal(by('months').find((l) => l.dateKey === '2027-01-11').variant, 'anniversary');
  assert.equal(by('months').find((l) => l.dateKey === '2026-12-11').variant, 'monthly');
  assert.ok(r.letters.every((l) => Object.isFrozen(l)));
});

test('normalización: lo que no cumple se descarta CON aviso (nunca se corrige ni se inventa)', () => {
  const bad = chapterTwoFixture();
  bad.daily.items[3].dateKey = '2026-12-25';           // fecha que no es la del día 4
  bad.daily.items[5].text = '';                         // vacío
  bad.daily.items[7].id = 'x-008';                      // id fuera de formato
  bad.daily.items[9] = { ...bad.daily.items[8] };       // id repetido
  bad.months.items[0].dateKey = '2026-10-11';           // cae en el primer año
  bad.reasons.schema = 2;                               // archivo con otro formato
  bad.hugs.items[0].text = 'x'.repeat(9000);
  const r = buildChapterTwoLetters(bad);
  assert.equal(r.problems.length, 7, r.problems.join(' | '));
  assert.equal(r.letters.filter((l) => l.collection === 'chapter-two').length, 365 - 4);
  assert.equal(r.letters.filter((l) => l.collection === 'reasons').length, 0);
  assert.equal(r.letters.filter((l) => l.collection === 'months').length, 11);
  assert.equal(r.letters.some((l) => l.id === 'c2-004'), false);
  assert.equal(buildChapterTwoLetters(null).letters.length, 0);
  assert.equal(buildChapterTwoLetters({ daily: 'no es un objeto' }).letters.length, 0);
});

test('normalización: approved + approvedBy quita la marca de borrador; sin aprobar no hay approvedBy', () => {
  const approved = buildChapterTwoLetters(chapterTwoFixture({ status: 'approved', approvedBy: 'Autor' }));
  assert.ok(approved.letters.every((l) => l.draft === false && l.status === 'approved'));
  assert.equal(approved.parts.daily.approvedBy, 'Autor');
  const draft = buildChapterTwoLetters(chapterTwoFixture({ status: 'review' }));
  assert.ok(draft.letters.every((l) => l.draft === true));
  assert.equal(draft.parts.daily.approvedBy, null);
});

/* ── Cargador ───────────────────────────────────────────────────────────────────────────────────── */

test('cargador: solo localhost y redes privadas leen borradores', () => {
  for (const h of ['localhost', '127.0.0.1', '[::1]', '::1', '192.168.1.20', '10.0.0.5', '172.20.3.4', 'mi-pc.local']) assert.equal(isPreviewHost(h), true, h);
  for (const h of ['', 'zamge.vercel.app', 'zamirpabon.github.io', '172.32.0.1', '8.8.8.8', 'localhost.evil.com', 'example.com']) assert.equal(isPreviewHost(h), false, h);
});

function fakeFetch(files, log = []) {
  return async (url) => {
    log.push(url);
    if (url in files) return { status: 200, ok: true, json: async () => files[url] };
    return { status: 404, ok: false, json: async () => { throw new Error('404'); } };
  };
}

test('cargador: en local lee los seis archivos de content-drafts; con un archivo ausente sigue con el resto sin error', async () => {
  const files = chapterTwoPreviewFiles();
  const log = [];
  const r = await loadChapterTwoSource({ fetchImpl: fakeFetch(files, log), hostname: 'localhost', release: { url: null } });
  assert.equal(r.source, 'preview');
  assert.deepEqual(Object.keys(r.data).sort(), ['birthday', 'daily', 'hugs', 'love-notes', 'months', 'reasons']);
  assert.ok(log.every((u) => u.startsWith(PREVIEW_BASE)));
  assert.deepEqual(r.errors, {});
  delete files[`${PREVIEW_BASE}razones.json`];
  const partial = await loadChapterTwoSource({ fetchImpl: fakeFetch(files), hostname: '127.0.0.1', release: { url: null } });
  assert.equal(partial.source, 'preview');
  assert.equal(partial.data.reasons, undefined);
  assert.deepEqual(partial.errors, {}, 'un 404 no es un fallo: simplemente aún no existe');
});

test('cargador: sin borradores (404 en todo) → «none» sin errores', async () => {
  const r = await loadChapterTwoSource({ fetchImpl: fakeFetch({}), hostname: 'localhost', release: { url: null } });
  assert.equal(r.source, 'none');
  assert.equal(r.data, null);
});

test('cargador: en producción NO pide nada mientras no haya enlace de liberación (ni lee borradores)', async () => {
  const log = [];
  const r = await loadChapterTwoSource({ fetchImpl: fakeFetch(chapterTwoPreviewFiles(), log), hostname: 'zamge.vercel.app', release: { url: null } });
  assert.equal(r.source, 'none');
  assert.equal(r.data, null);
  assert.deepEqual(log, [], 'cero peticiones');
});

test('cargador: con enlace de liberación lee un único archivo liberado y lo entrega tal cual', async () => {
  const released = { schema: 1, releasedThrough: '2026-12-03', collections: chapterTwoFixture({ status: 'approved', approvedBy: 'Autor' }) };
  const log = [];
  const r = await loadChapterTwoSource({ fetchImpl: fakeFetch({ 'content/segundo-capitulo/liberado.json': released }, log), hostname: 'zamge.vercel.app', release: { url: 'content/segundo-capitulo/liberado.json' } });
  assert.equal(r.source, 'released');
  assert.equal(r.releasedThrough, '2026-12-03');
  assert.deepEqual(log, ['content/segundo-capitulo/liberado.json']);
  assert.equal(r.data.daily.items.length, 365);
  const bad = await loadChapterTwoSource({ fetchImpl: fakeFetch({ 'x.json': { schema: 9 } }), hostname: 'a.com', release: { url: 'x.json' } });
  assert.equal(bad.source, 'none');
  const down = await loadChapterTwoSource({ fetchImpl: async () => { throw new Error('sin red'); }, hostname: 'a.com', release: { url: 'x.json' } });
  assert.equal(down.source, 'none');
  assert.match(down.errors.released, /sin red/);
});

/* ── Motor de Cartas ────────────────────────────────────────────────────────────────────────────── */

test('motor: los textos del segundo año se SUMAN y el primer año queda idéntico a la línea base (cantidad, ids, orden y hash)', async () => {
  const content = await ready();
  const letters = content.letters();
  assert.equal(letters.length, baseline.totals.letters + 607);
  for (const [key, col] of Object.entries(baseline.collections)) {
    const got = letters.filter((l) => l.collection === key && l.year === 1);
    assert.equal(got.length, col.count, `${key}: el primer año conserva su cantidad`);
    col.items.forEach((it, i) => {
      assert.equal(got[i].id, it.id);
      assert.equal(got[i].order, it.index, `${it.id}: posición`);
      assert.equal(sha(got[i].text), it.sha256, `${it.id}: hash del texto`);
      assert.equal(got[i].year, 1, `${it.id}: año 1`);
    });
  }
  assert.equal(content.byId('c1-365').dateKey, '2026-11-16');
  assert.equal(content.byId('c2-001').dateKey, '2026-11-17');
});

test('motor: «hoy» (3-dic-2026) lee el Día 17 del segundo capítulo; los días futuros no se leen pero se reconocen como preparados', async () => {
  const content = await ready();
  const today = content.forDate('2026-12-03');
  assert.deepEqual(today.map((l) => l.id), ['c2-017']);
  assert.equal(today[0].title, 'Día 17');
  assert.deepEqual(content.forDate('2026-12-04'), [], 'mañana todavía no');
  assert.deepEqual(content.forDate('2026-12-04', { includeLocked: true }).map((l) => l.id), ['c2-018'], 'existe, pero la interfaz no muestra su texto');
  assert.equal(content.lettersOf('chapter-two').length, 17, 'solo 17 días ya llegados');
  assert.equal(content.lettersOf('chapter-two', { includeLocked: true }).length, 365);
  assert.equal(content.lettersOf('chapter-two', { today: '2027-11-16' }).length, 365);
  assert.equal(content.search('Mensaje diario 18').length, 0, 'la búsqueda tampoco adelanta nada');
  assert.equal(content.search('Mensaje diario 17').length, 1);
});

test('motor: el día 11 tiene diario Y carta mensual a la vez (ninguna sustituye a la otra) y el 11-ene-2027 es el aniversario', async () => {
  const content = await ready({ today: () => '2027-01-11' });
  assert.deepEqual(content.forDate('2026-12-11').map((l) => l.id), ['c2-025', 'monthly-2026-12'], 'diario primero, luego la carta del mes');
  const a = content.forDate('2027-01-11');
  assert.deepEqual(a.map((l) => l.id), ['c2-056', 'monthly-2027-01']);
  assert.equal(a[1].variant, 'anniversary');
  assert.deepEqual(content.forDate('2026-04-11').map((l) => l.id), ['c1-146', 'monthly-2026-04'], 'el primer año no cambia');
  assert.ok(content.chapterTwoDateKeys().includes('2026-12-11'));
  assert.equal(content.chapterTwoDateKeys().length, 365);
});

test('motor: colecciones con año — notitas, abrazos, razones, cumpleaños y meses suman el segundo año sin duplicar ni pisar', async () => {
  const content = await ready();
  const cat = Object.fromEntries(content.catalog().map((c) => [c.id, c]));
  assert.deepEqual(['chapter-one', 'chapter-two', 'months', 'love-notes', 'hugs', 'reasons', 'birthday'].map((id) => cat[id].count), [365, 365, 20, 100, 100, 200, 60]);
  assert.deepEqual(content.yearsOf('love-notes'), [1, 2]);
  assert.deepEqual(content.yearsOf('chapter-one'), [1]);
  assert.deepEqual(content.yearsOf('chapter-two'), [2]);
  const notes = content.lettersOf('love-notes');
  assert.equal(notes.length, 100);
  assert.deepEqual(notes.slice(48, 52).map((l) => `${l.id}:${l.year}:${l.number}`), ['note-049:1:49', 'note-050:1:50', 'note-y2-001:2:1', 'note-y2-002:2:2']);
  assert.equal(new Set(content.letters().map((l) => l.id)).size, content.letters().length, 'ningún id duplicado');
  const months = content.lettersOf('months');
  assert.equal(months.length, 8, 'el 3-dic todavía no llega la carta del 11-dic: solo las 8 del primer año');
  assert.equal(content.lettersOf('months', { includeLocked: true }).length, 20);
  assert.equal(content.lettersOf('months', { today: '2027-11-11' }).length, 20);
});

test('motor: el estado del segundo capítulo se informa aparte y su ausencia no degrada el primer año', async () => {
  const none = await ready({ loadChapterTwo: async () => ({ source: 'none', data: null }) });
  assert.equal(none.status().status, 'ready');
  assert.equal(none.chapterTwoInfo().state, 'none');
  assert.equal(none.letters().length, baseline.totals.letters);
  assert.equal(none.lettersOf('chapter-two').length, 0);
  const broken = await ready({ loadChapterTwo: async () => { throw new Error('boom'); } });
  assert.equal(broken.status().status, 'ready', 'un fallo del segundo capítulo no es un fallo de Cartas');
  assert.equal(broken.chapterTwoInfo().state, 'error');
  assert.equal(broken.letters().length, baseline.totals.letters);
  const off = createLettersContent({ ...loaders(), loadChapterTwo: null });
  await off.load();
  assert.equal(off.chapterTwoInfo().state, 'idle');
  const ok = await ready();
  const info = ok.chapterTwoInfo();
  assert.equal(info.state, 'ready');
  assert.equal(info.source, 'preview');
  assert.equal(info.counts.daily, 365);
  assert.deepEqual(info.problems, []);
});

test('motor: el segundo capítulo se pide UNA sola vez por sesión aunque load() se llame varias veces', async () => {
  let calls = 0;
  const content = createLettersContent(loaders({ loadChapterTwo: async () => { calls += 1; return { source: 'preview', data: chapterTwoFixture() }; } }));
  await Promise.all([content.load(), content.load()]);
  await content.load();
  assert.equal(calls, 1);
});

test('motor: con la app abierta al pasar la medianoche, el texto del nuevo día se pide (la base solo entrega lo que ya llegó)', async () => {
  // La tabla real solo devuelve hasta «hoy» (RLS): se simula entregando los diarios con fecha ≤ el día en que se pide.
  let day = '2026-12-05';
  let calls = 0;
  const upTo = () => { const all = chapterTwoFixture(); return { ...all, daily: { ...all.daily, sparse: true, items: all.daily.items.filter((i) => i.dateKey <= day) } }; };
  const content = createLettersContent(loaders({ today: () => day, loadChapterTwo: async () => { calls += 1; return { source: 'released', data: upTo() }; } }));
  await content.load();
  assert.equal(content.forDate('2026-12-06', { today: '2026-12-06' }).filter((l) => l.collection === 'chapter-two').length, 0);
  day = '2026-12-06';
  await content.load();
  assert.equal(calls, 2, 'nuevo día de Bogotá: se vuelve a pedir');
  assert.equal(content.forDate('2026-12-06').filter((l) => l.collection === 'chapter-two').length, 1, 'y el Día 20 ya está');
  await content.load();
  assert.equal(calls, 2, 'el mismo día no se repite');
});

test('motor: sesión — sin sesión se reintenta al entrar; al salir se olvida lo privado del segundo capítulo', async () => {
  let authed = false;
  let calls = 0;
  const content = createLettersContent(loaders({ loadChapterTwo: async () => { calls += 1; return authed ? { source: 'released', data: chapterTwoFixture() } : { source: 'none', data: null, retry: true }; } }));
  await content.load();
  assert.equal(content.lettersOf('chapter-two').length, 0);
  assert.equal(content.sessionChanged(false), false, 'salir sin nada privado cargado: nada que hacer');
  authed = true;
  assert.equal(content.sessionChanged(true), true, 'al entrar hay que pedirlo');
  await content.load();
  assert.ok(content.lettersOf('chapter-two').length > 0);
  assert.equal(content.sessionChanged(true), false, 'renovar el token no vuelve a pedir nada');
  authed = false;
  assert.equal(content.sessionChanged(false), true);
  assert.equal(content.lettersOf('chapter-two').length, 0, 'al salir no queda texto privado en memoria');
  assert.equal(calls, 2);
});

test('motor: resumen por capítulo (con y sin datos), anterior/siguiente por fecha atraviesa el cambio de capítulo', async () => {
  const content = await ready({ today: () => '2026-12-03' });
  assert.deepEqual({ ...content.summaryOf(2) }, { loaded: true, count: 365, startKey: '2026-11-17', endKey: '2027-11-16', period: '17 de noviembre de 2026 al 16 de noviembre de 2027', headline: '365 días, 365 mensajes' });
  assert.equal(content.summaryOf(1).count, 365);
  const empty = chapterSummary([], 2);
  assert.deepEqual({ ...empty }, { loaded: false, count: null, startKey: '2026-11-17', endKey: '2027-11-16', period: '17 de noviembre de 2026 al 16 de noviembre de 2027', headline: '' });
  const adj = content.adjacentByDate('c1-365');
  assert.equal(adj.previous.id, 'c1-364');
  assert.equal(adj.next.id, 'c2-001', 'después del último mensaje del primer capítulo viene el primero del segundo');
  assert.equal(content.adjacentByDate('c2-017').next, null, 'el 4-dic todavía no llegó');
});

test('motor: las cartas nuevas no pueden usar ids del segundo capítulo', async () => {
  const content = await ready();
  content.setCustomLetters([{ id: 'c2-001', dateKey: '2026-11-17', body: 'x' }, { id: 'note-y2-001', body: 'x' }, { id: 'uuid-1', dateKey: '2026-12-01', body: 'ok', title: 't' }]);
  assert.equal(content.lettersOf('new-letters', { includeLocked: true }).length, 1);
  assert.equal(content.byId('c2-001').collection, 'chapter-two');
});
