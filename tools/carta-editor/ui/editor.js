// Página de revisión de la carta (npm run dev:carta → /__revision/). Todo el texto entra con textContent; nada sale de este equipo.
import { h } from '/app/utils/dom.js';
import { HIGHLIGHT_STYLES, highlightClasses } from '/app/experiences/highlights.js';

const $ = (id) => document.getElementById(id);
const audio = $('voz');
const picker = $('picker');
const TABS = [['dudas', 'Dudas'], ['omitidas', 'Omitidas'], ['texto', 'Texto'], ['colores', 'Colores'], ['escenas', 'Escenas'], ['fotos', 'Fotos']];
const LAYOUTS = { carta: ['Solo la carta', 0, 0], una: ['Una foto', 1, 1], dos: ['Dos fotos', 2, 2], protagonista: ['Foto protagonista', 1, 1], collage: ['Collage (3 o 4)', 3, 4] };
const PAGE = { texto: 30, colores: 20, escenas: 12 };

let data = null;
let fix = null;
let dirty = false;
let tab = 'dudas';
let query = '';
let stopAt = 0;
let everySentence = false;
let picked = null;               // { id, from, to } palabras elegidas en «Colores»
const page = { texto: 0, colores: 0, escenas: 0 };

const fmt = (ms) => { const s = Math.max(0, ms) / 1000; const m = Math.floor(s / 60); return `${String(m).padStart(2, '0')}:${(s - m * 60).toFixed(1).padStart(4, '0')}`; };
const parseTime = (text) => { const m = /^\s*(\d{1,3}):(\d{1,2}(?:[.,]\d+)?)\s*$/.exec(text); return m ? Math.round((Number(m[1]) * 60 + Number(m[2].replace(',', '.'))) * 1000) : null; };
const nowMs = () => Math.min(data.durationMs, Math.round(audio.currentTime * 1000));
const plain = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, '');
const wordKey = (t) => plain(t).replace(/[^a-z0-9]/g, '');

function listen(ms, span = 7000) {
  const from = Math.max(0, ms - 1500);
  stopAt = from + span;
  audio.currentTime = from / 1000;
  audio.play().catch(() => {});
}
audio.addEventListener('timeupdate', () => { if (stopAt && audio.currentTime * 1000 >= stopAt) { stopAt = 0; audio.pause(); } });
audio.addEventListener('pause', () => { stopAt = 0; });

/* ── Estado de las correcciones ───────────────────────────────────────────── */
const textOf = (id) => fix.segments[id]?.text ?? data.base[id].text;
const startOf = (id) => fix.segments[id]?.startMs ?? data.base[id].startMs;
const scenes = () => fix.scenes ?? data.scenes;
const finale = () => fix.finale?.photos ?? data.finale;
const altOf = (code) => fix.photos[code]?.alt ?? data.photos.find((p) => p.id === code)?.alt ?? '';

function touched() { dirty = true; paintState('Tienes cambios sin guardar.'); }
function setSegment(id, patch) {
  const base = data.base[id];
  const entry = { ...(fix.segments[id] || {}), ...patch, base: base.text };
  if (entry.text !== undefined) entry.text = entry.text.replace(/\s+/g, ' ').trim();
  if (entry.text === base.text) delete entry.text;
  if (entry.startMs === base.startMs) delete entry.startMs;
  if ('text' in entry || 'startMs' in entry) fix.segments[id] = entry; else delete fix.segments[id];
  touched();
}
function editScenes(change) {
  fix.scenes ||= structuredClone(data.scenes);
  change(fix.scenes);
  fix.scenes.sort((a, b) => a.startMs - b.startMs);
  touched();
  render();
}
const unitsIn = (id) => textOf(id).match(/\S+\s*/g) || [];
const marksOf = (id) => fix.highlights[id] ?? data.segments.find((s) => s.id === id)?.hl ?? [];
/** Lo que dejas en un tramo manda sobre la propuesta automática; cada realce recuerda sus palabras. */
function setMarks(id, list) {
  const units = unitsIn(id);
  fix.highlights[id] = list.map(({ from, to, style }) => ({ from, to, style, phrase: units.slice(from, to + 1).map(wordKey).join(' ') }));
  picked = null;
  touched();
  render();
}
function setAlt(code, alt) {
  if (alt.trim()) fix.photos[code] = { alt: alt.trim() }; else delete fix.photos[code];
  touched();
}

