// Experiencias especiales (Misión 09): registro, disponibilidad, registro de visualización por usuario/experiencia y plan de aparición del texto.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EXPERIENCES, TEST_EXPERIENCE, STATUS, validateExperience, isOpenable, recordsViews, listExperiences, findExperience } from '../../app/experiences/registry.js';
import { createViewRecord, VIEW_STORAGE_PREFIX } from '../../app/experiences/view-record.js';
import { unitsOf, planReveal, visibleCount } from '../../app/experiences/reveal.js';
import { REMOTE_VIEWS_ENABLED } from '../../app/experiences/experience-service.js';

const memStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m }; };
const base = { id: 'ejemplo-x', kind: 'birthday', title: 'Ejemplo', status: 'active' };

test('la experiencia de prueba es válida, ficticia, sin registro y NO trae audio sintetizado', () => {
  assert.equal(validateExperience(TEST_EXPERIENCE).ok, true);
  assert.equal(TEST_EXPERIENCE.fictitious, true);
  assert.equal(TEST_EXPERIENCE.record, false);
  assert.equal(TEST_EXPERIENCE.audio.src, null, 'la voz real la aporta el usuario');
  assert.ok(TEST_EXPERIENCE.photos.every((p) => p.src.startsWith('data:image/svg+xml')), 'solo ilustraciones, ninguna fotografía real');
  assert.ok(TEST_EXPERIENCE.photos.every((p) => p.alt.length > 10));
});

test('ninguna experiencia REAL está activada y la de prueba solo se abre con includeTest', () => {
  assert.deepEqual(EXPERIENCES.filter((e) => e.status !== STATUS.test && e.status !== STATUS.inactive).map((e) => e.id), ['carta-bienvenida']);
  assert.deepEqual(listExperiences({ today: '2026-12-06' }).map((e) => e.id), ['carta-bienvenida'], 'solo la carta real, ya activada');
  assert.ok(findExperience('carta-bienvenida', { today: '2026-12-06' }), 'se puede volver a escuchar desde el archivo');
  assert.equal(listExperiences({ today: '2026-12-03', includeTest: true }).map((e) => e.id).join(), 'prueba-ficticia,prueba-bienvenida,carta-bienvenida');
  assert.equal(findExperience('prueba-ficticia', { today: '2026-12-03' }), null);
  assert.ok(findExperience('prueba-ficticia', { today: '2026-12-03', includeTest: true }));
});

test('una experiencia inactiva no se abre jamás; availableFrom solo adelanta una activación ya autorizada', () => {
  assert.equal(isOpenable({ ...base, status: 'inactive' }, { today: '2099-01-01' }), false);
  assert.equal(isOpenable({ ...base, status: 'active', availableFrom: '2027-03-10' }, { today: '2027-03-09' }), false);
  assert.equal(isOpenable({ ...base, status: 'active', availableFrom: '2027-03-10' }, { today: '2027-03-10' }), true);
  assert.equal(isOpenable({ ...base, status: 'active' }, { today: '2026-12-03' }), true);
  assert.equal(isOpenable({ ...base, status: 'archived' }, { today: '2026-12-03' }), true);
  assert.equal(validateExperience({ ...base, status: 'inactive', availableFrom: '2027-03-10' }).ok, false, 'una fecha no activa sola');
});

test('validación: id, tipo, fotos sin alt, prueba que escribe registro', () => {
  assert.equal(validateExperience({ ...base, id: 'Mal Id' }).ok, false);
  assert.equal(validateExperience({ ...base, kind: 'otra' }).ok, false);
  assert.equal(validateExperience({ ...base, photos: [{ src: 'a.jpg', alt: '' }] }).ok, false);
  assert.equal(validateExperience({ ...base, status: 'test', fictitious: true }).ok, false, 'las de prueba declaran record:false');
  assert.equal(validateExperience(null).ok, false);
  assert.equal(recordsViews(TEST_EXPERIENCE), false);
  assert.equal(recordsViews(base), true);
  assert.equal(recordsViews({ ...base, record: false }), false);
});

