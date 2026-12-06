// «Nuestro espacio digital» (solo el autor; lo decide el servidor). Cifras REALES medidas en la base por el servidor (rincon_storage_usage,
// solo service_role: ninguna llave administrativa llega al navegador). Lo que no se puede medir con los accesos actuales dice «No disponible».
// Cada límite es de un servicio distinto: archivos, base de datos y transferencia NO se suman.
import { h } from '../utils/dom.js';
import { card, cardHead, empty, status, bytes, percent, meter, stamp, icon, COLLECTION_LABELS } from './parts.js';

const BUCKETS = { recuerdos: 'Recuerdos (fotos)', voz: 'Nuestra carta narrada', contenido: 'Contenido' };
const TYPE_LABELS = { jpeg: 'Fotos JPEG', jpg: 'Fotos JPG', png: 'Imágenes PNG', webp: 'Fotos WebP', heic: 'Fotos HEIC', m4a: 'Audio', mp3: 'Audio', json: 'Guion sincronizado', otro: 'Otros' };
const COUNT_LABELS = { photos: 'Recuerdos (fotos)', albums: 'Álbumes', notes: 'Notas de los cuadernos', chapter_two_texts: 'Textos del segundo capítulo', content_revisions: 'Versiones de tus palabras', love_details: 'Detalles enviados' };
const num = (n) => Number(n || 0).toLocaleString('es-CO');

function usageBlock(used, limit, label) {
  const ok = Number.isFinite(Number(used)) && limit > 0;
  const p = ok ? percent(Number(used), limit) : 0;
  return h('div', { class: 'rc-usage' },
    h('p', { class: 'rc-usage__big' }, ok ? bytes(used) : 'No disponible', h('span', {}, ` de ${bytes(limit)}`)),
    ok ? meter(p / 100, `${label}: ${p.toLocaleString('es-CO', { maximumFractionDigits: 1 })} % usado`) : null,
    ok ? h('p', { class: 'rc-fact' }, `${p.toLocaleString('es-CO', { maximumFractionDigits: 1 })} % usado · quedan ${bytes(limit - Number(used))}`) : null);
}

