// «Mi pequeño rincón» en Chrome con TODO simulado (Supabase y el servidor de Vercel; datos inventados): quién ve qué (lo decide la base, aquí
// simulada), interruptores de lo compartido, actividad honesta (abrir ≠ leer), editor de palabras (borrador, publicar, vista previa con el
// lector de Cartas sin marcar nada como leído), detalles con aviso, espacio digital con «No disponible», la experiencia de un detalle y móvil.
// Uso: bash tools/chrome-lock.sh node tests/e2e/rincon.mjs   (ZAMGE_SHOTS=1 guarda capturas en .artifacts/)
import { launch, outDir } from './lib/harness.mjs';

const OUT = outDir('rincon');
const results = [];
const t = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + String(detail).slice(0, 400)}`); };
const run = async (name, fn) => { try { await fn(); } catch (e) { t(name, false, e.message.split('\n')[0]); } };

const AUTOR = { id: 'u-autor', email: 'autor@example.com', displayName: 'Sol Prueba' };
const ELLA = { id: 'u-ella', email: 'ella@example.com', displayName: 'Luna Prueba' };
const DETAIL_ID = '11111111-2222-4333-8444-555555555555';
const NOW = '2026-12-06T15:00:00Z';

// Base simulada del rincón: lo que la base real decide con RLS y funciones, aquí con reglas mínimas y registro de llamadas.
const state = { sharing: [{ user_id: 'u-ella', share_opens: true, share_reads: true, share_read_times: false, receive_details: true }], batches: [], upserts: [], seen: [], details: [] };
const activity = [
  { kind: 'open', ref: 'c1-200', day: '2026-06-03', occurred_at: '2026-06-03T12:00:00Z', detail: {} },
  { kind: 'open', ref: 'c1-200', day: '2026-06-03', occurred_at: '2026-06-03T13:00:00Z', detail: {} },
  { kind: 'read', ref: 'c1-201', day: '2026-06-04', occurred_at: null, detail: {} },
];
const rest = (rec, user, name) => {
  const me = user?.id || null;
  const body = rec.json;
  const query = Object.fromEntries(new URLSearchParams(rec.search || ''));
  if (name === 'rpc/zamge_is_author') return { body: me === AUTOR.id };
  if (name === 'rpc/rincon_partner_activity') return { body: me ? activity : [] };
  if (name === 'rpc/content_effective') return { body: [] };
  if (name === 'rpc/content_publish_batch') {
    if (me !== AUTOR.id) return { status: 403, body: { code: '42501', message: 'solo el autor' } };
    state.batches.push(body?.items || []);
    return { body: (body?.items || []).map((_, i) => `aaaaaaaa-bbbb-4ccc-8ddd-${String(state.batches.length * 10 + i).padStart(12, '0')}`) };
  }
  if (name === 'couple_sharing') {
    if (rec.method === 'POST') { state.upserts.push(body); const i = state.sharing.findIndex((r) => r.user_id === body.user_id); if (i >= 0) state.sharing[i] = { ...state.sharing[i], ...body }; else state.sharing.push(body); return { status: 201, body: null }; }
    return { body: me ? state.sharing : [] };
  }
  if (name === 'content_revisions') return { body: me === AUTOR.id ? [] : [] };
  if (name === 'shared_activity') return { body: [] };
  if (name === 'love_details') {
    if (rec.method === 'PATCH') { state.seen.push(query); return { body: [] }; }
    const all = [{ id: DETAIL_ID, from_user: AUTOR.id, to_user: ELLA.id, kind: 'besito', note: '[PRUEBA] una nota inventada', created_at: '2026-12-06T14:00:00Z', seen_at: null }];
    const mine = all.filter((d) => d.from_user === me || d.to_user === me);
    if (query.id) return { body: mine.filter((d) => `eq.${d.id}` === query.id) };
    return { body: mine };
  }
  return null;
};
const api = ({ method, path, body, authorization }) => {
  if (!authorization.startsWith('Bearer ')) return { status: 401, body: { error: 'Necesitas iniciar sesión.', code: 'sin_sesion' } };
  if (method === 'POST' && path === '/api/detalles') { state.details.push(body); return { body: { id: DETAIL_ID, delivered: 1 } }; }
  if (method === 'GET' && path === '/api/rincon/espacio') {
    return { body: {
      usage: { buckets: [{ bucket: 'recuerdos', files: 54, bytes: 15718048 }, { bucket: 'voz', files: 48, bytes: 18378912 }], types: [{ bucket: 'voz', ext: 'm4a', files: 1, bytes: 14144168 }], database_bytes: 14101651, counts: { photos: 54, albums: 3, notes: 12 }, measured_at: NOW },
      limits: { checkedOn: '2026-12-06', supabase: { storageBytes: 1024 ** 3, databaseBytes: 500 * 1024 ** 2, egressBytesPerMonth: 5 * 1024 ** 3, cachedEgressBytesPerMonth: 5 * 1024 ** 3, maxUploadBytes: 50 * 1024 ** 2 }, vercel: { fastDataTransferBytesPerMonth: 100 * 1024 ** 3, functionInvocationsPerMonth: 1000000 } },
      unavailable: ['egress', 'vercel_usage'], cached: false,
    } };
  }
  return null;
};

const pg = await launch({ authed: AUTOR, profiles: [{ id: AUTOR.id, email: AUTOR.email, display_name: AUTOR.displayName }, { id: ELLA.id, email: ELLA.email, display_name: ELLA.displayName }], rest, api, push: 'ok' });
const ev = (s) => pg.eval(s);
const json = (s) => ev(`JSON.stringify(${s})`).then(JSON.parse);
const overflow = () => ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
const small = (sel) => json(`[...document.querySelectorAll(${JSON.stringify(sel)})].filter((e) => e.getClientRects().length).map((e) => { const r = e.getBoundingClientRect(); return [e.className, Math.round(r.width), Math.round(r.height)]; }).filter(([, w, h]) => w < 44 || h < 44)`);
const open = async (hash, sel, ms = 20000) => { await pg.goto(`/${hash}`); await pg.waitFor(`document.querySelector(${JSON.stringify(sel)})`, ms); await pg.sleep(300); };

await pg.viewport(390, 844, { mobile: true });
await pg.prepare({ now: NOW, authed: AUTOR });

await run('autor: «Mi pequeño rincón» con sus cuatro áreas (el papel lo responde la base)', async () => {
  await open('#/rincon', '.rc-area[data-area="actividad"] .rc-switch');
  const r = await json(`({ title: document.querySelector('.rc-title')?.textContent, tabs: [...document.querySelectorAll('.rc-tab')].map((a) => a.textContent) })`);
  t('título del autor', r.title === 'Mi pequeño rincón.', r.title);
  t('cuatro áreas', r.tabs.length === 4 && r.tabs.includes('Mis palabras para ella') && r.tabs.includes('Nuestro espacio digital'), J(r.tabs));
});

await run('actividad: lo que comparte la otra persona, honesto (abrir no es leer)', async () => {
  const r = await json(`({ chips: [...document.querySelectorAll('.rc-theirs .rc-chip')].map((c) => c.textContent), switches: document.querySelectorAll('.rc-share .rc-switch').length, text: document.querySelector('.rc-area').textContent })`);
  t('siete interruptores propios', r.switches === 7, r.switches);
  t('se ve qué comparte la otra cuenta', r.chips.includes('Qué abro y cuántas veces') && r.chips.includes('Mensajes que confirmo como leídos'), J(r.chips));
  t('sin datos de un día: «Sin información compartida»', r.text.includes('Sin información compartida'));
  t('la carta narrada sin compartir lo dice', r.text.includes('no comparte su avance de la carta'));
  pg.clearRequests();
  await pg.click('.rc-share .rc-switch:nth-child(6) .rc-switch__track');
  await pg.waitFor(`document.querySelector('.rc-share .rc-status')?.textContent.length > 0`, 6000);
  const up = state.upserts.at(-1);
  t('al encender una opción se guarda SOLO en la fila propia', up?.user_id === AUTOR.id && up.share_visits === true, J(up));
  t('sin desborde a 390 px (actividad)', (await overflow()) <= 0);
  t('áreas táctiles ≥ 44 px (pestañas y botones)', (await small('.rc-tab, .rc-btn, .rc-link')).length === 0, J(await small('.rc-tab, .rc-btn, .rc-link')));
  await pg.shot(`${OUT}/390-actividad.png`, { full: true });
});

await run('mis palabras: calendario, editor, borrador y publicación como revisiones (los originales no se tocan)', async () => {
  await open('#/rincon?area=palabras', '.rc-cal__grid .rc-cal__day');
  t('sin desborde a 390 px (palabras)', (await overflow()) <= 0);
  t('días del calendario ≥ 44 px', (await small('.rc-cal__day')).length === 0, J(await small('.rc-cal__day')));
  await pg.shot(`${OUT}/390-palabras.png`, { full: true });
  // Un día del primer capítulo (texto histórico del repositorio): buscar «Día 200» por fecha.
  await ev(`(() => { const s = document.querySelector('.rc-search input[type=search]') || document.querySelector('.rc-search__bar input'); s.value = ''; })()`);
  await ev(`(() => { const sel = document.querySelector('.rc-search__bar select'); sel.value = 'chapter-one'; sel.dispatchEvent(new Event('change')); })()`);
  await pg.waitFor(`document.querySelectorAll('.rc-results .rc-word').length > 100`, 8000);
  const count = await ev(`document.querySelectorAll('.rc-results .rc-word').length`);
  t('la colección del primer capítulo se lista completa (hasta 120 visibles)', count === 120, count);
  await pg.click('.rc-results .rc-word:nth-child(1) .rc-word__open');
  await pg.waitFor(`document.querySelector('dialog.rc-editor[open] textarea')`, 6000);
  const ed = await json(`({ date: document.querySelector('dialog.rc-editor input[type=date]')?.disabled, body: document.querySelector('dialog.rc-editor textarea').value.length, modes: document.querySelectorAll('dialog.rc-editor .rc-radio').length, swap: !!document.querySelector('dialog.rc-editor .rc-ed__swap') })`);
  t('un mensaje diario cambia de día solo intercambiándose (fecha bloqueada + intercambio)', ed.date === true && ed.swap, J(ed));
  t('el texto llega al editor y hay modos de publicación', ed.body > 20 && ed.modes >= 2, J(ed));
  t('el editor no desborda a 390 px', (await ev(`(() => { const d = document.querySelector('dialog.rc-editor'); return d.scrollWidth - d.clientWidth; })()`)) <= 0);
  await pg.shot(`${OUT}/390-editor.png`);
  await ev(`(() => { const a = document.querySelector('dialog.rc-editor textarea'); a.value = '[PRUEBA] texto editado en la prueba'; a.dispatchEvent(new Event('input')); })()`);
  pg.clearRequests();
  await pg.click('dialog.rc-editor .rc-ed__actions .rc-btn--quiet:first-child');   // Vista previa
  await pg.waitFor(`document.querySelector('dialog.lt-reader[open]')`, 8000);
  await pg.sleep(400);
  const pv = await json(`({ text: document.querySelector('dialog.lt-reader').textContent.includes('[PRUEBA] texto editado'), acts: !!document.querySelector('dialog.lt-reader .lt-acts:not([hidden])') })`);
  t('vista previa con el MISMO lector de Cartas', pv.text, J(pv));
  t('la vista previa no ofrece «Ya la leí» ni escribe lecturas', !pv.acts && pg.writes().length === 0, J(pg.writes().map((w) => w.path)));
  const back = await ev(`document.querySelector('dialog.lt-reader .lt-reader__back')?.textContent`);
  t('el lector dice «Volver al editor»', back === 'Volver al editor', back);
  await pg.click('dialog.lt-reader .lt-reader__back');
  await pg.waitFor(`!document.querySelector('dialog.lt-reader[open]') && !!document.querySelector('dialog.rc-editor[open]')`, 4000);
  await pg.click('dialog.rc-editor .rc-ed__actions .rc-btn--quiet:nth-child(2)');   // Guardar borrador
  await pg.waitFor(`!document.querySelector('dialog.rc-editor[open]')`, 6000);
  const draft = state.batches.at(-1)?.[0];
  t('borrador = revisión nueva en estado draft con el mismo id', draft?.status === 'draft' && /^c1-\d{3}$/.test(draft.content_id) && draft.body.startsWith('[PRUEBA]'), J(draft));
  await pg.click('.rc-results .rc-word:nth-child(2) .rc-word__open');
  await pg.waitFor(`document.querySelector('dialog.rc-editor[open] textarea')`, 6000);
  await ev(`(() => { const a = document.querySelector('dialog.rc-editor textarea'); a.value = a.value + ' [PRUEBA] corrección'; a.dispatchEvent(new Event('input')); })()`);
  await pg.click('dialog.rc-editor .rc-btn--primary');
  await pg.waitFor(`!document.querySelector('dialog.rc-editor[open]')`, 6000);
  const pub = state.batches.at(-1)?.[0];
  t('publicar en silencio = revisión publicada, sin aviso', pub?.status === 'published' && pub.notify === 'silent' && !pub.publish_at, J(pub));
  t('ningún aviso enviado al publicar en silencio', !pg.pushCalls.some((c) => c.path === '/api/rincon/avisar'));
});

await run('detalles: se envían por el servidor con la sesión y llegan con aviso', async () => {
  await open('#/rincon?area=detalles', '.rc-detail-btn');
  await pg.click('.rc-detail-btn:nth-child(1)');
  await pg.waitFor(`/en camino/.test(document.querySelector('.rc-send .rc-status')?.textContent || '')`, 6000);
  t('POST /api/detalles con el tipo elegido', state.details.at(-1)?.kind === 'abracito', J(state.details));
  t('lleva la sesión (Bearer)', pg.pushCalls.some((c) => c.path === '/api/detalles' && c.authorization.startsWith('Bearer ')));
  t('sin desborde a 390 px (detalles)', (await overflow()) <= 0);
  await pg.shot(`${OUT}/390-detalles.png`, { full: true });
});

await run('espacio digital: cifras del servidor y «No disponible» donde no se puede medir', async () => {
  await open('#/rincon?area=espacio', '.rc-usage__big', 12000);
  const txt = await ev(`document.querySelector('.rc-area').textContent`);
  t('archivos y base de datos con su límite', /32,5 MB/.test(txt) && /1,0 GB/.test(txt) && /13,4 MB/.test(txt) && /500,0 MB/.test(txt), txt.slice(0, 300));
  t('transferencia: «No disponible» (no se inventa)', (txt.match(/No disponible/g) || []).length >= 2);
  t('límites no se suman (se dice)', /no se suman/.test(txt));
  t('sin desborde a 390 px (espacio)', (await overflow()) <= 0);
  await pg.shot(`${OUT}/390-espacio.png`, { full: true });
});

await run('un detalle recibido: la experiencia se abre desde su enlace y queda vista', async () => {
  await pg.prepare({ now: NOW, authed: ELLA });
  await open(`#/detalle?id=${DETAIL_ID}`, 'dialog.rc-detail[open] .rc-detail__title', 15000);
  await pg.sleep(300);
  const r = await json(`({ title: document.querySelector('.rc-detail__title').textContent, note: document.querySelector('.rc-detail__note')?.textContent, from: document.querySelector('.rc-detail__from').textContent })`);
  t('sin «null» en la experiencia', !/null|undefined/.test(await ev(`document.querySelector('.rc-detail__box').textContent`)));
  t('título, quién lo envió y SU nota', r.title.startsWith('Un besito') && r.note === '[PRUEBA] una nota inventada' && r.from.startsWith('Sol'), J(r));
  await pg.waitFor(`true`, 500);
  t('quien lo recibe lo marca como visto (PATCH love_details)', state.seen.length >= 1, J(state.seen));
  await pg.shot(`${OUT}/390-detalle.png`);
  await pg.press('Escape'); await pg.sleep(400);
});

