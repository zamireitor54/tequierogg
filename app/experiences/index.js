// Experiencias especiales — vista nativa (Misión 09). El archivo de sorpresas: conserva lo que ya existía y es el lugar desde el que se abre
// cada experiencia con el reproductor (player.js). NO revela sorpresas: solo lista lo que está activo o archivado; una experiencia 'inactive'
// no existe para esta vista. La vista de prueba (contenido ficticio) solo aparece con #/experiencias?prueba=1.
//
// Cada experiencia muestra su estado (Activada · En curso · Completada · Disponible en el archivo; Borrador y Preparada nunca llegan a esta lista) y,
// si estaba a medias, se retoma donde iba (el avance se guarda por usuario y por experiencia). Las vistas de prueba (?prueba=1) nunca guardan nada.
//
// Ciclo de vida del router: mount (una vez) · show (lee los parámetros y repinta) · hide (cierra el reproductor y suelta todo) · unmount.
import { h } from '../utils/dom.js';
import { iconSvg } from '../components/icons.js';
import { loadStyle } from '../services/loader.js';
import { listExperiences, findExperience, recordsViews } from './registry.js';
import { viewRecord } from './view-record.js';
import { STATE_LABELS, experienceState } from './state.js';
import { PREVIEW_EXPERIENCE, PREVIEW_USER, isLocalPreview } from './private-preview.js';
import { playExperience, sessionUserId } from './play.js';
import { openBirthdayArchive, openPreviousBirthdayMessages } from './archive-legacy.js';

const icon = (name, cls = '') => {
  const s = document.createElement('span');
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = iconSvg(name, { cls }); // SVG propio del sistema de iconos
  return s.firstElementChild;
};

function row({ onClick, iconName, title, sub, rose = false, badge = null, expId = null }) {
  return h('button', { class: 'zg-row ex-row', type: 'button', 'data-exp': expId, onClick },
    h('span', { class: `zg-row__icon${rose ? ' zg-row__icon--rose' : ''}` }, icon(iconName)),
    h('span', { class: 'zg-row__text' },
      h('span', { class: 'zg-row__title' }, title, badge ? h('span', { class: 'ex-tag' }, badge) : null),
      sub ? h('span', { class: 'zg-row__sub' }, sub) : null),
    icon('chevronRight', 'zg-row__chev'));
}

const S = { root: null, listEl: null, player: null, active: false, userId: null, opening: false, params: {}, problem: '' };
const TEST_IDS = ['prueba-ficticia', 'prueba-bienvenida'];
const userOf = (def) => (def.preview ? PREVIEW_USER : S.userId);

async function play(def) {
  if (S.opening || S.player) return;
  S.opening = true;
  S.listEl.querySelector(`[data-exp="${def.id}"]`)?.setAttribute('aria-busy', 'true');
  try {
    // El usuario solo se consulta para experiencias que registran (las de prueba no tocan nada de la sesión).
    if (recordsViews(def) && !def.preview) S.userId = await sessionUserId();
    const player = await playExperience(def, {
      userId: userOf(def),
      onClose: () => {
        S.player = null;
        if (!S.active) return;
        render(S.params);                                                    // al cerrar, la lista muestra el estado nuevo (En curso, Completada)
        S.listEl.querySelector(`[data-exp="${def.id}"]`)?.focus({ preventScroll: true });   // y el foco vuelve a la fila desde la que se abrió
      },
    });
    if (!S.active) { player?.close(); return; }                              // se salió de la vista mientras se preparaba
    S.player = player;
    if (S.problem) { S.problem = ''; }
  } catch (error) {
    S.problem = `No se pudo abrir «${def.title}». ${error?.message || ''}`.trim();
    if (S.active) render(S.params);
  } finally {
    S.opening = false;
    S.listEl?.querySelector(`[data-exp="${def.id}"]`)?.removeAttribute('aria-busy');
  }
}

