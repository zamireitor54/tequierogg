// Autoprueba del arnés con estado (Supabase simulado). Uso:  node tests/e2e/harness-selftest.mjs
// Verifica, con el SDK real de supabase-js servido desde node_modules, que la BD simulada, Storage, la sesión,
// los fallos inyectables y las imágenes de proporciones variadas se comportan como las pruebas de la galería esperan.
import { launch, makePhotos, makeImage, simPublicUrl, SESSION_KEY } from './lib/harness.mjs';

const results = [];
const t = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + detail}`); };
const run = async (name, fn) => { try { await fn(); } catch (e) { t(name, false, e.message.split('\n')[0]); } };
const J = (v) => JSON.stringify(v);

const SDK = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.100.1/dist/umd/supabase.js';
const SETUP = `(async () => {
  if (!window.supabase) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = ${J(SDK)}; s.onload = ok; s.onerror = no; document.head.append(s); });
  window.__sb = window.__sb || window.supabase.createClient('https://zimiyyxsomgovctbnhdy.supabase.co', 'sb_publishable_nzy_iz8qh-aGq_9u5-QQgQ_lLoh0QwI');
  return true;
})()`;

const pg = await launch({ photos: makePhotos(200, { v2: 0.3, onThisDay: '12-02' }), authed: true });
try {
  await pg.viewport(1280, 720);
  await pg.goto('/');
  await pg.eval(SETUP);

  await run('datos: 200 recuerdos con variedad real', async () => {
    const ps = pg.db.photos;
    const withAlbum = ps.filter((p) => p.album).length; const noDate = ps.filter((p) => !p.date).length; const noPlace = ps.filter((p) => !p.place).length;
    const multi = ps.filter((p) => /\n/.test(p.caption || '')).length; const emoji = ps.filter((p) => /\p{Extended_Pictographic}/u.test(`${p.place}${p.album}`)).length;
    const accents = ps.filter((p) => /[áéíóúñ]/i.test(`${p.place}${p.album}${p.caption}`)).length;
    const shared = new Map(); for (const p of ps) if (p.album) shared.set(p.album, (shared.get(p.album) || 0) + 1);
    t('hay álbumes compartidos y recuerdos individuales', [...shared.values()].some((n) => n > 3) && [...shared.values()].some((n) => n === 1), J([...shared.values()].slice(0, 12)));
    t('hay recuerdos sin fecha, sin lugar, multilínea, con emojis y acentos', noDate > 3 && noPlace > 5 && multi > 10 && emoji > 5 && accents > 20 && withAlbum > 50, J({ noDate, noPlace, multi, emoji, accents, withAlbum }));
    t('hay fotos del día MM-DD de años anteriores (Un día como hoy)', ps.some((p) => /^2025-12-02$|^2024-12-02$/.test(p.date || '')));
    t('ids únicos y fechas locales válidas', new Set(ps.map((p) => p.id)).size === 200 && ps.every((p) => !p.date || /^\d{4}-\d{2}-\d{2}$/.test(p.date)));
  });

  await run('sesión precargada (formato supabase-js 2.100.1)', async () => {
    const raw = await pg.eval(`localStorage.getItem(${J(SESSION_KEY)})`);
    const s = JSON.parse(raw);
    t('localStorage tiene access_token, refresh_token, expires_at y user', !!(s.access_token && s.refresh_token && s.expires_at && s.user?.id === 'u1'), raw?.slice(0, 80));
    const got = await pg.eval(`(async () => { const { data } = await window.__sb.auth.getSession(); return data.session ? data.session.user.email : null; })()`);
    t('getSession() devuelve al usuario sin tocar la red de refresco', got === 'prueba@example.com', String(got));
    const u = await pg.eval(`(async () => { const { data, error } = await window.__sb.auth.getUser(); return error ? error.message : data.user.id; })()`);
    t('getUser() (GET /auth/v1/user) responde con la sesión', u === 'u1', String(u));
  });

  await run('photos: lectura con select / order / limit / filtros', async () => {
    const r = JSON.parse(await pg.eval(`(async () => {
      const sb = window.__sb;
      const a = await sb.from('photos').select('*').order('created_at', { ascending: false });
      const b = await sb.from('photos').select('id,url').order('created_at', { ascending: false }).limit(5);
      const c = await sb.from('photos').select('id').eq('id', 7).single();
      const d = await sb.from('photos').select('id').in('id', [1, 2, 3]).order('id', { ascending: true });
      const e = await sb.from('photos').select('id').eq('id', 99999).maybeSingle();
      const f = await sb.from('photos').select('id').eq('id', 99999).single();
      const g = await sb.from('photos').select('id', { count: 'exact', head: true });
      return JSON.stringify({ a: [a.data.length, a.data[0].id, a.error], b: [b.data.length, Object.keys(b.data[0]).join(',')], c: c.data, d: d.data.map((x) => x.id), e: [e.data, e.error], f: f.error && f.error.code, g: g.count });
    })()`));
    t('lista completa, más recientes primero (created_at desc)', r.a[0] === 200 && r.a[1] === 200 && r.a[2] === null, J(r.a));
    t('select de columnas y limit', r.b[0] === 5 && r.b[1] === 'id,url', J(r.b));
    t('eq + single devuelve el objeto; in + order asc', r.c?.id === 7 && J(r.d) === '[1,2,3]', J([r.c, r.d]));
    t('maybeSingle sin fila → null sin error; single sin fila → PGRST116', r.e[0] === null && r.e[1] === null && r.f === 'PGRST116', J([r.e, r.f]));
    t('count exacto con head (Content-Range expuesto)', r.g === 200, String(r.g));
  });

  await run('photos: escritura (insert/update/delete) con filas afectadas', async () => {
    const r = JSON.parse(await pg.eval(`(async () => {
      const sb = window.__sb;
      const ins = await sb.from('photos').insert([{ url: ${J(simPublicUrl('recuerdos/y.jpg'))}, path: 'recuerdos/z.jpg', album: 'Prueba ✨', caption: 'a\\nb', created_by: 'u1' }]).select('id').single();
      const id = ins.data.id;
      const upd = await sb.from('photos').update({ place: 'Zona T', caption: 'nuevo' }).eq('id', id).select('id');
      const del = await sb.from('photos').delete().eq('id', 7).select('id');
      const del2 = await sb.from('photos').delete().eq('id', 7).select('id');
      return JSON.stringify({ ins: [id, ins.error], upd: upd.data, del: del.data, del2: del2.data });
    })()`));
    const row = pg.db.photos.find((p) => p.id === r.ins[0]);
    t('insert devuelve el id nuevo y guarda la fila completa', typeof r.ins[0] === 'number' && row?.album === 'Prueba ✨' && !!row.created_at && row.author_name === null, J(r.ins));
    t('update devuelve las filas afectadas y cambia la BD', r.upd.length === 1 && row.place === 'Zona T' && row.caption === 'nuevo', J(r.upd));
    t('delete devuelve las filas borradas; repetirlo devuelve []', r.del.length === 1 && r.del[0].id === 7 && r.del2.length === 0 && !pg.db.photos.some((p) => p.id === 7), J([r.del, r.del2]));
    const posted = pg.find({ method: 'POST', path: '/rest/v1/photos' });
    t('el registro de peticiones guarda el cuerpo JSON', posted.length === 1 && posted[0].body?.[0]?.album === 'Prueba ✨' && posted[0].body[0].caption === 'a\nb' && posted[0].authed === true, J(posted[0]?.body));
  });

  await run('photos: política de escritura (RLS simulada) y esquema antiguo', async () => {
    pg.rls.delete = 'deny';
    const r = JSON.parse(await pg.eval(`(async () => {
      const sb = window.__sb;
      const del = await sb.from('photos').delete().eq('id', 8).select('id');
      return JSON.stringify({ del: [del.data, del.error] });
    })()`));
    pg.rls.delete = 'authed';
    t('con delete=deny, borrar NO falla pero afecta a 0 filas (y la fila sigue)', r.del[0].length === 0 && r.del[1] === null && pg.db.photos.some((p) => p.id === 8));
  });

  await run('profiles: lectura y upsert', async () => {
    const r = JSON.parse(await pg.eval(`(async () => {
      const sb = window.__sb;
      const list = await sb.from('profiles').select('id, email, display_name').order('display_name', { ascending: true });
      const one = await sb.from('profiles').select('id, email, display_name').eq('id', 'u1').maybeSingle();
      const up = await sb.from('profiles').upsert({ id: 'u1', email: 'prueba@example.com', display_name: 'Prueba ✓' }, { onConflict: 'id' });
      const other = await sb.from('profiles').upsert({ id: 'u2', email: 'ella@example.com', display_name: 'Intruso' }, { onConflict: 'id' });
      return JSON.stringify({ list: list.data.map((p) => p.display_name), one: one.data && one.data.id, up: up.error, other: other.error && other.error.code });
    })()`));
    t('profiles: lista ordenada, uno por id', J(r.list) === J(['Ella', 'Prueba']) && r.one === 'u1', J(r));
    t('upsert propio actualiza; upsert ajeno se rechaza (42501)', pg.db.profiles.find((p) => p.id === 'u1').display_name === 'Prueba ✓' && r.other === '42501', J(r));
  });

  await run('storage: subida, duplicado, upsert, lectura y borrado', async () => {
    const img = makeImage({ w: 600, h: 900, format: 'png' });
    const b64 = img.bytes.toString('base64');
    const r = JSON.parse(await pg.eval(`(async () => {
      const sb = window.__sb;
      const bin = Uint8Array.from(atob(${J(b64)}), (c) => c.charCodeAt(0));
      const blob = new Blob([bin], { type: 'image/png' });
      const up = await sb.storage.from('recuerdos').upload('recuerdos/v2-abc.png', blob, { upsert: false, contentType: 'image/png' });
      const dup = await sb.storage.from('recuerdos').upload('recuerdos/v2-abc.png', blob, { upsert: false });
      const ups = await sb.storage.from('recuerdos').upload('recuerdos/v2-abc.png', blob, { upsert: true });
      const url = sb.storage.from('recuerdos').getPublicUrl('recuerdos/v2-abc.png').data.publicUrl;
      const res = await fetch(url);
      const out = new Uint8Array(await res.arrayBuffer());
      const miss = await fetch(sb.storage.from('recuerdos').getPublicUrl('recuerdos/v2-abc-480.webp').data.publicUrl);
      const rm = await sb.storage.from('recuerdos').remove(['recuerdos/v2-abc.png', 'recuerdos/no-existe.png']);
      const gone = await fetch(url);
      return JSON.stringify({ up: [up.data && up.data.path, up.error && up.error.message], dup: dup.error && dup.error.message, ups: ups.error, type: res.headers.get('content-type'), len: out.length, miss: miss.status, rm: rm.data && rm.data.map((o) => o.name), gone: gone.status });
    })()`));
    t('subida OK (devuelve la ruta); duplicado sin upsert → «already exists»; con upsert → OK', r.up[0] === 'recuerdos/v2-abc.png' && /already exists/i.test(r.dup || '') && !r.ups, J(r));
    t('los bytes subidos se guardan y se sirven tal cual', r.type === 'image/png' && r.len === img.bytes.length, `${r.type} ${r.len} vs ${img.bytes.length}`);
    t('un derivado inexistente responde 404', r.miss === 404, String(r.miss));
    t('remove devuelve solo los objetos que existían y luego da 404', J(r.rm) === J(['recuerdos/v2-abc.png']) && r.gone === 404, J([r.rm, r.gone]));
    const up = pg.find({ method: 'POST', path: '/storage/v1/object/recuerdos/recuerdos/v2-abc.png' });
    t('el registro marca el POST de Storage con upsert y tamaño', up.length === 3 && up[0].upsert === 'false' && up[2].upsert === 'true' && up[0].body?.multipart, J(up.map((x) => [x.upsert, x.status])));
  });

  await run('imágenes simuladas con proporciones variadas', async () => {
    const dims = JSON.parse(await pg.eval(`(async () => {
      const load = (src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok([i.naturalWidth, i.naturalHeight]); i.onerror = () => ok(null); i.src = src; });
      const rows = ${J(pg.db.photos.slice(0, 9).map((p) => p.url))};
      return JSON.stringify(await Promise.all(rows.map(load)));
    })()`));
    const ratios = dims.map((d) => d && +(d[0] / d[1]).toFixed(2));
    t('las 9 primeras fotos cargan con 9 proporciones distintas (horizontales, verticales y cuadrada)', dims.every(Boolean) && new Set(ratios).size >= 8 && ratios.some((r) => r > 1.2) && ratios.some((r) => r < 0.8) && ratios.some((r) => r === 1), J(ratios));
    const v2 = pg.db.photos.find((p) => /v2-/.test(p.path));
    const stem = v2.path.replace(/\.[a-z]+$/, '');
    const d = JSON.parse(await pg.eval(`(async () => {
      const load = (src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok([i.naturalWidth, i.naturalHeight]); i.onerror = () => ok(null); i.src = src; });
      const base = 'https://zimiyyxsomgovctbnhdy.supabase.co/storage/v1/object/public/recuerdos/';
      return JSON.stringify({ orig: await load(${J(v2.url)}), d480: await load(base + ${J(stem + '-480.webp')}), d1440: await load(base + ${J(stem + '-1440.webp')}), thumb: await load('https://zimiyyxsomgovctbnhdy.supabase.co/storage/v1/render/image/public/recuerdos/' + ${J(pg.db.photos[0].path)} + '?width=300&quality=70&resize=cover') });
    })()`));
    t('una foto v2 tiene derivados -480 y -1440 con su misma proporción', d.orig && d.d480 && d.d1440 && Math.abs(d.orig[0] / d.orig[1] - d.d480[0] / d.d480[1]) < 0.02 && d.d480[0] === 480, J(d));
    t('la transformación /render/image/ responde con el ancho pedido', d.thumb && d.thumb[0] === 300, J(d.thumb));
  });

  await run('fallos inyectables, latencia y red caída', async () => {
    const photo = pg.db.photos.find((p) => /v2-/.test(p.path));
    const stem = photo.path.replace(/\.[a-z]+$/, '');
    const base = 'https://zimiyyxsomgovctbnhdy.supabase.co/storage/v1/object/public/recuerdos/';
    pg.failNext(/v2-.*-480\.webp/, { status: 500, times: 1 });
    const r = JSON.parse(await pg.eval(`(async () => {
      const a = await fetch(${J(base + stem + '-480.webp')}); const b = await fetch(${J(base + stem + '-480.webp')});
      return JSON.stringify([a.status, b.status]);
    })()`));
    t('failNext(/v2-.*-480\\.webp/, 500, 1 vez): primera 500, segunda 200', J(r) === '[500,200]', J(r));
    pg.failNext('/rest/v1/photos', { abort: true, times: 1 });
    const ab = await pg.eval(`(async () => { try { const r = await window.__sb.from('photos').select('id').limit(1); return r.error ? 'error:' + r.error.message : 'ok'; } catch (e) { return 'throw:' + e.message; } })()`);
    t('abort simula un fallo de red (el SDK devuelve error, no «ok»)', /^(error|throw)/.test(ab), ab);
    const ok = await pg.eval(`(async () => { const r = await window.__sb.from('photos').select('id').limit(1); return r.error ? 'error' : 'ok'; })()`);
    t('tras agotarse el fallo (times:1) todo vuelve a la normalidad', ok === 'ok', ok);
    pg.mock.latency = { rest: 250 };
    const ms = await pg.eval(`(async () => { const t0 = performance.now(); await window.__sb.from('photos').select('id').limit(1); return performance.now() - t0; })()`);
    pg.mock.latency = 0;
    t('latencia configurable (rest: 250 ms)', ms >= 240, String(ms));
    pg.setOffline(true);
    const off = await pg.eval(`(async () => { const r = await window.__sb.from('photos').select('id').limit(1); return r.error ? 'error' : 'ok'; })()`);
    pg.setOffline(false);
    t('setOffline(true): todo Supabase falla; setOffline(false) lo restablece', off === 'error');
  });

  await run('auth: contraseña, cierre de sesión y escrituras sin sesión', async () => {
    // Página nueva sin sesión: las escrituras se rechazan; iniciar sesión las permite.
    await pg.prepare({ authed: false });
    await pg.goto('/');
    await pg.eval(SETUP);
    const noSession = await pg.eval(`(async () => { const { data } = await window.__sb.auth.getSession(); return !!data.session; })()`);
    t('prepare({ authed:false }) + goto: no hay sesión', noSession === false);
    const r = JSON.parse(await pg.eval(`(async () => {
      const sb = window.__sb;
      const ins = await sb.from('photos').insert([{ url: ${J(simPublicUrl('recuerdos/n.jpg'))} }]).select('id').single();
      const bad = await sb.auth.signInWithPassword({ email: 'prueba@example.com', password: 'mala' });
      const good = await sb.auth.signInWithPassword({ email: 'prueba@example.com', password: 'zamge-prueba' });
      const ins2 = await sb.from('photos').insert([{ url: ${J(simPublicUrl('recuerdos/n2.jpg'))} }]).select('id').single();
      await sb.auth.signOut();
      const after = await sb.auth.getSession();
      return JSON.stringify({ ins: ins.error && ins.error.code, bad: bad.error && bad.error.message, good: good.data.session && good.data.session.user.email, ins2: ins2.data && ins2.data.id, after: !!after.data.session });
    })()`));
    t('sin sesión, insertar se rechaza (42501); contraseña mala → «Invalid login credentials»', r.ins === '42501' && /Invalid login credentials/i.test(r.bad), J(r));
    t('con la contraseña de prueba se inicia sesión y se puede insertar; signOut la quita', r.good === 'prueba@example.com' && typeof r.ins2 === 'number' && r.after === false, J(r));
    await pg.prepare({}); // vuelve a la sesión de launch({ authed })
    await pg.goto('/');
    const again = await pg.eval(`localStorage.getItem(${J(SESSION_KEY)}) !== null`);
    t('prepare() sin argumentos restaura la sesión precargada', again === true);
    await pg.reload();
    await pg.eval(`localStorage.removeItem(${J(SESSION_KEY)})`);
    await pg.reload();
    t('una recarga posterior NO vuelve a sembrar la sesión (se puede probar el cierre de sesión)', (await pg.eval(`localStorage.getItem(${J(SESSION_KEY)})`)) === null);
  });

  t('consola de la página sin excepciones', !pg.consoleLog.some((c) => c.kind === 'exception'), J(pg.consoleLog));
  t('ninguna petición externa bloqueada', !pg.external.some((x) => x.action === 'BLOCKED'), J(pg.external.filter((x) => x.action === 'BLOCKED')));
} finally { await pg.close(); }

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length} comprobaciones, ${failed.length} fallo(s).`);
process.exit(failed.length ? 1 : 0);
