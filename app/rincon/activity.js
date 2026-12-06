// Actividad compartida: lo que CADA UNO decide compartir (interruptores), lo que la otra persona comparte contigo HOY (la base aplica sus
// opciones actuales: si apaga una, lo anterior también deja de verse) y lo tuyo, para verlo y borrarlo.
// Nunca se inventa una lectura: «Abierto» y «Lectura confirmada» son cosas distintas y sin datos compartidos se dice «Sin información compartida».
import { h } from '../utils/dom.js';
import { SHARE_OPTIONS } from './service.js';
import { sharingChanged } from '../services/shared-activity.js';
import { card, cardHead, empty, chip, status, toggle, longDate, timeOf, stamp, fill, COLLECTION_LABELS } from './parts.js';
import { bogotaToday, addDays } from '../letters/dates.js';

const WELCOME = 'carta-bienvenida';
const WEEK = 7;
const MAX_DAYS = 60;

/** Agrupa las filas de rincon_partner_activity() por mensaje. Puro (sin DOM). */
export function summarizeActivity(rows) {
  const byRef = new Map();
  const visits = new Set();
  const experience = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    if (r.kind === 'visit') { visits.add(r.day || r.ref); continue; }
    if (r.kind === 'experience') { experience.push(r); continue; }
    const s = byRef.get(r.ref) || { ref: r.ref, opens: 0, read: null, favorite: false, reactions: 0, last: null };
    if (r.kind === 'open') s.opens += 1;
    if (r.kind === 'read' && (!s.read || String(r.day) < String(s.read.day))) s.read = { day: r.day, at: r.occurred_at || null };
    if (r.kind === 'favorite') s.favorite = true;
    if (r.kind === 'reaction') s.reactions += 1;
    const when = r.occurred_at || r.day;
    if (!s.last || String(when) > String(s.last)) s.last = when;
    byRef.set(r.ref, s);
  }
  return { byRef, visits: [...visits].sort().reverse(), experience };
}

/** Lo que se puede afirmar de la carta narrada con lo compartido. Terminada solo si quien escucha la oyó de verdad (no por saltar al final). */
export function letterProgress(rows) {
  const list = (Array.isArray(rows) ? rows : []).filter((r) => r.ref === WELCOME);
  if (!list.length) return null;
  const sorted = [...list].sort((a, b) => String(a.occurred_at || a.day).localeCompare(String(b.occurred_at || b.day)));
  const last = sorted[sorted.length - 1].detail || {};
  const dur = Math.max(0, ...sorted.map((r) => Number(r.detail?.durationMs) || 0));
  const heard = Math.max(0, ...sorted.map((r) => Number(r.detail?.heardMs) || 0));
  return {
    opened: true,
    started: sorted.some((r) => ['start', 'progress', 'complete'].includes(r.detail?.state) || Number(r.detail?.heardMs) > 0),
    completed: sorted.some((r) => r.detail?.state === 'complete'),
    plays: sorted.filter((r) => r.detail?.state === 'start').length,
    lastPositionMs: Number(last.positionMs) || 0,
    durationMs: dur,
    heardRatio: dur ? Math.min(1, heard / dur) : 0,
    lastDay: sorted[sorted.length - 1].day || null,
    lastAt: sorted[sorted.length - 1].occurred_at || null,
  };
}

const clock = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/** Estado de un mensaje en palabras, del más fuerte al más débil (nunca se afirma más de lo compartido). */
export function stateChips(s) {
  if (!s) return [{ text: 'Sin información compartida', tone: 'muted' }];
  const out = [];
  if (s.read) out.push({ text: s.read.at ? `Lectura confirmada · ${timeOf(s.read.at)}` : `Lectura confirmada · ${longDate(s.read.day)}`, tone: 'strong' });
  if (s.opens) out.push({ text: s.opens === 1 ? 'Abierto' : `Abierto ${s.opens} veces`, tone: '' });
  if (s.favorite) out.push({ text: 'Favorito compartido', tone: 'rose' });
  if (s.reactions) out.push({ text: s.reactions === 1 ? 'Reacción enviada ♡' : `${s.reactions} reacciones ♡`, tone: 'rose' });
  return out.length ? out : [{ text: 'Sin información compartida', tone: 'muted' }];
}