/* ── Piezas ───────────────────────────────────────────────────────────────── */
const button = (label, onClick, extra = {}) => h('button', { type: 'button', class: 'ed-btn', onClick, ...extra }, label);
const play = (ms) => button(`▶ ${fmt(ms)}`, () => listen(ms), { class: 'ed-btn ed-time', title: 'Escuchar desde un poco antes' });

function timeField(label, ms, apply) {
  const input = h('input', { class: 'ed-time', value: fmt(ms), inputmode: 'decimal', 'aria-label': label });
  input.addEventListener('change', () => { const to = parseTime(input.value); if (to == null) { input.value = fmt(ms); paintState('Escribe el momento como minutos:segundos, p. ej. 03:12.5', true); } else apply(Math.min(to, data.durationMs)); });
  return h('div', { class: 'ed-row' }, h('label', { class: 'ed-field' }, label, input), button('Usar lo que suena', () => apply(nowMs())));
}

function textField(id, onEdit = () => {}) {
  const area = h('textarea', { rows: 3, 'aria-label': 'Texto de este tramo' });
  area.value = textOf(id);
  area.addEventListener('change', () => { if (!area.value.trim()) { area.value = textOf(id); paintState('Un tramo no puede quedarse vacío.', true); return; } setSegment(id, { text: area.value }); onEdit(); });
  return area;
}

function thumb(code, onClick, pressed = false) {
  return h('button', { type: 'button', class: 'ed-thumb', onClick, 'aria-label': `Foto ${code}`, 'aria-pressed': pressed ? 'true' : null },
    h('img', { src: `/__revision/foto/${code}`, alt: altOf(code), loading: 'lazy' }), h('span', {}, code));
}

function pick({ current = null, choose, remove = null }) {
  const close = () => picker.close();
  picker.replaceChildren(
    h('div', { class: 'ed-row' }, button('Cerrar', close), remove ? button('Quitar esta foto', () => { close(); remove(); }) : null),
    h('div', { class: 'ed-grid' }, data.catalog.map((c) => thumb(c.code, () => { close(); choose(c.code); }, c.code === current))));
  picker.showModal();
}

/** Descripciones que faltan (una foto nueva no se puede usar sin ella). */
const missingAlts = (codes) => codes.filter((code) => !altOf(code)).map((code) => {
  const input = h('input', { 'aria-label': `Descripción de la foto ${code}`, maxlength: 160 });
  input.addEventListener('change', () => { setAlt(code, input.value); render(); });
  return h('label', { class: 'ed-field' }, `Describe en una frase la foto ${code} (necesario para usarla)`, input);
});

/* ── Pestañas ─────────────────────────────────────────────────────────────── */
function doubtsTab() {
  if (!data.doubts.length) return [h('p', {}, 'No hay palabras marcadas como dudosas.')];
  return data.doubts.map((d) => {
    const done = fix.doubts[d.key];
    const units = textOf(d.segmentId).match(/\S+\s*/g) || [];
    const size = d.word.split(/\s+/).length;                          // una duda puede abarcar varias palabras
    const holds = (i) => plain(units.slice(i, i + size).join('')).includes(plain(d.word));
    const at = holds(d.wordIndex) ? d.wordIndex : units.findIndex((_, i) => holds(i));
    return h('section', { class: `ed-card${done ? ' is-done' : ''}` },
      h('div', { class: 'ed-row' }, play(d.ms), h('span', { class: 'ed-note' }, done ? (done === 'corregida' ? 'Corregida' : 'Revisada: está bien') : 'Pendiente')),
      h('p', { class: 'ed-sentence' }, units.map((u, i) => (at >= 0 && i >= at && i < at + size ? h('mark', {}, u) : u))),
      h('p', { class: 'ed-note' }, `Motivo de la duda: ${d.note}`),
      textField(d.segmentId, () => { fix.doubts[d.key] = 'corregida'; render(); }),
      h('div', { class: 'ed-row' }, button(done ? 'Volver a pendiente' : 'Está bien así', () => { if (done) delete fix.doubts[d.key]; else fix.doubts[d.key] = 'revisada'; touched(); render(); })));
  });
}

