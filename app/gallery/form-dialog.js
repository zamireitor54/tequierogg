// Base común de los diálogos de Recuerdos 2.0 (formulario, selector de mapa, confirmación y sesión).
// Un solo lugar para lo delicado: <dialog> nativo (capa superior, fondo inerte, foco atrapado), Esc, restauración del foco
// y ajuste al teclado virtual del móvil mediante visualViewport. Estilos: app/design-system/gallery/form.css (prefijo gf-).
import { h } from '../utils/dom.js';
import { iconSvg } from '../components/icons.js';

/** Elemento <svg> de un icono del sistema (nombres fijos de confianza). */
export function icon(name, cls = '') {
  const t = document.createElement('template');
  t.innerHTML = iconSvg(name, { cls });
  return t.content.firstElementChild;
}

let seq = 0;
export const nextId = (prefix) => `${prefix}-${++seq}`;

const root = () => document.getElementById('zg-modal-root') || document.body;
const FOCUSABLE = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex]';
// Móvil: pantalla estrecha o apaisada de poca altura (el selector de ubicación también va a pantalla completa ahí y debe seguir al teclado).
const isMobileLayout = () => typeof matchMedia === 'function' && matchMedia('(max-width: 767.98px), (min-width: 560px) and (max-height: 560px) and (orientation: landscape)').matches;

/**
 * Crea (sin abrir) un diálogo modal.
 * @param {object} o
 * @param {string} [o.cls]               clases del tipo de diálogo (gf-dialog--form, --map, --auth, --confirm…)
 * @param {string} [o.role]              'alertdialog' para confirmaciones
 * @param {string} [o.labelledBy]
 * @param {string} [o.describedBy]
 * @param {(reason: 'esc'|'backdrop') => void} [o.onRequestClose]  qué hacer al pedir cerrar (por defecto, cerrar)
 * @param {boolean} [o.backdropCloses]   pedir cierre al pulsar el fondo (los formularios con datos NO lo usan)
 * @param {() => void} [o.onViewport]    el teclado virtual cambió el área visible
 * @param {() => void} [o.onClosed]      el diálogo ya se cerró (por close() o por el navegador)
 */
