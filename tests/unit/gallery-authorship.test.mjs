// Pruebas de app/gallery/authorship.js (módulo puro): quién subió el recuerdo, las DOS fechas (la del recuerdo y la de subida) y la
// protección de campos al editar. Sin DOM, sin red y sin Supabase. Uso: node --test "tests/unit/gallery-authorship.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  authorOf, authorLine, uploadedAt, memoryDate, PROTECTED_FIELDS, stripProtected, formatProfileLabel, NO_AUTHOR_TEXT, NO_UPLOAD_DATE_TEXT,
} from '../../app/gallery/authorship.js';
import * as photoService from '../../app/gallery/photo-service.js';

/** Ejecuta fn con la zona horaria del proceso cambiada y la restaura siempre (Node relee TZ al asignarla). */
function withTZ(tz, fn) {
  const had = Object.prototype.hasOwnProperty.call(process.env, 'TZ');
  const prev = process.env.TZ;
  process.env.TZ = tz;
  try { return fn(); } finally { if (had) process.env.TZ = prev; else delete process.env.TZ; }
}
const BOG = { timeZone: 'America/Bogota' };
const UTC = { timeZone: 'UTC' };

/* ── authorOf ──────────────────────────────────────────────────────────────────────────────── */
test('authorOf: nombre real guardado en el recuerdo; recorta los extremos y conserva emojis y espacios internos tal cual', () => {
  assert.deepEqual(authorOf({ id: 1, author_name: 'Niña Linda' }), { name: 'Niña Linda' });
  assert.deepEqual(authorOf({ author_name: '  Niña Linda  ' }), { name: 'Niña Linda' });
  assert.deepEqual(authorOf({ author_name: 'Zami 💜✨' }), { name: 'Zami 💜✨' });
  assert.deepEqual(authorOf({ author_name: '👩‍❤️‍👨 Nosotros' }), { name: '👩‍❤️‍👨 Nosotros' }, 'secuencias con unión de ancho cero intactas');
  assert.deepEqual(authorOf({ author_name: 'Ana  María' }), { name: 'Ana  María' }, 'no se reescribe el interior del nombre');
  assert.deepEqual(authorOf({ author_name: 'Ana​' }).name, 'Ana​', 'solo se decide si está en blanco; no se altera');
});

test('authorOf: sin datos, vacío, solo espacios o caracteres invisibles → name null (no se supone nada)', () => {
  for (const item of [undefined, null, 42, 'texto', [], {}, { id: 3 }, { author_name: '' }, { author_name: '   ' }, { author_name: '\n\t ' },
    { author_name: '​​' }, { author_name: '﻿ ' }, { author_name: null, uploaded_by_name: undefined }, { author_name: 123 }, { author_name: {} }, { author_name: ['Ana'] }]) {
    assert.deepEqual(authorOf(item), { name: null }, JSON.stringify(item));
  }
  assert.deepEqual(authorOf({ created_by: 'u1' }), { name: null }, 'un id sin perfil no da nombre');
  assert.deepEqual(authorOf({ author_email: '   ' }), { name: null });
});