function omittedTab() {
  if (!data.omitted.length) return [h('p', {}, 'No hay palabras omitidas.')];
  return data.omitted.map((o) => {
    const key = String(o.index);
    const done = fix.omitted[key];
    return h('section', { class: `ed-card${done ? ' is-done' : ''}` },
      h('div', { class: 'ed-row' }, play(o.ms), h('span', { class: 'ed-note' }, done ? (done === 'añadida' ? 'Añadida' : 'No hace falta') : 'Pendiente')),
      h('p', { class: 'ed-sentence' }, 'Se oyó y no está escrito: ', h('mark', {}, o.text)),
      textField(o.segmentId, () => { fix.omitted[key] = 'añadida'; render(); }),
      h('div', { class: 'ed-row' },
        done ? button('Volver a pendiente', () => { delete fix.omitted[key]; touched(); render(); }) : [
          button('Añadirla en su sitio', () => {
            const parts = textOf(o.segmentId).split(' ');
            parts.splice(Math.min(o.wordIndex, parts.length), 0, o.text);
            setSegment(o.segmentId, { text: parts.join(' ') });
            fix.omitted[key] = 'añadida';
            render();
          }),
          button('No hace falta', () => { fix.omitted[key] = 'descartada'; touched(); render(); }),
        ]));
  });
}

function pager(name, total) {
  const pages = Math.max(1, Math.ceil(total / PAGE[name]));
  page[name] = Math.min(page[name], pages - 1);
  const go = (n) => { page[name] = n; render(); window.scrollTo(0, 0); };
  return h('div', { class: 'ed-row' }, button('Anterior', () => go(page[name] - 1), { disabled: page[name] === 0 }),
    h('span', { class: 'ed-note' }, `${page[name] + 1} de ${pages}`), button('Siguiente', () => go(page[name] + 1), { disabled: page[name] >= pages - 1 }));
}
const slice = (name, list) => list.slice(page[name] * PAGE[name], (page[name] + 1) * PAGE[name]);
const indexAt = (starts, ms) => Math.max(0, starts.findLastIndex((t) => t <= ms));

function textTab() {
  const all = data.segments.filter((s) => !query || plain(textOf(s.id)).includes(plain(query)));
  const search = h('input', { type: 'search', placeholder: 'Buscar una frase…', value: query, 'aria-label': 'Buscar una frase' });
  search.addEventListener('change', () => { query = search.value.trim(); page.texto = 0; render(); });
  const nav = pager('texto', all.length);
  return [
    h('div', { class: 'ed-search' }, search, button('Ir a lo que suena', () => { query = ''; page.texto = Math.floor(indexAt(data.segments.map((s) => startOf(s.id)), nowMs()) / PAGE.texto); render(); })),
    nav,
    ...slice('texto', all).map((s) => h('section', { class: `ed-card${fix.segments[s.id] ? ' is-done' : ''}` },
      h('div', { class: 'ed-row' }, play(startOf(s.id)), h('span', { class: 'ed-note' }, s.id)),
      textField(s.id, render),
      timeField('Aparece en', startOf(s.id), (ms) => { setSegment(s.id, { startMs: ms }); render(); }))),
    pager('texto', all.length),
  ];
}