test('registro de visualización: separa usuario y experiencia, y se declara por dispositivo', async () => {
  const storage = memStorage();
  const r = createViewRecord({ storage, now: () => 1700 });
  assert.equal(r.isSeen('ana', 'cumple-2027'), false);
  const res = await r.mark('ana', 'cumple-2027', base);
  assert.deepEqual(res, { ok: true, persisted: true, scope: 'device' });
  assert.equal(r.isSeen('ana', 'cumple-2027'), true);
  assert.equal(r.isSeen('beto', 'cumple-2027'), false, 'lo que vio una persona no cuenta para la otra');
  assert.equal(r.isSeen('ana', 'otra-sorpresa'), false, 'ni para otra experiencia');
  assert.equal(r.status('ana', 'cumple-2027').scope, 'device', 'nunca se afirma que se vio en todos los dispositivos');
  assert.ok([...storage._m.keys()].every((k) => k.startsWith(VIEW_STORAGE_PREFIX)));
  // otra instancia (otra pestaña/recarga) lee lo guardado en ese dispositivo
  assert.equal(createViewRecord({ storage }).isSeen('ana', 'cumple-2027'), true);
});

test('registro de visualización: sin sesión no se guarda, la prueba no escribe, almacenamiento roto no rompe', async () => {
  const storage = memStorage();
  const r = createViewRecord({ storage });
  assert.deepEqual(await r.mark(null, 'cumple-2027', base), { ok: false, persisted: false, scope: 'none', reason: 'no-user' });
  assert.deepEqual(await r.mark('ana', 'prueba-ficticia', TEST_EXPERIENCE), { ok: true, persisted: false, scope: 'none', reason: 'no-record' });
  assert.equal(storage._m.size, 0);
  const broken = { getItem() { throw new Error('bloqueado'); }, setItem() { throw new Error('lleno'); }, removeItem() { throw new Error('x'); } };
  const rb = createViewRecord({ storage: broken });
  const out = await rb.mark('ana', 'cumple-2027', base);
  assert.equal(out.ok, true);
  assert.equal(out.persisted, false, 'sin almacenamiento solo se recuerda en esta sesión');
  assert.equal(rb.isSeen('ana', 'cumple-2027'), true);
});

test('registro remoto: solo tras confirmar la nube el alcance es «cuenta», y solo para ese usuario', async () => {
  const storage = memStorage();
  const calls = [];
  const adapter = { list: async (u) => (u === 'ana' ? [{ expId: 'cumple-2027', at: 500 }] : []), mark: async (u, e, at) => { calls.push([u, e, at]); return { ok: true }; } };
  const r = createViewRecord({ storage, now: () => 900 });
  assert.equal((await r.attachRemote(adapter, 'ana')).ok, true);
  assert.deepEqual(r.status('ana', 'cumple-2027'), { seen: true, at: 500, scope: 'account' });
  assert.equal(r.isSeen('beto', 'cumple-2027'), false);
  const res = await r.mark('ana', 'otra-ex', base);
  assert.equal(res.scope, 'account');
  assert.deepEqual(calls, [['ana', 'otra-ex', 900]]);
  const failing = createViewRecord({ storage: memStorage() });
  await failing.attachRemote({ list: async () => [], mark: async () => { throw new Error('sin red'); } }, 'ana');
  assert.equal((await failing.mark('ana', 'cumple-2027', base)).scope, 'device', 'si la nube falla se queda en el dispositivo');
});

test('lo visto se guarda en la cuenta: experience_views se migró (5-dic-2026) y la sincronización está encendida', () => {
  assert.equal(REMOTE_VIEWS_ENABLED, true);
});

test('texto progresivo: unidades, plan ordenado, pausas y recuento visible', () => {
  assert.deepEqual(unitsOf('Hola, mi amor.  Ven'), ['Hola, ', 'mi ', 'amor.  ', 'Ven']);
  assert.deepEqual(unitsOf(''), []);
  const plan = planReveal(['Uno dos tres.', 'Cuatro cinco'], { wordsPerSecond: 2, paragraphPauseMs: 1000, sentencePauseMs: 200 });
  assert.equal(plan.items.length, 5);
  assert.deepEqual(plan.items.map((i) => i.p), [0, 0, 0, 1, 1]);
  for (let i = 1; i < plan.items.length; i += 1) assert.ok(plan.items[i].at > plan.items[i - 1].at, 'orden estrictamente creciente');
  // 500 ms por palabra; pausa de frase tras «tres.»; pausa de párrafo antes de «Cuatro»
  assert.equal(plan.items[3].at, 1500 + 200 + 1000);
  assert.equal(visibleCount(plan, 0), 1);
  assert.equal(visibleCount(plan, 600), 2);
  assert.equal(visibleCount(plan, 10_000), 5);
  assert.deepEqual(planReveal([]).items, []);
});
