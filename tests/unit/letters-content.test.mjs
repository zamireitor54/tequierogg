// Contenido de Cartas 2.0 (app/letters/content.js + catalog.js): normalización a Letter con los textos EXACTOS (content/historico/),
// colecciones con cantidades reales, búsqueda, carta protagonista, anterior/siguiente.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createLettersContent, buildLetters, normalizeForSearch, foldWithMap, excerptOf, paragraphsOf, MONTHLY_GREETING } from '../../app/letters/content.js';
import { COLLECTIONS, COLLECTION_IDS, buildCatalog, chapterOneSummary, describeCount, collectionMeta } from '../../app/letters/catalog.js';
import { readSources, BASELINE_PATH } from '../../tools/verify-letters.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const src = await readSources(ROOT); // oráculo: los mismos módulos que importa el verificador

const loaders = (over = {}) => ({ loadMessages: async () => src.mod, loadMonthly: async () => src.monthly, today: () => '2026-12-02', ...over });
async function ready(over) { const c = createLettersContent(loaders(over)); const r = await c.load(); assert.equal(r.ok, true, JSON.stringify(r)); return c; }

/* ── Conservación: los Letter reproducen la línea base ───────────────────────────────────────────────────────────── */
test('Letter: cantidad, ids, fechas y hash del texto EXACTO idénticos a la línea base (603 mensajes)', async () => {
  const content = await ready();
  const letters = content.letters();
  assert.equal(letters.length, baseline.totals.letters);
  const byCollection = (id) => letters.filter((l) => l.collection === id);
  for (const [key, col] of Object.entries(baseline.collections)) {
    const got = byCollection(key);
    assert.equal(got.length, col.count, `${key}: cantidad`);
    assert.deepEqual(got.map((l) => l.id), col.items.map((it) => it.id), `${key}: ids y orden`);
    col.items.forEach((it, i) => {
      assert.equal(got[i].dateKey ?? '', it.date ?? '', `${it.id}: fecha`);
      assert.equal(got[i].order, it.index, `${it.id}: posición`);
      assert.equal(sha(got[i].text), it.sha256, `${it.id}: hash del texto`);
      if (it.titleSha256) assert.equal(sha(got[i].title), it.titleSha256, `${it.id}: hash del título`);
    });
  }
});

test('Letter: `text` es la MISMA cadena que entrega la fuente (cero reescritura, sin trim, emojis y apodos intactos)', async () => {
  const content = await ready();
  const same = (id, original) => assert.equal(content.byId(id).text, original, id);
  src.mod.dailyMessages.forEach((t, i) => same(`c1-${String(i + 1).padStart(3, '0')}`, t));
  src.mod.loveNotes.forEach((t, i) => same(`note-${String(i + 1).padStart(3, '0')}`, t));
  src.mod.comfortMessages.forEach((t, i) => same(`hug-${String(i + 1).padStart(3, '0')}`, t));
  src.mod.hundredReasons.forEach((t, i) => same(`reason-${String(i + 1).padStart(3, '0')}`, t));
  src.mod.birthdayMessages.forEach((t, i) => same(`birthday-${String(i + 1).padStart(3, '0')}`, t));
  for (const [key, m] of Object.entries(src.monthly)) assert.equal(content.byId(`monthly-${key.slice(0, 7)}`).text, m.body, key);
  // Hay texto con emojis/símbolos y con apodos: llegan tal cual.
  const emoji = content.letters().filter((l) => /[\u{1F300}-\u{1FAFF}☀-➿…“”]/u.test(l.text));
  assert.ok(emoji.length > 0);
  assert.ok(content.letters().some((l) => /fresita/i.test(l.text)) && content.letters().some((l) => /mi niña/i.test(l.text)));
  // El mensaje 135 trae un salto de línea interno y no se toca.
  assert.match(content.byId('c1-135').text, /^A veces dejar ir duele…\npero n/);
});

