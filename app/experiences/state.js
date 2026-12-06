// Estado de una experiencia especial para UNA persona. Módulo SIN DOM.
//
// Seis estados, pensados para que nadie vea una sorpresa antes de tiempo ni la pierda después:
//   draft     «Borrador»                  falta contenido (o es la vista de prueba): solo la ve quien prepara.
//   prepared  «Preparada»                 el contenido está completo (voz real, texto con tiempos, fotos) pero NO está autorizada, o aún no llega su fecha.
//   activated «Activada»                  autorizada y disponible: la persona todavía no la ha empezado.
//   in-progress «En curso»                la empezó y la dejó a medias (se puede continuar donde iba).
//   completed «Completada»                la terminó; queda en el archivo y se puede volver a ver.
//   archive   «Disponible en el archivo»  guardada en Más → Experiencias especiales (status 'archived').
// El registro es POR USUARIO y POR EXPERIENCIA (view-record.js): lo que ve una persona nunca cuenta como visto por la otra.
import { validateExperience, STATUS } from './registry.js';
import { validateNarration } from './narration.js';
import { bogotaToday } from '../letters/dates.js';

export const STATES = Object.freeze({ draft: 'draft', prepared: 'prepared', activated: 'activated', inProgress: 'in-progress', completed: 'completed', archive: 'archive' });
export const STATE_LABELS = Object.freeze({
  draft: 'Borrador', prepared: 'Preparada', activated: 'Activada', 'in-progress': 'En curso', completed: 'Completada', archive: 'Disponible en el archivo',
});

/**
 * ¿Está completo el contenido de una sorpresa narrada? Devuelve qué falta (nunca lo inventa ni lo completa).
 * Una sorpresa con voz necesita: el archivo de voz REAL (`audio.src`), el texto con tiempos (`narration`) y al menos una foto.
 * Una carta sin voz (`letter`) solo necesita su texto.
 */
export function contentReadiness(def) {
  const missing = [];
  if (!def || typeof def !== 'object') return { complete: false, missing: ['definición'] };
  if (!validateExperience(def).ok) missing.push('definición válida');
  if (def.narration) {
    if (!def.audio?.src) missing.push('voz real (audio.src)');
    const photoIds = (def.photos || []).map((p) => p.id).filter(Boolean);
    const dur = Number.isFinite(def.audio?.durationMs) ? def.audio.durationMs : null;
    if (!validateNarration(def.narration, { photoIds, audioDurationMs: dur }).ok) missing.push('texto con tiempos válido');
    if (!def.photos?.length) missing.push('fotos');
  } else if (!def.letter?.paragraphs?.length) missing.push('carta');
  return { complete: missing.length === 0, missing };
}

/**
 * @param {object} def
 * @param {{ today?: string, progress?: {positionMs:number, done:boolean}|null }} [o]
 */
export function experienceState(def, { today = bogotaToday(), progress = null } = {}) {
  if (!def) return null;
  if (def.status === STATUS.archived) return STATES.archive;
  if (def.status === STATUS.test) return STATES.draft;
  // Con contenido privado la definición pública no trae el texto: si está activada, su preparación se comprueba al abrirla.
  const ready = contentReadiness(def).complete || (!!def.privateContent && def.status === STATUS.active);
  if (def.status === STATUS.inactive) return ready ? STATES.prepared : STATES.draft;
  if (def.status === STATUS.active) {
    if (!ready) return STATES.draft;                                  // «activada» sin contenido completo no se muestra como activa
    if (def.availableFrom && def.availableFrom > today) return STATES.prepared;
    if (progress?.done) return STATES.completed;
    if (progress && progress.positionMs > 0) return STATES.inProgress;
    return STATES.activated;
  }
  return STATES.draft;
}

/** ¿Se puede abrir (y por tanto volver a ver) en este estado? Borrador y Preparada nunca se abren por una persona. */
export const isPlayableState = (state) => state === STATES.activated || state === STATES.inProgress || state === STATES.completed || state === STATES.archive;

/** Qué ofrece el botón de la lista según el estado. */
export function actionFor(state, { positionMs = 0 } = {}) {
  switch (state) {
    case STATES.inProgress: return { primary: 'Continuar', secondary: positionMs > 0 ? 'Empezar de nuevo' : null };
    case STATES.completed: return { primary: 'Volver a verla', secondary: null };
    case STATES.archive: return { primary: 'Abrir', secondary: null };
    case STATES.activated: return { primary: 'Abrir la sorpresa', secondary: null };
    default: return { primary: null, secondary: null };
  }
}
