// Controles discretos de la lectura narrada: abajo, siempre a la vista, la barra con tiempos, ±10 s y escuchar/pausar; en «Opciones», volver a
// empezar, leer sin sonido y volumen (solo donde el navegador deja cambiarlo). No guardan estado propio: lo pinta quien lleva el tiempo.
import { h } from '../utils/dom.js';
import { svgIcon } from './player.js';

export const fmt = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/**
 * @param {object} o  { durationMs, voiceReal, volume (¿ajustable?), onToggle, onSkip(deltaMs), onSeek(ms), onRestart, onSilent, onVolume(v 0–1) }
 */
export function createTransport({ durationMs, voiceReal, volume = false, onToggle, onSkip, onSeek, onRestart, onSilent, onVolume = () => {} }) {
  const play = h('button', { type: 'button', class: 'nx-play', 'aria-pressed': 'false' });
  const back = h('button', { type: 'button', class: 'nx-skip nx-skip--back', 'aria-label': 'Retroceder 10 segundos' }, svgIcon('skipBack'), h('span', {}, '10'));
  const fwd = h('button', { type: 'button', class: 'nx-skip nx-skip--fwd', 'aria-label': 'Adelantar 10 segundos' }, h('span', {}, '10'), svgIcon('skipForward'));
  const cur = h('span', { class: 'nx-time', 'aria-hidden': 'true' }, '0:00');
  const total = h('span', { class: 'nx-time', 'aria-hidden': 'true' }, fmt(durationMs));
  const slider = h('input', { type: 'range', class: 'nx-slider', min: '0', max: String(durationMs), step: '100', value: '0', 'aria-label': 'Posición de la lectura' });
  const option = (cls, icon, label) => h('button', { type: 'button', class: `nx-opt ${cls}`, 'data-closes': 'true' }, svgIcon(icon), h('span', { class: 'nx-opt__t' }, label));
  const silentLabel = voiceReal ? 'Leer sin sonido' : 'Mostrar todo el texto';
  const silent = option('nx-opt--all', 'bookOpen', silentLabel);
  const restart = option('nx-opt--restart', 'rotateCcw', 'Volver a empezar');
  let vol = null;
  if (volume && voiceReal) {
    const mute = h('button', { type: 'button', class: 'nx-vol__b', 'aria-label': 'Silenciar', 'aria-pressed': 'false' }, svgIcon('volume'));
    const range = h('input', { type: 'range', class: 'nx-vol__r', min: '0', max: '100', step: '5', value: '100', 'aria-label': 'Volumen' });
    let before = 1;
    const apply = (v) => {
      onVolume(v);
      range.value = String(Math.round(v * 100));
      mute.setAttribute('aria-pressed', v === 0 ? 'true' : 'false');
      mute.setAttribute('aria-label', v === 0 ? 'Activar el sonido' : 'Silenciar');
      mute.replaceChildren(svgIcon(v === 0 ? 'volumeOff' : 'volume'));
    };
    range.addEventListener('input', () => apply(Number(range.value) / 100));
    mute.addEventListener('click', () => { const now = Number(range.value) / 100; if (now > 0) { before = now; apply(0); } else apply(before || 1); });
    vol = h('div', { class: 'nx-vol' }, mute, h('span', { class: 'nx-vol__t', 'aria-hidden': 'true' }, 'Volumen'), range);
  }
  const el = h('div', { class: 'nx-controls', role: 'group', 'aria-label': 'Controles de la lectura' },
    h('div', { class: 'nx-row nx-row--time' }, cur, slider, total),
    h('div', { class: 'nx-row nx-row--main' }, back, play, fwd));

  let dragging = false;
  play.addEventListener('click', () => onToggle());
  back.addEventListener('click', () => onSkip(-10000));
  fwd.addEventListener('click', () => onSkip(10000));
  // Mientras se arrastra la barra no se «pelea» con ella: solo se mueve la lectura. Con el teclado cada paso es un `input` suelto.
  slider.addEventListener('pointerdown', () => { dragging = true; });
  slider.addEventListener('input', () => { onSeek(Number(slider.value)); });
  ['change', 'pointerup', 'pointercancel', 'blur'].forEach((type) => slider.addEventListener(type, () => { dragging = false; }));
  silent.addEventListener('click', () => onSilent());
  restart.addEventListener('click', () => onRestart());

  return {
    el,
    play,
    options: [restart, silent, vol],
    setTime(ms, totalMs) {
      cur.textContent = fmt(ms);
      total.textContent = fmt(totalMs);
      if (!dragging) { slider.max = String(totalMs); slider.value = String(Math.min(ms, totalMs)); }
      slider.setAttribute('aria-valuetext', `${fmt(ms)} de ${fmt(totalMs)}`);
      slider.style.setProperty('--nx-pct', `${totalMs ? Math.min(100, (Math.min(ms, totalMs) / totalMs) * 100) : 0}%`);
    },
    setPlaying(on, { finished = false, position = 0, voice = voiceReal } = {}) {
      const idle = finished ? 'Volver a escuchar' : position > 0 ? 'Seguir escuchando' : voice ? 'Escuchar' : 'Ver la vista previa';
      const short = finished ? 'Volver a escuchar' : position > 0 ? 'Seguir' : voice ? 'Escuchar' : 'Ver';
      play.setAttribute('aria-pressed', on ? 'true' : 'false');
      play.setAttribute('aria-label', on ? 'Pausar' : idle);
      play.replaceChildren(svgIcon(on ? 'pause' : finished ? 'rotateCcw' : 'play'), h('span', { class: 'nx-play__label' }, on ? 'Pausar' : short));
    },
    setSilent(on) {
      const label = on ? 'Seguir la voz' : silentLabel;
      silent.setAttribute('aria-pressed', on ? 'true' : 'false');
      silent.querySelector('.nx-opt__t').textContent = label;
    },
  };
}