test('Letter: forma estable (id, colección, título original, body sin rótulo, fecha, orden) y sin autor inventado', async () => {
  const content = await ready();
  const first = content.byId('c1-001');
  assert.equal(first.collection, 'chapter-one');
  assert.equal(first.title, 'Día 1');
  assert.ok(first.text.startsWith('Día 1:'));
  assert.ok(!/^Día\s+1\s*:/.test(first.body));
  assert.equal(first.dateKey, '2025-11-17');
  assert.deepEqual([first.order, first.number], [0, 1]);
  const last = content.byId('c1-365');
  assert.deepEqual([last.title, last.dateKey, last.order], ['Día 365', '2026-11-16', 364]);
  assert.equal(content.byId('c1-135').title, 'Día 135'); // sin rótulo propio: usa su posición, como el calendario antiguo
  assert.equal(content.byId('c1-135').body, src.mod.dailyMessages[134].trim());
  const april = content.byId('monthly-2026-04');
  assert.deepEqual([april.collection, april.title, april.dateKey], ['months', 'Abril', '2026-04-11']);
  assert.equal(content.byId('note-001').title, null);
  assert.equal(content.byId('reason-100').order, 99);
  for (const l of content.letters()) {
    assert.ok(Object.isFrozen(l), l.id);
    assert.ok(!('author' in l), `${l.id} no debe inventar autor`);
    assert.ok(COLLECTION_IDS.includes(l.collection));
    assert.equal(l.number, l.order + 1);
  }
  assert.equal(new Set(content.letters().map((l) => l.id)).size, content.letters().length);
  assert.equal(MONTHLY_GREETING, 'Feliz mes, mi cielo');
});

test('los ids coinciden con los de tools/verify-letters.mjs y las fechas del primer capítulo son 17-nov-2025 + i', async () => {
  const content = await ready();
  const c1 = content.lettersOf('chapter-one', { includeLocked: true });
  assert.equal(c1.length, 365);
  assert.equal(c1[0].dateKey, '2025-11-17');
  assert.equal(c1[364].dateKey, '2026-11-16');
  assert.equal(c1.filter((l) => l.dateKey > '2026-11-16').length, 0);
});

/* ── Fuente real ────────────────────────────────────────────────────────────────────────────────────────────────── */
test('sin cargadores inyectados lee content/historico/ (la misma fuente que el servidor): 603 cartas con los textos de la línea base', async () => {
  const content = createLettersContent({ today: () => '2026-12-02', loadChapterTwo: null });
  assert.equal((await content.load()).ok, true);
  const letters = content.letters();
  assert.equal(letters.length, baseline.totals.letters);
  for (const it of baseline.collections.months.items) assert.equal(sha(letters.find((l) => l.id === it.id).text), it.sha256, it.id);
  assert.equal(sha(letters.find((l) => l.id === 'c1-365').text), baseline.collections['chapter-one'].items[364].sha256);
});

/* ── Carga ───────────────────────────────────────────────────────────────────────────────────────────────────────── */
test('load: memoizada (cada fuente se pide UNA sola vez, aunque se llame varias veces a la vez) y sin cargar nada antes', async () => {
  let m = 0; let c = 0;
  const content = createLettersContent(loaders({ loadMessages: async () => { m++; return src.mod; }, loadMonthly: async () => { c++; return src.monthly; } }));
  assert.deepEqual([m, c], [0, 0]); // crear el contenido no pide nada
  assert.equal(content.isLoaded(), false);
  assert.deepEqual(content.letters(), []);
  const [a, b] = await Promise.all([content.load(), content.load()]);
  await content.load();
  assert.deepEqual([m, c], [1, 1]);
  assert.equal(a.ok && b.ok, true);
  assert.equal(content.isLoaded(), true);
  assert.equal(content.status().status, 'ready');
});