function render(params) {
  S.params = params || {};
  const test = S.params.prueba === '1';
  const preview = isLocalPreview();
  const real = [...(preview ? [PREVIEW_EXPERIENCE] : []), ...listExperiences({ includeTest: false })];
  const rows = [
    row({ onClick: openBirthdayArchive, iconName: 'cake', title: 'Felicitación de cumpleaños', sub: 'La primera, con su foto de aquel día' }),
    row({ onClick: openPreviousBirthdayMessages, iconName: 'mail', title: 'Mensajes de cumpleaños anteriores', sub: 'Aquí unas palabras que quiero decirte', rose: true }),
    ...real.map((def) => {
      const prog = recordsViews(def) && userOf(def) ? viewRecord.progress(userOf(def), def.id) : null;
      const state = experienceState(def, { progress: prog });
      return row({ onClick: () => play(def), expId: def.id, iconName: def.kind === 'welcome' ? 'mail' : def.kind === 'anniversary' ? 'heart' : 'gift', title: def.title, sub: def.summary || null, badge: state ? STATE_LABELS[state] : null });
    }),
  ];
  // Vista previa privada: poder repetir la «primera vez» (solo borra el avance de mentira de este navegador).
  if (preview && viewRecord.isSeen(PREVIEW_USER, PREVIEW_EXPERIENCE.id)) {
    rows.push(row({ onClick: () => { viewRecord.forget(PREVIEW_USER, PREVIEW_EXPERIENCE.id); render(S.params); }, expId: 'olvidar-vista-previa', iconName: 'rotateCcw', title: 'Repetir como la primera vez', sub: 'Borra el avance de la vista previa en este navegador' }));
  }
  const children = [S.problem ? h('p', { class: 'ex-problem', role: 'alert' }, S.problem) : null, h('div', { class: 'zg-list' }, rows)].filter(Boolean);
  if (test) {
    const defs = TEST_IDS.map((id) => findExperience(id, { includeTest: true })).filter(Boolean);
    if (defs.length) {
      children.push(h('section', { class: 'zg-block ex-test' },
        h('h2', { class: 'zg-block__title' }, 'Vista de prueba'),
        h('div', { class: 'zg-list' }, defs.map((def) => row({ onClick: () => play(def), expId: def.id, iconName: def.kind === 'welcome' ? 'mail' : 'sparkles', title: def.title, sub: def.summary, badge: 'Ficticio' })))));
    }
  }
  S.listEl.replaceChildren(...children);
}

export default {
  native: true,
  title: 'Experiencias especiales',
  layout: 'read',
  async mount(root) {
    await loadStyle('app/design-system/views.css').catch(() => {}); // fila de lista, cabecera de página y hoja del archivo (clases zg-*)
    S.root = root;
    const back = h('a', { class: 'zg-iconbtn', href: '#/mas', 'aria-label': 'Volver a Más' }, icon('arrowLeft'));
    S.listEl = h('div', { class: 'ex-list' });
    root.replaceChildren(h('div', { class: 'zg-container zg-page' },
      h('header', { class: 'zg-page__head' }, back, h('div', {}, h('h1', { class: 'zg-page__title' }, 'Experiencias especiales'), h('p', { class: 'zg-page__lead' }, 'Las sorpresas que guardamos para ocasiones especiales.'))),
      S.listEl));
  },
  async show(ctx) {
    S.active = true;
    S.problem = '';
    // Con experiencias reales que registran, el usuario se conoce antes de pintar los estados; sin ellas no se toca la sesión.
    if (listExperiences({ includeTest: false }).some(recordsViews) && S.userId == null) S.userId = await sessionUserId();
    if (!S.active) return;
    render(ctx?.params || {});
    if (ctx?.params?.prueba === '1' && TEST_IDS.includes(ctx.params.exp)) {
      const def = findExperience(ctx.params.exp, { includeTest: true });
      if (def) play(def);
    }
  },
  hide() {
    S.active = false;
    S.player?.close(); S.player = null;
  },
  unmount() {
    this.hide();
    S.root?.replaceChildren();
    S.root = null; S.listEl = null;
  },
};