function messageRow(letter, summary, { dateKey }) {
  const body = h('p', { class: 'rc-msg__text' }, letter ? letter.body : 'Ese día no tiene mensaje guardado.');
  const more = letter && letter.body.length > 220 ? h('button', { type: 'button', class: 'rc-link', onClick: () => { const open = body.classList.toggle('is-open'); more.textContent = open ? 'Ver menos' : 'Ver el mensaje completo'; } }, 'Ver el mensaje completo') : null;
  const chapter = letter?.collection === 'chapter-two' ? 'Segundo capítulo' : letter?.collection === 'chapter-one' ? 'Primer capítulo' : '';
  const number = chapter ? letter.number : null;
  return h('li', { class: 'rc-msg' },
    h('div', { class: 'rc-msg__meta' }, h('b', {}, longDate(dateKey)), chapter ? h('span', {}, `${chapter}${number ? ` · Mensaje ${number}` : ''}`) : null),
    body, more,
    h('div', { class: 'rc-chips' }, ...stateChips(summary).map((c) => chip(c.text, c.tone))));
}

export async function mountArea(host, { service, people }) {
  const partner = people.partner?.name || 'tu amor';
  const note = status();
  const [{ lettersContent }, sharing, rows] = await Promise.all([
    import('../letters/content.js'), service.sharing(), service.partnerActivity().catch(() => null),
  ]);
  await lettersContent.load().catch(() => {});
  const sum = summarizeActivity(rows || []);
  const theirs = SHARE_OPTIONS.filter((o) => sharing.theirs[o.key]);

  /* ── Lo que compartes tú ── */
  const mine = { ...sharing.mine };
  const switches = SHARE_OPTIONS.map((o) => toggle({
    label: o.label, hint: o.hint, checked: !!mine[o.key],
    onChange: async (on, input) => {
      input.disabled = true;
      try { await service.saveSharing({ ...mine, [o.key]: on }); mine[o.key] = on; sharingChanged(); const what = o.label.charAt(0).toLowerCase() + o.label.slice(1);
      note.textContent = on ? `Ahora ${partner} puede ver: ${what}.` : `Dejaste de compartir: ${what}. Lo anterior ya no se ve.`; } catch (e) { input.checked = !on; note.textContent = e.message; }
      input.disabled = false;
    },
  }).el);
  const myList = h('div', { class: 'rc-mine', hidden: true });
  const showMine = h('button', { type: 'button', class: 'rc-link', onClick: async () => {
    if (!myList.hidden) { myList.hidden = true; return; }
    const list = await service.myActivity().catch(() => []);
    const clear = h('button', { type: 'button', class: 'rc-btn rc-btn--quiet', onClick: async () => {
      const { confirmDialog } = await import('../gallery/confirm.js');
      if (!(await confirmDialog({ title: 'Borrar lo que has compartido', message: `Se borra todo lo que ${partner} podía ver de tu actividad. Tus opciones no cambian.`, confirmLabel: 'Borrar', tone: 'danger' }))) return;
      try { await service.deleteMyActivity(); myList.replaceChildren(empty('Listo: no queda nada compartido.')); } catch (e) { note.textContent = e.message; }
    } }, 'Borrar todo lo compartido');
    fill(myList,
      list.length ? h('ul', { class: 'rc-list' }, ...list.slice(0, 60).map((r) => h('li', {}, h('span', {}, KIND_LABELS[r.kind] || r.kind), h('span', { class: 'rc-list__ref' }, refLabel(r.ref, lettersContent)), h('time', {}, stamp(r.occurred_at))))) : empty('Todavía no has compartido nada.'),
      list.length ? clear : null);
    myList.hidden = false;
  } }, 'Ver lo que he compartido');

  const youCard = card('rc-share', cardHead('Lo que compartes', `Tú decides qué puede ver ${partner}. Puedes cambiarlo cuando quieras.`, 'sliders'),
    h('div', { class: 'rc-switches' }, ...switches), note, showMine, myList);

  /* ── Lo que comparte la otra persona ── */
  const theirCard = card('rc-theirs', cardHead(`Lo que ${partner} comparte contigo`, 'Solo lo que decidió compartir. Nada se registra a escondidas.', 'heart'),
    theirs.length ? h('div', { class: 'rc-chips' }, ...theirs.map((o) => chip(o.label, 'strong'))) : empty(`Por ahora ${partner} no comparte nada. Es su decisión ♡`),
    sum.visits.length ? h('p', { class: 'rc-fact' }, `Visitas compartidas: ${sum.visits.length} ${sum.visits.length === 1 ? 'día' : 'días'} · la última, el ${longDate(sum.visits[0])}.`) : null);

  /* ── El mensaje del día ── */
  const today = bogotaToday();
  const daily = (d) => lettersContent.forDate(d).find((l) => (l.collection === 'chapter-two' || l.collection === 'chapter-one') && !l.dedication) || null;
  const dayList = h('ul', { class: 'rc-msgs' });
  let shown = 0;
  const moreDays = h('button', { type: 'button', class: 'rc-btn rc-btn--quiet' }, 'Ver una semana más');
  const addWeek = () => {
    const from = shown;
    shown = Math.min(MAX_DAYS, shown + WEEK);
    for (let i = from; i < shown; i += 1) { const d = addDays(today, -i); const l = daily(d); dayList.append(messageRow(l, l ? sum.byRef.get(l.id) : null, { dateKey: d })); }
    moreDays.hidden = shown >= MAX_DAYS;
  };
  moreDays.addEventListener('click', addWeek);
  addWeek();
  const dayCard = card('rc-daily', cardHead('El mensaje del día', `Día por día, y lo que ${partner} compartió de cada uno.`, 'mail'), dayList, moreDays);

  /* ── Nuestra carta (narrada) ── */
  const prog = letterProgress(sum.experience);
  const letterReactions = sum.byRef.get(WELCOME)?.reactions || 0;
  const letterCard = card('rc-letter', cardHead('Nuestra carta', '22 minutos y 45 segundos de tu voz.', 'music'),
    !prog ? empty(sharing.theirs.share_experiences ? 'Todavía no hay avance compartido.' : `${partner} no comparte su avance de la carta.`)
      : h('div', { class: 'rc-letter__body' },
        h('div', { class: 'rc-chips' },
          chip(prog.completed ? 'La escuchó completa' : prog.started ? 'Comenzó a escucharla' : 'La abrió', prog.completed ? 'strong' : ''),
          prog.plays > 1 ? chip(`${prog.plays} reproducciones`) : null,
          letterReactions ? chip(`${letterReactions} ${letterReactions === 1 ? 'reacción' : 'reacciones'} ♡`, 'rose') : null),
        prog.durationMs ? h('p', { class: 'rc-fact' }, `Escuchado de verdad: ${Math.round(prog.heardRatio * 100)} % · último punto: ${clock(prog.lastPositionMs)} de ${clock(prog.durationMs)}.`) : null,
        prog.lastAt || prog.lastDay ? h('p', { class: 'rc-fact rc-fact--soft' }, `Último avance compartido: ${prog.lastAt ? stamp(prog.lastAt) : longDate(prog.lastDay)}.`) : null));

  /* ── Otras palabras (cartas del 11, notitas, razones, apoyo…) ── */
  const others = [...sum.byRef.values()].filter((s) => s.ref !== WELCOME && !/^c[12]-/.test(s.ref)).sort((a, b) => String(b.last).localeCompare(String(a.last)));
  const otherCard = card('rc-others', cardHead('Otras palabras', 'Cartas del día 11, notitas, razones y mensajes de apoyo.', 'stickyNote'),
    others.length ? h('ul', { class: 'rc-msgs' }, ...others.slice(0, 40).map((s) => {
      const l = lettersContent.byId(s.ref);
      return h('li', { class: 'rc-msg' }, h('div', { class: 'rc-msg__meta' }, h('b', {}, l ? COLLECTION_LABELS[l.collection] || 'Carta' : 'Carta'), l?.title ? h('span', {}, l.title) : null),
        h('p', { class: 'rc-msg__text' }, l ? l.body : 'Este texto ya no está disponible.'), h('div', { class: 'rc-chips' }, ...stateChips(s).map((c) => chip(c.text, c.tone))));
    })) : empty('Sin información compartida.'));

  host.replaceChildren(h('div', { class: 'rc-grid' }, youCard, theirCard, dayCard, letterCard, otherCard));
  if (rows === null) note.textContent = 'No se pudo leer lo compartido ahora.';
  return { destroy() {} };
}

const KIND_LABELS = Object.freeze({ open: 'Abrí', read: 'Confirmé que leí', favorite: 'Guardé en favoritas', reaction: 'Reaccioné ♡', visit: 'Entré a ZAMGE', experience: 'Avance de la carta' });
function refLabel(ref, content) {
  if (ref === WELCOME) return 'Nuestra carta';
  if (/^\d{4}-\d{2}-\d{2}$/.test(ref)) return longDate(ref);
  const l = content.byId(ref);
  return l ? `${COLLECTION_LABELS[l.collection] || 'Carta'}${l.dateKey ? ` · ${longDate(l.dateKey)}` : ` · ${l.number || ''}`}` : ref;
}
