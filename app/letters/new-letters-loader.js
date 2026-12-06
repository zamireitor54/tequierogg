// Carga única y compartida de las CARTAS NUEVAS (sin DOM). La usan Cartas (`app/letters/index.js`) e Inicio (para saber si hay una carta nueva).
// Reglas, idénticas para quien llame:
//   · Sin sesión guardada NO hay NINGUNA petición y NO se importa nada de cartas nuevas (ni letter-service, ni new-letters-data, ni photo-service).
//   · Memo de pestaña `sessionStorage['zg-letters-schema'] === 'legacy'` (la tabla no existe): no se repite la lectura que ya dio 404.
//   · Una sola sonda (`letterService.capabilities()`); si hay esquema se carga la lista con `loadNewLetters` y las cartas quedan en
//     `content` (setCustomLetters), con el nombre real del autor.
//   · Memoizado a nivel de módulo: llamar varias veces devuelve la misma promesa. Un fallo de red o «sin sesión» no se cachea (se reintenta
//     al volver a llamar); el esquema definitivo (hay / no hay tabla) sí.
// Devuelve { available, schema: 'v2' | 'legacy' | 'unknown', loaded, anon?, definitive?, userId?, error? }.
import { hasStoredSession } from '../services/photos.js';

export const SCHEMA_MEMO = 'zg-letters-schema';

let promise = null;
let last = null;

function defaultStorage() {
  return {
    get() { try { return sessionStorage.getItem(SCHEMA_MEMO); } catch { return null; } },
    set(value) { try { if (value === null) sessionStorage.removeItem(SCHEMA_MEMO); else sessionStorage.setItem(SCHEMA_MEMO, value); } catch { /* sin almacenamiento */ } },
  };
}

/** Los módulos pesados solo se piden cuando de verdad hay sesión y no se sabe ya que falta la tabla. */
async function defaultModules() {
  const [{ letterService }, { loadNewLetters }, { photoService }] = await Promise.all([
    import('./letter-service.js'), import('./new-letters-data.js'), import('../gallery/photo-service.js'),
  ]);
  return { letterService, loadNewLetters, photoService };
}

async function run({ content, refresh }, deps) {
  if (!deps.hasSession()) return { available: false, schema: 'unknown', loaded: false, anon: true };
  if (!refresh && deps.storage.get() === 'legacy') return { available: false, schema: 'legacy', loaded: false, definitive: true };
  const { letterService, loadNewLetters, photoService } = await deps.modules();
  const caps = await letterService.capabilities({ refresh });
  if (caps.definitive && caps.schema === 'legacy') deps.storage.set('legacy');
  else if (caps.available) deps.storage.set(null);
  let out = { ...caps, available: !!caps.available, schema: caps.schema || 'unknown', loaded: false };
  if (caps.available) {
    const res = await loadNewLetters({ service: letterService, content, profiles: (id) => photoService.fetchProfileById(id), session: () => photoService.getSession() });
    if (res.ok) out = { ...out, loaded: true, userId: res.userId };
  }
  return out;
}

/**
 * @param {object} o
 * @param {{ setCustomLetters: Function, lettersOf: Function }} o.content  contenido de Cartas (recibe las cartas nuevas)
 * @param {boolean} [o.refresh]   vuelve a sondear y a pedir la lista (tras publicar/borrar o con «Volver a intentar»)
 * @param {object} [o.deps]       solo para pruebas: { hasSession, storage: { get, set }, modules }
 * @returns {Promise<{ available: boolean, schema: 'v2'|'legacy'|'unknown', loaded: boolean }>}
 */
export function loadNewLettersOnce({ content, refresh = false, deps = {} } = {}) {
  const d = { hasSession: deps.hasSession || hasStoredSession, storage: deps.storage || defaultStorage(), modules: deps.modules || defaultModules };
  if (last?.anon && d.hasSession()) promise = null; // inició sesión después de la primera llamada
  if (refresh) promise = null;
  promise ??= run({ content, refresh }, d);
  const mine = promise;
  mine.then((caps) => {
    last = caps;
    if (!caps.definitive && !caps.available && promise === mine) promise = null; // sin sesión o sin red: la próxima llamada lo intenta de nuevo
  }, () => { if (promise === mine) promise = null; });
  return mine;
}

/** Última respuesta conocida (sin pedir nada) o null: Inicio y Cartas pintan con esto mientras llega la carga. */
export const peekNewLetters = () => last;

/** Solo pruebas: olvida el memo del módulo. */
export function resetNewLettersLoader() { promise = null; last = null; }
