// Registro de visualización de las experiencias. Sin DOM.
//
// Distingue USUARIO y EXPERIENCIA: la clave es `<usuario>:<experiencia>`, de modo que lo que vio una persona nunca cuenta como visto por la otra.
//
// HOY el registro es local POR DISPOSITIVO (localStorage) y se etiqueta así (`scope: 'device'`): NUNCA se afirma que una experiencia «ya se mostró
// en todos tus dispositivos». Cuando exista la tabla `experience_views` (sql/experiencias-vistas.sql, aún NO ejecutada) y se active
// REMOTE_VIEWS_ENABLED, attachRemote() la sincroniza por usuario y solo entonces el alcance es 'account', y únicamente para lo que la nube
// confirmó para ESE usuario. Sin sesión (sin userId) no se persiste nada: la sorpresa no se «gasta» en un navegador anónimo.
//
// Todo acceso a almacenamiento va en try/catch (modo privado, bloqueado o lleno): sin él se funciona en memoria.

export const VIEW_STORAGE_PREFIX = 'zamge.experiences.seen.v1';
const OFFERED_PREFIX = 'zamge.experiences.offered.v1';   // «ya se le abrió sola una vez» (aunque la cerrara sin abrir el sobre)
export const VIEW_SCOPES = Object.freeze({
  none: Object.freeze({ scope: 'none', label: 'Sin sesión: no se guarda' }),
  device: Object.freeze({ scope: 'device', label: 'Vista en este dispositivo' }),
  account: Object.freeze({ scope: 'account', label: 'Guardado en tu cuenta' }),
});

const ID_RE = /^[a-z0-9][a-z0-9-]{1,47}$/;
const USER_RE = /^[A-Za-z0-9_.:-]{1,80}$/;

function defaultStorage() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

/**
 * @param {object} [o]
 * @param {Storage|null} [o.storage]  por omisión localStorage (null → solo memoria)
 * @param {() => number} [o.now]
 * @param {string} [o.prefix]
 */
