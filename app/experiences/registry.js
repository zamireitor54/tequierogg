// Experiencias especiales (Misión 09): registro de experiencias. Sin DOM.
//
// Una «experiencia» es una sorpresa guiada (sobre cerrado → carta → fotografías → voz) que vive APARTE de Inicio y de la lógica general.
// Este archivo solo DESCRIBE experiencias y decide cuándo una puede mostrarse; el reproductor está en player.js y la lista en index.js.
//
// REGLAS (no negociables hasta que el usuario autorice otra cosa):
//   · NO hay ninguna experiencia real ACTIVA. Las reales se añaden a EXPERIENCES con status 'inactive' y solo se pasan a 'active'
//     con una autorización explícita. Una experiencia 'inactive' no aparece en ninguna lista ni se puede abrir (ni por enlace).
//   · Nada se activa «en una fecha supuesta»: `availableFrom` solo ADELANTA una activación ya autorizada (status 'active'); jamás activa sola.
//   · La voz es SIEMPRE la voz real del usuario (un archivo que él aporta). Aquí no hay audio sintetizado: sin `audio.src` no se muestra
//     reproductor (y la vista de prueba lo dice con claridad).
//   · La vista de prueba (status 'test') solo es alcanzable con `#/experiencias?prueba=1`, tiene contenido FICTICIO etiquetado y no escribe
//     ningún registro de visualización.
import { bogotaToday } from '../letters/dates.js';
import { validateNarration, narrationEnd } from './narration.js';

export const STATUS = Object.freeze({ inactive: 'inactive', test: 'test', active: 'active', archived: 'archived' });
export const KINDS = Object.freeze(['birthday', 'anniversary', 'welcome', 'custom']);

const ID_RE = /^[a-z0-9][a-z0-9-]{1,47}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Forma de una experiencia (todo lo opcional puede faltar; el reproductor solo muestra lo que existe):
 * {
 *   id: 'cumple-2027',           // [a-z0-9-], estable (es la clave del registro de visualización)
 *   kind: 'birthday' | 'anniversary' | 'custom',
 *   title, summary,              // lo que se ve en el archivo (el resumen NO adelanta la sorpresa)
 *   status: 'inactive' | 'test' | 'active' | 'archived',
 *   availableFrom?: 'YYYY-MM-DD',  // solo para status 'active': hasta esa fecha (Bogotá) no se muestra
 *   record?: boolean,            // false = no escribe registro de visualización (por omisión true; las de prueba, siempre false)
 *   envelope?: { prompt, sealLabel },                       // texto del sobre cerrado
 *   letter?: { greeting?, paragraphs: string[], signature? },
 *   photos?: [{ id?, src, alt, caption?, width?, height? }], // fotografías REALES del usuario (las de prueba son ilustraciones); `id` solo si un tramo la nombra
 *   audio?: { src, label?, transcript?, durationMs? },      // voz real del usuario; sin src no hay reproductor
 *   narration?: { version: 1, segments: [{ id, startMs, endMs, text, w?, photo?, paragraph?, page? }], scenes?, photoEveryMs? },   // ver narration.js
 *   finale?: { atMs?, photos?: [id], title, line?, button? },   // final cinematográfico de la lectura narrada
 *   preview?: boolean,           // vista previa privada en este equipo (private-preview.js): se rotula y no cuenta fuera de él
 *   fictitious?: boolean         // true = se muestra una banda «contenido ficticio»
 * }
 */
