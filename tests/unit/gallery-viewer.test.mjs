// Pruebas de la lógica pura del visor de recuerdos (sin navegador): textos, fechas, autor, enlaces permitidos y las
// decisiones de gestos y de posición. El comportamiento con DOM, foco, gestos reales y Revive se prueba en
// tests/e2e/gallery-viewer.mjs. Uso:  node --test tests/unit/gallery-viewer.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { textHelpers, positionAfterChange, swipeDirection, sheetDragAction, sheetStep, SHEET_STATES, isViewerOpen, isViewerEditing, hasUnsavedEdits, confirmLeaveEdit, closeViewer, openViewer, setViewerItems, __testing } from '../../app/gallery/viewer.js';

const { memoryDateText, uploadDateText, authorLine, authorOf, titleOf, placeOf, altOf, okUrl, NO_MEMORY_DATE_TEXT } = textHelpers;

/* ── Contrato público ─────────────────────────────────────────────────────────────────────── */
test('API pública: las cuatro funciones del contrato existen y, sin navegador, no hacen nada ni fallan', () => {
  for (const fn of [openViewer, closeViewer, isViewerOpen, setViewerItems]) assert.equal(typeof fn, 'function');
  assert.equal(isViewerOpen(), false);
  assert.doesNotThrow(() => closeViewer());
  assert.doesNotThrow(() => setViewerItems([{ id: 1 }]));
  assert.doesNotThrow(() => openViewer({ items: [] })); // lista vacía: no abre nada
  assert.doesNotThrow(() => openViewer({}));
  assert.doesNotThrow(() => openViewer());
  assert.equal(isViewerOpen(), false);
});

test('API de edición para la Vista: con el visor cerrado no hay edición, nada sin guardar y salir siempre se puede', async () => {
  assert.equal(typeof isViewerEditing, 'function');
  assert.equal(typeof hasUnsavedEdits, 'function');
  assert.equal(isViewerEditing(), false);
  assert.equal(hasUnsavedEdits(), false);
  assert.equal(await confirmLeaveEdit(), true);
  assert.equal(typeof __testing.setEditorLoader, 'function');
  assert.equal(typeof __testing.setMapLoader, 'function');
  assert.doesNotThrow(() => __testing.setEditorLoader()); // sin argumentos restaura el cargador real
});

/* ── Fecha del recuerdo: «YYYY-MM-DD» es un día local, nunca se desplaza por la zona horaria ── */
test('fecha del recuerdo en español, sin desfase de un día', () => {
  assert.equal(memoryDateText({ date: '2024-03-01' }), '1 de marzo de 2024');
  assert.equal(memoryDateText({ date: '2023-12-31' }), '31 de diciembre de 2023');
  assert.equal(memoryDateText({ date: '2024-01-01' }), '1 de enero de 2024');
  assert.equal(memoryDateText({ date: '2024-02-29' }), '29 de febrero de 2024'); // bisiesto
});

test('fecha del recuerdo: inválida o ausente no inventa nada y NUNCA cae a created_at (el visor dice «Sin fecha asignada»)', () => {
  assert.equal(NO_MEMORY_DATE_TEXT, 'Sin fecha asignada');
  for (const bad of [{ date: '2023-02-30' }, { date: '2023-13-01' }, { date: 'ayer' }, {}, null, undefined, { date: 20240301 }]) {
    assert.equal(memoryDateText(bad), '', `debe ser vacío: ${JSON.stringify(bad)}`);
  }
  assert.equal(memoryDateText({ date: '', created_at: '2022-07-15' }), '', 'la fecha de subida no sustituye a la del recuerdo');
  assert.equal(memoryDateText({ date: 'no es fecha', created_at: '2022-07-15T10:30:00' }), '');
  assert.equal(memoryDateText({ created_at: '2022-07-15' }), '');
  assert.equal(memoryDateText({ date: '  2021-05-09  ' }), '9 de mayo de 2021', 'los espacios sobrantes no rompen la fecha');
});