test('authorOf: orden de resolución — author_name, uploaded_by_name, y como último recurso el correo con formato de nombre (nunca el correo)', () => {
  assert.equal(authorOf({ author_name: 'Zami', uploaded_by_name: 'Otro', author_email: 'x@y.com' }).name, 'Zami');
  assert.equal(authorOf({ author_name: ' ', uploaded_by_name: 'Antiguo' }).name, 'Antiguo');
  assert.equal(authorOf({ author_email: 'ana.maria@gmail.com' }).name, 'Ana Maria');
  assert.equal(authorOf({ author_email: 'ANA_M-ria@Example.com' }).name, 'Ana M Ria');
  assert.equal(authorOf({ uploaded_by_email: 'zami@example.com' }).name, 'Zami');
  assert.equal(authorOf({ author_email: 'a@b.co', uploaded_by_email: 'z@y.co' }).name, 'A', 'author_email antes que uploaded_by_email');
  assert.equal(authorOf({ author_name: 'Zami', author_email: 'otra@example.com' }).name, 'Zami', 'el correo solo si falta el nombre');
  // Un correo completo jamás se muestra
  for (const item of [{ author_email: 'ana.maria@gmail.com' }, { author_name: 'ana.maria@gmail.com' }, { uploaded_by_name: 'x@y.com' }]) {
    assert.ok(!String(authorOf(item).name).includes('@'), JSON.stringify(item));
  }
  assert.equal(authorOf({ author_name: 'ana.maria@gmail.com' }).name, 'Ana Maria', 'un nombre guardado que es un correo se trata como correo');
  // Lo que no parece un correo se descarta (no se inventa una etiqueta)
  for (const bad of ['sin-arroba', '@', 'a@', '@b.com', 'a b@c.com', 'a@@b.com']) assert.equal(authorOf({ author_email: bad }).name, null, bad);
  assert.equal(authorOf({ author_email: 'a@b' }).name, null, 'sin dominio completo no es un correo');
});

test('authorOf: perfil por created_by / author_id / user_id (si se pasan perfiles); el perfil manda, igual que al cargar', () => {
  const profiles = [{ id: 'u1', display_name: 'Zami', email: 'zami@example.com' }, { id: 'u2', display_name: '  ', email: 'ella.linda@example.com' }, { id: 7, display_name: 'Siete', email: null }];
  assert.equal(authorOf({ created_by: 'u1' }, profiles).name, 'Zami');
  assert.equal(authorOf({ author_id: 'u1' }, profiles).name, 'Zami');
  assert.equal(authorOf({ user_id: ' u1 ' }, profiles).name, 'Zami', 'ids recortados');
  assert.equal(authorOf({ created_by: 'u1', author_name: 'Nombre viejo guardado en la foto' }, profiles).name, 'Zami', 'el perfil manda sobre lo guardado en la foto');
  assert.equal(authorOf({ created_by: 'u2', author_name: 'Guardado' }, profiles).name, 'Guardado', 'perfil sin nombre: se usa lo guardado');
  assert.equal(authorOf({ created_by: 'u2' }, profiles).name, 'Ella Linda', 'perfil sin nombre ni dato en la foto: su correo con formato de nombre');
  assert.equal(authorOf({ created_by: 7 }, profiles).name, 'Siete', 'id numérico');
  assert.equal(authorOf({ created_by: 'u9', author_name: 'Sin perfil' }, profiles).name, 'Sin perfil', 'perfil ausente: lo guardado en la foto');
  assert.equal(authorOf({ created_by: 'u9' }, profiles).name, null, 'perfil ausente y sin datos: sin autor');
  assert.equal(authorOf({ created_by: '', author_id: 'u1' }, profiles).name, 'Zami', 'created_by vacío pasa a author_id');
  assert.equal(authorOf({ created_by: 'u1' }, new Map([['u1', { display_name: 'Desde Map' }]])).name, 'Desde Map');
  assert.equal(authorOf({ created_by: 'u1' }, []).name, null);
  assert.equal(authorOf({ created_by: 'u1' }, 'no es una lista').name, null);
  assert.equal(authorOf({ created_by: 'u1' }, [null, 3, { id: 'u1', display_name: 'Tras basura' }]).name, 'Tras basura', 'tolera basura en la lista');
});

test('authorOf: nunca usa a quien tiene la sesión — solo mira el recuerdo (y los perfiles que se le pasen)', () => {
  // El recuerdo es de u2; la sesión (otra persona) no es un parámetro: no hay forma de que influya.
  const item = { id: 5, created_by: 'u2', author_name: null, author_email: null };
  assert.equal(authorOf(item).name, null);
  assert.equal(authorOf(item, [{ id: 'u1', display_name: 'Quien tiene la sesión' }]).name, null, 'el perfil de otra persona no se aplica');
  assert.ok(authorOf.length <= 2);
  // No muta el item
  const frozen = Object.freeze({ author_name: ' Zami ' });
  assert.equal(authorOf(frozen).name, 'Zami');
});

