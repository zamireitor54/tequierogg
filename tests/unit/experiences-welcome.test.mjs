// Sorpresa de bienvenida: estados, contenido completo, validación de la lectura narrada, registro con avance por usuario y vista previa honesta.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WELCOME_DEMO, WELCOME_LETTER, EXPERIENCES, STATUS, validateExperience, isOpenable, findExperience, listExperiences } from '../../app/experiences/registry.js';
import { loadDefinition } from '../../app/experiences/play.js';
import { welcomePlan } from '../../app/experiences/welcome.js';
import { bannerView } from '../../app/experiences/home-banner.js';
import { PREVIEW_EXPERIENCE, isLocalPreview } from '../../app/experiences/private-preview.js';
import { WELCOME_ID } from '../../app/config.js';
import { STATES, STATE_LABELS, actionFor, contentReadiness, experienceState, isPlayableState } from '../../app/experiences/state.js';
import { createViewRecord } from '../../app/experiences/view-record.js';

const memStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m }; };
const real = (patch = {}) => ({
  id: 'bienvenida-2027', kind: 'welcome', title: 'Bienvenida', status: STATUS.inactive,
  photos: [{ id: 'f1', src: 'img/x.webp', alt: 'Una foto' }],
  audio: { src: 'audio/bienvenida.m4a', label: 'Mi voz', durationMs: 20000 },
  narration: { version: 1, segments: [{ id: 's1', startMs: 0, endMs: 5000, text: 'Hola.' }, { id: 's2', startMs: 5500, endMs: 12000, text: 'Bienvenida.', photo: 'f1' }] },
  ...patch,
});

test('la vista previa de bienvenida es ficticia, sin voz, no registra y solo se abre con ?prueba=1', () => {
  assert.equal(WELCOME_DEMO.fictitious, true);
  assert.equal(WELCOME_DEMO.status, STATUS.test);
  assert.equal(WELCOME_DEMO.record, false);
  assert.equal(WELCOME_DEMO.audio.src, null, 'nunca hay voz sintetizada');
  assert.ok(validateExperience(WELCOME_DEMO).ok);
  assert.equal(isOpenable(WELCOME_DEMO), false);
  assert.equal(isOpenable(WELCOME_DEMO, { includeTest: true }), true);
  assert.equal(findExperience('prueba-bienvenida'), null);
  assert.ok(findExperience('prueba-bienvenida', { includeTest: true }));
  assert.ok(!listExperiences().some((e) => e.id === 'prueba-bienvenida'), 'no sale en la lista normal');
  assert.deepEqual(EXPERIENCES.filter((e) => e.status !== STATUS.test && e.status !== STATUS.inactive).map((e) => e.id), ['carta-bienvenida'], 'solo la carta real está activada');
});

test('la carta real está ACTIVA (5-dic-2026) sin ningún contenido en el repositorio: el guion privado dice para quién es', async () => {
  assert.equal(WELCOME_LETTER.status, STATUS.active);
  assert.ok(validateExperience(WELCOME_LETTER).ok);
  assert.deepEqual(Object.keys(WELCOME_LETTER).sort(), ['id', 'kind', 'privateContent', 'status', 'summary', 'title'], 'ni texto, ni voz, ni fotos');
  assert.equal(isOpenable(WELCOME_LETTER, { today: '2026-12-06' }), true);
  assert.equal(experienceState(WELCOME_LETTER), STATES.activated, 'activada, su contenido se comprueba al abrirla');
  assert.equal(experienceState({ ...WELCOME_LETTER, status: STATUS.inactive }), STATES.draft);
  assert.equal(WELCOME_ID, 'carta-bienvenida');
  await assert.rejects(loadDefinition(PREVIEW_EXPERIENCE, { loc: { hostname: 'zamge.example', search: '?previa=carta' } }), /solo existe en este equipo/);
});

test('bienvenida: se abre sola solo la primera vez; después la espera el aviso de Inicio', () => {
  assert.equal(welcomePlan({ seen: false, done: false, offered: false }), 'open');
  assert.equal(welcomePlan({ seen: false, done: false, offered: true }), 'banner', 'la cerró sin abrir el sobre: no se le vuelve a imponer');
  assert.equal(welcomePlan({ seen: true, done: false, offered: false }), 'banner');
  assert.equal(welcomePlan({ seen: true, done: true, offered: false }), 'banner');
  assert.equal(welcomePlan({ seen: false, done: false, offered: false, role: 'author' }), 'banner', 'a quien la grabó nunca se le abre sola');
  const rec = createViewRecord({ storage: memStorage() });
  assert.equal(rec.wasOffered('u1', 'carta-previa'), false);
  assert.equal(rec.offer('u1', 'carta-previa'), true);
  assert.equal(rec.wasOffered('u1', 'carta-previa'), true);
  assert.equal(rec.wasOffered('u2', 'carta-previa'), false);
  assert.equal(rec.isSeen('u1', 'carta-previa'), false, 'ofrecerla no la cuenta como vista');
  rec.forget('u1', 'carta-previa');
  assert.equal(rec.wasOffered('u1', 'carta-previa'), false, '«desde cero» vuelve a ser la primera vez');
});

