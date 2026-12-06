// Pruebas de app/notebooks/controller.js con un servicio FALSO: estados (cargando, error, sin sesión), búsqueda y orden, etapas, protección contra
// pérdida (descartar, guardar con error, respaldo de borradores), crear, editar y eliminar con confirmación. Sin DOM ni red.
// Uso: node --test "tests/unit/notebooks-controller.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { createController, visibleNotes, stageOf, counts, selectedNote, dirty, friendlyError, PREF_KEYS } from '../../app/notebooks/controller.js';
import { createDrafts } from '../../app/notebooks/drafts.js';

const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, _m: m }; };
const PROFILES = { byId: { u1: 'Prueba', u2: 'Compañera' }, byEmail: {} };
const SEED = () => [
  { id: 1, category: 'general', content: 'Canción de cuna', created_at: '2026-01-10T12:00:00Z', author_id: 'u1' },
  { id: 2, category: 'general', content: 'Pendientes\n- flores', created_at: '2026-02-10T12:00:00Z', author_id: 'u2' },
  { id: 3, category: 'geral', content: 'Para ti, Geral 🌸', created_at: '2026-03-10T12:00:00Z', author_id: 'u2' },
  { id: 4, category: 'zamir', content: 'Para Zamir', created_at: '2026-04-10T12:00:00Z', author_id: 'u1' },
];

function fakeService({ authed = true, notes = SEED(), listError = null, createError = null, updateError = null, removeError = null } = {}) {
  const db = notes.map((n) => ({ ...n }));
  const svc = {
    calls: [], db, authed, listError, createError, updateError, removeError, nextId: 100,
    getSession: async () => (svc.authed ? { authed: true, userId: 'u1', email: 'prueba@example.com' } : { authed: false, userId: null, email: null }),
    list: async () => { svc.calls.push(['list']); return svc.listError ? { ok: false, data: null, error: svc.listError } : { ok: true, data: db.map((n) => ({ ...n })).sort((a, b) => b.created_at.localeCompare(a.created_at)), error: null }; },
    profiles: async () => PROFILES,
    create: async (p) => {
      svc.calls.push(['create', p]);
      if (svc.createError) return { ok: false, error: svc.createError };
      db.push({ id: svc.nextId++, category: p.category, content: p.content, created_at: new Date(Date.UTC(2026, 5, svc.nextId)).toISOString(), author_id: 'u1' });
      return { ok: true, error: null };
    },
    update: async (id, content) => {
      svc.calls.push(['update', id, content]);
      if (svc.updateError) return { ok: false, error: svc.updateError };
      const row = db.find((n) => String(n.id) === String(id));
      if (!row) return { ok: false, error: { kind: 'denied' } };
      row.content = content;
      return { ok: true, data: { ...row } };
    },
    remove: async (id) => {
      svc.calls.push(['remove', id]);
      if (svc.removeError) return { ok: false, error: svc.removeError };
      const i = db.findIndex((n) => String(n.id) === String(id));
      if (i < 0) return { ok: false, error: { kind: 'denied' } };
      db.splice(i, 1);
      return { ok: true };
    },
  };
  return svc;
}
function make(opts = {}) {
  const svc = fakeService(opts.service);
  const storage = opts.storage || mem();
  const drafts = opts.drafts || createDrafts(mem());
  const asked = { discard: 0, delete: [] };
  const ctl = createController({
    service: svc, storage, drafts,
    confirmDiscard: async () => { asked.discard += 1; return opts.discard !== false; },
    confirmDelete: async (ctx) => { asked.delete.push(ctx); return opts.delete !== false; },
  });
  return { svc, ctl, storage, drafts, asked };
}
const ready = async (opts = {}, init = { startNotebook: 'general' }) => { const m = make(opts); await m.ctl.init(init); return m; };

test('init: lee una vez (notas + perfiles) y queda listo con la libreta pedida', async () => {
  const { ctl, svc } = await ready();
  const s = ctl.getState();
  assert.equal(s.status, 'ready');
  assert.equal(s.session.authed, true);
  assert.equal(s.notebook, 'general');
  assert.equal(svc.calls.filter((c) => c[0] === 'list').length, 1);
  assert.deepEqual(counts(s), { general: 2, geral: 1, zamir: 1 });
  assert.equal(stageOf(s), 'list');
});