function colorCard(segment) {
  const id = segment.id;
  const units = unitsIn(id);
  const marks = marksOf(id).filter((m) => m.to < units.length);
  const classes = highlightClasses({ hl: marks }, units.length);
  const chosen = picked?.id === id ? picked : null;
  const choose = (i) => {
    if (!chosen || chosen.from !== chosen.to || i === chosen.from) picked = { id, from: i, to: i };
    else picked = { id, from: Math.min(chosen.from, i), to: Math.max(chosen.from, i) };
    render();
  };
  const sentence = h('p', { class: 'ed-sentence ed-words' }, units.flatMap((u, i) => {
    const on = chosen && i >= chosen.from && i <= chosen.to;
    return [h('button', { type: 'button', class: `ed-word ${classes[i]}${on ? ' is-picked' : ''}`, 'aria-pressed': on ? 'true' : 'false', onClick: () => choose(i) }, u.trim()), ' '];
  }));
  const style = h('select', { 'aria-label': 'Color del realce' }, Object.entries(HIGHLIGHT_STYLES).map(([value, label]) => h('option', { value }, label)));
  const add = () => setMarks(id, [...marks.filter((m) => m.to < chosen.from || m.from > chosen.to || (m.style === 'fondo') !== (style.value === 'fondo')), { from: chosen.from, to: chosen.to, style: style.value }].sort((a, b) => a.from - b.from));
  return h('section', { class: `ed-card${Object.hasOwn(fix.highlights, id) ? ' is-done' : ''}` },
    h('div', { class: 'ed-row' }, play(startOf(id)), h('span', { class: 'ed-note' }, `${id}${Object.hasOwn(fix.highlights, id) ? ' · ajustado por ti' : marks.length ? ' · propuesta automática' : ''}`)),
    sentence,
    chosen ? h('div', { class: 'ed-row' }, h('label', { class: 'ed-field' }, 'Realzar lo elegido como', style), button('Poner color', add), button('Cancelar', () => { picked = null; render(); })) : null,
    marks.length ? h('div', { class: 'ed-row' }, marks.map((m) => button(`Quitar «${units.slice(m.from, m.to + 1).join('').trim().slice(0, 40)}»`, () => setMarks(id, marks.filter((x) => x !== m))))) : null,
    Object.hasOwn(fix.highlights, id) ? h('div', { class: 'ed-row' }, button('Volver a la propuesta automática', () => { delete fix.highlights[id]; touched(); render(); })) : null);
}

function colorsTab() {
  const list = data.segments.filter((s) => (everySentence || marksOf(s.id).length || Object.hasOwn(fix.highlights, s.id)) && (!query || plain(textOf(s.id)).includes(plain(query))));
  const search = h('input', { type: 'search', placeholder: 'Buscar una frase…', value: query, 'aria-label': 'Buscar una frase' });
  search.addEventListener('change', () => { query = search.value.trim(); if (query) everySentence = true; page.colores = 0; render(); });
  const auto = h('input', { type: 'checkbox', checked: fix.autoHighlights !== false });
  auto.addEventListener('change', () => { fix.autoHighlights = auto.checked; touched(); paintState('Guarda para ver el cambio en la propuesta automática.'); });
  return [
    h('p', { class: 'ed-note' }, 'Toca la primera palabra y la última para elegir un trozo. El texto no cambia: solo su color al aparecer.'),
    h('label', { class: 'ed-check' }, auto, 'Proponer colores automáticamente (calculado en este equipo)'),
    h('div', { class: 'ed-search' }, search,
      button(everySentence ? 'Ver solo las que tienen color' : 'Ver todas las frases', () => { everySentence = !everySentence; page.colores = 0; render(); }),
      button('Ir a lo que suena', () => { query = ''; everySentence = true; page.colores = Math.floor(indexAt(data.segments.map((s) => startOf(s.id)), nowMs()) / PAGE.colores); render(); })),
    pager('colores', list.length),
    ...slice('colores', list).map(colorCard),
    pager('colores', list.length),
  ];
}

/** Fotos que no están en ninguna escena y pueden salir en los tramos sin un recuerdo concreto. */
function varietyCard(used) {
  const extra = new Set(fix.variety?.extra || []);
  const rest = data.catalog.map((c) => c.code).filter((code) => !used.includes(code) || extra.has(code));
  const toggle = (code) => { if (extra.has(code)) extra.delete(code); else extra.add(code); fix.variety = { extra: [...extra] }; touched(); render(); };
  return h('section', { class: 'ed-card' }, h('strong', {}, 'Más variedad'),
    h('p', { class: 'ed-note' }, 'Los tramos sin un recuerdo concreto toman fotos de la carta al azar. Aquí puedes sumar otras del catálogo (marcadas con borde morado).'),
    rest.length ? h('div', { class: 'ed-photos' }, rest.map((code) => thumb(code, () => toggle(code), extra.has(code)))) : h('p', { class: 'ed-note' }, 'No quedan fotos fuera de la carta.'),
    ...missingAlts([...extra]));
}