test('aviso de Inicio: cada estado dice lo que de verdad está guardado', () => {
  assert.deepEqual(bannerView(), { title: 'Una carta para ti ♡', canRead: false, state: 'new', cta: 'Abrir mi carta', line: 'Tiene mi voz. Ábrela cuando quieras.', ratio: 0 });
  const mid = bannerView({ seen: true, positionMs: 103400, durationMs: 1365600 });
  assert.deepEqual([mid.state, mid.cta, mid.line], ['progress', 'Continuar escuchando', '01:43 de 22:45']);
  assert.equal(mid.canRead, false, 'a quien la recibe, leerla se ofrece después de escucharla');
  assert.ok(mid.ratio > 0.07 && mid.ratio < 0.08);
  assert.deepEqual([bannerView({ seen: true }).line, bannerView({ seen: true }).ratio], ['La dejaste justo al comenzar.', 0], 'sin tiempos guardados no se inventa avance');
  const done = bannerView({ seen: true, done: true, positionMs: 0, durationMs: 1365600 });
  assert.deepEqual([done.state, done.cta, done.line, done.ratio], ['done', 'Volver a escuchar', 'Ya la escuchaste completa.', 0]);
  assert.equal(bannerView({ seen: true, done: true, positionMs: 60000, durationMs: 1365600 }).line, 'Escuchándola otra vez: 01:00 de 22:45');
  assert.equal(done.canRead, true);
});

test('aviso de Inicio para quien la grabó: «Nuestra carta especial», su propio avance y leerla cuando quiera', () => {
  const fresh = bannerView({ role: 'author' });
  assert.deepEqual([fresh.title, fresh.state, fresh.cta, fresh.canRead], ['Nuestra carta especial', 'new', 'Escuchar nuestra carta', true]);
  const mid = bannerView({ role: 'author', seen: true, positionMs: 60000, durationMs: 1365600 });
  assert.deepEqual([mid.state, mid.cta, mid.line], ['progress', 'Continuar escuchando', '01:00 de 22:45']);
  // Los registros son por cuenta: lo que escucha quien la grabó no toca lo de quien la recibe.
  const rec = createViewRecord({ storage: memStorage() });
  rec.saveProgress('autor', 'carta-bienvenida', { positionMs: 500000, durationMs: 1365600 });
  rec.complete('autor', 'carta-bienvenida');
  assert.deepEqual([rec.isSeen('ella', 'carta-bienvenida'), rec.progress('ella', 'carta-bienvenida').positionMs, rec.progress('ella', 'carta-bienvenida').done, rec.wasOffered('ella', 'carta-bienvenida')], [false, 0, false, false]);
});

test('vista previa: la pestaña la recuerda aunque la dirección pierda el parámetro, y con otro valor la olvida', () => {
  const store = memStorage();
  const at = (search) => ({ hostname: 'localhost', search });
  assert.equal(isLocalPreview(at(''), store), false);
  assert.equal(isLocalPreview(at('?previa=carta'), store), true);
  assert.equal(isLocalPreview(at(''), store), true);
  assert.equal(isLocalPreview({ hostname: 'zamge.example', search: '' }, store), false, 'fuera de este equipo no hay vista previa');
  assert.equal(isLocalPreview(at('?previa=no'), store), false);
  assert.equal(isLocalPreview(at(''), store), false);
});

test('la narración de la vista previa es coherente con sus fotos y su duración', () => {
  const ids = new Set(WELCOME_DEMO.photos.map((p) => p.id));
  for (const s of WELCOME_DEMO.narration.segments) if (s.photo) assert.ok(ids.has(s.photo), s.id);
  assert.ok(WELCOME_DEMO.audio.durationMs >= WELCOME_DEMO.narration.segments.at(-1).endMs);
  assert.ok(WELCOME_DEMO.narration.segments.every((s) => /\S/.test(s.text)));
});