test('init sin libreta (móvil): etapa «libretas»; con destino abre esa libreta y esa nota', async () => {
  const a = await ready({}, {});
  assert.equal(stageOf(a.ctl.getState()), 'books');
  const b = await ready({}, { target: { notebook: 'geral', noteId: '3' } });
  const s = b.ctl.getState();
  assert.equal(s.notebook, 'geral');
  assert.equal(s.selectedId, 3);
  assert.equal(s.mode, 'read');
  assert.equal(stageOf(s), 'note');
  const c = await ready({}, { target: { notebook: 'zamir', noteId: '999' } });
  assert.equal(c.ctl.getState().mode, 'idle', 'una nota que no existe deja la lista');
});

test('sin sesión: estado «nosession», sin notas y sin escribir', async () => {
  const { ctl, svc } = await ready({ service: { authed: false } });
  const s = ctl.getState();
  assert.equal(s.status, 'nosession');
  assert.deepEqual(s.notes, []);
  assert.equal(svc.calls.length, 0, 'no se pide nada sin sesión');
  const r = await ctl.startNew();
  assert.equal(r.ok, false);
});

test('error al leer: estado «error» con el tipo (sin conexión) y reintento', async () => {
  const m = make({ service: { listError: { kind: 'offline', message: 'Failed to fetch' } } });
  await m.ctl.init({ startNotebook: 'general' });
  assert.equal(m.ctl.getState().status, 'error');
  assert.equal(m.ctl.getState().error.kind, 'offline');
  assert.equal(m.ctl.getState().online, false);
  m.svc.listError = null;
  await m.ctl.load();
  assert.equal(m.ctl.getState().status, 'ready');
  assert.equal(m.ctl.getState().error, null);
});

test('releer con error conserva las notas ya cargadas y avisa', async () => {
  const { ctl, svc } = await ready();
  svc.listError = { kind: 'unknown', message: 'x' };
  await ctl.load({ silent: true });
  const s = ctl.getState();
  assert.equal(s.status, 'ready');
  assert.equal(s.notes.length, 4);
  assert.equal(s.error.kind, 'unknown');
});

test('búsqueda sin acentos, por autor y orden; la libreta solo muestra sus notas', async () => {
  const { ctl } = await ready();
  assert.deepEqual(visibleNotes(ctl.getState()).map((n) => n.id), [2, 1], 'recientes primero');
  ctl.setSort('old');
  assert.deepEqual(visibleNotes(ctl.getState()).map((n) => n.id), [1, 2]);
  ctl.setQuery('CANCION');
  assert.deepEqual(visibleNotes(ctl.getState()).map((n) => n.id), [1]);
  ctl.setQuery('compañera');
  assert.deepEqual(visibleNotes(ctl.getState()).map((n) => n.id), [2], 'también busca por quien escribió');
  ctl.setQuery('geral');
  assert.deepEqual(visibleNotes(ctl.getState()), [], 'en General no hay notas de Geral');
});

test('preferencias: el orden y la última libreta se recuerdan en este navegador', async () => {
  const storage = mem();
  const a = await ready({ storage });
  a.ctl.setSort('old');
  await a.ctl.selectNotebook('zamir');
  assert.equal(storage.getItem(PREF_KEYS.sort), 'old');
  assert.equal(storage.getItem(PREF_KEYS.last), 'zamir');
  const b = make({ storage });
  assert.equal(b.ctl.getState().sort, 'old');
  assert.equal(b.ctl.lastNotebook(), 'zamir');
  a.ctl.setSort('nada');
  assert.equal(a.ctl.getState().sort, 'old', 'un orden inválido se ignora');
});

