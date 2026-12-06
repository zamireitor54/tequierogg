'use strict';
// Día del calendario de mensajes diarios (primer capítulo: 17-nov-2025 → 16-nov-2026, 365 mensajes).
// Módulo puro y sin dependencias: se prueba sin arrancar server.js (que programa tareas y envía notificaciones).
//
// Antes: el número de día se "recortaba" a 364, así que pasado el 16-nov-2026 el servidor consideraba que seguía dentro del
// rango y reenviaba el ÚLTIMO mensaje todos los días. Ahora el cálculo devuelve el número real y quien decide si enviar
// usa `isSendableDay`.

const TIMEZONE = 'America/Bogota';
const MS_DAY = 24 * 60 * 60 * 1000;
const CHAPTER_START_UTC = Date.UTC(2025, 10, 17); // 17 de noviembre de 2025
const CHAPTER_DAYS = 365;
const LAST_DAY_INDEX = CHAPTER_DAYS - 1;          // 364

/**
 * Días transcurridos desde el inicio del capítulo, SIN recortar.
 * @param {{year:number, month:number, day:number}} parts Fecha civil en la zona horaria del servicio (month 1-12).
 * @returns {number} negativo antes del inicio; 0..364 durante el capítulo; ≥365 después.
 */
function calendarDayIndex(parts) {
  const targetUtc = Date.UTC(parts.year, parts.month - 1, parts.day);
  return Math.round((targetUtc - CHAPTER_START_UTC) / MS_DAY);
}

/** @returns {'upcoming'|'daily'|'archive'} */
function calendarState(parts) {
  const index = calendarDayIndex(parts);
  if (index < 0) return 'upcoming';
  if (index > LAST_DAY_INDEX) return 'archive';
  return 'daily';
}

/** ¿Hay un mensaje nuevo que enviar ese día? Solo durante el capítulo. */
function isSendableDay(index) {
  return Number.isInteger(index) && index >= 0 && index <= LAST_DAY_INDEX;
}

/**
 * Día a usar en envíos forzados o de prueba (iniciados a mano): se recorta al rango válido,
 * de modo que "enviar prueba" siga funcionando aunque el capítulo ya haya terminado.
 */
function clampForManualSend(index) {
  return Math.min(LAST_DAY_INDEX, Math.max(0, index));
}

/** Fecha y hora civiles de `date` en la zona del servicio (America/Bogota por omisión). */
function getTimePartsInTimezone(date = new Date(), timeZone = TIMEZONE) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23', // hour12:false puede devolver "24" a medianoche
  });
  const parts = formatter.formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value || '';
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: Number(get('hour')),
    minute: Number(get('minute')),
    dateKey: `${get('year')}-${get('month')}-${get('day')}`,
  };
}

/** Índice real del día (sin recortar): pasado el 16-nov-2026 devuelve ≥ 365 y NO se envía nada. */
function getCalendarDayNumber(date = new Date(), timeZone = TIMEZONE) {
  const { year, month, day } = getTimePartsInTimezone(date, timeZone);
  return calendarDayIndex({ year, month, day });
}

/**
 * Segundo capítulo: 17-nov-2026 → 16-nov-2027 (365 días), justo después del primero. Su índice es el del calendario menos 365.
 * El enlace de la notificación lo marca con «2:» (`?calendarDay=2:N`), que la aplicación ya entiende (app/letters/dates.js).
 */
const SECOND_CHAPTER_OFFSET = CHAPTER_DAYS;
function chapterTwoIndex(index) {
  const i = index - SECOND_CHAPTER_OFFSET;
  return Number.isInteger(i) && i >= 0 && i <= LAST_DAY_INDEX ? i : null;
}

module.exports = { TIMEZONE, calendarDayIndex, calendarState, isSendableDay, clampForManualSend, chapterTwoIndex, getTimePartsInTimezone, getCalendarDayNumber, CHAPTER_DAYS, LAST_DAY_INDEX };