/* ── Fecha de subida: solo el campo real de alta (created_at); nunca la fecha del recuerdo ni una inventada ── */
test('fecha de subida: sale de created_at (en hora local) y es independiente de la fecha del recuerdo', () => {
  const when = '2026-05-10T15:30:00.000Z';
  const esperado = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(when));
  assert.equal(uploadDateText({ created_at: when }), esperado);
  assert.equal(uploadDateText({ created_at: when, date: '2020-01-01' }), esperado, 'la fecha del recuerdo no la altera');
  assert.equal(uploadDateText({ date: '2020-01-01' }), 'No registrada', 'sin created_at no se inventa ni se usa la fecha del recuerdo');
});

test('fecha de subida: inválida, ausente o «en blanco» (1970) es «No registrada»', () => {
  for (const bad of [{}, null, undefined, { created_at: '' }, { created_at: '   ' }, { created_at: 'ayer' }, { created_at: null }, { created_at: 12345 }, { created_at: '1970-01-01T00:00:00Z' }]) {
    assert.equal(uploadDateText(bad), 'No registrada', `debe ser «No registrada»: ${JSON.stringify(bad)}`);
  }
});

/* ── Autor: quien lo subió (authorship.js); nunca el correo, nunca quien tiene la sesión ──────── */
test('autor: nombre del perfil; si solo hay correo, su parte local con formato de nombre y jamás el correo', () => {
  assert.equal(authorOf({ author_name: '  Zamir  ' }).name, 'Zamir');
  assert.equal(authorOf({ uploaded_by_name: 'Laura' }).name, 'Laura');
  assert.equal(authorOf({ author_name: 'Zamir', author_email: 'otra@correo.com' }).name, 'Zamir', 'el nombre manda sobre el correo');
  assert.equal(authorOf({ author_email: 'laura.gomez@example.com' }).name, 'Laura Gomez');
  assert.equal(authorOf({ uploaded_by_email: 'MARIA_jose-perez@example.com' }).name, 'Maria Jose Perez');
  assert.equal(authorOf({}).name, null);
  assert.equal(authorOf(null).name, null);
  for (const it of [{ author_email: 'laura.gomez@example.com' }, { author_email: 'a@b.co' }, { uploaded_by_email: 'zamir@example.com' }]) {
    assert.ok(!String(authorOf(it).name).includes('@'), `no debe mostrar el correo: ${authorOf(it).name}`);
  }
});

test('etiqueta del autor: «Lo subió X ♡» si se conoce; «Autor no registrado» (sin suponer nada) si no', () => {
  assert.deepEqual(authorLine({ author_name: 'Niña Linda' }), { text: 'Lo subió Niña Linda ♡', known: true });
  assert.deepEqual(authorLine({}), { text: 'Autor no registrado', known: false });
  assert.deepEqual(authorLine({ author_name: '   ' }), { text: 'Autor no registrado', known: false });
  assert.equal(authorLine({ author_email: 'ana@example.com' }).text, 'Lo subió Ana ♡');
});

/* ── Título, lugar y texto alternativo ─────────────────────────────────────────────────────── */
test('título: nombre del recuerdo o «Recuerdo sin nombre»', () => {
  assert.equal(titleOf({ album: 'Cartagena' }), 'Cartagena');
  assert.equal(titleOf({ album: '  Cartagena  ' }), 'Cartagena');
  assert.equal(titleOf({ album: '' }), 'Recuerdo sin nombre');
  assert.equal(titleOf({ album: '   ' }), 'Recuerdo sin nombre');
  assert.equal(titleOf({}), 'Recuerdo sin nombre');
  assert.equal(titleOf(null), 'Recuerdo sin nombre');
});

test('lugar: place; si falta, map_location; si faltan ambos, vacío', () => {
  assert.equal(placeOf({ place: 'Medellín', map_location: 'Otro' }), 'Medellín');
  assert.equal(placeOf({ place: '', map_location: 'Guatapé' }), 'Guatapé');
  assert.equal(placeOf({ place: '   ', map_location: ' Guatapé ' }), 'Guatapé');
  assert.equal(placeOf({}), '');
});

