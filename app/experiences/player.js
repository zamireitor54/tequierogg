// Reproductor de experiencias especiales: sobre cerrado → apertura suave → carta con texto progresivo → fotografías → voz.
// Es una capa propia (<dialog> modal a pantalla completa): no toca Inicio ni la lógica general. Todo texto del contenido entra con textContent.
//
// · La apertura SIEMPRE la inicia la persona (botón del sobre). Nada se reproduce ni se registra al cargar.
// · El audio es la voz REAL del usuario (def.audio.src, un archivo que él aporta): se crea solo si existe, con preload="none", y solo suena al pulsar «Escuchar».
//   No hay síntesis de voz en ningún punto. Sin archivo: nada (y en la vista de prueba, un aviso claro).
// · «Reducir movimiento» (preferencia del sistema o ajuste de la app): sin giro del sobre ni aparición progresiva; todo se ve de inmediato.
// · Al cerrar: el audio se pausa, el temporizador del texto se cancela, la capa se elimina y el foco vuelve a quien la abrió.
import { h, prefersReducedMotion } from '../utils/dom.js';
import { iconSvg } from '../components/icons.js';
import { createReveal } from './reveal.js';
import { experiencesStyles } from './styles.js';

let nextUid = 0;

export const svgIcon = (name, cls = '') => {
  const s = document.createElement('span');
  s.className = `ex-i ${cls}`.trim();
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = iconSvg(name); // SVG propio del sistema de iconos
  return s;
};

const SEAL_HEART = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 20.5s-7.5-4.6-7.5-10.1A4.4 4.4 0 0 1 12 7.6a4.4 4.4 0 0 1 7.5 2.8c0 5.5-7.5 10.1-7.5 10.1Z" fill="currentColor"/></svg>';

/** El sobre cerrado. Con `ribbon` lleva además una cinta atada (sorpresa de bienvenida): al abrir se desata antes de levantar la solapa.
    `note` es la dedicatoria escrita en la tarjeta que asoma al abrirse. */
export function envelopeNode(def, onOpen, { ribbon = false, note = null } = {}) {
  const seal = document.createElement('span');
  seal.className = 'ex-seal';
  seal.setAttribute('aria-hidden', 'true');
  seal.innerHTML = SEAL_HEART; // corazón SVG propio
  const btn = h('button', { type: 'button', class: `ex-envelope${ribbon ? ' ex-envelope--ribbon' : ''}`, 'aria-label': def.envelope?.sealLabel || 'Abrir el sobre', autofocus: true, onClick: onOpen },
    h('span', { class: 'ex-envelope__back', 'aria-hidden': 'true' }),
    h('span', { class: 'ex-envelope__card', 'aria-hidden': 'true' }, note ? h('span', { class: 'ex-envelope__note' }, note) : null),
    h('span', { class: 'ex-envelope__front', 'aria-hidden': 'true' }),
    h('span', { class: 'ex-envelope__flap', 'aria-hidden': 'true' }),
    ribbon ? h('span', { class: 'ex-envelope__ribbon', 'aria-hidden': 'true' }, ['v', 'h', 'tail ex-ribbon__tail--l', 'tail ex-ribbon__tail--r', 'bow ex-ribbon__bow--l', 'bow ex-ribbon__bow--r'].map((part) => h('i', { class: `ex-ribbon__${part}` }))) : null,
    seal);
  return h('section', { class: 'ex-env', 'aria-label': 'Sobre cerrado' },
    btn,
    h('p', { class: 'ex-env__prompt' }, def.envelope?.prompt || 'Toca para abrir'));
}

function voiceNode(def, stopRegistry) {
  const a = def.audio;
  if (!a) return null;
  if (!a.src) {
    // Sin archivo de voz: nada que reproducir. Solo la vista de prueba lo dice (una sorpresa real no muestra un hueco).
    if (!def.fictitious) return null;
    return h('section', { class: 'ex-voice ex-voice--empty', 'aria-label': 'Voz' },
      h('span', { class: 'ex-voice__btn is-off', 'aria-hidden': 'true' }, svgIcon('play')),
      h('div', { class: 'ex-voice__text' },
        h('p', { class: 'ex-voice__label' }, 'Aquí irá tu voz real'),
        h('p', { class: 'ex-voice__sub' }, 'En esta prueba no hay audio: la voz la aporta quien la graba, nunca se sintetiza.')));
  }
  const audio = h('audio', { preload: 'none', src: a.src });
  const label = h('span', { class: 'ex-voice__label' }, a.label || 'Escuchar mi voz');
  const btn = h('button', { type: 'button', class: 'ex-voice__btn', 'aria-pressed': 'false', 'aria-label': `Escuchar: ${a.label || 'mi voz'}` }, svgIcon('play'));
  const setPlaying = (on) => {
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.setAttribute('aria-label', `${on ? 'Pausar' : 'Escuchar'}: ${a.label || 'mi voz'}`);
    btn.replaceChildren(svgIcon(on ? 'pause' : 'play'));
  };
  btn.addEventListener('click', () => {
    if (audio.paused) audio.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    else { audio.pause(); setPlaying(false); }
  });
  audio.addEventListener('ended', () => setPlaying(false));
  audio.addEventListener('pause', () => setPlaying(false));
  stopRegistry.push(() => { try { audio.pause(); } catch { /* ya liberado */ } });
  return h('section', { class: 'ex-voice', 'aria-label': 'Voz' }, btn,
    h('div', { class: 'ex-voice__text' }, label,
      a.transcript ? h('details', { class: 'ex-voice__tr' }, h('summary', {}, 'Leer lo que dice'), h('p', {}, a.transcript)) : null),
    audio);
}

