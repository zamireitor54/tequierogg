// "Pequeños detalles para ti": Sorpréndeme, 100 razones, mensajes para un abrazo, notitas de amor y cumpleaños anteriores.
// Los textos viven en content/historico/colecciones.js (se conservan intactos) y se cargan solo al abrir una hoja.
// Todo se inserta con textContent: ningún mensaje se interpreta como HTML.
import { historicCollections } from '../services/historic.js';
import { openSheet } from '../components/sheet.js';
import { h } from '../utils/dom.js';

/** Títulos y textos de apoyo originales de cada colección (se conserva la voz de siempre). */
const DETAILS = {
  reasons: { title: '100 razones por las que soy feliz contigo y una por la que no', key: 'hundredReasons', numbered: true },
  hug: { title: 'Lee esto cuando te sientas bajoneada, mi pinguinita', lead: 'No todos los días son felices y es normal, pero estos mensajitos pueden hacerte sentir mejor.', key: 'comfortMessages' },
  notes: { title: 'Mensajitos para mi niña', lead: 'Pequeños recordatorios de lo que siento por ti.', key: 'loveNotes' },
  birthday: { title: 'Mensajitos para mi fresita', lead: 'Aquí unas palabras que quiero decirte.', key: 'birthdayMessages' },
};

const FALLBACK = [
  'Eres lo mejor que me ha pasado.',
  'Te elijo, hoy y siempre.',
  'Contigo cualquier día se vuelve especial.',
  'Eres mi favorita, en serio.',
];

const loadingNode = () => h('p', { class: 'zg-empty' }, 'Cargando…');

function messageList(items, { numbered = false } = {}) {
  return h(
    'ol',
    { class: 'zg-msglist', role: 'list' },
    items.map((text, i) =>
      h('li', { class: 'zg-msg' }, h('span', { class: 'zg-msg__n' }, numbered ? `${i + 1}.` : '♡'), h('span', { class: 'zg-msg__text' }, text)),
    ),
  );
}

function randomPool(m) {
  const pool = [
    ...(Array.isArray(m?.loveNotes) ? m.loveNotes : []),
    ...(Array.isArray(m?.birthdayMessages) ? m.birthdayMessages : []),
    ...(Array.isArray(m?.hundredReasons) ? m.hundredReasons : []),
  ];
  return pool.length ? pool : FALLBACK;
}

async function openSurprise() {
  const text = h('span', { class: 'zg-msg__text' }, '…');
  const card = h('p', { class: 'zg-msg zg-msg--solo', 'aria-live': 'polite' }, text);
  const again = h('button', { class: 'zg-btn zg-btn--secondary', type: 'button', disabled: true }, 'Otra más');
  const thanks = h('button', { class: 'zg-btn zg-btn--primary', type: 'button' }, 'Gracias 💗');
  const sheet = openSheet({ title: 'Sorpresa para ti', body: card, footer: [again, thanks] });
  thanks.addEventListener('click', () => sheet.close());

  let pool = FALLBACK;
  try { pool = randomPool(await historicCollections()); } catch { /* sin conexión: mensajes de reserva */ }
  let last = -1;
  const pick = () => {
    let i = Math.floor(Math.random() * pool.length);
    if (pool.length > 1 && i === last) i = (i + 1) % pool.length;
    last = i;
    return pool[i];
  };
  text.textContent = pick();
  again.disabled = false;
  again.addEventListener('click', () => { text.textContent = pick(); });
}

async function openCollection(def) {
  const sheet = openSheet({ title: def.title, body: loadingNode() });
  try {
    const m = await historicCollections();
    const items = Array.isArray(m?.[def.key]) ? m[def.key] : [];
    const body = [];
    if (def.lead) body.push(h('p', { class: 'zg-muted', style: 'margin:0 0 12px;font-size:var(--zg-fs-small)' }, def.lead));
    body.push(messageList(items, { numbered: def.numbered }));
    sheet.setBody(body);
  } catch {
    sheet.setBody(h('p', { class: 'zg-empty' }, 'No pudimos cargar los mensajes. Revisa tu conexión e inténtalo de nuevo.'));
  }
}

/** @param {'surprise'|'reasons'|'hug'|'notes'|'birthday'} kind */
export function openDetail(kind) {
  if (kind === 'surprise') return openSurprise();
  const def = DETAILS[kind];
  if (!def) return undefined;
  return openCollection(def);
}

export const DETAIL_KINDS = ['surprise', ...Object.keys(DETAILS)];