export function validateExperience(def) {
  const errors = [];
  if (!def || typeof def !== 'object') return { ok: false, errors: ['La experiencia no es un objeto.'] };
  if (typeof def.id !== 'string' || !ID_RE.test(def.id)) errors.push('id inválido (minúsculas, números y guiones; 2–48).');
  if (!KINDS.includes(def.kind)) errors.push(`kind inválido (${KINDS.join(' | ')}).`);
  if (typeof def.title !== 'string' || !def.title.trim()) errors.push('Falta el título.');
  if (!Object.values(STATUS).includes(def.status)) errors.push('status inválido.');
  if (def.availableFrom != null && (!DATE_RE.test(def.availableFrom) || def.status !== STATUS.active)) errors.push('availableFrom solo con status "active" y formato AAAA-MM-DD.');
  if (def.status === STATUS.test && !def.fictitious) errors.push('Una experiencia de prueba debe declararse fictitious: true.');
  if (def.status === STATUS.test && def.record !== false) errors.push('Una experiencia de prueba no escribe registro (record: false).');
  if (def.letter && (!Array.isArray(def.letter.paragraphs) || def.letter.paragraphs.some((p) => typeof p !== 'string'))) errors.push('letter.paragraphs debe ser una lista de textos.');
  if (def.photos && (!Array.isArray(def.photos) || def.photos.some((p) => !p || typeof p.src !== 'string' || typeof p.alt !== 'string' || !p.alt.trim()))) errors.push('Cada foto necesita src y un alt descriptivo.');
  if (def.audio && (typeof def.audio !== 'object' || (def.audio.src != null && typeof def.audio.src !== 'string'))) errors.push('audio.src debe ser una ruta (voz real aportada por el usuario).');
  if (def.audio?.durationMs != null && (!Number.isInteger(def.audio.durationMs) || def.audio.durationMs <= 0)) errors.push('audio.durationMs debe ser un entero positivo.');
  if (Array.isArray(def.photos) && new Set(def.photos.map((p) => p?.id).filter(Boolean)).size !== def.photos.filter((p) => p?.id).length) errors.push('Los id de las fotos no pueden repetirse.');
  if (def.narration != null) {
    const photoIds = (def.photos || []).map((p) => p?.id).filter(Boolean);
    const nv = validateNarration(def.narration, { photoIds, audioDurationMs: Number.isInteger(def.audio?.durationMs) ? def.audio.durationMs : null });
    if (!nv.ok) errors.push(...nv.errors.map((e) => `narration: ${e}`));
  }
  if (def.finale != null) {
    const ids = new Set((def.photos || []).map((p) => p?.id).filter(Boolean));
    const f = def.finale;
    const text = (v, max) => v == null || (typeof v === 'string' && v.length <= max);
    if (typeof f !== 'object' || typeof f.title !== 'string' || !f.title.trim() || !text(f.title, 120) || !text(f.line, 200) || !text(f.button, 60)) errors.push('finale: título (y, si hay, frase y botón) en texto corto.');
    else if (f.photos != null && (!Array.isArray(f.photos) || f.photos.length > 4 || f.photos.some((id) => !ids.has(id)))) errors.push('finale: hasta 4 fotos que existan en photos.');
    else if (f.atMs != null && (!Number.isInteger(f.atMs) || f.atMs < 0)) errors.push('finale.atMs debe ser un entero ≥ 0.');
  }
  return { ok: errors.length === 0, errors };
}

/** ¿Se puede ABRIR esta experiencia ahora? `includeTest` solo lo pasa la vista con ?prueba=1. */
export function isOpenable(def, { today = bogotaToday(), includeTest = false } = {}) {
  if (!def || !validateExperience(def).ok) return false;
  switch (def.status) {
    case STATUS.archived: return true;
    case STATUS.active: return !def.availableFrom || def.availableFrom <= today;
    case STATUS.test: return includeTest === true;
    default: return false; // 'inactive': ni lista ni enlace directo
  }
}

/** ¿Escribe registro de visualización? (las de prueba y las que lo piden con record:false, nunca). */
export const recordsViews = (def) => !!def && def.status !== STATUS.test && def.record !== false;

/* ── Contenido FICTICIO de la vista de prueba ─────────────────────────────────────────────────────────────────────────────────────
 * Todo está marcado como ficticio: la carta lo dice, las «fotos» son ilustraciones SVG generadas aquí (ninguna fotografía real) y NO hay
 * audio (la voz real la aporta el usuario; no se sintetiza). Sirve para ver y probar el sobre, la apertura, el texto progresivo, las fotos
 * y el estado «sin audio» sin tocar nada personal. */