await run('la otra cuenta: «Nuestro rincón», sin Mis palabras ni espacio (aunque escriba la ruta)', async () => {
  await open('#/rincon?area=palabras', '.rc-area');
  const r = await json(`({ title: document.querySelector('.rc-title')?.textContent, tabs: [...document.querySelectorAll('.rc-tab')].map((a) => a.textContent), area: document.querySelector('.rc-area')?.dataset.area })`);
  t('dos áreas y vuelve a Actividad', r.tabs.length === 2 && r.area === 'actividad' && r.title === 'Nuestro rincón.', J(r));
});

await run('sin sesión: el rincón es privado', async () => {
  await pg.prepare({ now: NOW, authed: false });
  await open('#/rincon', '.rc-gate');
  t('pide entrar y no muestra nada', (await ev(`document.querySelectorAll('.rc-card').length`)) === 0);
});

await run('escritorio 1440: rejilla sin desborde', async () => {
  await pg.viewport(1440, 900);
  await pg.prepare({ now: NOW, authed: AUTOR });
  for (const area of ['actividad', 'palabras', 'detalles', 'espacio']) {
    await open(`#/rincon?area=${area}`, `.rc-area[data-area="${area}"] .rc-card`, 15000);
    t(`1440 sin desborde (${area})`, (await overflow()) <= 0);
    t(`ningún «null» escrito como texto (${area})`, !/null|undefined|NaN/.test(await ev(`document.querySelector('.rc-area').textContent`)));
    await pg.shot(`${OUT}/1440-${area}.png`, { full: true });
  }
  await open('#/mas', '.wd-space__list');
  const row = await json(`[...document.querySelectorAll('.wd-space__list .wd-row')].map((a) => a.getAttribute('href'))`);
  t('Más tiene «Mi pequeño rincón» y sus filas en una línea', row[0] === '#/rincon' && row.length === 4, J(row));
});

function J(v) { return JSON.stringify(v); }
await pg.close();
const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed}/${results.length} comprobaciones correctas`);
process.exit(failed ? 1 : 0);
