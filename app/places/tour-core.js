// «Recorriendo nuestra historia» · decisiones puras del recorrido automático de Nuestros lugares. Sin DOM, sin Leaflet, sin red y sin estado
// global: se prueba con `node --test` (tests/unit/places-tour.test.mjs). El controlador con temporizadores y mapa está en tour.js.
//
//  · Candidatos: SOLO recuerdos reales con coordenadas reales (las que ya trae el modelo derivado de Recuerdos) y con fotografía. Nunca se
//    inventa una ubicación ni se geocodifica.
//  · Cola: orden aleatorio SIN repetir hasta agotar el conjunto; después se prepara otra ronda (que no empieza por el último mostrado).
//    Dos recuerdos seguidos no son del mismo lugar mientras haya alternativa (variedad de lugares, momentos y fotografías).
//  · Historial acotado para «anterior» (y para volver a avanzar sin sortear de nuevo).
//  · Tiempo de permanencia: 10 s y hasta 15 s cuando el mensaje original es largo.

export const DWELL_MIN_MS = 10000;
export const DWELL_MAX_MS = 15000;
export const DWELL_FREE_CHARS = 60;       // hasta este largo el mensaje se lee dentro de los 10 s
export const DWELL_FULL_CHARS = 300;      // a partir de este largo se llega a los 15 s
export const INTRO_MS = 1400;             // mapa general a la vista antes del primer recuerdo
export const HISTORY_MAX = 60;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Cuánto se queda un recuerdo en pantalla según su mensaje (se redondea a 100 ms). Sin mensaje, el mínimo: no hay nada que leer. */
export function dwellFor(message) {
  const len = typeof message === 'string' ? message.trim().length : 0;
  const t = clamp((len - DWELL_FREE_CHARS) / (DWELL_FULL_CHARS - DWELL_FREE_CHARS), 0, 1);
  return Math.round((DWELL_MIN_MS + t * (DWELL_MAX_MS - DWELL_MIN_MS)) / 100) * 100;
}

const validCoord = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(Math.abs(lat) < 1e-6 && Math.abs(lng) < 1e-6);

/**
 * Candidatos del recorrido a partir del modelo de lugares (model.js): un candidato por recuerdo que está en un punto real del mapa.
 * @param {{ located: object[] }} model
 * @param {{ hasPhoto?: (item:object) => boolean }} [opts]  por defecto, el recuerdo debe tener `url`.
 * @returns {{ id:string, placeKey:string, pointKey:string, pinId:string, lat:number, lng:number, day:string, item:object }[]}
 */
export function candidatesFrom(model, { hasPhoto = (item) => typeof item?.url === 'string' && !!item.url.trim() } = {}) {
  const out = [];
  const seen = new Set();
  for (const place of model?.located || []) {
    for (const point of place.points || []) {
      if (!validCoord(point.lat, point.lng)) continue;
      for (const item of point.items || []) {
        const id = item?.id === undefined || item?.id === null ? '' : String(item.id);
        if (!id || seen.has(id) || !hasPhoto(item)) continue;
        seen.add(id);
        out.push({ id, placeKey: place.key, pointKey: point.key, pinId: `${place.key}|${point.key}`, lat: point.lat, lng: point.lng, day: String(item.date || item.created_at || '').slice(0, 10), item });
      }
    }
  }
  return out;
}

/** Baraja (Fisher–Yates) una copia. */
export function shuffled(list, rng = Math.random) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Ordena una ronda: aleatoria y sin dos recuerdos seguidos del mismo lugar siempre que sea posible (varios lugares, ninguno con más de la
 * mitad de la ronda). Se elige el siguiente lugar al azar, con más probabilidad cuantos más recuerdos le quedan; un lugar con mayoría
 * absoluta de lo que queda se coloca ya (si no, acabaría repetido al final).
 * @param {{id:string, placeKey:string}[]} cands
 * @param {{ rng?: () => number, afterPlace?: string, afterId?: string }} [o]  `afterPlace`/`afterId` = lo último mostrado (la ronda no empieza por ello)
 * @returns {{id:string, placeKey:string}[]}
 */
export function arrangeRound(cands, { rng = Math.random, afterPlace = '', afterId = '' } = {}) {
  const groups = new Map();
  for (const c of shuffled(cands, rng)) {
    if (!groups.has(c.placeKey)) groups.set(c.placeKey, []);
    groups.get(c.placeKey).push(c);
  }
  const out = [];
  let left = cands.length;
  let prev = afterPlace;
  while (left > 0) {
    const open = [...groups].filter(([k, list]) => list.length && k !== prev);
    let pick;
    if (!open.length) pick = prev;                                                  // solo queda el lugar anterior: no hay alternativa
    else {
      const major = open.find(([, list]) => list.length * 2 > left);
      if (major) pick = major[0];
      else {
        let r = rng() * open.reduce((n, [, list]) => n + list.length, 0);
        pick = open[open.length - 1][0];
        for (const [k, list] of open) { r -= list.length; if (r < 0) { pick = k; break; } }
      }
    }
    out.push(groups.get(pick).pop());
    prev = pick;
    left -= 1;
  }
  // Una ronda nueva nunca empieza por el último recuerdo mostrado (si hay otro).
  if (afterId && out.length > 1 && out[0].id === afterId) out.push(out.shift());
  return out;
}