test('validateExperience: rechaza narración inválida, fotos repetidas y duración rara', () => {
  assert.ok(validateExperience(real()).ok);
  assert.ok(!validateExperience(real({ narration: { version: 1, segments: [{ id: 's1', startMs: 0, endMs: 5000, text: 'a', photo: 'nope' }] } })).ok, 'foto inexistente');
  assert.ok(!validateExperience(real({ photos: [{ id: 'f1', src: 'a', alt: 'x' }, { id: 'f1', src: 'b', alt: 'y' }] })).ok, 'id repetido');
  assert.ok(!validateExperience(real({ audio: { src: 'a.m4a', durationMs: -5 } })).ok);
  assert.ok(!validateExperience(real({ audio: { src: 'a.m4a', durationMs: 4000 } })).ok, 'un tramo termina después del audio');
  assert.ok(validateExperience(real({ kind: 'welcome' })).ok);
});

test('contentReadiness: una sorpresa con voz necesita voz real, tiempos válidos y fotos; nunca se completa sola', () => {
  assert.deepEqual(contentReadiness(real()), { complete: true, missing: [] });
  assert.ok(contentReadiness(real({ audio: { label: 'x', src: null } })).missing.includes('voz real (audio.src)'));
  assert.ok(contentReadiness(real({ photos: [] })).missing.includes('fotos'));
  assert.ok(contentReadiness(WELCOME_DEMO).missing.includes('voz real (audio.src)'), 'la vista previa no tiene voz: no está «completa»');
  assert.ok(!contentReadiness(null).complete);
  assert.ok(contentReadiness({ id: 'solo-carta', kind: 'custom', title: 'x', status: 'inactive', letter: { paragraphs: ['Hola'] } }).complete);
});

test('experienceState: los seis estados y sus etiquetas', () => {
  assert.equal(experienceState(WELCOME_DEMO), STATES.draft);
  assert.equal(experienceState(real({ audio: { label: 'x', src: null } })), STATES.draft, 'inactiva e incompleta = Borrador');
  assert.equal(experienceState(real()), STATES.prepared, 'inactiva y completa = Preparada (no se puede abrir)');
  const active = real({ status: STATUS.active });
  assert.equal(experienceState(active, { today: '2027-01-01' }), STATES.activated);
  assert.equal(experienceState(real({ status: STATUS.active, availableFrom: '2027-06-01' }), { today: '2027-05-31' }), STATES.prepared, 'aún no llega su fecha');
  assert.equal(experienceState(real({ status: STATUS.active, availableFrom: '2027-06-01' }), { today: '2027-06-01' }), STATES.activated);
  assert.equal(experienceState(active, { progress: { positionMs: 9000, done: false } }), STATES.inProgress);
  assert.equal(experienceState(active, { progress: { positionMs: 0, done: true } }), STATES.completed);
  assert.equal(experienceState(real({ status: STATUS.archived })), STATES.archive);
  assert.equal(experienceState(real({ status: STATUS.active, audio: { label: 'x', src: null } })), STATES.draft, '«Activada» sin contenido completo no se muestra como activa');
  assert.equal(experienceState(null), null);
  assert.deepEqual(Object.values(STATE_LABELS), ['Borrador', 'Preparada', 'Activada', 'En curso', 'Completada', 'Disponible en el archivo']);
});

test('solo se abren Activada, En curso, Completada y Disponible en el archivo', () => {
  assert.equal(isPlayableState(STATES.draft), false);
  assert.equal(isPlayableState(STATES.prepared), false);
  for (const s of [STATES.activated, STATES.inProgress, STATES.completed, STATES.archive]) assert.equal(isPlayableState(s), true, s);
  assert.deepEqual(actionFor(STATES.inProgress, { positionMs: 5000 }), { primary: 'Continuar', secondary: 'Empezar de nuevo' });
  assert.deepEqual(actionFor(STATES.completed), { primary: 'Volver a verla', secondary: null });
  assert.deepEqual(actionFor(STATES.prepared), { primary: null, secondary: null });
});