test('texto alternativo: título, lugar y fecha del recuerdo, sin huecos ni comas sobrantes ni la fecha de subida', () => {
  assert.equal(altOf({ album: 'Cartagena', place: 'Getsemaní', date: '2024-03-01' }), 'Cartagena, Getsemaní, 1 de marzo de 2024');
  assert.equal(altOf({ album: 'Cartagena', date: '2024-03-01' }), 'Cartagena, 1 de marzo de 2024');
  assert.equal(altOf({ place: 'Getsemaní' }), 'Recuerdo sin nombre, Getsemaní');
  assert.equal(altOf({}), 'Recuerdo sin nombre');
  assert.equal(altOf({ album: 'Cartagena', created_at: '2022-07-15T10:30:00Z' }), 'Cartagena', 'sin fecha del recuerdo no se usa la de subida');
});

/* ── Texto del usuario: se conserva tal cual (el visor lo pinta con textContent, nunca como HTML) ── */
test('los textos con HTML no se alteran ni se interpretan aquí (se pintan con textContent)', () => {
  const raro = '<img src=x onerror=alert(1)>';
  assert.equal(titleOf({ album: raro }), raro);
  assert.equal(placeOf({ place: raro }), raro);
  assert.equal(authorOf({ author_name: raro }).name, raro);
});


/* ── Direcciones de imagen aceptadas ───────────────────────────────────────────────────────── */
test('solo se cargan imágenes http(s), data:image y blob; nunca javascript: ni otros esquemas', () => {
  assert.equal(okUrl('https://x.supabase.co/storage/v1/object/public/recuerdos/1_a.jpg'), true);
  assert.equal(okUrl('http://localhost:3000/a.jpg'), true);
  assert.equal(okUrl('  https://x.co/a.jpg  '), true);
  assert.equal(okUrl('data:image/png;base64,AAAA'), true);
  assert.equal(okUrl('blob:https://x.co/uuid'), true);
  for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<script>alert(1)</script>', 'file:///etc/passwd', 'ftp://x.co/a.jpg', '//x.co/a.jpg', '/relativa.jpg', '', null, undefined, 42, {}]) {
    assert.equal(okUrl(bad), false, `debe rechazar ${String(bad)}`);
  }
});

/* ── Gestos de deslizamiento ───────────────────────────────────────────────────────────────── */
test('deslizar: izquierda = siguiente, derecha = anterior', () => {
  assert.equal(swipeDirection(-120, 4, 180), 1);
  assert.equal(swipeDirection(120, -4, 180), -1);
});

test('deslizar: demasiado corto, lento o diagonal no cambia de recuerdo', () => {
  assert.equal(swipeDirection(-47, 0, 100), 0, 'por debajo de 48 px');
  assert.equal(swipeDirection(-48, 0, 100), 1, 'justo en el umbral');
  assert.equal(swipeDirection(-200, 0, 701), 0, 'más de 700 ms es arrastre lento, no un gesto');
  assert.equal(swipeDirection(-200, 0, 700), 1);
  assert.equal(swipeDirection(-100, 90, 150), 0, 'diagonal: gana el desplazamiento vertical');
  assert.equal(swipeDirection(-100, 72, 150), 0, 'la horizontal debe superar 1,4 veces la vertical');
  assert.equal(swipeDirection(-100, 71, 150), 1);
  assert.equal(swipeDirection(0, 200, 100), 0, 'vertical puro');
  assert.equal(swipeDirection(0, 0, 0), 0);
});

/* ── Hoja inferior (móvil): tres estados ───────────────────────────────────────────────────── */
test('hoja: los tres estados, en orden, y el botón recorre compacto → intermedio → expandido → compacto', () => {
  assert.deepEqual([...SHEET_STATES], ['compact', 'intermediate', 'expanded']);
  assert.equal(sheetStep('compact'), 'intermediate');
  assert.equal(sheetStep('intermediate'), 'expanded');
  assert.equal(sheetStep('expanded'), 'compact');
  assert.equal(sheetStep('desconocido'), 'compact', 'un estado inválido vuelve al compacto');
});

test('hoja: sin mensaje, autor ni álbum el estado intermedio no tiene nada que mostrar y se salta', () => {
  assert.equal(sheetStep('compact', false), 'expanded');
  assert.equal(sheetStep('expanded', false), 'compact');
  assert.equal(sheetStep('compact', true), 'intermediate');
});