test('etapas: libretas → lista → nota y «atrás» de uno en uno', async () => {
  const { ctl } = await ready({}, {});
  assert.equal(stageOf(ctl.getState()), 'books');
  await ctl.selectNotebook('geral');
  assert.equal(stageOf(ctl.getState()), 'list');
  await ctl.openNote(3);
  assert.equal(stageOf(ctl.getState()), 'note');
  assert.equal(selectedNote(ctl.getState()).id, 3);
  await ctl.back();
  assert.equal(stageOf(ctl.getState()), 'list');
  await ctl.back();
  assert.equal(stageOf(ctl.getState()), 'books');
  assert.equal(await ctl.back(), false);
});

test('crear: exige libreta y sesión, guarda recortada con su libreta y abre la nota nueva', async () => {
  const { ctl, svc } = await ready();
  await ctl.selectNotebook('geral');
  assert.equal((await ctl.startNew()).ok, true);
  assert.equal(ctl.getState().mode, 'new');
  ctl.setDraft('   Hola, Geral 🌸\n\nsegundo párrafo  \n');
  assert.equal(dirty(ctl.getState()), true);
  const r = await ctl.save();
  assert.equal(r.ok, true);
  assert.deepEqual(svc.calls.find((c) => c[0] === 'create')[1], { content: 'Hola, Geral 🌸\n\nsegundo párrafo', category: 'geral' });
  const s = ctl.getState();
  assert.equal(s.mode, 'read');
  assert.equal(selectedNote(s).content, 'Hola, Geral 🌸\n\nsegundo párrafo');
  assert.equal(s.notice.kind, 'saved');
  assert.equal(s.busy, null);
  assert.equal(s.notes.length, 5);
});

test('guardar con error CONSERVA lo escrito y se puede reintentar', async () => {
  const { ctl, svc } = await ready();
  await ctl.startNew();
  ctl.setDraft('Algo que no quiero perder');
  svc.createError = { kind: 'offline', message: 'Failed to fetch' };
  const r = await ctl.save();
  assert.equal(r.ok, false);
  const s = ctl.getState();
  assert.equal(s.mode, 'new');
  assert.equal(s.draft, 'Algo que no quiero perder');
  assert.equal(s.formError.kind, 'offline');
  assert.match(s.formError.message, /sigue aquí/);
  assert.equal(s.busy, null);
  assert.equal(s.notes.length, 4);
  svc.createError = null;
  assert.equal((await ctl.save()).ok, true);
  assert.equal(ctl.getState().mode, 'read');
});

test('guardar una nota vacía no escribe nada', async () => {
  const { ctl, svc } = await ready();
  await ctl.startNew();
  ctl.setDraft('  \n ');
  const r = await ctl.save();
  assert.equal(r.ok, false);
  assert.equal(ctl.getState().formError.kind, 'validation');
  assert.equal(svc.calls.filter((c) => c[0] === 'create').length, 0);
});

test('editar: el texto se guarda EXACTO; sin cambios no hay petición; el autor no se toca', async () => {
  const { ctl, svc } = await ready();
  await ctl.openNote(2);
  await ctl.startEdit();
  assert.equal(ctl.getState().draft, 'Pendientes\n- flores');
  assert.equal(dirty(ctl.getState()), false);
  const same = await ctl.save();
  assert.equal(same.unchanged, true);
  assert.equal(svc.calls.filter((c) => c[0] === 'update').length, 0);
  assert.equal(ctl.getState().mode, 'read');
  await ctl.startEdit();
  ctl.setDraft('  Pendientes\n- flores\n- carta \n');
  assert.equal((await ctl.save()).ok, true);
  assert.deepEqual(svc.calls.find((c) => c[0] === 'update').slice(1), [2, '  Pendientes\n- flores\n- carta \n']);
  const note = selectedNote(ctl.getState());
  assert.equal(note.content, '  Pendientes\n- flores\n- carta \n');
  assert.equal(note.author_id, 'u2', 'el autor sigue siendo el original');
  assert.equal(note.created_at, '2026-02-10T12:00:00Z');
});

