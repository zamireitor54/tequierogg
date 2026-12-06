'use strict';
// Textos que envía el servidor de notificaciones: los MISMOS archivos que lee la aplicación (content/historico/).
// La ruta es literal a propósito: así el empaquetado de Vercel incluye el archivo en la función.
async function loadDailyMessages() {
  const { dailyMessages } = await import('../../content/historico/diarios.js');
  if (!Array.isArray(dailyMessages)) throw new Error('content/historico/diarios.js no exporta dailyMessages');
  return dailyMessages;
}

/**
 * Segundo capítulo (17-nov-2026 → 16-nov-2027): el texto del día vive en la tabla privada chapter_two_texts (sql/segundo-capitulo.sql), no en
 * el repositorio. Con la clave de servicio se pide SOLO el de esa fecha y solo si está aprobado; sin Supabase o sin texto → null (no se envía).
 */
function createChapterTwoMessages({ supabase = null, log = console } = {}) {
  return async function loadChapterTwoMessage(dateKey) {
    if (!supabase || !/^\d{4}-\d{2}-\d{2}$/.test(String(dateKey || ''))) return null;
    try {
      const { data, error } = await supabase.from('chapter_two_texts').select('body')
        .eq('collection', 'chapter-two').eq('date_key', dateKey).eq('status', 'approved').limit(1).maybeSingle();
      if (error) throw error;
      const body = String(data?.body || '').trim();
      return body || null;
    } catch (error) {
      log.error('No se pudo leer el texto del segundo capítulo:', error?.message || error);
      return null;
    }
  };
}

module.exports = { loadDailyMessages, createChapterTwoMessages };