/**
 * Cola del recorrido. Sin DOM ni temporizadores.
 * @param {{ rng?: () => number, historyMax?: number }} [o]
 */
export function createQueue({ rng = Math.random, historyMax = HISTORY_MAX } = {}) {
  const byId = new Map();       // id → candidato vigente
  let remaining = [];           // candidatos aún no mostrados en esta ronda (en el orden en que saldrán)
  let history = [];             // ids mostrados, el más antiguo primero (acotado)
  let cursor = -1;              // posición en history del recuerdo actual (-1 = ninguno)
  let rounds = 0;
  let served = 0;

  const lastShown = () => (history.length ? byId.get(history[history.length - 1]) || null : null);

  function refill() {
    if (remaining.length || !byId.size) return;
    const last = lastShown();
    remaining = arrangeRound([...byId.values()], { rng, afterPlace: last?.placeKey || '', afterId: last?.id || '' });
    rounds += 1;
  }

  const api = {
    /** Sincroniza con los candidatos vigentes: quita lo que ya no existe, mete lo nuevo (en un lugar aleatorio de lo que queda). */
    sync(cands) {
      const next = new Map();
      for (const c of cands || []) if (c && c.id !== undefined && !next.has(c.id)) next.set(c.id, c);
      const fresh = [...next.values()].filter((c) => !byId.has(c.id));
      byId.clear();
      for (const [id, c] of next) byId.set(id, c);
      remaining = remaining.filter((c) => byId.has(c.id)).map((c) => byId.get(c.id));
      // Lo nuevo entra en lo que queda de la ronda solo si no se mostró ya. Sin ronda en curso (primera vez) no se reparte aquí: refill() la ordena.
      const shown = new Set(history);
      const unseen = fresh.filter((c) => !shown.has(c.id));
      if (remaining.length) for (const c of unseen) remaining.splice(Math.floor(rng() * (remaining.length + 1)), 0, c);
      else if (history.length && unseen.length) remaining = arrangeRound(unseen, { rng, afterPlace: lastShown()?.placeKey || '' });
      if (history.some((id) => !byId.has(id))) {
        const keep = history.filter((id) => byId.has(id));
        const curId = cursor >= 0 ? history[cursor] : null;
        history = keep;
        cursor = curId && byId.has(curId) ? keep.indexOf(curId) : Math.min(keep.length - 1, cursor);
      }
      if (!byId.size) { remaining = []; history = []; cursor = -1; }
      return api;
    },
    /** El recuerdo que saldrá con next() (sin consumirlo) o null. */
    peek() {
      if (cursor < history.length - 1) return byId.get(history[cursor + 1]) || null;
      refill();
      return remaining[0] || null;
    },
    /** Avanza: primero lo ya mostrado (si se retrocedió) y después lo siguiente de la ronda. */
    next() {
      if (cursor < history.length - 1) { cursor += 1; return byId.get(history[cursor]) || null; }
      refill();
      const c = remaining.shift();
      if (!c) return null;
      history.push(c.id);
      if (history.length > historyMax) history.shift();
      cursor = history.length - 1;
      served += 1;
      return c;
    },
    /** Retrocede dentro del historial; null si no hay anterior. */
    prev() {
      if (cursor <= 0) return null;
      cursor -= 1;
      return byId.get(history[cursor]) || null;
    },
    /** Marca un recuerdo concreto como el actual (restaurar tras volver del visor) sin alterar el resto de la ronda. */
    setCurrent(id) {
      const key = String(id);
      const c = byId.get(key);
      if (!c) return null;
      const at = history.lastIndexOf(key);
      if (at >= 0) { cursor = at; return c; }
      refill();                                              // sin ronda en curso se prepara antes de sacar de ella este recuerdo
      remaining = remaining.filter((x) => x.id !== key);
      history.push(key);
      if (history.length > historyMax) history.shift();
      cursor = history.length - 1;
      return c;
    },
    get current() { return cursor >= 0 ? byId.get(history[cursor]) || null : null; },
    get size() { return byId.size; },
    get hasPrev() { return cursor > 0; },
    get remaining() { return remaining.length; },
    debug() { return { size: byId.size, remaining: remaining.length, history: [...history], cursor, rounds, served }; },
  };
  return api;
}