export function createDialog({ cls = '', role = null, labelledBy = null, describedBy = null, onRequestClose = null, backdropCloses = false, onViewport = null, onClosed = null } = {}) {
  const dialog = h('dialog', {
    class: `gf-dialog zg-native ${cls}`.trim(),
    role,
    'aria-labelledby': labelledBy,
    'aria-describedby': describedBy,
  });
  const opener = document.activeElement;
  let isOpen = false;
  let finished = false;
  let vvCleanup = null;

  const request = (reason) => {
    if (onRequestClose) onRequestClose(reason);
    else api.close();
  };

  // Esc: se atiende en keydown. El navegador solo deja cancelar el cierre nativo si hubo una interacción reciente, así que
  // un segundo Esc seguido cerraría el formulario sin preguntar y se perderían los datos; con preventDefault en keydown nunca llega a cerrar.
  dialog.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
    e.preventDefault();
    request('esc');
  });
  // Otras peticiones de cierre del navegador (p. ej. el gesto «atrás» de Android): mismo camino.
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); request('esc'); });

  // Tab da la vuelta dentro del diálogo (el navegador no siempre atrapa el foco del todo, p. ej. con el último control).
  dialog.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const stops = [...dialog.querySelectorAll(FOCUSABLE)].filter((el) => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[hidden]') && el.getClientRects().length);
    if (!stops.length) { e.preventDefault(); return; }
    const first = stops[0];
    const last = stops[stops.length - 1];
    const here = document.activeElement;
    if (e.shiftKey && (here === first || !dialog.contains(here))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (here === last || !dialog.contains(here))) { e.preventDefault(); first.focus(); }
  });

  if (backdropCloses) {
    let downOnBackdrop = false;
    dialog.addEventListener('pointerdown', (e) => { downOnBackdrop = e.target === dialog; });
    dialog.addEventListener('click', (e) => { if (e.target === dialog && downOnBackdrop) request('backdrop'); downOnBackdrop = false; });
  }

  // Cierre nativo inesperado (p. ej. form method=dialog): se completa la limpieza igualmente.
  dialog.addEventListener('close', () => finish());

  function trackViewport() {
    const vv = window.visualViewport;
    if (!vv) return null;
    let raf = 0;
    const apply = () => {
      raf = 0;
      if (!isMobileLayout()) {
        dialog.style.removeProperty('--gf-vvh');
        dialog.style.removeProperty('--gf-vvt');
        return;
      }
      // El teclado virtual reduce el área visible: el diálogo se ajusta a ella para que el pie nunca quede tapado.
      dialog.style.setProperty('--gf-vvh', `${Math.round(vv.height)}px`);
      dialog.style.setProperty('--gf-vvt', `${Math.round(vv.offsetTop)}px`);
      onViewport?.();
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(apply); };
    vv.addEventListener('resize', schedule);
    vv.addEventListener('scroll', schedule);
    window.addEventListener('orientationchange', schedule);
    apply();
    return () => {
      if (raf) cancelAnimationFrame(raf);
      vv.removeEventListener('resize', schedule);
      vv.removeEventListener('scroll', schedule);
      window.removeEventListener('orientationchange', schedule);
    };
  }

  function finish() {
    if (finished) return;
    finished = true;
    isOpen = false;
    vvCleanup?.();
    vvCleanup = null;
    dialog.remove();
    // Devuelve el foco a quien abrió el diálogo (si sigue en pantalla).
    if (opener && opener !== document.body && opener.isConnected && typeof opener.focus === 'function') {
      try { opener.focus({ preventScroll: true }); } catch { /* sin foco posible */ }
    }
    try { onClosed?.(); } catch (e) { console.warn('Error al cerrar el diálogo', e?.message); }
  }

  const api = {
    dialog,
    get isOpen() { return isOpen; },
    open() {
      if (isOpen || finished) return dialog;
      root().append(dialog);
      dialog.showModal();
      isOpen = true;
      vvCleanup = trackViewport();
      return dialog;
    },
    close() {
      if (finished) return;
      if (dialog.open) dialog.close(); // dispara 'close' → finish()
      else finish();
    },
  };
  return api;
}

/** Botón de acción con el sistema de componentes (zg-btn). */
export function actionButton({ label, iconName = null, kind = 'secondary', type = 'button', cls = '', onClick = null, autofocus = false } = {}) {
  const b = h('button', { type, class: `zg-btn zg-btn--${kind} gf-btn ${cls}`.trim(), onClick, autofocus });
  if (iconName) b.append(icon(iconName));
  b.append(h('span', { class: 'gf-btn__label' }, label));
  return b;
}

/** Cambia el texto de un botón creado con actionButton sin tocar su icono. */
export function setButtonLabel(btn, label) {
  const span = btn.querySelector('.gf-btn__label');
  if (span) span.textContent = label;
}

/** Cambia (o quita, con null) el icono de un botón creado con actionButton. */
export function setButtonIcon(btn, name) {
  btn.querySelector('svg')?.remove();
  if (name) btn.prepend(icon(name));
}

/** Cabecera estándar: título (+ subtítulo opcional) y botón cerrar de 44 px. */
export function dialogHeader({ titleId, title, subtitleId = null, subtitle = null, onClose, closeLabel = 'Cerrar' }) {
  const close = h('button', { type: 'button', class: 'gf-close', 'aria-label': closeLabel, onClick: onClose });
  close.append(icon('x'));
  const head = h('header', { class: 'gf-head' },
    h('div', { class: 'gf-head__text' },
      h('h2', { class: 'gf-title', id: titleId }, title),
      subtitle ? h('p', { class: 'gf-subtitle', id: subtitleId }, subtitle) : null),
    close);
  return { head, close };
}