test('load: si falla una fuente el resto sigue disponible (parcial), reintenta SOLO lo que falló y nunca lanza', async () => {
  let calls = 0;
  const content = createLettersContent(loaders({ loadMessages: async () => { calls++; if (calls === 1) throw new Error('sin red'); return src.mod; } }));
  const first = await content.load();
  assert.equal(first.ok, false);
  assert.equal(first.status, 'partial');
  assert.match(first.errors.messages, /sin red/);
  assert.equal(content.lettersOf('months', { includeLocked: true }).length, 8);
  assert.equal(content.lettersOf('chapter-one').length, 0); // sin mensajes diarios: nada inventado
  const second = await content.load();
  assert.equal(second.ok, true);
  assert.equal(calls, 2);
  assert.equal(content.lettersOf('chapter-one').length, 365);
  const dead = createLettersContent(loaders({ loadMessages: async () => { throw new Error('x'); }, loadMonthly: async () => { throw new Error('y'); } }));
  assert.equal((await dead.load()).status, 'error');
  assert.equal(dead.isLoaded(), false);
  const bad = createLettersContent(loaders({ loadMonthly: async () => null }));
  const r = await bad.load();
  assert.equal(r.status, 'partial');
  assert.match(r.errors.monthly, /No llegaron las cartas mensuales/);
});

test('con `monthly` entregado no se vuelve a pedir', async () => {
  let fetched = 0;
  const content = createLettersContent({ loadMessages: async () => src.mod, loadMonthly: async () => { fetched++; return {}; }, monthly: src.monthly, today: () => '2026-12-02' });
  assert.equal((await content.load()).ok, true);
  assert.equal(fetched, 0);
  assert.equal(content.lettersOf('months').length, 8);
});

test('buildLetters avisa de lo raro (no recorta ni inventa): más de 365 diarios quedan fuera del capítulo', () => {
  const daily = [...src.mod.dailyMessages, 'Día 366: un mensaje de más'];
  const { letters, problems } = buildLetters({ messages: { dailyMessages: daily } });
  assert.equal(letters.filter((l) => l.collection === 'chapter-one').length, 365);
  assert.ok(problems.some((p) => /366|fuera del capítulo/.test(p)));
});

/* ── Catálogo ────────────────────────────────────────────────────────────────────────────────────────────────────── */
test('catálogo: siete colecciones (el segundo capítulo vacío si no hay textos) con cantidad REAL calculada de los datos, descripción y procedencia', async () => {
  const content = await ready();
  const cat = content.catalog();
  assert.deepEqual(cat.map((c) => c.id), ['chapter-one', 'chapter-two', 'months', 'love-notes', 'hugs', 'reasons', 'birthday']);
  assert.deepEqual(cat.map((c) => c.title), ['Nuestro primer capítulo', 'Nuestro segundo capítulo', 'Nuestros meses', 'Notitas de amor', 'Para cuando necesites un abrazo', '100 razones', 'Nuestros cumpleaños']);
  assert.deepEqual(cat.map((c) => c.count), [365, 0, 8, 50, 50, 100, 30]); // sin textos del segundo capítulo cargados: 0, nunca inventados
  assert.deepEqual(cat.map((c) => c.availableCount), [365, 0, 8, 50, 50, 100, 30]);
  assert.deepEqual(cat.map((c) => c.countLabel), ['365 mensajes', '0 mensajes', '8 cartas', '50 notitas', '50 mensajes', '100 razones', '30 mensajes']);
  for (const c of cat) { assert.ok(c.description.length > 10 && c.description.length < 130, c.id); assert.match(c.label, /^(content\/historico\/(diarios|colecciones|mensuales)\.js|content-drafts\/segundo-capitulo) › [\w.]+$/); }
  assert.equal(cat[0].firstDateKey, '2025-11-17');
  assert.equal(cat[0].lastDateKey, '2026-11-16');
  assert.equal(cat[2].firstDateKey, '2026-04-11');
  assert.equal(cat[0].description, 'Un mensaje para cada día, del 17 de noviembre de 2025 al 16 de noviembre de 2026.');
});

