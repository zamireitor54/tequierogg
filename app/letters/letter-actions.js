// Lo que se hace con una carta abierta en el lector: «Ya la leí» (confirmación EXPLÍCITA: abrir no es leer), guardarla en favoritas y «Me encantó».
// Lo privado queda en la cuenta de quien lee (letter_reads = confirmadas, letter_favorites = favoritas; nadie más las ve). A la otra persona solo
// le llega lo que se decidió compartir en «Mi pequeño rincón» (app/services/shared-activity.js). Sin sesión, nada se guarda.
import { shareActivity } from '../services/shared-activity.js';
import { hasStoredSession } from '../services/photos.js';

let lists = null;   // Promise<{ confirmed: Set, favorites: Set }>
const service = () => import('./letter-service.js').then((m) => m.letterService);
const ok = (r) => !!r?.ok;

async function mine() {
  if (!hasStoredSession()) return { confirmed: new Set(), favorites: new Set() };
  lists ??= (async () => {
    const s = await service();
    const [reads, favs] = await Promise.all([s.listReads(), s.listFavorites()]);
    return { confirmed: new Set(ok(reads) ? reads.data.map((r) => r.id) : []), favorites: new Set(ok(favs) ? favs.data.map((r) => r.id) : []) };
  })().catch(() => { lists = null; return { confirmed: new Set(), favorites: new Set() }; });
  return lists;
}

/** { signedIn, confirmed, favorite } de esa carta para quien lee. */
export async function letterState(id) {
  const signedIn = hasStoredSession();
  const l = await mine();
  return { signedIn, confirmed: l.confirmed.has(id), favorite: l.favorites.has(id) };
}

/** Al abrirla: solo se comparte si se comparte «qué abro» (cuenta las veces: una fila por apertura). */
export function letterOpened(id) { void shareActivity('open', id); }

export async function confirmRead(id) {
  const r = await (await service()).markRead(id);
  if (!ok(r)) throw new Error(r?.error?.message || 'No se pudo guardar.');
  (await mine()).confirmed.add(id);
  await shareActivity('read', id);
  return true;
}

export async function setFavorite(id, want) {
  const r = await (await service()).toggleFavorite(id, want);
  if (!ok(r)) throw new Error(r?.error?.message || 'No se pudo guardar.');
  const l = await mine();
  if (r.data.favorite) { l.favorites.add(id); if (!r.unchanged) await shareActivity('favorite', id); } else l.favorites.delete(id);
  return r.data.favorite;
}

/** «Me encantó»: solo existe para la otra persona si se comparten las reacciones. Devuelve si llegó. */
export function react(id) { return shareActivity('reaction', id, { heart: 1 }); }

/** Al cerrar sesión. */
export function forgetLetterActions() { lists = null; }
