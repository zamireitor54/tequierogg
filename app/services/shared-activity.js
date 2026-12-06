// Actividad COMPARTIDA (sql/rincon.sql, tabla shared_activity): solo lo que cada persona decidió compartir en «Mi pequeño rincón».
// Si la opción está apagada no se escribe nada (y la base tampoco lo aceptaría). Nunca se guarda texto de notas, ubicación, movimientos del
// dispositivo, pulsaciones ni nada de fuera de ZAMGE: un tipo, el id del mensaje o experiencia y unos pocos números.
// Sin sesión no se pide nada. Un fallo nunca interrumpe lo que se estaba haciendo (se pierde esa marca, nada más).
import { hasStoredSession } from './photos.js';

const FLAG = Object.freeze({ open: 'share_opens', read: 'share_reads', favorite: 'share_favorites', reaction: 'share_reactions', visit: 'share_visits', experience: 'share_experiences' });
const PREFS_TTL_MS = 5 * 60 * 1000;
const VISIT_KEY = 'zamge.shared.visit.v1';
const REF_RE = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,79}$/;

let prefs = null;   // { at, userId, values }

async function session() {
  const { photoService } = await import('../gallery/photo-service.js');
  const s = await photoService.getSession();
  if (!s.authed) return null;
  return { client: await photoService.getClient(), userId: s.userId };
}

async function prefsFor(client, userId) {
  if (prefs && prefs.userId === userId && Date.now() - prefs.at < PREFS_TTL_MS) return prefs.values;
  const { data, error } = await client.from('couple_sharing').select('*').eq('user_id', userId).maybeSingle();
  if (error) throw error;
  prefs = { at: Date.now(), userId, values: data || {} };
  return prefs.values;
}

/** Tras cambiar las opciones en el rincón: se vuelven a leer. */
export function sharingChanged() { prefs = null; }

/** ¿Comparte esta cuenta ese tipo de actividad? (false sin sesión o ante cualquier duda) */
export async function isSharing(kind) {
  try {
    if (!FLAG[kind] || !hasStoredSession()) return false;
    const s = await session();
    return !!(s && (await prefsFor(s.client, s.userId))[FLAG[kind]]);
  } catch { return false; }
}

/**
 * Anota una actividad compartida. Devuelve true solo si quedó guardada.
 * @param {'open'|'read'|'favorite'|'reaction'|'visit'|'experience'} kind
 * @param {string} ref  id del mensaje o de la experiencia
 * @param {object} [detail]  pocos números o rótulos (nunca texto escrito por nadie)
 */
export async function shareActivity(kind, ref, detail = {}) {
  try {
    if (!FLAG[kind] || !REF_RE.test(String(ref || '')) || !hasStoredSession()) return false;
    const s = await session();
    if (!s || !(await prefsFor(s.client, s.userId))[FLAG[kind]]) return false;
    const { error } = await s.client.from('shared_activity').insert({ user_id: s.userId, kind, ref, detail: detail && typeof detail === 'object' ? detail : {} });
    return !error;
  } catch { return false; }
}

/** Una marca de visita por día (Bogotá) y cuenta, solo si se comparte. */
export async function shareVisitToday(today) {
  try {
    if (!hasStoredSession()) return false;
    const s = await session();
    if (!s) return false;
    const key = `${VISIT_KEY}:${s.userId}`;
    if (localStorage.getItem(key) === today) return false;
    const ok = await shareActivity('visit', today);
    if (ok) localStorage.setItem(key, today);
    return ok;
  } catch { return false; }
}
