// Segunda sonda de SOLO LECTURA (misión P01): cabeceras de caché reales del original y de la transformación, revalidación con ETag y
// si la foto MÁS PESADA se transforma sin error (si no, el «plan B» de services/photos.js apaga las miniaturas de toda la app 24 h).
// Peticiones: lectura anónima de 54 filas (id, url, path), HEAD de cada original, y para 2 fotos: GET con Range de 1 byte, GET condicional
// (If-None-Match) y la transformación a 480 px (se descartan los bytes). No guarda URLs ni identificadores. No escribe nada.
// Uso: node tools/perf/probe-storage-headers.mjs
import { SUPABASE } from '../../app/config.js';

const H = { apikey: SUPABASE.publishableKey, Accept: 'application/json' };
const get = async (u, init = {}) => { const c = new AbortController(); const t = setTimeout(() => c.abort(), 25000); try { return await fetch(u, { ...init, signal: c.signal }); } finally { clearTimeout(t); } };
const pick = (res, names) => Object.fromEntries(names.map((n) => [n, res.headers.get(n)]).filter(([, v]) => v !== null));
const MB = (b) => +(b / 1048576).toFixed(2);

const r = await get(`${SUPABASE.url}/rest/v1/photos?select=url,path&order=created_at.desc&limit=100`, { headers: H });
if (!r.ok) { console.log('lectura anónima no disponible', r.status); process.exit(0); }
const rows = (await r.json()).filter((x) => /^https?:\/\//.test(x.url));
const sized = [];
for (const x of rows) { try { const h = await get(x.url, { method: 'HEAD' }); sized.push({ url: x.url, bytes: Number(h.headers.get('content-length')) || 0, type: h.headers.get('content-type') }); } catch { /* sin respuesta */ } }
const bytes = sized.map((s) => s.bytes).sort((a, b) => a - b);
const total = bytes.reduce((a, b) => a + b, 0);
const out = {
  photos: sized.length, totalMB: MB(total), meanMB: MB(total / Math.max(1, sized.length)),
  percentilesMB: { p10: MB(bytes[Math.floor(bytes.length * 0.1)]), p50: MB(bytes[Math.floor(bytes.length * 0.5)]), p90: MB(bytes[Math.floor(bytes.length * 0.9)]), max: MB(bytes.at(-1)) },
  over1MB: sized.filter((s) => s.bytes > 1048576).length, over2MB: sized.filter((s) => s.bytes > 2097152).length, over4MB: sized.filter((s) => s.bytes > 4194304).length,
  types: Object.fromEntries([...new Set(sized.map((s) => s.type))].map((t) => [t, sized.filter((s) => s.type === t).length])),
};

const heaviest = [...sized].sort((a, b) => b.bytes - a.bytes)[0];
const lightest = [...sized].sort((a, b) => a.bytes - b.bytes)[0];
out.probes = [];
for (const [label, s] of [['más pesada', heaviest], ['más ligera', lightest]]) {
  if (!s) continue;
  const p = { label, originalMB: MB(s.bytes) };
  const first = await get(s.url, { headers: { Range: 'bytes=0-0' } });
  p.rangeGet = { status: first.status, ...pick(first, ['cache-control', 'accept-ranges', 'content-range', 'etag', 'last-modified', 'age', 'cf-cache-status', 'x-cache', 'vary']) };
  await first.arrayBuffer();
  const etag = first.headers.get('etag');
  if (etag) { const cond = await get(s.url, { headers: { 'If-None-Match': etag, Range: 'bytes=0-0' } }); p.conditional = { status: cond.status, ...pick(cond, ['cache-control', 'cf-cache-status', 'age']) }; await cond.arrayBuffer(); }
  const base = s.url.replace('/storage/v1/object/public/', '/storage/v1/render/image/public/').split('?')[0];
  const t = await get(`${base}?width=480&height=1920&resize=contain&quality=70`, { headers: { Accept: 'image/webp,image/*' } });
  const body = t.ok ? (await t.arrayBuffer()).byteLength : 0;
  p.transform480 = { status: t.status, bytes: body, ...pick(t, ['content-type', 'cache-control', 'cf-cache-status', 'age', 'vary']), error: t.ok ? undefined : (await t.text()).slice(0, 140).replace(/https?:\/\/\S+/g, '<url>') };
  const t2 = await get(`${base}?width=480&height=1920&resize=contain&quality=70`, { headers: { Accept: 'image/webp,image/*' } });
  await t2.arrayBuffer();
  p.transform480_again = { status: t2.status, ...pick(t2, ['cf-cache-status', 'age']) };
  out.probes.push(p);
}
console.log(JSON.stringify(out, null, 1));
