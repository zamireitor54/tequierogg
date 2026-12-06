'use strict';
// Tarea interna (cada minuto, hora de Bogotá) para cuando el backend corre como proceso: envía a quien le toque en ese minuto.
function scheduleDailyPush({ cron, notifier, timezone, log = console }) {
  return cron.schedule('* * * * *', async () => {
    try {
      log.log('Cron push diario:', await notifier.sendDaily());
    } catch (error) {
      log.error('Error en cron push diario:', error);
    }
  }, { timezone });
}

module.exports = { scheduleDailyPush };
