'use strict';
// Imagen de la notificación (solo en escritorio): una foto al azar de la galería o, si no hay, la imagen de reserva del sitio.

function normalizePhotoUrl(value, siteUrl) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try { return new URL(raw, siteUrl).href; } catch { return raw; }
}

/** Las fotos de Supabase se piden redimensionadas (1200×630). */
function notificationImageUrl(value, siteUrl) {
  const normalized = normalizePhotoUrl(value, siteUrl);
  if (!normalized) return '';
  try {
    const url = new URL(normalized);
    if (/supabase\.co$/i.test(url.hostname) && url.pathname.includes('/storage/v1/object/public/')) {
      url.searchParams.set('width', '1200');
      url.searchParams.set('height', '630');
      url.searchParams.set('resize', 'cover');
      url.searchParams.set('quality', '85');
    }
    return url.href;
  } catch { return normalized; }
}

const PUBLIC_MARK = '/storage/v1/object/public/';
const SIGNED_SECONDS = 2 * 24 * 60 * 60;   // el aviso se muestra al llegar; dos días de margen por si el teléfono estaba apagado
const NOTIFICATION_SIZE = Object.freeze({ width: 1200, height: 630, resize: 'cover', quality: 85 });

/** { bucket, path } de una dirección de Storage de Supabase (…/object/public/<cajón>/<ruta>), o null si no lo es. */
function storageObjectOf(value) {
  try {
    const url = new URL(value);
    const i = url.pathname.indexOf(PUBLIC_MARK);
    if (!/supabase\.co$/i.test(url.hostname) || i < 0) return null;
    const [bucket, ...rest] = url.pathname.slice(i + PUBLIC_MARK.length).split('/');
    const path = rest.map(decodeURIComponent).join('/');
    return bucket && path ? { bucket, path } : null;
  } catch { return null; }
}

/**
 * Una foto al azar. El cajón de fotos es PRIVADO: la dirección que se envía es FIRMADA con la clave de servicio y caduca (nunca una pública).
 * Si no se puede firmar, la imagen de reserva del sitio.
 */
async function galleryImageUrl({ supabase, siteUrl, assetUrl, random = Math.random, log = console }) {
  const fallback = `${assetUrl}/img/mini_nina.jpg`;
  if (!supabase) return fallback;
  try {
    const { data, error } = await supabase.from('photos').select('url').not('url', 'is', null).limit(200);
    if (error) throw error;
    const candidates = (Array.isArray(data) ? data : []).map((item) => normalizePhotoUrl(item?.url, siteUrl)).filter(Boolean);
    if (!candidates.length) return fallback;
    const chosen = candidates[Math.floor(random() * candidates.length)] || candidates[0];
    const where = storageObjectOf(chosen);
    if (!where) return chosen;
    const signed = await supabase.storage.from(where.bucket).createSignedUrl(where.path, SIGNED_SECONDS, { transform: NOTIFICATION_SIZE });
    if (signed.error || !signed.data?.signedUrl) throw signed.error || new Error('Sin dirección firmada');
    return signed.data.signedUrl;
  } catch (error) {
    log.warn('No pude sacar una foto de la galeria para la notificacion:', error?.message || error);
    return fallback;
  }
}

module.exports = { galleryImageUrl, notificationImageUrl, storageObjectOf };