test('catálogo: las cantidades no están escritas en el código (cambian con los datos) y «disponibles» respeta el día', () => {
  const fake = [
    ...Array.from({ length: 3 }, (_, i) => ({ id: `c1-00${i + 1}`, collection: 'chapter-one', dateKey: `2025-11-${17 + i}`, order: i })),
    { id: 'note-001', collection: 'love-notes', order: 0 },
  ];
  const cat = buildCatalog(fake, { today: '2025-11-18' });
  assert.equal(cat.find((c) => c.id === 'chapter-one').count, 3);
  assert.equal(cat.find((c) => c.id === 'chapter-one').availableCount, 2);
  assert.equal(cat.find((c) => c.id === 'love-notes').count, 1);
  assert.equal(cat.find((c) => c.id === 'reasons').count, 0);
  const catalogSource = fs.readFileSync(path.join(ROOT, 'app', 'letters', 'catalog.js'), 'utf8');
  for (const hardcoded of ['365', ' 50 ', '100,', '= 30']) assert.ok(!new RegExp(`count:\\s*${hardcoded.trim().replace(',', '')}\\b`).test(catalogSource), hardcoded);
  assert.equal(describeCount('reasons', 1), '1 razón');
  assert.equal(describeCount('love-notes', 2), '2 notitas');
  assert.equal(collectionMeta('nope'), null);
});

test('resumen del primer capítulo: «365 días, 365 mensajes» y el periodo salen de los datos; sin cargar no se inventa la cantidad', async () => {
  const content = await ready();
  assert.deepEqual(content.summary(), { loaded: true, count: 365, startKey: '2025-11-17', endKey: '2026-11-16', period: '17 de noviembre de 2025 al 16 de noviembre de 2026', headline: '365 días, 365 mensajes' });
  const empty = chapterOneSummary([]);
  assert.equal(empty.loaded, false);
  assert.equal(empty.count, null);
});

test('los títulos y frases originales de details.js se conservan en el catálogo', () => {
  const details = fs.readFileSync(path.join(ROOT, 'app', 'features', 'details.js'), 'utf8');
  for (const c of COLLECTIONS) {
    if (c.legacyTitle) assert.ok(details.includes(c.legacyTitle), `${c.id}: título original`);
    if (c.legacyLead) assert.ok(details.includes(c.legacyLead), `${c.id}: frase original`);
  }
});

/* ── Búsqueda ────────────────────────────────────────────────────────────────────────────────────────────────────── */
test('búsqueda: sin acentos ni mayúsculas, todas las palabras, título y texto', async () => {
  const content = await ready();
  const niña = content.search('niña', { limit: 1000 });
  const nina = content.search('NINA', { limit: 1000 });
  assert.ok(niña.length > 50);
  assert.deepEqual(niña.map((l) => l.id), nina.map((l) => l.id));
  assert.ok(niña.every((l) => normalizeForSearch(`${l.title ?? ''} ${l.body}`).includes('nina')));
  assert.ok(content.search('cumpleanos').some((l) => l.collection === 'birthday')); // «cumpleaños»
  assert.ok(content.search('ÁBRIL').some((l) => l.id === 'monthly-2026-04')); // título original
  const two = content.search('fresita sonrisa', { limit: 1000 });
  assert.ok(two.length > 0 && two.every((l) => /fresita/i.test(l.body) && /sonrisa/i.test(l.body)));
  assert.deepEqual(content.search(''), []);
  assert.deepEqual(content.search('   '), []);
  assert.deepEqual(content.search('zzzzqqqq'), []);
  assert.deepEqual(content.search('niña', { collections: ['reasons'], limit: 1000 }).map((l) => l.collection).filter((c) => c !== 'reasons'), []);
  assert.equal(content.search('niña', { limit: 3 }).length, 3);
  assert.equal(normalizeForSearch('  ¿Niña…  ÁÉÍÓÚ Ü? '), '¿nina… aeiou u?');
});