test('authorOf: tolera recuerdos sin id y objetos raros', () => {
  assert.equal(authorOf({ author_name: 'Zami' }).name, 'Zami');
  assert.equal(authorOf(Object.create({ author_name: 'Heredado' })).name, 'Heredado', 'no distingue propiedades propias (los datos vienen de JSON)');
  assert.deepEqual(authorOf(JSON.parse('{"author_name":"Zami","__proto__":{"x":1}}')), { name: 'Zami' });
});

/* ── authorLine ────────────────────────────────────────────────────────────────────────────── */
test('authorLine: «Lo subió <nombre> ♡» con autor y «Autor no registrado» sin él', () => {
  assert.deepEqual(authorLine({ author_name: 'Niña Linda' }), { text: 'Lo subió Niña Linda ♡', known: true });
  assert.deepEqual(authorLine({ author_name: '  Zami 💜  ' }), { text: 'Lo subió Zami 💜 ♡', known: true });
  assert.deepEqual(authorLine({ author_email: 'zami@example.com' }), { text: 'Lo subió Zami ♡', known: true });
  assert.deepEqual(authorLine({ created_by: 'u1' }, [{ id: 'u1', display_name: 'Ella' }]), { text: 'Lo subió Ella ♡', known: true });
  for (const item of [null, undefined, {}, { author_name: '  ' }, { created_by: 'u3' }]) {
    assert.deepEqual(authorLine(item), { text: 'Autor no registrado', known: false }, JSON.stringify(item));
  }
  assert.equal(NO_AUTHOR_TEXT, 'Autor no registrado');
});

/* ── uploadedAt ────────────────────────────────────────────────────────────────────────────── */
test('uploadedAt: solo de created_at, en hora local, texto es-CO «13 de julio de 2026»', () => {
  const item = { id: 1, created_at: '2026-07-13T15:20:00Z', date: '2020-01-01' };
  assert.deepEqual(uploadedAt(item, BOG), { iso: '2026-07-13T15:20:00.000Z', text: '13 de julio de 2026' });
  assert.deepEqual(uploadedAt(item, UTC), { iso: '2026-07-13T15:20:00.000Z', text: '13 de julio de 2026' });
  // 9:30 p. m. del 12 en Colombia ya es el 13 en UTC: se muestra el día LOCAL
  const late = { created_at: '2026-07-13T02:30:00Z' };
  assert.equal(uploadedAt(late, BOG).text, '12 de julio de 2026');
  assert.equal(uploadedAt(late, UTC).text, '13 de julio de 2026');
  for (const [iso, text] of [['2026-01-05T12:00:00Z', '5 de enero de 2026'], ['2026-09-30T12:00:00Z', '30 de septiembre de 2026'], ['2025-12-31T12:00:00Z', '31 de diciembre de 2025'], ['2028-02-29T12:00:00Z', '29 de febrero de 2028']]) {
    assert.equal(uploadedAt({ created_at: iso }, BOG).text, text, iso);
  }
});

test('uploadedAt: sigue la hora local del dispositivo cuando no se indica zona', () => {
  const item = { created_at: '2026-07-13T12:00:00Z' };
  withTZ('Pacific/Kiritimati', () => { assert.equal(uploadedAt(item).text, '14 de julio de 2026'); }); // UTC+14
  withTZ('Pacific/Pago_Pago', () => { assert.equal(uploadedAt(item).text, '13 de julio de 2026'); }); // UTC-11
  withTZ('America/Bogota', () => { assert.equal(uploadedAt({ created_at: '2026-07-13T04:59:00Z' }).text, '12 de julio de 2026'); assert.equal(uploadedAt({ created_at: '2026-07-13T05:00:00Z' }).text, '13 de julio de 2026'); });
  assert.equal(uploadedAt(item, { timeZone: 'Zona/Inventada' }).text.length > 0, true, 'una zona desconocida cae a la hora local, sin lanzar');
});

