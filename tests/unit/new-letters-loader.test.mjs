// Carga compartida de cartas nuevas (app/letters/new-letters-loader.js): sin sesión no hay NINGUNA petición ni importación pesada, el memo
// «legacy» evita repetir el 404, una sola sonda, y solo el esquema definitivo se memoiza. Todo con dependencias inyectadas (sin red ni DOM).
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadNewLettersOnce, peekNewLetters, resetNewLettersLoader, SCHEMA_MEMO } from '../../app/letters/new-letters-loader.js';

const memoryStorage = (initial = null) => {
  const box = { value: initial };
  return { box, get: () => box.value, set: (v) => { box.value = v; } };
};
/** Módulos falsos que cuentan cuántas veces se pidieron y qué se llamó. */
function fakes({ caps = { available: true, schema: 'v2', definitive: true }, list = { ok: true, userId: 'u1' } } = {}) {
  const calls = { modules: 0, capabilities: 0, load: 0 };
  return {
    calls,
    modules: async () => {
      calls.modules += 1;
      return {
        letterService: { capabilities: async () => { calls.capabilities += 1; return typeof caps === 'function' ? caps() : caps; } },
        loadNewLetters: async () => { calls.load += 1; return list; },
        photoService: { fetchProfileById: async () => null, getSession: async () => ({ userId: 'u1' }) },
      };
    },
  };
}
const content = { setCustomLetters() {}, lettersOf: () => [] };

test.beforeEach(() => resetNewLettersLoader());

test('sin sesión guardada: ninguna petición, ningún módulo pesado y respuesta honesta (anon)', async () => {
  const f = fakes(); const storage = memoryStorage();
  const res = await loadNewLettersOnce({ content, deps: { hasSession: () => false, storage, modules: f.modules } });
  assert.deepEqual({ available: res.available, schema: res.schema, loaded: res.loaded, anon: res.anon }, { available: false, schema: 'unknown', loaded: false, anon: true });
  assert.equal(f.calls.modules, 0, 'no se importó letter-service, new-letters-data ni photo-service');
  assert.equal(f.calls.capabilities, 0);
  assert.equal(storage.box.value, null);
  // Repetir sin sesión sigue sin pedir nada
  await loadNewLettersOnce({ content, deps: { hasSession: () => false, storage, modules: f.modules } });
  assert.equal(f.calls.modules, 0);
});

test('sin sesión no se memoiza: si la persona inicia sesión después, la siguiente llamada sí sondea', async () => {
  const f = fakes(); const storage = memoryStorage(); let session = false;
  const deps = { hasSession: () => session, storage, modules: f.modules };
  await loadNewLettersOnce({ content, deps });
  assert.equal(f.calls.capabilities, 0);
  session = true;
  const res = await loadNewLettersOnce({ content, deps });
  assert.equal(res.available, true);
  assert.equal(res.loaded, true);
  assert.equal(res.userId, 'u1');
  assert.equal(f.calls.capabilities, 1);
  assert.equal(f.calls.load, 1);
});

test('memo «legacy» en la pestaña: no se importa nada ni se repite la lectura que ya dio 404', async () => {
  const f = fakes(); const storage = memoryStorage('legacy');
  const res = await loadNewLettersOnce({ content, deps: { hasSession: () => true, storage, modules: f.modules } });
  assert.deepEqual({ available: res.available, schema: res.schema, definitive: res.definitive }, { available: false, schema: 'legacy', definitive: true });
  assert.equal(f.calls.modules, 0);
  assert.equal(f.calls.capabilities, 0);
  assert.equal(peekNewLetters().schema, 'legacy');
  // Un `refresh` explícito («Volver a intentar») sí vuelve a preguntar
  const again = await loadNewLettersOnce({ content, refresh: true, deps: { hasSession: () => true, storage, modules: f.modules } });
  assert.equal(f.calls.capabilities, 1);
  assert.equal(again.available, true);
  assert.equal(storage.box.value, null, 'con esquema el memo legacy se borra');
});

test('esquema ausente (definitivo): una sola sonda, deja el memo legacy y no se repite', async () => {
  const f = fakes({ caps: { available: false, schema: 'legacy', definitive: true } }); const storage = memoryStorage();
  const deps = { hasSession: () => true, storage, modules: f.modules };
  const a = await loadNewLettersOnce({ content, deps });
  const b = await loadNewLettersOnce({ content, deps });
  assert.equal(a, b, 'misma respuesta memoizada');
  assert.equal(f.calls.capabilities, 1, 'una sola sonda');
  assert.equal(f.calls.load, 0, 'sin esquema no se pide la lista');
  assert.equal(storage.box.value, 'legacy');
  assert.equal(SCHEMA_MEMO, 'zg-letters-schema');
});

test('con esquema v2: sonda una vez, carga la lista una vez y la memoiza; refresh vuelve a pedir', async () => {
  const f = fakes(); const storage = memoryStorage();
  const deps = { hasSession: () => true, storage, modules: f.modules };
  const [a, b] = await Promise.all([loadNewLettersOnce({ content, deps }), loadNewLettersOnce({ content, deps })]);
  assert.equal(a, b);
  assert.equal(a.available, true);
  assert.equal(a.loaded, true);
  assert.equal(f.calls.capabilities, 1);
  assert.equal(f.calls.load, 1);
  await loadNewLettersOnce({ content, deps });
  assert.equal(f.calls.capabilities, 1, 'memoizado');
  await loadNewLettersOnce({ content, refresh: true, deps });
  assert.equal(f.calls.capabilities, 2);
  assert.equal(f.calls.load, 2);
});

test('un fallo de red (esquema desconocido) no se memoiza: la siguiente llamada lo reintenta', async () => {
  let n = 0;
  const f = fakes({ caps: () => (++n === 1 ? { available: false, schema: 'unknown', definitive: false } : { available: true, schema: 'v2', definitive: true }) });
  const storage = memoryStorage();
  const deps = { hasSession: () => true, storage, modules: f.modules };
  const first = await loadNewLettersOnce({ content, deps });
  assert.equal(first.available, false);
  assert.equal(first.schema, 'unknown');
  assert.equal(storage.box.value, null, 'no se guarda el memo legacy por un fallo de red');
  const second = await loadNewLettersOnce({ content, deps });
  assert.equal(second.available, true);
  assert.equal(f.calls.capabilities, 2);
});
