// Qué partes de la lectura narrada se escucharon DE VERDAD, en tramos de 5 s. Sin DOM. Volver a escuchar el mismo tramo no suma dos veces y
// adelantar no marca nada de lo saltado: así «la escuchó completa» solo se afirma si se oyó casi toda (ver shared progress en play.js).
// Se guarda como base64 de un mapa de bits (≈ 35 bytes para 22 minutos).
export const COVER_MS = 5000;
const MAX_BYTES = 2048; // ≈ 22 horas: más que suficiente, y un dato corrupto no crece sin límite

function decode(text) {
  try {
    if (typeof text !== 'string' || !text || text.length > MAX_BYTES * 2) return [];
    const raw = atob(text);
    return Array.from(raw, (c) => c.charCodeAt(0) & 0xff);
  } catch { return []; }
}

export function createCoverage(encoded = '') {
  const bytes = decode(encoded);
  const set = (i) => {
    const b = i >> 3;
    if (b >= MAX_BYTES) return;
    while (bytes.length <= b) bytes.push(0);
    bytes[b] |= 1 << (i & 7);
  };
  return {
    /** Se oyó de `fromMs` a `toMs` (un paso corto hacia delante). */
    add(fromMs, toMs) {
      if (!(Number.isFinite(fromMs) && Number.isFinite(toMs)) || toMs <= fromMs || fromMs < 0) return;
      for (let i = Math.floor(fromMs / COVER_MS); i <= Math.floor((toMs - 1) / COVER_MS); i += 1) set(i);
    },
    /** Milisegundos escuchados (tramos marcados × 5 s), sin pasar de la duración si se conoce. */
    heardMs(durationMs = Infinity) {
      let n = 0;
      for (const b of bytes) { let x = b; while (x) { n += x & 1; x >>= 1; } }
      return Math.min(n * COVER_MS, durationMs > 0 ? durationMs : Infinity);
    },
    encode() { return bytes.length ? btoa(String.fromCharCode(...bytes)) : ''; },
  };
}
