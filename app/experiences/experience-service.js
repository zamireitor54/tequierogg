// Adaptador remoto del registro de visualización (tabla `experience_views`, sql/experiencias-vistas.sql — ejecutada el 5-dic-2026).
//
// ACTIVADO: play.js (syncViews) llama a viewRecord.attachRemote(createExperienceService(), userId) con la sesión de cada persona antes de decidir
// si una sorpresa se abre sola. Con REMOTE_VIEWS_ENABLED = false todo vuelve a ser solo por dispositivo (sin ninguna petición a la tabla).
//
// Contrato (el que espera view-record.js): list(userId) → [{ expId, at }]; mark(userId, expId, at) → { ok }.
// Solo escribe user_id + experience_id + viewed_at de LA SESIÓN ACTUAL (RLS lo exige: user_id = auth.uid()); nunca borra ni edita lo de otros.
import { photoService } from '../gallery/photo-service.js';

export const REMOTE_VIEWS_ENABLED = true;

export function createExperienceService(deps = {}) {
  const base = deps.base || photoService;
  return {
    async list(userId) {
      const client = await base.getClient();
      const { data, error } = await client.from('experience_views').select('experience_id, viewed_at').eq('user_id', userId);
      if (error) throw error;
      return (data || []).map((r) => ({ expId: r.experience_id, at: Date.parse(r.viewed_at) }));
    },
    async mark(userId, expId, at) {
      const session = await base.getSession();
      if (!session.authed || session.userId !== userId) return { ok: false };
      const client = await base.getClient();
      const { error } = await client.from('experience_views').upsert(
        { user_id: userId, experience_id: expId, viewed_at: new Date(at).toISOString() },
        { onConflict: 'user_id,experience_id', ignoreDuplicates: true },
      );
      return { ok: !error };
    },
  };
}
