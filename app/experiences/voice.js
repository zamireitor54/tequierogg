// La VOZ REAL de una experiencia narrada: un solo elemento <audio>, preparado con el gesto de abrir, recuperable si se corta la conexión, y el
// permiso para que la pantalla no se apague mientras suena. No sintetiza ni modifica nada: reproduce el archivo que aporta quien graba.
import { h } from '../utils/dom.js';

/** ¿El navegador deja cambiar el volumen? (iPhone no: siempre responde 1). */
export function volumeAdjustable(doc = document) {
  try { const probe = doc.createElement('audio'); probe.volume = 0.5; return probe.volume === 0.5 && !/iP(hone|ad|od)/.test(doc.defaultView?.navigator?.userAgent || ''); } catch { return false; }
}

/**
 * @param {object} o
 * @param {string} o.src
 * @param {HTMLElement} o.host              dónde vive el elemento (se elimina al soltar)
 * @param {(info:{started:boolean}) => void} o.onError   no se pudo cargar (started=false) o se cortó a mitad (started=true)
 * @param {(waiting:boolean) => void} [o.onWaiting]
 * @param {() => void} [o.onMeta]
 */
export function createVoice({ src, host, preload = 'auto', onError, onWaiting = () => {}, onMeta = () => {} }) {
  const audio = h('audio', { preload, src, 'aria-hidden': 'true' });
  let released = false;
  let started = false;      // llegó a sonar alguna vez (distingue «no carga» de «se cortó»)
  let claimed = false;      // quien reproduce de verdad ya la pidió: la preparación no debe pausarla
  let waitTimer = 0;
  const waiting = (on) => {
    clearTimeout(waitTimer); waitTimer = 0;
    if (on) waitTimer = setTimeout(() => onWaiting(true), 900); else onWaiting(false);
  };
  audio.addEventListener('error', () => { if (!released && audio.error) { waiting(false); onError({ started }); } });
  audio.addEventListener('playing', () => { if (claimed) started = true; waiting(false); });
  audio.addEventListener('waiting', () => { if (!audio.paused) waiting(true); });
  ['pause', 'canplay', 'ended'].forEach((type) => audio.addEventListener(type, () => waiting(false)));
  ['loadedmetadata', 'durationchange'].forEach((type) => audio.addEventListener(type, () => onMeta()));
  host.append(audio);

  return {
    audio,
    get released() { return released; },
    /**
     * Llamar DENTRO del gesto de abrir el sobre: deja el elemento autorizado para sonar después de la animación (los teléfonos exigen que la
     * primera reproducción nazca de un toque). Se prepara en silencio y se detiene enseguida.
     */
    prime() {
      audio.muted = true;
      let attempt;
      try { attempt = audio.play(); } catch { attempt = Promise.reject(new Error('no')); }
      this.primed = Promise.resolve(attempt).then(() => { if (!claimed) { audio.pause(); try { audio.currentTime = 0; } catch { /* sin metadatos */ } } return true; }, () => false)
        .finally(() => { audio.muted = false; });
      return this.primed;
    },
    primed: Promise.resolve(false),
    claim() { claimed = true; audio.muted = false; },
    /** Vuelve a pedir el archivo (tras un corte) y deja la posición donde iba. */
    reload(positionMs) {
      if (released) return;
      audio.load();
      try { audio.currentTime = positionMs / 1000; } catch { /* se aplica al llegar los metadatos */ }
    },
    release() {
      if (released) return;
      released = true;
      clearTimeout(waitTimer);
      try { audio.pause(); audio.removeAttribute('src'); audio.load(); } catch { /* ya liberado */ }
      audio.remove();
    },
  };
}

/** La pantalla no se apaga mientras suena la voz (si el navegador lo permite). `off()` siempre la libera. */
export function createWakeLock(nav = globalThis.navigator) {
  let lock = null;
  let wanted = false;
  const drop = () => { const l = lock; lock = null; try { l?.release()?.catch?.(() => {}); } catch { /* ya liberada */ } };
  return {
    async on() {
      wanted = true;
      if (lock || !nav?.wakeLock?.request) return;
      try {
        const got = await nav.wakeLock.request('screen');
        if (!wanted || lock) { got.release?.()?.catch?.(() => {}); return; }
        lock = got;
        got.addEventListener?.('release', () => { if (lock === got) lock = null; });
      } catch { /* sin permiso o batería baja: la lectura sigue igual */ }
    },
    off() { wanted = false; drop(); },
    get held() { return !!lock; },
  };
}