test('búsqueda: no adelanta cartas que todavía no llegan', async () => {
  const content = await ready({ today: () => '2025-11-20' });
  const hits = content.search('niña', { limit: 1000 });
  assert.ok(hits.length > 0);
  assert.ok(hits.every((l) => !l.dateKey || l.dateKey <= '2025-11-20'));
  assert.equal(content.forDate('2026-04-11').length, 0);
  assert.equal(content.lettersOf('chapter-one').length, 4); // 17, 18, 19 y 20
  assert.equal(content.lettersOf('chapter-one', { includeLocked: true }).length, 365);
  assert.equal(content.catalog()[0].availableCount, 4);
});

test('foldWithMap/excerptOf: el trozo conserva el texto original (acentos y mayúsculas) y localiza la coincidencia', () => {
  const body = 'Mi Niña, eres lo más bonito que me ha pasado en esta vida tan larga y llena de cosas que contar.';
  const { folded, map } = foldWithMap(body);
  assert.equal(folded.length, map.length);
  const ex = excerptOf({ body }, 'nina', 10);
  assert.equal(ex.match, 'Niña');
  assert.equal(ex.before, 'Mi ');
  assert.equal(ex.truncatedStart, false);
  assert.equal(ex.truncatedEnd, true);
  assert.equal(`${ex.before}${ex.match}${ex.after}`, body.slice(0, 'Mi Niña'.length + 10));
  assert.equal(excerptOf({ body }, 'xyz').match, '');
});

test('paragraphsOf separa por línea en blanco sin tocar el contenido', async () => {
  const content = await ready();
  const april = content.byId('monthly-2026-04');
  // Igual que el lector antiguo: se separa por LÍNEA EN BLANCO; los saltos simples quedan dentro del párrafo (la interfaz usa white-space: pre-line).
  const paras = paragraphsOf(april.body);
  assert.equal(paras.length, 1);
  assert.equal(paras[0], april.body);
  assert.ok(april.body.split('\n').length >= 4);
  assert.deepEqual(paragraphsOf('a\n\n\nb\nc'), ['a', 'b\nc']);
});

/* ── Fechas, protagonista y navegación ───────────────────────────────────────────────────────────────────────────── */
test('forDate: el día 11 trae la carta del capítulo y la mensual; el 17-nov-2026 y días sin carta, ninguna', async () => {
  const content = await ready();
  assert.deepEqual(content.forDate('2026-04-11').map((l) => l.id), ['c1-146', 'monthly-2026-04']);
  assert.deepEqual(content.forDate('2025-11-17').map((l) => l.id), ['c1-001']);
  assert.deepEqual(content.forDate('2026-11-16').map((l) => l.id), ['c1-365']);
  assert.deepEqual(content.forDate('2026-11-17'), []);
  assert.deepEqual(content.forDate('2025-11-16'), []);
  assert.deepEqual(content.forDate('2030-01-01'), []);
  assert.deepEqual(content.monthlyDateKeys(), ['2026-04-11', '2026-05-11', '2026-06-11', '2026-07-11', '2026-08-11', '2026-09-11', '2026-10-11', '2026-11-11']);
});

test('pickFeatured: determinista por día, SIEMPRE una carta real y disponible, y reparte entre notitas y primer capítulo', async () => {
  const content = await ready();
  assert.equal(createLettersContent(loaders()).pickFeatured(new Date()), null); // sin cargar: no se inventa nada
  const seen = new Set();
  const collections = new Set();
  for (let n = -20; n < 1100; n++) {
    const key = new Date(Date.UTC(2025, 10, 17 + n)).toISOString().slice(0, 10);
    const letter = content.pickFeatured(key, 0);
    assert.ok(letter, key);
    assert.strictEqual(content.byId(letter.id), letter, `${key}: no es una carta real`);
    assert.ok(!letter.dateKey || letter.dateKey <= key, `${key}: adelantó la carta de ${letter.dateKey}`);
    assert.strictEqual(content.pickFeatured(key, 0), letter, `${key}: no es determinista`);
    seen.add(letter.id); collections.add(letter.collection);
  }
  assert.deepEqual([...collections].sort(), ['chapter-one', 'love-notes']);
  assert.ok(seen.size > 100, `poca variedad (${seen.size})`);
  assert.notEqual(content.pickFeatured('2026-03-01', 1).id + content.pickFeatured('2026-03-01', 2).id + content.pickFeatured('2026-03-01', 3).id, content.pickFeatured('2026-03-01', 0).id.repeat(3));
  assert.equal(content.pickFeatured(new Date('2026-03-01T12:00:00-05:00'), 0).id, content.pickFeatured('2026-03-01', 0).id);
  assert.equal(content.pickFeatured('2026-03-01', 0, { collections: ['reasons'] }).collection, 'reasons');
  assert.ok(content.pickFeatured('2026-03-01', 0, { collections: ['nope'] })); // sin colección válida: cualquier carta disponible
});