function photosNode(def) {
  if (!def.photos?.length) return null;
  return h('section', { class: 'ex-photos', 'aria-label': 'Fotografías' }, def.photos.map((p) => {
    const img = h('img', { src: p.src, alt: p.alt, loading: 'lazy', decoding: 'async', width: p.width || null, height: p.height || null, class: 'ex-photo__img' });
    return h('figure', { class: 'ex-photo' }, img, p.caption ? h('figcaption', { class: 'ex-photo__cap' }, p.caption) : null);
  }));
}

/**
 * Abre una experiencia. Devuelve { close(), el } o null si no hay dialog nativo.
 * @param {object} def  experiencia validada (registry.js)
 * @param {{ onOpened?: (def) => void, onClose?: () => void, reduced?: boolean }} [o]
 */
export async function openExperience(def, opts = {}) {
  // Las sorpresas con lectura narrada (voz real + texto con tiempos) tienen su propio escenario, que se pide solo cuando hace falta.
  if (def.narration) { const { openNarratedExperience } = await import('./narrated-player.js'); return openNarratedExperience(def, opts); }
  const { onOpened = () => {}, onClose = () => {}, reduced } = opts;
  await experiencesStyles().catch(() => {}); // sin la hoja sigue siendo usable (feo, pero funcional)
  const motionOff = reduced ?? prefersReducedMotion();
  const uid = `ex${++nextUid}`;
  const stops = [];            // funciones de limpieza (audio, texto)
  let reveal = null;
  let closed = false;
  let openedFired = false;
  let timer = 0;

  const dialog = h('dialog', { class: 'ex-stage', 'aria-labelledby': `${uid}-t`, 'data-stage': 'envelope', 'data-fictitious': def.fictitious ? 'true' : null });
  const title = h('h2', { class: 'ex-sr', id: `${uid}-t` }, def.title);
  const closeBtn = h('button', { type: 'button', class: 'ex-close', 'aria-label': 'Cerrar', onClick: () => api.close() }, svgIcon('x'));
  const bar = h('div', { class: 'ex-bar' },
    closeBtn,
    def.fictitious ? h('p', { class: 'ex-badge', role: 'note' }, 'Contenido ficticio de prueba') : null);
  const scene = h('div', { class: 'ex-scene' });
  dialog.append(title, bar, scene);

  /* ── Papel ── */
  function buildPaper() {
    const letter = def.letter || { paragraphs: [] };
    const body = h('div', { class: 'ex-body', lang: 'es' });
    const photos = photosNode(def);
    const voice = voiceNode(def, stops);
    const rest = h('div', { class: 'ex-rest', hidden: true }, photos, voice);
    const skipBtn = h('button', { type: 'button', class: 'ex-btn ex-btn--ghost', onClick: () => reveal?.skip() }, 'Mostrar todo el texto');
    const againBtn = h('button', { type: 'button', class: 'ex-btn ex-btn--ghost', hidden: true, onClick: () => restart() }, svgIcon('rotateCcw'), h('span', {}, 'Volver a empezar'));
    const doneBtn = h('button', { type: 'button', class: 'ex-btn ex-btn--primary', onClick: () => api.close() }, 'Cerrar');
    const paper = h('article', { class: 'ex-paper', 'aria-label': def.title },
      letter.greeting ? h('p', { class: 'ex-greeting' }, letter.greeting) : null,
      body,
      letter.signature ? h('p', { class: 'ex-signature' }, letter.signature) : null,
      rest,
      h('div', { class: 'ex-actions' }, skipBtn, againBtn, doneBtn));
    const finished = () => { skipBtn.hidden = true; againBtn.hidden = false; rest.hidden = false; paper.classList.add('is-done'); };
    reveal = createReveal(body, letter.paragraphs || [], { reduced: motionOff, onDone: finished });
    return { paper, firstFocus: paper };
  }

  function showLetter() {
    if (closed) return;
    const { paper } = buildPaper();
    scene.replaceChildren(paper);
    dialog.dataset.stage = 'letter';
    scene.scrollTop = 0;
    paper.tabIndex = -1;
    paper.focus({ preventScroll: true });
  }

  function open() {
    if (openedFired || closed) return;
    openedFired = true;
    try { onOpened(def); } catch { /* el registro nunca rompe la apertura */ }
    if (motionOff) { showLetter(); return; }
    dialog.dataset.stage = 'opening';
    timer = setTimeout(showLetter, 1000);
  }

  function showEnvelope() {
    scene.replaceChildren(envelopeNode(def, open));
    dialog.dataset.stage = 'envelope';
  }

  function restart() {
    reveal?.destroy(); reveal = null;
    stops.splice(0).forEach((fn) => fn());
    clearTimeout(timer);
    openedFired = false; // repite la apertura; el registro conserva la PRIMERA hora de visualización (mark() es idempotente)
    showEnvelope();
    scene.querySelector('.ex-envelope')?.focus({ preventScroll: true });
  }

  const api = {
    el: dialog,
    close() {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      reveal?.destroy();
      stops.splice(0).forEach((fn) => fn());
      document.removeEventListener('visibilitychange', onVis);
      try { if (dialog.open) dialog.close(); } catch { /* ya cerrado */ }
      dialog.remove();
      try { onClose(); } catch { /* ignorado */ }
    },
  };
  function onVis() { if (document.hidden) stops.forEach((fn) => fn()); } // pestaña oculta: la voz se pausa
  document.addEventListener('visibilitychange', onVis);
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); api.close(); }); // Esc
  dialog.addEventListener('close', () => api.close());

  showEnvelope();
  document.body.append(dialog);
  if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
  scene.querySelector('.ex-envelope')?.focus({ preventScroll: true });
  return api;
}
