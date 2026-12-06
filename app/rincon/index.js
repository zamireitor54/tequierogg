// «Mi pequeño rincón» (ruta #/rincon, desde Más). Cuatro áreas: Actividad compartida, Mis palabras, Detalles y avisos, Nuestro espacio digital.
// Mis palabras y Nuestro espacio son solo del autor: lo decide la BASE (zamge_is_author(), RLS) y el servidor; aquí solo se ocultan las
// pestañas. La otra cuenta ve lo suyo: qué comparte, qué le comparten y los detalles.
// Ciclo de vida: mount (una vez) · show (cada visita: lee ?area=) · hide (cierra lo que esté abierto en el área). Sin temporizadores.
import { h } from '../utils/dom.js';
import { rinconStyles } from './styles.js';
import { rinconService } from './service.js';
import { icon, empty } from './parts.js';

const AREAS = [
  { id: 'actividad', label: 'Actividad compartida', icon: 'heart', load: () => import('./activity.js') },
  { id: 'palabras', label: 'Mis palabras para ella', icon: 'pencil', author: true, load: () => import('./words.js') },
  { id: 'detalles', label: 'Detalles y avisos', icon: 'bell', load: () => import('./details.js') },
  { id: 'espacio', label: 'Nuestro espacio digital', icon: 'layers', author: true, load: () => import('./space.js') },
];

const S = { root: null, tabs: null, panel: null, title: null, sub: null, ctx: null, asking: null, area: null, want: null, mounted: null, token: 0 };

async function context() {
  if (S.ctx) return S.ctx;
  S.asking ??= Promise.all([rinconService.isAuthor(), rinconService.people()])
    .then(([isAuthor, people]) => { S.ctx = { service: rinconService, isAuthor, people }; return S.ctx; })
    .finally(() => { S.asking = null; });
  return S.asking;
}

function paintTabs(current, isAuthor) {
  S.tabs.replaceChildren(...AREAS.filter((a) => !a.author || isAuthor).map((a) => h('a', {
    class: 'rc-tab', href: `#/rincon?area=${a.id}`, 'aria-current': a.id === current ? 'page' : null,
  }, icon(a.icon), h('span', {}, a.label))));
}

async function open(areaId) {
  if (areaId) S.want = areaId;   // el área pedida (?area=) sobrevive a un reinicio por cambio de sesión
  const token = ++S.token;
  S.mounted?.destroy?.();
  S.mounted = null;
  S.panel.replaceChildren(h('p', { class: 'rc-empty' }, 'Un momentico…'));
  let ctx;
  try { ctx = await context(); } catch (e) {
    if (token !== S.token) return;
    S.tabs.replaceChildren();
    S.panel.replaceChildren(e?.code === 'sin_sesion'
      ? h('div', { class: 'rc-gate' }, h('p', {}, 'Tu rincón es privado: entra con tu cuenta para verlo.'), h('a', { class: 'zg-btn zg-btn--primary', href: '#/cuenta' }, 'Entrar'))
      : empty('No se pudo abrir tu rincón ahora. Revisa la conexión e inténtalo de nuevo.'));
    return;
  }
  if (token !== S.token) return;
  const area = AREAS.find((a) => a.id === S.want && (!a.author || ctx.isAuthor)) || AREAS[0];
  S.area = area.id;
  S.title.replaceChildren(ctx.isAuthor ? 'Mi pequeño ' : 'Nuestro ', h('em', {}, 'rincón'), '.');
  S.sub.textContent = ctx.isAuthor
    ? `Lo que ${ctx.people.partner?.name || 'ella'} decide compartir contigo, tus palabras, los detalles y nuestro espacio.`
    : `Lo que decides compartir, lo que ${ctx.people.partner?.name || 'tu amor'} comparte contigo y los detalles.`;
  paintTabs(area.id, ctx.isAuthor);
  try {
    const mod = await area.load();
    if (token !== S.token) return;
    const host = h('div', { class: 'rc-area', 'data-area': area.id });
    S.panel.replaceChildren(host);
    S.mounted = await mod.mountArea(host, ctx);
  } catch (e) {
    if (token !== S.token) return;
    console.warn('[rincón] no se pudo abrir el área', e?.message || e);
    S.panel.replaceChildren(empty('Esta parte no se pudo cargar. Inténtalo de nuevo.'));
  }
}

// Si se cierra la sesión (o se entra después de no tenerla), se olvida todo lo leído. El aviso también llega al arrancar y al renovar el token:
// con sesión y algo ya leído (o leyéndose), nada.
const onSession = (e) => {
  if (e.detail?.signedIn && (S.ctx || S.asking)) return;
  S.ctx = null;
  rinconService.forget();
  if (S.root && !S.root.hidden) void open(S.want);
};

export default {
  native: true,
  title: 'Mi pequeño rincón',
  layout: 'wide',

  async mount(root) {
    await rinconStyles();
    S.root = root;
    S.title = h('h1', { class: 'rc-title' });
    S.sub = h('p', { class: 'rc-sub' });
    S.tabs = h('nav', { class: 'rc-tabs', 'aria-label': 'Áreas del rincón' });
    S.panel = h('div', { class: 'rc-panel' });
    root.replaceChildren(h('div', { class: 'zg-container rc' },
      h('header', { class: 'rc-head' }, h('p', { class: 'rc-eyebrow' }, 'Solo para nosotros dos'), S.title, S.sub),
      S.tabs, S.panel));
  },

  show(ctx) {
    window.addEventListener('zg:session', onSession);
    void open(ctx?.params?.area || S.want || 'actividad');
  },

  hide() {
    window.removeEventListener('zg:session', onSession);
    S.token += 1;
    S.mounted?.destroy?.();
    S.mounted = null;
  },
};