test('registro de avance: por usuario y experiencia, compatible con el formato anterior y sin escribir en la vista previa', async () => {
  const storage = memStorage();
  let t = 1000;
  const rec = createViewRecord({ storage, now: () => t });
  assert.deepEqual(rec.progress('u1', 'bienvenida-2027'), { positionMs: 0, durationMs: 0, done: false, doneAt: null, heardMs: 0, coverage: '' });
  assert.equal(rec.saveProgress('u1', 'bienvenida-2027', { positionMs: 7000, durationMs: 20000 }), true);
  assert.equal(rec.progress('u1', 'bienvenida-2027').positionMs, 7000);
  assert.equal(rec.progress('u2', 'bienvenida-2027').positionMs, 0, 'otra persona no hereda el avance');
  assert.equal(rec.progress('u1', 'otra-sorpresa').positionMs, 0, 'otra experiencia tampoco');
  t = 5000; await rec.mark('u1', 'bienvenida-2027');
  assert.equal(rec.status('u1', 'bienvenida-2027').at, 1000, 'la primera hora de visualización se conserva');
  assert.equal(rec.progress('u1', 'bienvenida-2027').positionMs, 7000, 'marcar como vista no borra el avance');
  assert.equal(rec.complete('u1', 'bienvenida-2027'), true);
  const done = rec.progress('u1', 'bienvenida-2027');
  assert.equal(done.done, true); assert.equal(done.positionMs, 0); assert.equal(done.durationMs, 20000); assert.ok(done.doneAt);
  assert.equal(rec.saveProgress('u1', 'bienvenida-2027', { positionMs: 3000 }), true);
  assert.equal(rec.progress('u1', 'bienvenida-2027').done, true, 'seguir guardando avance no «des-completa»');
  // la semilla del montaje de fotos viaja con el avance y sobrevive a marcar y completar
  rec.saveProgress('u1', 'bienvenida-2027', { positionMs: 5000, seed: 4321 });
  await rec.mark('u1', 'bienvenida-2027');
  rec.saveProgress('u1', 'bienvenida-2027', { positionMs: 6000 });
  rec.complete('u1', 'bienvenida-2027');
  assert.equal(rec.progress('u1', 'bienvenida-2027').seed, 4321);
  // sin usuario o experiencia de prueba: nada se escribe
  assert.equal(rec.saveProgress(null, 'bienvenida-2027', { positionMs: 1000 }), false);
  assert.equal(rec.saveProgress('u1', 'prueba-bienvenida', { positionMs: 1000 }, WELCOME_DEMO), false);
  assert.equal(rec.complete('u1', 'prueba-bienvenida', WELCOME_DEMO), false);
  assert.equal([...storage._m.keys()].some((k) => k.includes('prueba-bienvenida')), false);
  // forget borra avance y vista
  rec.forget('u1', 'bienvenida-2027');
  assert.deepEqual(rec.progress('u1', 'bienvenida-2027'), { positionMs: 0, durationMs: 0, done: false, doneAt: null, heardMs: 0, coverage: '' });
});

test('registro: un registro anterior (v1) se sigue leyendo y se promociona a v2 sin perder su fecha', () => {
  const storage = memStorage();
  storage.setItem('zamge.experiences.seen.v1:u1:vieja-sorpresa', JSON.stringify({ v: 1, at: 1234 }));
  const rec = createViewRecord({ storage, now: () => 9999 });
  assert.equal(rec.status('u1', 'vieja-sorpresa').at, 1234);
  assert.deepEqual(rec.progress('u1', 'vieja-sorpresa'), { positionMs: 0, durationMs: 0, done: false, doneAt: null, heardMs: 0, coverage: '' });
  rec.saveProgress('u1', 'vieja-sorpresa', { positionMs: 4000, durationMs: 9000 });
  assert.equal(rec.status('u1', 'vieja-sorpresa').at, 1234);
  assert.equal(JSON.parse(storage.getItem('zamge.experiences.seen.v1:u1:vieja-sorpresa')).v, 2);
});

test('lo escuchado de verdad: tramos reales, sin contar dos veces lo repetido ni lo saltado; el avance compartido solo dice «completa» con el 85 %', async () => {
  const { createCoverage } = await import('../../app/experiences/coverage.js');
  const { createSharedProgress, HEARD_TO_COMPLETE } = await import('../../app/experiences/play.js');
  const c = createCoverage();
  for (let t = 0; t < 60000; t += 250) c.add(t, t + 250);          // un minuto escuchado
  for (let t = 0; t < 60000; t += 250) c.add(t, t + 250);          // el mismo minuto otra vez
  assert.equal(c.heardMs(), 60000, 'repetir no suma');
  const again = createCoverage(c.encode());
  assert.equal(again.heardMs(), 60000, 'se conserva entre visitas');
  const sent = [];
  const sp = createSharedProgress('carta-bienvenida', (kind, ref, detail) => { sent.push(detail.state); });
  sp.opened(); sp.opened();
  sp.progress({ positionMs: 1000, durationMs: 100000, heardMs: 1000 });
  sp.complete({ durationMs: 100000, heardMs: 20000 });                // llegó al final saltando
  assert.deepEqual(sent, ['open', 'start', 'progress'], 'abrir una vez; llegar al final con 20 % escuchado no es «completa»');
  const sent2 = [];
  const sp2 = createSharedProgress('carta-bienvenida', (k, r, d) => { sent2.push(d.state); });
  sp2.progress({ positionMs: 1000, durationMs: 100000, heardMs: 1000 });
  sp2.complete({ durationMs: 100000, heardMs: HEARD_TO_COMPLETE * 100000 });
  assert.deepEqual(sent2, ['start', 'complete']);
});