test('hoja: un arrastre corto sube o baja UN escalón y un temblor no hace nada', () => {
  assert.equal(sheetDragAction(-60, 'compact'), 'intermediate');
  assert.equal(sheetDragAction(-28, 'compact'), 'intermediate');
  assert.equal(sheetDragAction(-60, 'intermediate'), 'expanded');
  assert.equal(sheetDragAction(60, 'expanded'), 'intermediate');
  assert.equal(sheetDragAction(60, 'intermediate'), 'compact');
  assert.equal(sheetDragAction(28, 'intermediate'), 'compact');
  assert.equal(sheetDragAction(-27, 'compact'), null);
  assert.equal(sheetDragAction(27, 'expanded'), null);
  assert.equal(sheetDragAction(0, 'intermediate'), null);
});

test('hoja: un arrastre largo (≥ 120 px) salta directamente al extremo', () => {
  assert.equal(sheetDragAction(-120, 'compact'), 'expanded');
  assert.equal(sheetDragAction(-300, 'compact'), 'expanded');
  assert.equal(sheetDragAction(120, 'expanded'), 'compact');
  assert.equal(sheetDragAction(300, 'intermediate'), 'compact');
  assert.equal(sheetDragAction(-119, 'compact'), 'intermediate', 'justo por debajo del umbral largo');
});

test('hoja: en los extremos no hay a dónde ir y un estado desconocido se ignora', () => {
  assert.equal(sheetDragAction(-80, 'expanded'), null, 'ya está expandida');
  assert.equal(sheetDragAction(-300, 'expanded'), null);
  assert.equal(sheetDragAction(80, 'compact'), null, 'ya está compacta');
  assert.equal(sheetDragAction(300, 'compact'), null);
  assert.equal(sheetDragAction(-80, 'otra'), null);
});

test('hoja: sin detalles el escalón intermedio se salta también al arrastrar', () => {
  assert.equal(sheetDragAction(-60, 'compact', false), 'expanded');
  assert.equal(sheetDragAction(60, 'expanded', false), 'compact');
  assert.equal(sheetDragAction(-60, 'compact', true), 'intermediate');
});

/* ── Posición al cambiar la lista con el visor abierto ─────────────────────────────────────── */
const lista = (...ids) => ids.map((id) => ({ id }));

test('posición: se queda en el mismo recuerdo aunque cambie su lugar en la lista', () => {
  assert.equal(positionAfterChange(lista(1, 2, 3, 4), '3', 0, undefined), 2);
  assert.equal(positionAfterChange(lista(9, 1, 2, 3, 4), '3', 2, undefined), 3, 'entró uno nuevo delante: el recuerdo se desplaza');
  assert.equal(positionAfterChange(lista(1, 3), '3', 2, undefined), 1, 'se borraron otros: sigue en el suyo');
});

test('posición: si el recuerdo mostrado ya no está, se queda en la misma posición o la más cercana', () => {
  assert.equal(positionAfterChange(lista(1, 2, 4, 5), '3', 2, undefined), 2, 'se borró el 3: aparece el siguiente');
  assert.equal(positionAfterChange(lista(1, 2), '3', 2, undefined), 1, 'se borró el último: retrocede al nuevo último');
  assert.equal(positionAfterChange(lista(7), '3', 5, undefined), 0, 'una sola foto');
});

test('posición: un índice explícito manda y siempre queda dentro de la lista', () => {
  assert.equal(positionAfterChange(lista(1, 2, 3), '1', 0, 2), 2);
  assert.equal(positionAfterChange(lista(1, 2, 3), '1', 0, 99), 2);
  assert.equal(positionAfterChange(lista(1, 2, 3), '1', 0, -5), 0);
  assert.equal(positionAfterChange(lista(1, 2, 3), '2', 0, 1.5), 1, 'un decimal no es un índice: se busca por id');
  assert.equal(positionAfterChange(lista(1, 2, 3), '2', 0, 'x'), 1);
  assert.equal(positionAfterChange([], '1', 0, 0), 0);
});

test('posición: los ids numéricos y de texto se tratan igual', () => {
  assert.equal(positionAfterChange([{ id: 10 }, { id: 11 }], '11', 0, undefined), 1);
  assert.equal(positionAfterChange([{ id: 'a' }, { id: 'b' }], 'b', 0, undefined), 1);
});