function sceneCard(scene) {
  const [, min, max] = LAYOUTS[scene.layout] || ['', 0, 0];
  const photos = scene.photos || [];
  const change = (patch) => editScenes((list) => Object.assign(list.find((s) => s.id === scene.id), patch));
  const layout = h('select', { 'aria-label': 'Composición' }, Object.entries(LAYOUTS).map(([id, [label]]) => h('option', { value: id, selected: id === scene.layout }, label)));
  layout.addEventListener('change', () => change({ layout: layout.value, photos: photos.slice(0, LAYOUTS[layout.value][2]) }));
  const side = h('select', { 'aria-label': 'Lado de la foto' }, [['', 'Automático'], ['izq', 'Izquierda'], ['der', 'Derecha']].map(([v, label]) => h('option', { value: v, selected: v === (scene.side || '') }, label)));
  side.addEventListener('change', () => change({ side: side.value || undefined }));
  const dedication = h('input', { value: scene.dedication || '', maxlength: 90, 'aria-label': 'Dedicatoria' });
  dedication.addEventListener('change', () => change({ dedication: dedication.value.trim() || undefined }));
  const kept = scene.fija === true ? 'si' : scene.fija === false ? 'no' : '';
  const keep = h('select', { 'aria-label': 'Recuerdo concreto' }, [['', 'Automático'], ['si', 'Sí: siempre estas fotos'], ['no', 'No: pueden variar']].map(([v, label]) => h('option', { value: v, selected: v === kept }, label)));
  keep.addEventListener('change', () => change({ fija: keep.value === 'si' ? true : keep.value === 'no' ? false : undefined }));
  return h('section', { class: 'ed-card' },
    h('div', { class: 'ed-row' }, play(scene.startMs), h('span', { class: 'ed-note' }, scene.id), button('Quitar escena', () => editScenes((list) => list.splice(list.findIndex((s) => s.id === scene.id), 1)), { disabled: scenes().length < 2 })),
    timeField('Empieza en', scene.startMs, (ms) => change({ startMs: ms })),
    h('div', { class: 'ed-row' }, h('label', { class: 'ed-field' }, 'Composición', layout), h('label', { class: 'ed-field' }, 'Lado', side), max ? h('label', { class: 'ed-field' }, '¿Es un recuerdo concreto?', keep) : null),
    max ? h('div', { class: 'ed-photos' },
      photos.map((code, i) => thumb(code, () => pick({ current: code, choose: (next) => change({ photos: photos.map((c, k) => (k === i ? next : c)) }), remove: () => change({ photos: photos.filter((_, k) => k !== i) }) }))),
      photos.length < max ? button('+ Añadir foto', () => pick({ choose: (code) => change({ photos: [...photos, code] }) })) : null) : null,
    photos.length < min ? h('p', { class: 'ed-note' }, `Esta composición necesita ${min} foto${min > 1 ? 's' : ''}.`) : null,
    ...missingAlts(photos),
    h('label', { class: 'ed-field' }, 'Dedicatoria (opcional)', dedication));
}

function scenesTab() {
  const list = scenes();
  return [
    h('div', { class: 'ed-row' },
      button('Ir a lo que suena', () => { page.escenas = Math.floor(indexAt(scenes().map((s) => s.startMs), nowMs()) / PAGE.escenas); render(); }),
      button('Nueva escena en este momento', () => {
        const at = nowMs();
        if (scenes().some((s) => s.startMs === at)) { paintState('Ya hay una escena justo en ese momento.', true); return; }
        const current = scenes()[indexAt(scenes().map((s) => s.startMs), at)];
        editScenes((all) => all.push({ ...structuredClone(current), id: `e-${Date.now().toString(36)}`, startMs: at, dedication: undefined }));
      })),
    pager('escenas', list.length),
    ...slice('escenas', list).map(sceneCard),
    pager('escenas', list.length),
  ];
}