test('editar sin permiso: mensaje claro y el borrador se conserva', async () => {
  const { ctl, svc } = await ready();
  await ctl.openNote(2);
  await ctl.startEdit();
  ctl.setDraft('otro texto');
  svc.updateError = { kind: 'denied', message: 'rls' };
  const r = await ctl.save();
  assert.equal(r.ok, false);
  assert.match(ctl.getState().formError.message, /No tienes permiso para editar/);
  assert.equal(ctl.getState().draft, 'otro texto');
  assert.equal(ctl.getState().mode, 'edit');
});

test('protección: cambiar de libreta, abrir otra nota o volver con cambios pregunta antes (y «seguir» no pierde nada)', async () => {
  const keep = await ready({ discard: false });
  await keep.ctl.startNew();
  keep.ctl.setDraft('borrador');
  assert.equal(await keep.ctl.selectNotebook('zamir'), false);
  assert.equal(await keep.ctl.goBooks(), false);
  assert.equal(await keep.ctl.closeNote(), false);
  assert.equal(await keep.ctl.openNote(1), false);
  assert.equal(keep.asked.discard, 4);
  assert.equal(keep.ctl.getState().notebook, 'general');
  assert.equal(keep.ctl.getState().draft, 'borrador');
  assert.equal(keep.ctl.getState().mode, 'new');

  const drop = await ready({ discard: true });
  await drop.ctl.startNew();
  drop.ctl.setDraft('borrador');
  assert.equal(await drop.ctl.selectNotebook('zamir'), true);
  const s = drop.ctl.getState();
  assert.equal(s.notebook, 'zamir');
  assert.equal(s.draft, '');
  assert.equal(s.mode, 'idle');
});

test('sin cambios NO se pregunta; cancelar una edición vuelve a leer la nota', async () => {
  const { ctl, asked } = await ready();
  await ctl.startNew();
  assert.equal(await ctl.selectNotebook('geral'), true);
  assert.equal(asked.discard, 0);
  await ctl.openNote(3);
  await ctl.startEdit();
  assert.equal(await ctl.cancel(), true);
  assert.equal(asked.discard, 0);
  assert.equal(ctl.getState().mode, 'read');
  await ctl.startEdit();
  ctl.setDraft('cambiado');
  assert.equal(await ctl.cancel(), true);
  assert.equal(asked.discard, 1);
  assert.equal(ctl.getState().mode, 'read');
  assert.equal(selectedNote(ctl.getState()).content, 'Para ti, Geral 🌸', 'la nota quedó intacta');
});

test('eliminar: pide confirmación con la nota y su autor; cancelar no borra; confirmar sí', async () => {
  const no = await ready({ delete: false });
  await no.ctl.openNote(2);
  const r1 = await no.ctl.removeSelected();
  assert.equal(r1.cancelled, true);
  assert.equal(no.svc.calls.filter((c) => c[0] === 'remove').length, 0);
  assert.equal(no.asked.delete[0].note.id, 2);
  assert.equal(no.asked.delete[0].author.label, 'Compañera');
  assert.equal(no.asked.delete[0].author.isMine, false);
  assert.equal(no.ctl.getState().notes.length, 4);

  const yes = await ready();
  await yes.ctl.openNote(2);
  const r2 = await yes.ctl.removeSelected();
  assert.equal(r2.ok, true);
  const s = yes.ctl.getState();
  assert.equal(s.notes.length, 3);
  assert.equal(s.mode, 'idle');
  assert.equal(s.selectedId, null);
  assert.equal(s.notice.kind, 'deleted');
  assert.equal(yes.svc.db.some((n) => n.id === 2), false);
});

test('eliminar sin permiso: la nota se queda y el mensaje es claro', async () => {
  const { ctl, svc } = await ready();
  svc.removeError = { kind: 'denied' };
  await ctl.openNote(1);
  const r = await ctl.removeSelected();
  assert.equal(r.ok, false);
  const s = ctl.getState();
  assert.equal(s.notes.length, 4);
  assert.equal(s.mode, 'read');
  assert.match(s.formError.message, /No tienes permiso para eliminar/);
  assert.equal(s.busy, null);
});

