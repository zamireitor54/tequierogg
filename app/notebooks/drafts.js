// Borradores sin guardar de Cuadernos, en sessionStorage (solo esta pestaña y solo hasta cerrarla). Red de seguridad: si algo cierra Cuadernos
// sin avisar (el botón «atrás» del navegador, el sistema que descarta la pestaña), el texto escrito se recupera la próxima vez que se abra esa nota.
// Nunca se envía a ninguna parte. Todo está protegido con try/catch: sin almacenamiento, la protección simplemente no existe.
const KEY = 'zg-notebooks-drafts-v1';
const MAX_ENTRIES = 12;

export function createDrafts(storage) {
  const store = () => { try { return storage !== undefined ? storage : globalThis.sessionStorage || null; } catch { return null; } };
  const readAll = () => {
    try { const raw = store()?.getItem(KEY); const v = raw ? JSON.parse(raw) : {}; return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
  };
  const writeAll = (all) => { try { store()?.setItem(KEY, JSON.stringify(all)); } catch { /* sin espacio o sin almacenamiento */ } };
  return {
    read(key) { const t = readAll()[key]; return typeof t?.text === 'string' ? t.text : null; },
    write(key, text) {
      const all = readAll();
      all[key] = { text: String(text), at: Date.now() };
      const keys = Object.keys(all).sort((a, b) => all[b].at - all[a].at);
      for (const k of keys.slice(MAX_ENTRIES)) delete all[k];
      writeAll(all);
    },
    clear(key) { const all = readAll(); if (key in all) { delete all[key]; writeAll(all); } },
  };
}