function photosTab() {
  const ending = finale();
  const setFinale = (codes) => { fix.finale = { photos: codes }; touched(); render(); };
  const used = [...new Set([...scenes().flatMap((s) => s.photos || []), ...ending])];
  return [
    h('section', { class: 'ed-card' }, h('strong', {}, 'Las fotos del final'),
      h('div', { class: 'ed-photos' },
        ending.map((code, i) => thumb(code, () => pick({ current: code, choose: (next) => setFinale(ending.map((c, k) => (k === i ? next : c))), remove: () => setFinale(ending.filter((_, k) => k !== i)) }))),
        ending.length < 4 ? button('+ Añadir foto', () => pick({ choose: (code) => setFinale([...ending, code]) })) : null),
      ...missingAlts(ending)),
    h('p', { class: 'ed-note' }, `${used.length} fotos en la carta. Para cambiar una en un momento concreto, usa «Escenas».`),
    varietyCard(used),
    ...used.map((code) => {
      const area = h('textarea', { rows: 2, 'aria-label': `Descripción de la foto ${code}`, maxlength: 160 });
      area.value = altOf(code);
      area.addEventListener('change', () => { if (area.value.trim()) setAlt(code, area.value); else area.value = altOf(code); });
      const uses = scenes().filter((s) => (s.photos || []).includes(code));
      return h('section', { class: 'ed-card' }, h('div', { class: 'ed-row' }, thumb(code, () => { if (uses[0]) listen(uses[0].startMs); }),
        h('span', { class: 'ed-note' }, `${uses.length} escena${uses.length === 1 ? '' : 's'}${ending.includes(code) ? ' · en el final' : ''}`)), area);
    }),
  ];
}

const PANELS = { dudas: doubtsTab, omitidas: omittedTab, texto: textTab, colores: colorsTab, escenas: scenesTab, fotos: photosTab };

function counts() {
  return {
    dudas: `${data.doubts.filter((d) => !fix.doubts[d.key]).length} pendientes`,
    omitidas: `${data.omitted.filter((o) => !fix.omitted[String(o.index)]).length} pendientes`,
    texto: `${data.segments.length}`,
    colores: `${data.segments.filter((s) => marksOf(s.id).length).length}`,
    escenas: `${scenes().length}`,
    fotos: `${new Set([...scenes().flatMap((s) => s.photos || []), ...finale()]).size}`,
  };
}

function paintState(text, error = false) {
  $('state').textContent = text;
  $('state').classList.toggle('is-error', error);
  $('save').disabled = !dirty;
}

function render() {
  const y = window.scrollY;
  const n = counts();
  $('tabs').replaceChildren(...TABS.map(([id, label]) => h('button', { type: 'button', class: 'ed-tab', 'aria-current': id === tab ? 'true' : 'false', onClick: () => { tab = id; render(); window.scrollTo(0, 0); } }, `${label} · ${n[id]}`)));
  const warnings = data.problems.length ? h('section', { class: 'ed-card' }, h('strong', {}, 'Revisa esto:'), data.problems.map((p) => h('p', { class: 'ed-note' }, p))) : null;
  $('panel').replaceChildren(...[warnings, ...PANELS[tab]()].filter(Boolean));
  window.scrollTo(0, y);
}

async function load() {
  const res = await fetch('/__revision/api/carta', { cache: 'no-store' });
  if (!res.ok) throw new Error('No se pudo leer la carta.');
  data = await res.json();
  fix = structuredClone(data.corrections);
  dirty = false;
  render();
}

$('save').addEventListener('click', async () => {
  $('save').disabled = true;
  paintState('Guardando…');
  try {
    const res = await fetch('/__revision/api/correcciones', { method: 'POST', headers: { 'content-type': 'application/json', 'x-zamge-editor': '1' }, body: JSON.stringify(fix) });
    const reply = await res.json();
    if (!res.ok) { paintState(`No se guardó: ${(reply.errors || ['error']).slice(0, 3).join(' · ')}`, true); return; }
    await load();
    paintState('Guardado. La vista previa ya usa tus cambios.');
  } catch (error) {
    paintState(error.message || 'No se pudo guardar.', true);
  }
});
window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

load().then(() => paintState('')).catch((error) => { $('panel').replaceChildren(h('p', {}, error.message)); });
