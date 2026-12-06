'use strict';
// Textos que envía el servidor de notificaciones: los MISMOS archivos que lee la aplicación (content/historico/).
// La ruta es literal a propósito: así el empaquetado de Vercel incluye el archivo en la función.
const { effectiveRevisions, mainTextFor } = require('../services/revisions');

async function loadDailyMessages() {
  const { dailyMessages } = await import('../../content/historico/diarios.js');
  if (!Array.isArray(dailyMessages)) throw new Error('content/historico/diarios.js no exporta dailyMessages');
  return dailyMessages;
}

/**
 * Segundo capítulo (17-nov-2026 → 16-nov-2027): el texto del día vive en la tabla privada chapter_two_texts (sql/segundo-capitulo.sql), no en
 * el repositorio. Con la clave de servicio se pide el aprobado de esa fecha y, encima, las ediciones publicadas desde «Mi pequeño rincón»
 * (content_revisions): si el autor cambió el mensaje de mañana, el aviso de mañana lleva el nuevo; si lo movió de fecha, viaja con él.
 * Sin Supabase o sin texto → null (no se envía).
 */
function createChapterTwoMessages({ supabase = null, now = () => new Date(), log = console } = {}) {
  return async function loadChapterTwoMessage(dateKey) {
    if (!supabase || !/^\d{4}-\d{2}-\d{2}$/.test(String(dateKey || ''))) return null;
    try {
      const { data, error } = await supabase.from('chapter_two_texts').select('id, date_key, body')
        .eq('collection', 'chapter-two').eq('date_key', dateKey).eq('status', 'approved');
      if (error) throw error;
      let effective = new Map();
      try {
        const revs = await supabase.from('content_revisions').select('content_id, date_key, body, status, is_new, publish_at, published_at, created_at')
          .eq('collection', 'chapter-two').in('status', ['published', 'archived']);
        if (revs.error) throw revs.error;
        effective = effectiveRevisions(revs.data, now());
      } catch (e) { log.warn('Sin versiones editadas (se envía el original):', e?.message || e); }
      return mainTextFor(dateKey, (data || []).map((r) => ({ ...r, date_key: String(r.date_key).slice(0, 10) })), effective)?.body || null;
    } catch (error) {
      log.error('No se pudo leer el texto del segundo capítulo:', error?.message || error);
      return null;
    }
  };
}

module.exports = { loadDailyMessages, createChapterTwoMessages };
