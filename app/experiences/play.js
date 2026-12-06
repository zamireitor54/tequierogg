// Abrir una experiencia especial con su registro de avance. La comparten el archivo (index.js) y la bienvenida (welcome.js).
// El contenido privado (voz, guion y fotos) se resuelve aquí, justo antes de abrir: nada se pide mientras nadie la abra.
import { recordsViews } from './registry.js';
import { viewRecord } from './view-record.js';
import { PREVIEW_USER, isLocalPreview, localPrivateClient } from './private-preview.js';
import { SUPABASE } from '../config.js';

// ¿Hay alguna sesión guardada en este navegador (aunque su token haya caducado y toque renovarlo)? Sin ninguna, no hay a quién mostrarle
// nada: no se descarga el SDK de Supabase ni arranca su refresco periódico en cada visita sin sesión.
function savedSession() {
  try { return !!localStorage.getItem(SUPABASE.storageKey); } catch { return true; }
}

export async function sessionUserId() {
  if (!savedSession()) return null;
  try {
    const { photoService } = await import('../gallery/photo-service.js');
    const s = await photoService.getSession();
    return s.authed ? s.userId : null;
  } catch { return null; }
}

/**
 * Lo visto se guarda también en la cuenta (tabla experience_views): antes de decidir nada se trae, una vez por persona, lo que la nube ya sabe.
 * Solo con el registro real y una sesión de verdad (nunca en la vista previa). Si falla, sigue valiendo el registro de este dispositivo.
 */
const synced = new Set();
export async function syncViews(userId, record = viewRecord) {
  if (!userId || userId === PREVIEW_USER || record !== viewRecord || synced.has(userId)) return;
  synced.add(userId);
  try {
    const { REMOTE_VIEWS_ENABLED, createExperienceService } = await import('./experience-service.js');
    if (REMOTE_VIEWS_ENABLED) await record.attachRemote(createExperienceService(), userId);
  } catch { /* sin conexión: queda lo de este dispositivo */ }
}

/** La definición completa. Las públicas ya lo son; las de contenido privado se piden a su cajón (o, en la vista previa, a este equipo). */
export async function loadDefinition(def, { loc } = {}) {
  if (!def.privateContent) return def;
  const { PRIVATE_CONTENT_ENABLED, resolvePrivateExperience } = await import('./private-content.js');
  if (def.preview) {
    if (!isLocalPreview(loc)) throw new Error('La vista previa privada solo existe en este equipo.');
    return resolvePrivateExperience(def, { client: localPrivateClient() });
  }
  if (!PRIVATE_CONTENT_ENABLED) throw new Error('El contenido privado todavía no está activado.');
  const { photoService } = await import('../gallery/photo-service.js');
  return resolvePrivateExperience(def, { client: await photoService.getClient() });
}

/**
 * Avance COMPARTIDO de la carta narrada (shared_activity, tipo 'experience'): solo si esa cuenta activó «Cómo voy con nuestra carta narrada» en
 * su rincón (shareActivity lo comprueba y, si no, no escribe nada). Pocas filas: al abrirla, al empezar, cada 25 % escuchado, al cerrar y al terminar.
 * «complete» exige haber ESCUCHADO al menos el 85 % (tramos reales, coverage.js): llegar al final saltando no cuenta como terminada.
 */
export const HEARD_TO_COMPLETE = 0.85;
export function createSharedProgress(expId, share) {
  let started = false;
  let lastQuarter = -1;
  let last = null;
  const send = (state, p) => void share('experience', expId, { state, positionMs: Math.round(p?.positionMs || 0), durationMs: Math.round(p?.durationMs || 0), heardMs: Math.round(p?.heardMs || 0) });
  let opened = false;
  return {
    opened() { if (!opened) { opened = true; send('open', null); } },
    progress(p) {
      last = p;
      if (!started) { started = true; send('start', p); }
      const q = p.durationMs > 0 ? Math.floor((4 * (p.heardMs || 0)) / p.durationMs) : 0;
      if (q > lastQuarter && q > 0 && q < 4) { lastQuarter = q; send('progress', p); } else if (lastQuarter < 0) lastQuarter = q;
    },
    complete(p) {
      const ok = p?.durationMs > 0 && (p.heardMs || 0) >= HEARD_TO_COMPLETE * p.durationMs;
      send(ok ? 'complete' : 'progress', { ...(last || {}), ...p, positionMs: p?.durationMs || last?.positionMs || 0 });
      last = null;
    },
    close() { if (last && started) send('progress', last); last = null; },
  };
}

/**
 * Abre `def` y lleva su registro: lo visto y el avance son de ESA persona y ESA experiencia. La vista previa privada usa un usuario de mentira,
 * así que nunca cuenta como visto por quien la recibe. Lanza si el contenido no se puede preparar.
 * @param {{ userId?: string|null, loaded?: object, record?: object, mode?: 'read'|null, onClose?: ()=>void, onEnter?: ()=>void }} [o]  `mode: 'read'`: abrirla para leerla, sin voz
 */
export async function playExperience(def, { userId = null, loaded = null, record = viewRecord, mode = null, onClose = () => {}, onEnter } = {}) {
  const full = loaded || await loadDefinition(def);
  const who = !recordsViews(full) ? null : def.preview ? PREVIEW_USER : (userId ?? await sessionUserId());
  if (who && !def.preview) await syncViews(who, record);
  const prog = who ? record.progress(who, def.id) : null;
  const { openExperience } = await import('./player.js');
  const shared = who && who !== PREVIEW_USER && !def.preview && record === viewRecord
    ? createSharedProgress(def.id, (...a) => import('../services/shared-activity.js').then((m) => m.shareActivity(...a)).catch(() => false)) : null;
  return openExperience(full, {
    initial: { ...(prog ? { positionMs: prog.positionMs, done: prog.done, seed: prog.seed, heardMs: prog.heardMs, coverage: prog.coverage } : {}), ...(mode ? { mode } : {}) },
    onOpened: (d) => { if (who) void record.mark(who, d.id, d); shared?.opened(); },
    onProgress: (p) => { if (who) record.saveProgress(who, def.id, p, full); shared?.progress(p); },
    onComplete: (p) => { if (who) record.complete(who, def.id, full); shared?.complete(p); },
    onReset: def.preview ? () => record.forget(PREVIEW_USER, def.id) : null,
    onClose: () => { shared?.close(); onClose(); },
    onEnter,
  });
}