test('anterior/siguiente por colección (con y sin bloqueo por fecha)', async () => {
  const content = await ready();
  assert.deepEqual([content.adjacentInCollection('c1-001').previous, content.adjacentInCollection('c1-001').next.id], [null, 'c1-002']);
  assert.deepEqual([content.adjacentInCollection('c1-365').previous.id, content.adjacentInCollection('c1-365').next], ['c1-364', null]);
  assert.equal(content.adjacentInCollection('note-050').next, null);
  assert.equal(content.adjacentInCollection('reason-001').next.id, 'reason-002');
  assert.equal(content.adjacentInCollection('c1-100').total, 365);
  assert.deepEqual(content.adjacentInCollection('nope'), { previous: null, next: null, index: -1, total: 0 });
  const early = await ready({ today: () => '2025-11-19' });
  assert.equal(early.adjacentInCollection('c1-003').next, null); // el 20-nov aún no llega
  assert.equal(early.adjacentInCollection('c1-003').total, 3);
});

test('anterior/siguiente por fecha: cronológico, la carta mensual va tras la del día', async () => {
  const content = await ready();
  assert.deepEqual([content.adjacentByDate('c1-146').previous.id, content.adjacentByDate('c1-146').next.id], ['c1-145', 'monthly-2026-04']);
  assert.deepEqual([content.adjacentByDate('monthly-2026-04').previous.id, content.adjacentByDate('monthly-2026-04').next.id], ['c1-146', 'c1-147']);
  assert.equal(content.adjacentByDate('c1-001').previous, null);
  assert.equal(content.adjacentByDate('c1-365').next, null);
  assert.deepEqual(content.adjacentByDate('note-001'), { previous: null, next: null }); // sin fecha
});

test('cartas nuevas: se suman por fecha y búsqueda, nunca pisan una carta histórica', async () => {
  const content = await ready();
  content.setCustomLetters([
    { id: 'aaaaaaaa-0000-4000-8000-000000000001', title: 'Para ti', text: 'Una carta recién escrita xilófono', body: 'Una carta recién escrita xilófono', dateKey: '2026-11-17' },
    { id: 'c1-001', title: 'intruso', text: 'x', body: 'x', dateKey: '2025-11-17' },
    { id: 'note-001', title: 'intruso', text: 'x', body: 'x' },
  ]);
  assert.equal(content.letters().length, 603 + 1);
  assert.deepEqual(content.forDate('2026-11-17').map((l) => l.collection), ['new-letters']);
  assert.equal(content.byId('c1-001').title, 'Día 1');
  assert.equal(content.search('XILOFONO').length, 1);
  assert.deepEqual(content.customDateKeys(), ['2026-11-17']);
  assert.equal(content.adjacentByDate('c1-365').next.id, 'aaaaaaaa-0000-4000-8000-000000000001');
  content.setCustomLetters([]);
  assert.equal(content.letters().length, 603);
});

test('content.js no usa eval, Function, innerHTML ni almacenamiento', () => {
  const code = fs.readFileSync(path.join(ROOT, 'app', 'letters', 'content.js'), 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  for (const bad of ['eval(', 'new Function', 'innerHTML', 'localStorage', 'document.']) assert.ok(!code.includes(bad), bad);
});
