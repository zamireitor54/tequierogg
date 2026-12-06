// Los ocho detalles (los mismos que acepta la base y server/services/rincon.js). Sin DOM. Ningún texto finge haber sido escrito por alguien:
// lo único personal de un detalle es la nota que escribe quien lo envía.
export const DETAIL_KINDS = Object.freeze([
  { kind: 'abracito', label: 'Un abracito', icon: 'heart', title: 'Un abracito', verb: 'te mandó un abracito', tone: 'lilac' },
  { kind: 'besito', label: 'Un besito', icon: 'heart', title: 'Un besito', verb: 'te mandó un besito', tone: 'rose' },
  { kind: 'pensando', label: 'Pensando en ti', icon: 'sparkles', title: 'Pensando en ti', verb: 'está pensando en ti', tone: 'lilac' },
  { kind: 'extrano', label: 'Te extraño', icon: 'moonStar', title: 'Te extraño', verb: 'te extraña', tone: 'rose' },
  { kind: 'buenas-noches', label: 'Buenas noches', icon: 'moonStar', title: 'Buenas noches', verb: 'te desea buenas noches', tone: 'night' },
  { kind: 'buenos-dias', label: 'Buenos días', icon: 'sparkles', title: 'Buenos días', verb: 'te desea buenos días', tone: 'dawn' },
  { kind: 'cartita', label: 'Te dejé una cartita', icon: 'mail', title: 'Una cartita para ti', verb: 'te dejó una cartita', tone: 'lilac' },
  { kind: 'sorpresa', label: 'Tengo una sorpresa', icon: 'gift', title: 'Una sorpresa', verb: 'tiene una sorpresa para ti', tone: 'rose' },
].map(Object.freeze));

const BY_KIND = new Map(DETAIL_KINDS.map((d) => [d.kind, d]));
export const detailKind = (kind) => BY_KIND.get(kind) || null;
export const NOTE_MAX = 280;
