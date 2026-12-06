// Datos de las CARTAS NUEVAS para la interfaz (Misión 04). Une letter-service (tabla `letters`) con el contenido de la vista: pide la lista,
// resuelve el nombre real del autor (perfil) y la entrega a content.setCustomLetters. Sin DOM y con todas las dependencias inyectadas, así
// se prueba en Node con un servicio falso. Nada se inventa: sin esquema o sin sesión devuelve { ok:false } y el contenido no cambia.
import { formatProfileLabel } from '../gallery/authorship.js';

/** Orden de lectura cronológico (la lista del servicio viene de la más reciente a la más antigua): la más antigua es la carta 1. */
export function chronological(letters) {
  return [...letters].reverse().map((l, i) => Object.freeze({ ...l, order: i, number: i + 1 }));
}

/**
 * @param {object} deps
 * @param {{ list: Function }} deps.service           letter-service (list)
 * @param {{ setCustomLetters: Function, lettersOf: Function }} deps.content
 * @param {(id: string) => Promise<{display_name?: string, email?: string}|null>} [deps.profiles]  perfil por id (photoService.fetchProfileById)
 * @param {() => Promise<{userId?: string|null}>} [deps.session]
 * @returns {Promise<{ ok: true, letters: object[], userId: string|null } | { ok: false, error: object|null, code: string|null }>}
 */
export async function loadNewLetters({ service, content, profiles = async () => null, session = async () => ({ userId: null }) }) {
  const res = await service.list();
  if (!res?.ok) return { ok: false, error: res?.error || null, code: res?.code || null };
  const names = new Map();
  for (const id of new Set(res.data.map((l) => l.authorId).filter(Boolean))) {
    try {
      const p = await profiles(id);
      const label = p ? formatProfileLabel(p.display_name, p.email) : '';
      if (label) names.set(id, label);
    } catch { /* sin nombre: la carta se muestra sin autor, nunca con uno inventado */ }
  }
  const withAuthors = res.data.map((l) => (names.has(l.authorId) ? Object.freeze({ ...l, authorName: names.get(l.authorId) }) : l));
  content.setCustomLetters(chronological(withAuthors));
  let userId = null;
  try { userId = (await session())?.userId || null; } catch { /* sin sesión */ }
  return { ok: true, letters: content.lettersOf('new-letters', { includeLocked: true }), userId };
}