export async function mountArea(host, { service }) {
  let alive = true;
  const note = status();
  const body = h('div', { class: 'rc-grid' });
  const again = h('button', { class: 'rc-btn rc-btn--quiet', type: 'button' }, icon('rotateCcw'), 'Medir de nuevo');

  async function paint(fresh = false) {
    again.disabled = true;
    note.textContent = fresh ? 'Midiendo…' : '';
    let data;
    try { data = await service.storage({ fresh }); } catch (e) {
      if (!alive) return;
      body.replaceChildren(empty(e?.code === 'sin_servidor' ? 'Esto se mide en el sitio publicado (aquí no hay servidor).' : e?.message || 'No se pudo medir ahora.'));
      again.disabled = false; note.textContent = '';
      return;
    }
    if (!alive) return;
    const { usage = {}, limits = {} } = data || {};
    const sb = limits.supabase || {};
    const vc = limits.vercel || {};
    const buckets = Array.isArray(usage.buckets) ? usage.buckets : [];
    const types = Array.isArray(usage.types) ? usage.types : [];
    const storageUsed = buckets.reduce((n, b) => n + Number(b.bytes || 0), 0);

    const files = card('rc-files', cardHead('Archivos guardados', 'Fotos, la voz de nuestra carta y sus fotos (Supabase Storage).', 'images'),
      usageBlock(storageUsed, sb.storageBytes, 'Archivos'),
      h('ul', { class: 'rc-buckets' }, ...buckets.map((b) => h('li', { class: 'rc-bucket' },
        h('div', { class: 'rc-bucket__head' }, h('b', {}, BUCKETS[b.bucket] || b.bucket), h('span', {}, `${num(b.files)} ${Number(b.files) === 1 ? 'archivo' : 'archivos'} · ${bytes(b.bytes)}`)),
        h('ul', { class: 'rc-types' }, ...types.filter((t) => t.bucket === b.bucket).map((t) => h('li', {}, h('span', {}, `${TYPE_LABELS[t.ext] || t.ext.toUpperCase()} (${num(t.files)})`), h('span', {}, bytes(t.bytes)))))))),
      h('p', { class: 'rc-fact rc-fact--soft' }, `No hay miniaturas guardadas aparte: no ocupan espacio. Cada archivo puede pesar hasta ${bytes(sb.maxUploadBytes)}.`));

    const db = card('rc-db', cardHead('Base de datos', 'Textos, notas, perfiles, álbumes y todo lo demás (PostgreSQL).', 'layers'),
      usageBlock(usage.database_bytes, sb.databaseBytes, 'Base de datos'),
      h('ul', { class: 'rc-types' }, ...Object.entries(usage.counts || {}).map(([k, v]) => h('li', {}, h('span', {}, COUNT_LABELS[k] || k), h('span', {}, num(v))))));

    const transfer = card('rc-transfer', cardHead('Transferencia de este mes', 'Lo que se descarga al abrir el sitio y las fotos.', 'download'),
      h('ul', { class: 'rc-types' },
        h('li', {}, h('span', {}, 'Supabase (fotos y datos)'), h('span', {}, 'No disponible')),
        h('li', {}, h('span', {}, 'Vercel (sitio y servidor)'), h('span', {}, 'No disponible'))),
      h('p', { class: 'rc-fact' }, `Límites del plan: Supabase ${bytes(sb.egressBytesPerMonth)} al mes (+ ${bytes(sb.cachedEgressBytesPerMonth)} desde caché); Vercel ${bytes(vc.fastDataTransferBytesPerMonth)} al mes y ${num(vc.functionInvocationsPerMonth)} llamadas al servidor.`),
      h('p', { class: 'rc-fact rc-fact--soft' }, 'Esta cifra solo se ve en los paneles de Supabase y Vercel: leerla desde aquí exigiría guardar una llave de administración, y no lo hacemos.'));

    const { lettersContent } = await import('../letters/content.js');
    await lettersContent.load().catch(() => {});
    const byCollection = new Map();
    for (const l of lettersContent.letters()) byCollection.set(l.collection, (byCollection.get(l.collection) || 0) + 1);
    const texts = card('rc-texts', cardHead('Nuestras palabras', 'Las del primer año viven en el código del sitio; las del segundo, en la base.', 'bookOpen'),
      h('ul', { class: 'rc-types' }, ...[...byCollection].map(([c, n]) => h('li', {}, h('span', {}, COLLECTION_LABELS[c] || c), h('span', {}, num(n))))));

    body.replaceChildren(files, db, transfer, texts);
    const when = usage.measured_at ? stamp(usage.measured_at) : '';
    note.textContent = `${when ? `Medido el ${when}` : 'Medido ahora'}${data.cached ? ' (guardado hace un rato; «Medir de nuevo» lo actualiza)' : ''} · Cada servicio tiene su propio límite: no se suman.`;
    again.disabled = false;
  }

  again.addEventListener('click', () => paint(true));
  host.replaceChildren(h('div', { class: 'rc-space' }, body,
    h('div', { class: 'rc-space__foot' }, again, note,
      h('p', { class: 'rc-fact rc-fact--soft' }, 'Límites según la documentación pública consultada el 6 de diciembre de 2026: ',
        h('a', { href: 'https://supabase.com/pricing', target: '_blank', rel: 'noopener noreferrer' }, 'Supabase'), ' y ',
        h('a', { href: 'https://vercel.com/docs/plans/hobby', target: '_blank', rel: 'noopener noreferrer' }, 'Vercel Hobby'), '.'))));
  body.replaceChildren(h('p', { class: 'rc-empty' }, 'Midiendo nuestro espacio…'));
  await paint(false);
  return { destroy() { alive = false; } };
}
