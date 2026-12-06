// Parte pura de «Un recuerdo contigo ♡» (sin DOM ni red; se prueba con `node --test`): qué datos tiene un recuerdo y cómo se recorren sin repetir.
import { createBag } from '../utils/rotation.js';

/** Dedicatorias cortas (Sacramento solo rinde en frases breves). */
export const MEMORY_DEDICATIONS = Object.freeze([
  'Contigo, siempre ♡', 'Gracias por este momento', 'Te elijo cada día', 'Qué bonito es recordarte',
  'Mi lugar favorito eres tú', 'Para mi niña ♡', 'Nuestro, para siempre', 'Contigo todo es hogar',
]);

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/;
/** Fecha del recuerdo (`photos.date`) como «13 de julio de 2026», leída como el día local que es (igual que el visor). '' si falta o no existe ese día. */
export function longDate(value) {
  const m = typeof value === 'string' ? DATE_RE.exec(value.trim()) : null;
  if (!m) return '';
  const y = Number(m[1]); const mo = Number(m[2]); const d = Number(m[3]);
  if (y < 1000 || mo < 1 || mo > 12 || d < 1 || d > new Date(y, mo, 0).getDate()) return '';
  return `${d} de ${MONTHS[mo - 1]} de ${y}`;
}

const clean = (v) => (typeof v === 'string' ? v.trim() : '');
const placeOf = (item) => clean(item?.place) || clean(item?.map_location);
/** Mensaje asociado: se conservan saltos de línea y emojis; solo se recortan los sobrantes de los extremos. */
const messageOf = (item) => (typeof item?.caption === 'string' ? item.caption.replace(/^\s*\n/, '').replace(/\s+$/, '') : '');
export const usable = (r) => !!r && r.id !== undefined && r.id !== null && String(r.id) !== '' && typeof r.url === 'string' && /^https?:\/\//.test(r.url);

/** Datos que se pintan de un recuerdo (función pura, para las pruebas). */
export function describeMemory(item) {
  if (!item) return null;
  if (item.curated) return { id: item.id, curated: true, date: '', place: '', message: '', alt: item.alt || 'Un recuerdo nuestro', viewable: false };
  const date = longDate(item.date);
  const place = placeOf(item);
  return { id: String(item.id), curated: false, date, place, message: messageOf(item), alt: ['Un recuerdo nuestro', place, date].filter(Boolean).join(', '), viewable: true };
}

/** Baraja de recuerdos: recorre todos antes de repetir y el primero de una pasada nunca es el último de la anterior (ni el de la apertura previa). */
export function createDeck(items, { rand = Math.random, lastId = '' } = {}) {
  const byId = new Map(items.map((i) => [String(i.id), i]));
  const bag = createBag([...byId.keys()], { rand });
  let last = String(lastId || '');
  return {
    get size() { return byId.size; },
    get lastId() { return last; },
    next() {
      const id = bag.next({ skip: (x) => byId.size > 1 && x === last });
      if (id === undefined) return null;
      last = id;
      return byId.get(id) || null;
    },
    /** Quita un recuerdo cuya foto no carga. */
    drop(id) { bag.remove(String(id)); byId.delete(String(id)); },
  };
}
