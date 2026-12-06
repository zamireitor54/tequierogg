// Sonda de SOLO LECTURA del Supabase real (misión P01): ¿cuánto pesan de verdad las fotos y funcionan las transformaciones de imagen?
//
// Qué hace (y nada más):
//   1. GET /rest/v1/photos?select=id,url,path,created_at  → 6 más recientes + 6 más antiguas, con la clave pública del sitio
//      (lo mismo que hace el sitio al cargar; sin sesión, sin token de usuario).
//   2. HEAD de cada original → tipo, bytes, cabeceras de caché. NO descarga cuerpos de fotos.
//   3. HEAD con Prefer: count=exact para conocer cuántas fotos hay en total.
//   4. UNA petición de transformación pequeña (/render/image/public/… width=96) y otra de 480: sirven para saber si el plan las
//      permite. Si responden 200 se mide el tamaño y se descartan los bytes; no se guarda ninguna imagen.
// NO escribe, NO sube, NO borra, NO usa credenciales de usuario ni service_role, NO guarda URLs ni identificadores: solo imprime
// agregados (cuántas, tamaños, tipos, códigos de estado). Si la lectura anónima está denegada por RLS, lo dice y termina.
// Uso: node tools/perf/probe-storage-readonly.mjs
import { SUPABASE } from '../../app/config.js';

const H = { apikey: SUPABASE.publishableKey, Accept: 'application/json' };
const get = async (u, init = {}) => {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 20000);
  try { return await fetch(u, { ...init, signal: ctl.signal }); } finally { clearTimeout(t); }
};
const MB = (b) => +(b / 1048576).toFixed(2);
const med = (xs) => { const d = [...xs].sort((a, b) => a - b); return d.length ? d[Math.floor(d.length / 2)] : 0; };

const out = { checkedAt: new Date().toISOString() };
const rest = (order, limit) => get(`${SUPABASE.url}/rest/v1/photos?select=id,url,path,created_at&order=created_at.${order}&limit=${limit}`, { headers: H });

const recent = await rest('desc', 6);
out.rest = { status: recent.status };
if (!recent.ok) { console.log(JSON.stringify(out, null, 1)); console.log('La lectura anónima de `photos` no está disponible (RLS o red): no se puede medir sin sesión.'); process.exit(0); }
const rowsRecent = await recent.json();
const oldest = await rest('asc', 6);
const rowsOldest = oldest.ok ? await oldest.json() : [];
const rows = [...rowsRecent.map((r) => ({ ...r, group: 'recientes' })), ...rowsOldest.map((r) => ({ ...r, group: 'antiguas' }))].filter((r) => /^https?:\/\//.test(r.url || ''));

const cnt = await get(`${SUPABASE.url}/rest/v1/photos?select=id`, { method: 'HEAD', headers: { ...H, Prefer: 'count=exact', Range: '0-0' } });
out.totalPhotos = Number((cnt.headers.get('content-range') || '').split('/')[1]) || null;

const heads = [];
for (const r of rows) {
  try {
    const res = await get(r.url, { method: 'HEAD' });
    heads.push({ group: r.group, ok: res.ok, status: res.status, type: res.headers.get('content-type'), bytes: Number(res.headers.get('content-length')) || 0, cache: res.headers.get('cache-control'), v2: /(^|\/)v2-/.test(r.path || r.url), ext: (r.url.split('?')[0].split('.').pop() || '').toLowerCase() });
  } catch (e) { heads.push({ group: r.group, ok: false, status: 'error' }); }
}
const okHeads = heads.filter((h) => h.ok && h.bytes);
out.originals = {
  sampled: heads.length, reachable: okHeads.length,
  mb: { min: MB(Math.min(...okHeads.map((h) => h.bytes))), median: MB(med(okHeads.map((h) => h.bytes))), max: MB(Math.max(...okHeads.map((h) => h.bytes))) },
  byGroup: Object.fromEntries(['recientes', 'antiguas'].map((g) => { const xs = okHeads.filter((h) => h.group === g).map((h) => h.bytes); return [g, { n: xs.length, medianMB: MB(med(xs)) }]; })),
  types: [...new Set(heads.map((h) => h.type))], ext: [...new Set(heads.map((h) => h.ext))], statuses: [...new Set(heads.map((h) => h.status))],
  cacheControl: [...new Set(heads.map((h) => h.cache))], withDerivatives_v2: heads.filter((h) => h.v2).length,
};

// Transformaciones: una foto, dos anchos pequeños.
const sample = rows.find((r) => !/(^|\/)v2-/.test(r.path || r.url) && /\.(jpe?g|png|webp)(\?|$)/i.test(r.url)) || rows[0];
out.transform = [];
if (sample && sample.url.includes('/storage/v1/object/public/')) {
  const base = sample.url.replace('/storage/v1/object/public/', '/storage/v1/render/image/public/').split('?')[0];
  for (const w of [96, 480]) {
    const u = `${base}?width=${w}&height=${w * 4}&resize=contain&quality=70`;
    try {
      const res = await get(u, { headers: { Accept: 'image/webp,image/*' } });
      let bytes = 0; let errBody = '';
      if (res.ok) bytes = (await res.arrayBuffer()).byteLength; else errBody = (await res.text()).slice(0, 160).replace(/https?:\/\/\S+/g, '<url>');
      out.transform.push({ width: w, status: res.status, type: res.headers.get('content-type'), bytes, cache: res.headers.get('cache-control'), error: errBody || undefined });
    } catch (e) { out.transform.push({ width: w, status: 'error', error: String(e.message).slice(0, 80) }); }
  }
}
out.transformsAvailable = out.transform.length ? out.transform.every((t) => t.status === 200 && /image\//.test(t.type || '')) : null;
console.log(JSON.stringify(out, null, 1));