export function createViewRecord({ storage = defaultStorage(), now = Date.now, prefix = VIEW_STORAGE_PREFIX } = {}) {
  const memory = new Map();   // clave → epoch ms (lo de esta sesión y lo leído)
  const cloud = new Set();    // claves confirmadas por la nube para ese usuario
  const offered = new Set();
  let remote = null;

  const keyFor = (userId, expId) => (USER_RE.test(String(userId ?? '')) && ID_RE.test(String(expId ?? '')) ? `${userId}:${expId}` : null);
  const storageKey = (key) => `${prefix}:${key}`;

  // Formato local: v1 { v, at } (primera visualización) · v2 { v, at, pos?, dur?, done?, doneAt?, seed?, heard?, cov? } (además el avance de la lectura
  // narrada, su cierre, la semilla del montaje de fotos, para que al continuar se vea igual, y el tiempo escuchado de verdad).
  // Los registros v1 existentes se leen tal cual (sin avance ni «completada»); al guardar progreso se reescriben como v2 conservando `at`.
  function readData(key) {
    try {
      const raw = storage?.getItem(storageKey(key));
      const data = raw ? JSON.parse(raw) : null;
      return data && (data.v === 1 || data.v === 2) && Number.isFinite(data.at) ? data : null;
    } catch { return null; }
  }
  const readLocal = (key) => readData(key)?.at ?? null;
  function writeLocal(key, at, extra = null) {
    try {
      const prev = readData(key) || {};
      const next = extra || (prev.v === 2 ? { pos: prev.pos, dur: prev.dur, done: prev.done, doneAt: prev.doneAt, seed: prev.seed, heard: prev.heard, cov: prev.cov } : null);
      const body = next ? { v: 2, at, ...Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined)) } : { v: 1, at };
      storage?.setItem(storageKey(key), JSON.stringify(body));
      return !!storage;
    } catch { return false; }
  }

  const api = {
    keyFor,
    /** { seen, at, scope } para ese usuario y esa experiencia. Sin usuario válido: nunca «vista». */
    status(userId, expId) {
      const key = keyFor(userId, expId);
      if (!key) return { seen: false, at: null, scope: 'none' };
      const at = memory.get(key) ?? readLocal(key);
      if (at == null) return { seen: false, at: null, scope: cloud.has(key) ? 'account' : 'device' };
      return { seen: true, at, scope: cloud.has(key) ? 'account' : 'device' };
    },
    isSeen: (userId, expId) => api.status(userId, expId).seen,
    /**
     * Marca como vista. `def` (opcional) evita escribir cuando la experiencia pide no registrar (prueba).
     * Resuelve { ok, persisted, scope, reason? }; nunca lanza ni espera a la nube más de lo necesario.
     */
    async mark(userId, expId, def = null) {
      if (def && (def.status === 'test' || def.record === false)) return { ok: true, persisted: false, scope: 'none', reason: 'no-record' };
      const key = keyFor(userId, expId);
      if (!key) return { ok: false, persisted: false, scope: 'none', reason: 'no-user' };
      const at = memory.get(key) ?? readLocal(key) ?? now();
      memory.set(key, at);
      const stored = writeLocal(key, at);
      let scope = stored ? 'device' : 'none';
      if (remote) {
        try {
          const res = await remote.mark(userId, expId, at);
          if (res && res.ok !== false) { cloud.add(key); scope = 'account'; }
        } catch { /* sin conexión o sin tabla: se queda en el dispositivo */ }
      }
      return { ok: true, persisted: scope !== 'none', scope };
    },
    /**
     * Avance de la lectura narrada de ESA experiencia para ESE usuario (solo en este dispositivo; la nube no guarda el avance).
     * { positionMs, durationMs, done, doneAt, heardMs, coverage, seed? }. Sin usuario válido o sin registro: ceros y done false.
     */
    progress(userId, expId) {
      const key = keyFor(userId, expId);
      const d = key ? readData(key) : null;
      return { positionMs: d?.v === 2 && Number.isFinite(d.pos) ? d.pos : 0, durationMs: d?.v === 2 && Number.isFinite(d.dur) ? d.dur : 0, done: d?.v === 2 && d.done === true, doneAt: d?.v === 2 && Number.isFinite(d.doneAt) ? d.doneAt : null, heardMs: d?.v === 2 && Number.isFinite(d.heard) ? d.heard : 0, coverage: d?.v === 2 && typeof d.cov === 'string' ? d.cov : '', ...(d?.v === 2 && Number.isInteger(d.seed) && d.seed > 0 ? { seed: d.seed } : {}) };
    },
    /** Guarda dónde va la lectura. No crea un registro de «vista» por sí mismo (eso lo hace mark) ni escribe para experiencias de prueba. */
    saveProgress(userId, expId, { positionMs, durationMs, seed, heardMs, coverage } = {}, def = null) {
      if (def && (def.status === 'test' || def.record === false)) return false;
      const key = keyFor(userId, expId);
      if (!key || !Number.isFinite(positionMs) || positionMs < 0) return false;
      const at = memory.get(key) ?? readLocal(key) ?? now();
      memory.set(key, at);
      const prev = api.progress(userId, expId);
      return writeLocal(key, at, { pos: Math.round(positionMs), dur: Number.isFinite(durationMs) ? Math.round(durationMs) : prev.durationMs || undefined, done: prev.done || undefined, doneAt: prev.doneAt ?? undefined, seed: Number.isInteger(seed) && seed > 0 ? seed : prev.seed ?? undefined, heard: Math.round(Math.max(prev.heardMs, Number.isFinite(heardMs) ? heardMs : 0)) || undefined, cov: typeof coverage === 'string' && coverage.length <= 4096 && coverage.length >= prev.coverage.length ? coverage || undefined : prev.coverage || undefined });
    },
    /** Marca la lectura como completada (queda en el archivo y ya no se reanuda). */
    complete(userId, expId, def = null) {
      if (def && (def.status === 'test' || def.record === false)) return false;
      const key = keyFor(userId, expId);
      if (!key) return false;
      const at = memory.get(key) ?? readLocal(key) ?? now();
      memory.set(key, at);
      const prev = api.progress(userId, expId);
      return writeLocal(key, at, { pos: 0, dur: prev.durationMs || undefined, done: true, doneAt: prev.doneAt ?? now(), seed: prev.seed ?? undefined, heard: prev.heardMs || undefined, cov: prev.coverage || undefined });
    },
    /** Adaptador { list(userId): Promise<{expId, at}[]>, mark(userId, expId, at): Promise<{ok}> } (experience-service lo cumple). Solo si REMOTE_VIEWS_ENABLED. */
    async attachRemote(adapter, userId) {
      remote = adapter || null;
      if (!remote || !USER_RE.test(String(userId ?? ''))) return { ok: false };
      try {
        const rows = await remote.list(userId);
        for (const r of rows || []) {
          const key = keyFor(userId, r.expId);
          if (!key) continue;
          const at = Number.isFinite(r.at) ? r.at : now();
          const have = memory.get(key) ?? readLocal(key);
          const merged = have == null ? at : Math.min(have, at);
          memory.set(key, merged);
          writeLocal(key, merged);
          cloud.add(key);
        }
        return { ok: true };
      } catch { return { ok: false }; }
    },
    hasRemote: () => !!remote,
    /** Anota que ya se le ofreció sola: no vuelve a abrirse por su cuenta (queda el aviso de Inicio). Solo en este dispositivo. */
    offer(userId, expId) {
      const key = keyFor(userId, expId);
      if (!key) return false;
      offered.add(key);
      try { storage?.setItem(`${OFFERED_PREFIX}:${key}`, '1'); } catch { /* ignorado: queda en memoria */ }
      return true;
    },
    wasOffered(userId, expId) {
      const key = keyFor(userId, expId);
      if (!key) return false;
      try { return offered.has(key) || storage?.getItem(`${OFFERED_PREFIX}:${key}`) === '1'; } catch { return offered.has(key); }
    },
    /** Para pruebas y para «Volver a empezar»: olvida lo visto de ESA experiencia para ESE usuario (solo local). */
    forget(userId, expId) {
      const key = keyFor(userId, expId);
      if (!key) return false;
      memory.delete(key); cloud.delete(key); offered.delete(key);
      try { storage?.removeItem(storageKey(key)); storage?.removeItem(`${OFFERED_PREFIX}:${key}`); } catch { /* ignorado */ }
      return true;
    },
  };
  return api;
}

/** Instancia compartida de la aplicación. */
export const viewRecord = createViewRecord();
