// Contenido que ya existía en «Experiencias especiales» antes de la infraestructura (Misión 09), conservado TAL CUAL:
//   · «Felicitación de cumpleaños»: la hoja con la foto de aquel día y su frase (texto y foto sin cambios).
//   · «Mensajes de cumpleaños anteriores»: el detalle `birthday` de app/features/details.js (los mensajes históricos; no se tocan).
// Se cargan solo al pulsar la fila (import dinámico): abrir la lista no descarga la hoja inferior ni los detalles.
import { h } from '../utils/dom.js';

export async function openBirthdayArchive() {
  const [{ openSheet }, { openDetail }] = await Promise.all([import('../components/sheet.js'), import('../features/details.js')]);
  const photo = h('img', {
    src: 'img/mini_nina.jpg', width: 960, height: 1280, loading: 'lazy', decoding: 'async',
    alt: 'Mi niña, el día de su cumpleaños, frente a su pastel', class: 'zg-archive__photo',
  });
  const more = h('button', { class: 'zg-btn zg-btn--secondary', type: 'button' }, 'Ver los mensajitos de cumpleaños');
  const sheet = openSheet({
    title: 'Feliz cumpleaños, mi amor',
    body: h(
      'div',
      { class: 'zg-archive' },
      h('figure', { class: 'zg-archive__figure' }, photo, h('figcaption', { class: 'zg-archive__cap' }, 'Para la persona que hace mis días mejores')),
      h('p', { class: 'zg-archive__text' }, 'Hoy celebramos tu vida. Te amo más de lo que las palabras pueden decir.'),
      more,
    ),
  });
  more.addEventListener('click', () => { sheet.close(); setTimeout(() => openDetail('birthday'), 60); });
}

export async function openPreviousBirthdayMessages() {
  const { openDetail } = await import('../features/details.js');
  openDetail('birthday');
}