const illo = (a, b, glyph) => `data:image/svg+xml;utf8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 720"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="960" height="720" fill="url(#g)"/><g fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="3" stroke-linecap="round"><circle cx="480" cy="330" r="120"/><path d="${glyph}"/></g><text x="480" y="560" text-anchor="middle" font-family="Georgia,serif" font-size="40" fill="#fff" fill-opacity=".9">ilustración de ejemplo</text></svg>`,
)}`;

export const TEST_EXPERIENCE = Object.freeze({
  id: 'prueba-ficticia',
  kind: 'custom',
  title: 'Vista de prueba',
  summary: 'Contenido ficticio para probar el sobre, la carta y las fotos. No es una sorpresa real.',
  status: STATUS.test,
  fictitious: true,
  record: false,
  envelope: { prompt: 'Toca para abrir', sealLabel: 'Abrir el sobre de prueba' },
  letter: {
    greeting: 'Querida persona de prueba,',
    paragraphs: [
      'Esta carta es de ejemplo: sirve para ver cómo se abre el sobre, cómo aparece el texto poco a poco y cómo se acomodan las fotografías en cualquier pantalla.',
      'Aquí no hay nada personal. Cuando exista una sorpresa de verdad, sus palabras, sus fotos y su voz serán reales y las pondrá quien las escribe.',
      'Si prefieres leerla sin espera, puedes mostrar todo el texto de una vez.',
    ],
    signature: 'Con cariño de ejemplo',
  },
  photos: [
    { src: illo('#7945B8', '#E98DBA', 'M330 470 C420 380 540 380 630 470'), alt: 'Ilustración de ejemplo en tonos morado y rosa, sin personas', caption: 'Ilustración 1 de ejemplo', width: 960, height: 720 },
    { src: illo('#59318B', '#7945B8', 'M340 300 L480 440 L620 300'), alt: 'Ilustración de ejemplo en tonos morado profundo y lavanda, sin personas', caption: 'Ilustración 2 de ejemplo', width: 960, height: 720 },
  ],
  audio: { label: 'Voz', src: null, transcript: null }, // sin src: la voz real la aporta el usuario; no se sintetiza
});

/**
 * Vista previa de la SORPRESA DE BIENVENIDA (sobre → cinta y carta → lectura narrada con fotos). Todo es ficticio y así se rotula: el texto lo dice, las fotos
 * son ilustraciones y NO hay voz (la voz real la graba quien la dice; jamás se sintetiza). Sin archivo de voz la lectura corre con un reloj virtual y
 * silencioso («Vista previa sin voz») sobre estos mismos tiempos, para ver cómo fluye. Con la voz real, el texto sigue a `audio.currentTime`.
 */
const DEMO_SEGMENTS = [
  { id: 'demo-01', startMs: 0, endMs: 5500, text: 'Querida persona de prueba.', paragraph: true },
  { id: 'demo-02', startMs: 6000, endMs: 12500, text: 'Esta es una vista previa de la sorpresa de bienvenida: el texto se ilumina a la vez que suena la voz.', paragraph: true, photo: 'demo-1' },
  { id: 'demo-03', startMs: 13000, endMs: 19000, text: 'Aquí no hay voz. En la sorpresa real, cada frase aparecerá justo cuando se diga en la grabación.' },
  { id: 'demo-04', startMs: 19500, endMs: 25500, text: 'Las fotografías cambian con suavidad mientras escuchas, y puedes pausar, retroceder o volver a empezar.', photo: 'demo-2' },
  { id: 'demo-05', startMs: 26000, endMs: 31500, text: 'Los tiempos los marca quien graba la voz; los de esta prueba son de ejemplo.', paragraph: true },
  { id: 'demo-06', startMs: 32000, endMs: 38000, text: 'Nada de esto es personal ni real: es contenido ficticio para probar la experiencia.', photo: 'demo-3' },
  { id: 'demo-07', startMs: 38500, endMs: 43000, text: 'Gracias por probar la vista previa.', paragraph: true },
];
export const WELCOME_DEMO = Object.freeze({
  id: 'prueba-bienvenida',
  kind: 'welcome',
  title: 'Vista previa de la sorpresa de bienvenida',
  summary: 'Contenido ficticio y sin voz para ver el sobre, la apertura y la lectura narrada con fotos. No es la sorpresa real.',
  status: STATUS.test,
  fictitious: true,
  record: false,
  envelope: { prompt: 'He preparado una vista previa', dedication: 'Para una persona de prueba…', button: 'Abrir la carta de prueba', sealLabel: 'Abrir el sobre de la vista previa' },
  photos: [
    { id: 'demo-1', src: illo('#7945B8', '#E98DBA', 'M330 470 C420 380 540 380 630 470'), alt: 'Ilustración de ejemplo en tonos morado y rosa, sin personas', width: 960, height: 720 },
    { id: 'demo-2', src: illo('#59318B', '#7945B8', 'M340 300 L480 440 L620 300'), alt: 'Ilustración de ejemplo en tonos morado profundo y lavanda, sin personas', width: 960, height: 720 },
    { id: 'demo-3', src: illo('#E98DBA', '#F1EAF9', 'M300 420 C400 330 560 330 660 420'), alt: 'Ilustración de ejemplo en tonos rosa y lavanda, sin personas', width: 960, height: 720 },
  ],
  audio: { label: 'Tu voz', src: null, durationMs: narrationEnd(DEMO_SEGMENTS) + 500 },
  narration: {
    version: 1,
    segments: DEMO_SEGMENTS,
    scenes: [
      { id: 'demo-e1', startMs: 0, layout: 'carta', dedication: 'Solo palabras de ejemplo' },
      { id: 'demo-e2', startMs: 6000, layout: 'una', photos: ['demo-1'], side: 'izq' },
      { id: 'demo-e3', startMs: 13000, layout: 'dos', photos: ['demo-1', 'demo-2'] },
      { id: 'demo-e4', startMs: 19500, layout: 'protagonista', photos: ['demo-2'], side: 'der', dedication: 'Ilustración de ejemplo' },
      { id: 'demo-e5', startMs: 26000, layout: 'collage', photos: ['demo-1', 'demo-2', 'demo-3'] },
      { id: 'demo-e6', startMs: 32000, layout: 'una', photos: ['demo-3'], side: 'izq' },
      { id: 'demo-e7', startMs: 38500, layout: 'carta' },
    ],
  },
  finale: { atMs: 43200, photos: ['demo-1', 'demo-2', 'demo-3'], title: 'Hasta aquí la vista previa', line: 'Nada de esto es real.', button: 'Entrar a nuestro pequeño mundo ♡' },
});

/**
 * La carta de bienvenida con su voz. Su texto, la grabación y las fotos son privados: aquí solo se dice dónde está el guion en el cajón privado.
 * ACTIVA desde el 5-dic-2026 (autorizada por el autor): su guion privado dice para quién es; a esa cuenta se le abre sola la primera vez y
 * las dos pueden volver a escucharla desde Experiencias especiales. Para retirarla: status inactive y WELCOME_ID = null.
 */
export const WELCOME_LETTER = Object.freeze({
  id: 'carta-bienvenida',
  kind: 'welcome',
  title: 'Mi carta para ti',
  summary: 'Una carta con mi voz',
  status: STATUS.active,
  privateContent: Object.freeze({ manifest: 'bienvenida/guion.json' }),
});

/** Experiencias conocidas. Las reales se añaden aquí con status 'inactive' y se activan solo con autorización. */
export const EXPERIENCES = Object.freeze([TEST_EXPERIENCE, WELCOME_DEMO, WELCOME_LETTER]);

/** Lista para mostrar (archivo): solo lo que se puede abrir, sin las de prueba salvo que se pida. */
export function listExperiences({ today = bogotaToday(), includeTest = false, source = EXPERIENCES } = {}) {
  return source.filter((e) => isOpenable(e, { today, includeTest }));
}

export function findExperience(id, opts = {}) {
  const source = opts.source || EXPERIENCES;
  const def = source.find((e) => e.id === id);
  return def && isOpenable(def, opts) ? def : null;
}