test('uploadedAt: created_at con zona horaria, fracciones, separador de Postgres y sin zona (UTC)', () => {
  // 11:30 p. m. del 13 en -05:00 = 04:30 UTC del 14
  assert.deepEqual(uploadedAt({ created_at: '2026-07-13T23:30:00-05:00' }, BOG), { iso: '2026-07-14T04:30:00.000Z', text: '13 de julio de 2026' });
  assert.equal(uploadedAt({ created_at: '2026-07-13T23:30:00-05:00' }, UTC).text, '14 de julio de 2026');
  assert.equal(uploadedAt({ created_at: '2026-07-13T23:30:00-0500' }, UTC).iso, '2026-07-14T04:30:00.000Z');
  assert.equal(uploadedAt({ created_at: '2026-07-13T10:00:00+05:30' }, UTC).iso, '2026-07-13T04:30:00.000Z');
  assert.equal(uploadedAt({ created_at: '2026-07-13T02:30:00.123456+00:00' }, UTC).iso, '2026-07-13T02:30:00.123Z', 'microsegundos de Postgres');
  assert.equal(uploadedAt({ created_at: '2026-07-13T02:30:00.9Z' }, UTC).iso, '2026-07-13T02:30:00.900Z');
  assert.equal(uploadedAt({ created_at: '2026-07-13 02:30:00+00' }, UTC).iso, '2026-07-13T02:30:00.000Z', 'formato «timestamptz» de psql');
  assert.equal(uploadedAt({ created_at: '2026-07-13 02:30:00-05' }, UTC).iso, '2026-07-13T07:30:00.000Z');
  assert.equal(uploadedAt({ created_at: '2026-07-13T02:30' }, UTC).iso, '2026-07-13T02:30:00.000Z', 'sin zona se asume UTC (la base guarda timestamptz)');
  assert.equal(uploadedAt({ created_at: '  2026-07-13T02:30:00z  ' }, UTC).iso, '2026-07-13T02:30:00.000Z', 'espacios y «z» minúscula');
  assert.equal(uploadedAt({ created_at: new Date(Date.UTC(2026, 6, 13, 2, 30)) }, BOG).text, '12 de julio de 2026', 'un Date también vale');
});

test('uploadedAt: created_at que solo trae un día es ese día local (sin desfase)', () => {
  withTZ('Pacific/Pago_Pago', () => assert.deepEqual(uploadedAt({ created_at: '2026-07-13' }), { iso: '2026-07-13', text: '13 de julio de 2026' }));
  withTZ('Pacific/Kiritimati', () => assert.deepEqual(uploadedAt({ created_at: '2026-07-13' }), { iso: '2026-07-13', text: '13 de julio de 2026' }));
  assert.deepEqual(uploadedAt({ created_at: '2026-02-30' }), { iso: null, text: 'No registrada' });
});

test('uploadedAt: falta, inválido o valor en blanco → «No registrada»; nunca se inventa ni se usa la fecha del recuerdo', () => {
  const none = { iso: null, text: 'No registrada' };
  const bad = [undefined, null, '', '   ', 'no es una fecha', 'ayer', '13/07/2026', 'July 13, 2026', '2026-02-31T10:00:00Z', '2026-13-01T10:00:00Z', '2026-07-13T25:00:00Z',
    '2026-07-13T10:61:00Z', '2026-07-13T10:00:61Z', '2026-07-13T10:00:00+25:00', '2026-07-13T10:00:00+05:99', 'T10:00:00Z', 0, 1752400000000, {}, [], true, new Date('x'),
    '1970-01-01T00:00:00Z', '0001-01-01T00:00:00Z', '1999-12-31T23:59:59Z', '1970-01-01'];
  for (const created_at of bad) assert.deepEqual(uploadedAt({ id: 1, created_at }, BOG), none, String(created_at));
  for (const item of [undefined, null, 42, 'x', [], {}, { id: 9 }, { date: '2026-07-13' }, { date: '2026-07-13', updated_at: '2026-08-01T00:00:00Z' }]) {
    assert.deepEqual(uploadedAt(item, BOG), none, JSON.stringify(item));
  }
  assert.equal(NO_UPLOAD_DATE_TEXT, 'No registrada');
  assert.equal(uploadedAt({ created_at: '2000-01-01T12:00:00Z' }, BOG).text, '1 de enero de 2000', 'el límite inferior es el año 2000');
});

