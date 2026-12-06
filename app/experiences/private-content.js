// Contenido PRIVADO de una experiencia (voz real, guion con tiempos y fotos) guardado en un cajón privado de Supabase Storage al que solo
// llegáis vosotros dos (sql/voz-privada.sql — ejecutada el 5-dic-2026; ver docs/audio-privado.md). Sin DOM.
//
// ACTIVADO (5-dic-2026): la carta de bienvenida vive en el cajón privado `voz` (bienvenida/). Solo play.js lo importa, y solo al abrirla.
// Para volver atrás: PRIVATE_CONTENT_ENABLED = false (y WELCOME_ID = null en app/config.js).
//
// Nada de esto vive en el repositorio ni en el sitio: la definición pública solo dice dónde está el guion. Las direcciones de la voz y las
// fotos son FIRMADAS y caducan; no hay enlaces permanentes. Si una caduca (se dejó abierta horas), se vuelve a resolver al abrir.
import { validateExperience } from './registry.js';
import { contentReadiness } from './state.js';

export const PRIVATE_CONTENT_ENABLED = true;
export const BUCKET = 'voz';
export const SIGNED_URL_SECONDS = 3 * 60 * 60; // holgado para escuchar unos 23 minutos con pausas

const SEGMENT_RE = /^[a-z0-9][a-z0-9._-]{0,80}$/i;

/** Solo nombres dentro de la carpeta del guion: sin rutas absolutas, sin «..», sin direcciones externas. */
function insideFolder(folder, name) {
  const parts = String(name || '').split('/');
  if (!parts.every((p) => SEGMENT_RE.test(p) && !p.startsWith('.'))) throw new Error(`Ruta no permitida en el guion: ${name}`);
  return [folder, ...parts].filter(Boolean).join('/');
}

/**
 * Banda sonora opcional (soundtrack.js). Nunca impide abrir la carta: si falta, está rota o ninguna pista tiene derechos acreditados,
 * la carta suena solo con la voz. Fuera de la vista previa local, únicamente pistas con `rights: 'autorizada'`.
 */
async function resolveSoundtrack(bucket, folder, name, ttl, { allowUnlicensed }) {
  try {
    const path = insideFolder(folder, name);
    const { data, error } = await bucket.download(path);
    if (error || !data) return null;
    const raw = JSON.parse(await data.text());
    const base = path.split('/').slice(0, -1).join('/');
    const tracks = (raw.tracks || []).filter((t) => allowUnlicensed || t?.rights === 'autorizada');
    if (!tracks.length) return null;
    const signed = await bucket.createSignedUrls(tracks.map((t) => insideFolder(base, t.file)), ttl);
    if (signed.error || signed.data?.length !== tracks.length) return null;
    const { normalizeSoundtrack } = await import('./soundtrack.js');   // solo si hay pistas con derechos: la carta sin música no lo descarga
    return normalizeSoundtrack({
      ...raw,
      tracks: tracks.map((t, i) => ({ id: t.id, rights: t.rights, src: signed.data[i]?.error ? null : signed.data[i]?.signedUrl })),
    }, { allowUnlicensed });
  } catch { return null; }
}

/**
 * @param {object} def     definición pública: { id, kind, title, summary, status, privateContent: { manifest: 'bienvenida/guion.json' } }
 * @param {{ client: object, ttl?: number }} deps   cliente de Supabase con la sesión de quien abre
 * @returns la definición completa, con direcciones firmadas. Lanza si falta algo: nunca se inventa ni se completa contenido.
 *
 * guion.json (privado): { "version": 1, "recipient": "<id de cuenta>" | null, "envelope": { prompt, dedication, button, sealLabel },
 *                         "audio": { "file": "voz.m4a", "durationMs": 0, "label": "…", "transcript": null },
 *                         "photos": [{ "id": "…", "file": "fotos/f001.webp", "alt": "…", "width": 0, "height": 0 }],
 *                         "narration": { version: 1, segments: […], scenes: […] }, "montage": { pool: […] } | null,
 *                         "finale": { atMs, photos: […], title, line, button } }
 */
export async function resolvePrivateExperience(def, { client, ttl = SIGNED_URL_SECONDS } = {}) {
  const manifestPath = insideFolder('', def?.privateContent?.manifest);
  const folder = manifestPath.split('/').slice(0, -1).join('/');
  const bucket = client.storage.from(BUCKET);

  const { data: blob, error } = await bucket.download(manifestPath);
  if (error || !blob) throw new Error('No se pudo leer el guion privado (¿hay sesión y permiso?).');
  const manifest = JSON.parse(await blob.text());
  if (manifest?.version !== 1) throw new Error('Versión de guion no reconocida.');

  const photos = manifest.photos || [];
  const paths = [insideFolder(folder, manifest.audio?.file), ...photos.map((p) => insideFolder(folder, p.file))];
  const signed = await bucket.createSignedUrls(paths, ttl);
  if (signed.error || signed.data?.length !== paths.length || signed.data.some((s) => s.error || !s.signedUrl)) throw new Error('No se pudieron preparar la voz y las fotos.');
  const [audioUrl, ...photoUrls] = signed.data.map((s) => s.signedUrl);

  const { privateContent, ...visible } = def;
  const full = {
    ...visible,
    envelope: manifest.envelope,
    audio: { src: audioUrl, durationMs: manifest.audio.durationMs, label: manifest.audio.label, transcript: manifest.audio.transcript ?? null },
    photos: photos.map((p, i) => ({ id: p.id, src: photoUrls[i], alt: p.alt, width: p.width, height: p.height })),
    narration: manifest.narration,
    montage: manifest.montage ?? null,                  // fotos que pueden variar en los tramos sin un recuerdo concreto
    finale: manifest.finale ?? null,
    recipient: manifest.recipient ?? null, // a quién se le muestra sola la primera vez (identificador de su cuenta; solo vive en el guion privado)
  };
  full.soundtrack = manifest.soundtrack ? await resolveSoundtrack(bucket, folder, manifest.soundtrack, ttl, { allowUnlicensed: !!def.preview }) : null;
  const valid = validateExperience(full);
  const ready = contentReadiness(full);
  if (!valid.ok || !ready.complete) throw new Error(`El contenido privado está incompleto: ${[...valid.errors, ...ready.missing].join('; ')}`);
  return full;
}
