// Vista nativa (sin módulos antiguos): Configuración. Más («Nuestro pequeño mundo») y Nuestro tiempo juntos
// viven en app/world/ (Misiones 05 y 08); Experiencias especiales en app/experiences/ (Misión 09).
import { h } from '../utils/dom.js';
import { iconSvg } from '../components/icons.js';
import { loadStyle } from '../services/loader.js';
import { getMotionPreference, setMotionPreference } from './preferences.js';

const withIcon = (name, cls = '') => {
  const span = document.createElement('span');
  span.innerHTML = iconSvg(name, { cls });
  return span.firstElementChild;
};

/** Fila de lista: enlace (href) o botón (onClick). */
function row({ href, onClick, icon, title, sub, rose = false }) {
  const inner = [
    h('span', { class: `zg-row__icon${rose ? ' zg-row__icon--rose' : ''}` }, withIcon(icon)),
    h('span', { class: 'zg-row__text' }, h('span', { class: 'zg-row__title' }, title), sub ? h('span', { class: 'zg-row__sub' }, sub) : null),
    withIcon('chevronRight', 'zg-row__chev'),
  ];
  if (href) return h('a', { class: 'zg-row', href }, inner);
  return h('button', { class: 'zg-row', type: 'button', onClick }, inner);
}

function section(title, rows) {
  return h('section', { class: 'zg-block' }, h('h2', { class: 'zg-block__title' }, title), h('div', { class: 'zg-list' }, rows));
}

/** Página secundaria con flecha de regreso. Su ancho lo decide la variante de layout que declara la vista (docs/design-system.md «Layout y anchos»). */
function subPage(title, lead, ...content) {
  const back = h('a', { class: 'zg-iconbtn', href: '#/mas', 'aria-label': 'Volver a Más' }, withIcon('arrowLeft'));
  return h(
    'div',
    { class: 'zg-container zg-page' },
    h('header', { class: 'zg-page__head' }, back, h('div', {}, h('h1', { class: 'zg-page__title' }, title), lead ? h('p', { class: 'zg-page__lead' }, lead) : null)),
    ...content,
  );
}

const styles = () => loadStyle('app/design-system/views.css');

/* ── Configuración ───────────────────────────────────────────────────────────────────────── */
export const ajustes = {
  native: true,
  title: 'Configuración',
  layout: 'form',
  async mount(root) {
    await styles();
    const reduce = h('input', { type: 'checkbox', role: 'switch', id: 'pref-motion', class: 'zg-switch__input' });
    reduce.checked = getMotionPreference() === 'reduce';
    reduce.addEventListener('change', () => setMotionPreference(reduce.checked ? 'reduce' : 'auto'));
    const motionRow = h(
      'label',
      { class: 'zg-row zg-row--switch', for: 'pref-motion' },
      h('span', { class: 'zg-row__icon' }, withIcon('sparkles')),
      h('span', { class: 'zg-row__text' }, h('span', { class: 'zg-row__title' }, 'Reducir animaciones'), h('span', { class: 'zg-row__sub' }, 'Menos movimiento en todo el sitio. Por defecto sigue la configuración de tu teléfono.')),
      reduce,
      h('span', { class: 'zg-switch', 'aria-hidden': 'true' }),
    );
    root.replaceChildren(
      subPage(
        'Configuración',
        null,
        section('Preferencias', [motionRow]),
        section('Tu espacio', [
          row({ href: '#/notificaciones', icon: 'bell', title: 'Notificaciones', sub: 'Mensajitos diarios y hora de llegada' }),
          row({ href: '#/cuenta', icon: 'userRound', title: 'Cuenta', sub: 'Iniciar o cerrar sesión', rose: true }),
        ]),
        h('p', { class: 'zg-about' }, 'ZAMGE 2.0 · nuestro pequeño universo privado.'),
      ),
    );
  },
};