test('uploadedAt y memoryDate son independientes: editar la fecha del recuerdo no mueve la de subida', () => {
  const original = { id: 1, date: '2026-07-13', created_at: '2026-03-02T15:00:00Z' };
  const edited = { ...original, date: '2019-12-25' };
  assert.deepEqual(uploadedAt(edited, BOG), uploadedAt(original, BOG));
  assert.equal(uploadedAt(original, BOG).text, '2 de marzo de 2026');
  assert.equal(memoryDate(original).text, '13 de julio de 2026');
  assert.equal(memoryDate(edited).text, '25 de diciembre de 2019');
  assert.deepEqual(memoryDate({ ...original, created_at: '2031-01-01T00:00:00Z' }), memoryDate(original), 'cambiar created_at tampoco mueve la del recuerdo');
});

/* ── memoryDate ────────────────────────────────────────────────────────────────────────────── */
test('memoryDate: solo de date, como día local sin desfase UTC, en cualquier zona', () => {
  const item = { id: 1, date: '2026-07-13', created_at: '2020-01-01T00:00:00Z' };
  const want = { iso: '2026-07-13', text: '13 de julio de 2026' };
  for (const tz of ['America/Bogota', 'UTC', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Europe/Madrid', 'Asia/Tokyo']) {
    withTZ(tz, () => assert.deepEqual(memoryDate(item), want, tz));
  }
  assert.deepEqual(memoryDate({ date: '2026-01-01' }), { iso: '2026-01-01', text: '1 de enero de 2026' });
  assert.deepEqual(memoryDate({ date: '2025-12-31' }), { iso: '2025-12-31', text: '31 de diciembre de 2025' });
  assert.deepEqual(memoryDate({ date: ' 2026-07-13 ' }), want, 'espacios alrededor');
  assert.deepEqual(memoryDate({ date: '2028-02-29' }), { iso: '2028-02-29', text: '29 de febrero de 2028' });
  assert.deepEqual(memoryDate({ date: '2026-07-13T00:00:00+00:00' }), want, 'si llegara con hora se toma el día escrito (como el filtro por fechas), sin pasar por UTC');
});

test('memoryDate: sin fecha, inválida o imposible → null; jamás cae a created_at', () => {
  for (const item of [undefined, null, 42, 'x', [], {}, { id: 1 }, { date: null }, { date: '' }, { date: '  ' }, { date: 'hoy' }, { date: '13/07/2026' }, { date: '2026-02-29' }, { date: '2026-02-31' },
    { date: '2026-13-01' }, { date: '2026-00-10' }, { date: '2026-07-00' }, { date: '0999-01-01' }, { date: 20260713 }, { date: new Date(2026, 6, 13) },
    { created_at: '2026-07-13T12:00:00Z' }, { date: null, created_at: '2026-07-13T12:00:00Z' }]) {
    assert.equal(memoryDate(item), null, JSON.stringify(item));
  }
});

/* ── Protección ────────────────────────────────────────────────────────────────────────────── */
test('PROTECTED_FIELDS: la lista exacta, congelada', () => {
  assert.deepEqual([...PROTECTED_FIELDS], ['id', 'created_at', 'created_by', 'author_id', 'user_id', 'author_name', 'author_email', 'url', 'path']);
  assert.ok(Object.isFrozen(PROTECTED_FIELDS));
  assert.throws(() => PROTECTED_FIELDS.push('place'), TypeError);
  assert.throws(() => { PROTECTED_FIELDS[0] = 'place'; }, TypeError);
});

test('stripProtected: quita autor, fecha de alta, id y archivo; conserva lo editable; devuelve una copia', () => {
  const patch = {
    id: 9, created_at: '2020-01-01T00:00:00Z', created_by: 'u2', author_id: 'u2', user_id: 'u2', author_name: 'Otra', author_email: 'o@x.com', url: 'https://x/y.jpg', path: 'recuerdos/y.jpg',
    place: 'Bogotá', map_location: 'Café', map_lat: 4.7, map_lng: -74, date: '2026-07-13', caption: 'Hola', album: 'Viaje', _ts: 1, otro: 'se conserva (no es una lista blanca)',
  };
  const snapshot = JSON.parse(JSON.stringify(patch));
  const out = stripProtected(patch);
  assert.deepEqual(Object.keys(out), ['place', 'map_location', 'map_lat', 'map_lng', 'date', 'caption', 'album', '_ts', 'otro']);
  assert.notEqual(out, patch);
  assert.deepEqual(patch, snapshot, 'no modifica el original');
  for (const key of PROTECTED_FIELDS) assert.ok(!(key in out), key);
  assert.deepEqual(stripProtected({ place: 'x' }), { place: 'x' });
  assert.notEqual(stripProtected({ place: 'x' }), stripProtected({ place: 'x' }));
  assert.deepEqual(stripProtected({ ...Object.fromEntries(PROTECTED_FIELDS.map((k) => [k, 1])) }), {}, 'solo campos protegidos → vacío');
  assert.deepEqual(stripProtected({ caption: null, place: undefined, album: '' }), { caption: null, place: undefined, album: '' }, 'valores vacíos se respetan (borrar un texto es una edición válida)');
});

test('stripProtected: entradas raras → {} y claves peligrosas no ensucian el prototipo', () => {
  for (const v of [undefined, null, 0, 'texto', true, [], ['id'], () => {}]) assert.deepEqual(stripProtected(v), {}, String(v));
  const hostile = JSON.parse('{"__proto__": {"polluted": true}, "caption": "ok", "id": 1, "constructor": "x"}');
  const out = stripProtected(hostile);
  assert.equal(Object.getPrototypeOf(out), Object.prototype, 'el prototipo de la copia no se cambia');
  assert.equal({}.polluted, undefined);
  assert.equal(out.caption, 'ok'); assert.ok(!('id' in out));
  assert.equal(stripProtected(Object.freeze({ id: 1, caption: 'a' })).caption, 'a');
  assert.ok(!('id' in stripProtected(Object.create({ id: 1 }))), 'las propiedades heredadas no se copian');
});

/* ── Coherencia con las capas de datos ─────────────────────────────────────────────────────── */
test('capa de datos: ninguna columna editable es protegida; la creación sí fija la autoría y el archivo, pero no id ni created_at', () => {
  assert.deepEqual([...photoService.UPDATABLE_COLUMNS], ['place', 'map_location', 'map_lat', 'map_lng', 'date', 'caption', 'album', 'title', 'album_id']); // Misión 03.1 (A1): title y album_id; por esquema, ver UPDATABLE_COLUMNS_V2/LEGACY
  assert.ok(Object.isFrozen(photoService.UPDATABLE_COLUMNS));
  for (const key of photoService.UPDATABLE_COLUMNS) assert.ok(!PROTECTED_FIELDS.includes(key), `${key} es editable y protegida a la vez`);
  for (const key of ['created_by', 'author_email', 'author_name', 'url', 'path']) assert.ok(photoService.PERSISTED_COLUMNS.includes(key), `crear debe fijar ${key}`);
  for (const key of ['id', 'created_at']) assert.ok(!photoService.PERSISTED_COLUMNS.includes(key), `${key} lo pone la base de datos`);
  assert.equal(photoService.formatProfileLabel, formatProfileLabel, 'photo-service reexporta el mismo formatProfileLabel');
  assert.equal(formatProfileLabel('  Zami ', 'x@y.com'), 'Zami');
  assert.equal(formatProfileLabel('', 'ana.maria@gmail.com'), 'Ana Maria');
  assert.equal(formatProfileLabel(), '');
});
