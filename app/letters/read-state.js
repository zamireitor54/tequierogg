// Estado de lectura de las cartas: qué cartas ya se leyeron.
//
// HOY es local por dispositivo (localStorage, clave `zamge.letters.read.v1`) y se etiqueta así de forma honesta (scope() → 'device').
// Cuando exista la tabla `letter_reads` (sql/cartas-nuevas.sql, aún no ejecutada) se puede persistir por usuario con attachRemote():
// el contrato del adaptador es { list(): Promise<{id, readAt}[]>, mark(id): Promise<unknown> } (letter-service.readRemote() lo cumple).
// Hasta que una sincronización salga bien, el alcance sigue siendo 'device': nunca se afirma que otro dispositivo ya lo vio.
//
// Sin DOM. Todo acceso a almacenamiento va en try/catch (modo privado, almacenamiento bloqueado o lleno): sin él funciona en memoria.

export const READ_STORAGE_KEY = 'zamge.letters.read.v1';
export const READ_SCOPES = Object.freeze({
  device: Object.freeze({ scope: 'device', label: 'Solo en este dispositivo' }),
  account: Object.freeze({ scope: 'account', label: 'Guardado en tu cuenta' }),
});

const ID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;

function defaultStorage() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

/**
 * @param {object} [o]
 * @param {Storage|null} [o.storage]  por omisión localStorage (null → solo memoria)
 * @param {() => number} [o.now]
 * @param {string} [o.key]
 */
export function createReadState({ storage = defaultStorage(), now = Date.now, key = READ_STORAGE_KEY } = {}) {
  const listeners = new Set();
  let remote = null;
  let synced = false;
  let persistent = !!storage;
  const read = new Map(); // id → epoch ms

  try {
    const raw = storage?.getItem(key);
    const data = raw ? JSON.parse(raw) : null;
    if (data && data.v === 1 && data.read && typeof data.read === 'object') {
      for (const [id, at] of Object.entries(data.read)) if (ID_RE.test(id) && Number.isFinite(at)) read.set(id, at);
    }
  } catch { /* datos corruptos o almacenamiento bloqueado: se empieza vacío */ }

  function persist() {
    if (!storage) { persistent = false; return; }
    try { storage.setItem(key, JSON.stringify({ v: 1, read: Object.fromEntries(read) })); persistent = true; } catch { persistent = false; }
  }
  const emit = () => { for (const fn of [...listeners]) { try { fn(); } catch { /* un oyente no rompe a los demás */ } } };
  const valid = (id) => typeof id === 'string' && ID_RE.test(id);

  const api = {
    isRead: (id) => read.has(id),
    readAt: (id) => read.get(id) ?? null,
    readIds: () => [...read.keys()],
    /** Cuántas de `ids` (o de las que cumplen el predicado) están leídas. */
    countRead: (ids) => (typeof ids === 'function' ? [...read.keys()].filter(ids).length : [...ids].filter((id) => read.has(id)).length),
    /** Marca una carta como leída. true si cambió algo. Con un adaptador remoto también la envía (sin esperar y sin romper si falla). */
    markRead(id) {
      if (!valid(id) || read.has(id)) return false;
      read.set(id, now());
      persist();
      if (remote && synced) Promise.resolve().then(() => remote.mark(id)).catch(() => {});
      emit();
      return true;
    },
    markUnread(id) {
      if (!read.delete(id)) return false;
      persist();
      emit();
      return true;
    },
    clear() { if (!read.size) return; read.clear(); persist(); emit(); },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** Dónde se guarda esto: 'device' (siempre, hasta una sincronización correcta) o 'account'; `persistent` false = solo memoria. */
    scope: () => ({ ...(synced ? READ_SCOPES.account : READ_SCOPES.device), persistent }),

    /** Conecta el almacén por usuario (cuando exista la tabla). No lanza: devuelve { ok, error? } y deja el alcance en 'device' si falla. */
    attachRemote(adapter) { remote = adapter || null; synced = false; return remote ? api.sync() : Promise.resolve({ ok: false, error: 'sin adaptador' }); },
    async sync() {
      if (!remote) return { ok: false, error: 'sin adaptador' };
      try {
        const rows = await remote.list();
        const remoteIds = new Set();
        let changed = false;
        for (const row of Array.isArray(rows) ? rows : []) {
          if (!row || !valid(row.id)) continue;
          remoteIds.add(row.id);
          const at = Number.isFinite(row.readAt) ? row.readAt : now();
          if (!read.has(row.id) || at < read.get(row.id)) { read.set(row.id, at); changed = true; }
        }
        if (changed) { persist(); emit(); }
        for (const id of [...read.keys()]) if (!remoteIds.has(id)) await remote.mark(id); // lo leído solo aquí también sube a la cuenta
        synced = true;
        emit();
        return { ok: true };
      } catch (e) {
        synced = false;
        return { ok: false, error: String(e?.code || e?.message || e) };
      }
    },
  };
  return api;
}

/** Instancia de la aplicación (localStorage del dispositivo). */
export const readState = createReadState();
