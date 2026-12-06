// Preferencias locales de interfaz (solo este dispositivo; nada se envía a ningún servidor).
const KEY = 'zamge-motion';

/** @returns {'auto'|'reduce'} */
export function getMotionPreference() {
  try { return localStorage.getItem(KEY) === 'reduce' ? 'reduce' : 'auto'; } catch { return 'auto'; }
}

export function applyMotionPreference(pref = getMotionPreference()) {
  if (pref === 'reduce') document.documentElement.dataset.motion = 'reduce';
  else delete document.documentElement.dataset.motion;
}

export function setMotionPreference(pref) {
  try {
    if (pref === 'reduce') localStorage.setItem(KEY, 'reduce');
    else localStorage.removeItem(KEY);
  } catch { /* sin almacenamiento: el cambio solo dura esta sesión */ }
  applyMotionPreference(pref);
}