test('respaldo de borradores: lo que se escribió y no se guardó se recupera al volver a esa nota', async () => {
  const sharedDrafts = createDrafts(mem());
  const a = await ready({ drafts: sharedDrafts });
  await a.ctl.startNew();
  a.ctl.setDraft('Escribí algo hermoso');
  a.ctl.stashDraft();
  const b = await ready({ drafts: sharedDrafts });
  const r = await b.ctl.startNew();
  assert.equal(r.restored, true);
  assert.equal(b.ctl.getState().draft, 'Escribí algo hermoso');
  assert.equal(b.ctl.getState().notice.kind, 'info');
  // Guardar limpia el respaldo
  await b.ctl.save();
  const c = await ready({ drafts: sharedDrafts });
  assert.equal((await c.ctl.startNew()).restored, false);
  // Edición: respaldo por nota
  await c.ctl.cancel();
  await c.ctl.openNote(1);
  await c.ctl.startEdit();
  c.ctl.setDraft('Canción de cuna (editada)');
  c.ctl.stashDraft();
  const d = await ready({ drafts: sharedDrafts });
  await d.ctl.openNote(1);
  assert.equal((await d.ctl.startEdit()).restored, true);
  assert.equal(d.ctl.getState().draft, 'Canción de cuna (editada)');
});

test('descartar a propósito borra el respaldo', async () => {
  const sharedDrafts = createDrafts(mem());
  const a = await ready({ drafts: sharedDrafts });
  await a.ctl.startNew();
  a.ctl.setDraft('descartable');
  a.ctl.stashDraft();
  const b = await ready({ drafts: sharedDrafts });
  await b.ctl.startNew();
  assert.equal(b.ctl.getState().draft, 'descartable');
  assert.equal(await b.ctl.cancel(), true);
  const c = await ready({ drafts: sharedDrafts });
  assert.equal((await c.ctl.startNew()).restored, false);
});

test('restore (botón atrás del navegador): vuelve a una libreta/nota sin preguntar; una nota inexistente deja la lista', async () => {
  const { ctl } = await ready({}, {});
  ctl.restore({ notebook: 'geral', noteId: 3 });
  assert.equal(stageOf(ctl.getState()), 'note');
  ctl.restore({ notebook: 'geral', noteId: null });
  assert.equal(stageOf(ctl.getState()), 'list');
  ctl.restore({ notebook: null });
  assert.equal(stageOf(ctl.getState()), 'books');
  ctl.restore({ notebook: 'zamir', noteId: 999 });
  assert.equal(ctl.getState().mode, 'idle');
});

test('sesión: cerrar sesión limpia las notas; iniciar otra relee', async () => {
  const { ctl, svc } = await ready();
  svc.authed = false;
  await ctl.sessionChanged(null);
  assert.equal(ctl.getState().status, 'nosession');
  assert.deepEqual(ctl.getState().notes, []);
  svc.authed = true;
  await ctl.sessionChanged({ user: { id: 'u1' } });
  assert.equal(ctl.getState().status, 'ready');
  assert.equal(ctl.getState().notes.length, 4);
  const before = svc.calls.length;
  await ctl.sessionChanged({ user: { id: 'u1' } }); // renovación del token: no relee
  assert.equal(svc.calls.length, before);
});

test('un nombre de perfil nuevo se refleja sin releer', async () => {
  const { ctl, svc } = await ready();
  const before = svc.calls.length;
  ctl.rememberProfile({ userId: 'u2', displayName: 'Geral' });
  assert.equal(ctl.getState().profiles.byId.u2, 'Geral');
  assert.equal(svc.calls.length, before);
});

test('friendlyError: frases claras, nunca el texto técnico', () => {
  assert.match(friendlyError({ kind: 'offline' }, 'save'), /Sin conexión/);
  assert.match(friendlyError({ kind: 'denied' }, 'delete'), /No tienes permiso para eliminar/);
  assert.match(friendlyError({ kind: 'unknown', message: 'PGRST999 detalle técnico' }, 'save'), /No se pudo guardar/);
  assert.doesNotMatch(friendlyError({ kind: 'unknown', message: 'PGRST999 detalle técnico' }, 'load'), /PGRST/);
});
