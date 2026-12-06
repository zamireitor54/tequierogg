// Pantallas de la carta con voz que no son la lectura: el sobre que flota (primera vez), «tu carta te espera» (a medias) y el final.
// Solo construyen y avisan; el tiempo, la voz y el registro los lleva narrated-player.js. Todo texto del guion entra con textContent.
import { h } from '../utils/dom.js';
import { envelopeNode, svgIcon } from './player.js';
import { fmt } from './transport.js';

const quiet = (label, onClick) => h('button', { type: 'button', class: 'nx-quiet', onClick }, label);

/** Primera vez: el sobre cerrado con cinta, flotando. Abrirlo es SIEMPRE un gesto de la persona (así el teléfono deja sonar la voz). */
export function introScreen(def, { voiceReal, onOpen, onSilent }) {
  const texts = def.envelope || {};
  const envelope = envelopeNode(def, onOpen, { ribbon: true, note: texts.dedication || null }).querySelector('.ex-envelope');
  const open = h('button', { type: 'button', class: 'nx-cta', onClick: onOpen }, texts.button || 'Abrir mi carta ♡');
  const el = h('section', { class: 'nx-intro', 'aria-label': 'Una carta para ti' },
    h('p', { class: 'nx-intro__title' }, texts.prompt || 'He preparado algo para ti'),
    h('div', { class: 'nx-float' }, h('div', { class: 'nx-float__body' }, envelope), h('span', { class: 'nx-float__shadow', 'aria-hidden': 'true' })),
    texts.dedication ? h('p', { class: 'nx-intro__ded' }, texts.dedication) : null,
    open,
    voiceReal ? quiet('Prefiero leerla sin sonido', onSilent) : null);
  return { el, focus: () => envelope.focus({ preventScroll: true }) };
}

/** A medias: no se repite la apertura; se ofrece seguir donde iba. */
export function continueScreen({ positionMs, voiceReal, onContinue, onRestart, onSilent }) {
  const go = h('button', { type: 'button', class: 'nx-cta nx-continue', onClick: onContinue }, voiceReal ? 'Seguir escuchando' : 'Seguir leyendo');
  const el = h('section', { class: 'nx-intro nx-intro--continue', 'aria-label': 'Tu carta a medias' },
    h('span', { class: 'nx-intro__mark', 'aria-hidden': 'true' }, svgIcon('mail')),
    h('p', { class: 'nx-intro__title' }, 'Tu carta te espera'),
    h('p', { class: 'nx-intro__lead' }, `Quedaste en el minuto ${fmt(positionMs)}.`),
    go,
    h('button', { type: 'button', class: 'nx-secondary nx-again', onClick: onRestart }, 'Empezar de nuevo'),
    voiceReal ? quiet('Leer sin sonido', onSilent) : null);
  return { el, focus: () => go.focus({ preventScroll: true }) };
}

/** El final: las últimas fotos, la despedida y la puerta a Inicio. */
export function finaleScreen(finale, { photos, onEnter, onBack, onReplay }) {
  const byId = new Map(photos.map((p) => [p.id, p]));
  const chosen = (finale.photos || []).map((id) => byId.get(id)).filter(Boolean);
  const figures = chosen.map((p, i) => {
    const img = h('img', { src: p.src, alt: p.alt, decoding: 'async', draggable: 'false', width: p.width || null, height: p.height || null });
    const figure = h('figure', { class: 'nx-pic' }, img);
    figure.style.setProperty('--ar', String(p.width && p.height ? p.width / p.height : 4 / 3));
    figure.style.setProperty('--i', String(i));
    img.addEventListener('error', () => figure.remove(), { once: true });
    return figure;
  });
  const enter = h('button', { type: 'button', class: 'nx-cta nx-enter', onClick: onEnter }, finale.button || 'Entrar a nuestro pequeño mundo ♡');
  const title = h('h3', { class: 'nx-finale__title', tabindex: '-1' }, finale.title);
  const el = h('section', { class: 'nx-finale', 'aria-label': 'Final de la carta' },
    figures.length ? h('div', { class: 'nx-finale__photos', 'data-count': String(figures.length) }, figures) : null,
    title,
    finale.line ? h('p', { class: 'nx-finale__line' }, finale.line) : null,
    enter,
    h('div', { class: 'nx-finale__more' }, quiet('Volver a la carta', onBack), quiet('Escuchar otra vez', onReplay)));
  return { el, focus: () => title.focus({ preventScroll: true }), destroy: () => el.querySelectorAll('img').forEach((img) => img.removeAttribute('src')) };
}
