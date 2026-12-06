// Diálogo de «Mensajitos diarios» (ruta overlay #/notificaciones). La lógica de suscripción vive en push-client.js; aquí solo la
// interfaz. Se descarga la primera vez que se abre.
import { createPushClient, DAILY_TIME_LABEL } from './push-client.js';
import { notificationsStyles } from './styles.js';
import { openSheet } from '../components/sheet.js';
import { h } from '../utils/dom.js';

// Marcado fijo (sin datos de nadie): por eso se puede insertar como HTML.
const MARKUP = `
  <div class="np-card">
    <div class="np-glow np-glow--a" aria-hidden="true"></div>
    <div class="np-glow np-glow--b" aria-hidden="true"></div>
    <button id="btn-close-push-settings-x" class="np-close" aria-label="Cerrar">✕</button>
    <div class="np-hero">
      <div class="np-eyebrow">Mensajitos diarios</div>
      <h3 class="np-title">
        <span class="np-title__text">Configura tus notificaciones</span>
        <span class="np-title__icon" aria-hidden="true">🔔</span>
      </h3>
      <p class="np-subtitle">Actívalos y te llegará un mensajito cada mañana alrededor de las ${DAILY_TIME_LABEL}</p>
      <div class="np-pill">
        <span class="np-pill__icon" aria-hidden="true">⏰</span>
        <span>Envío diario fijo alrededor de las ${DAILY_TIME_LABEL}</span>
      </div>
    </div>

    <div id="push-backend-state" class="np-backend">Comprobando conexión del backend...</div>

    <div class="np-switch">
      <label class="np-toggle">
        <input id="push-enabled" type="checkbox">
        <span class="np-toggle__ui" aria-hidden="true"></span>
        <span class="np-toggle__copy">
          <strong>Mensajitos diarios</strong>
          <small>Activa o pausa los avisos del calendario</small>
        </span>
      </label>
      <div id="push-live-state" class="np-live"></div>
    </div>

    <div class="np-actions">
      <button id="btn-cancel-push-settings" class="np-btn np-btn--outline" type="button">Cancelar</button>
      <button id="btn-save-push-settings" class="np-btn" type="button">Guardar</button>
    </div>

    <div id="push-settings-status" class="np-status"></div>
  </div>`;

const stateLine = (el, icon, text) => el.replaceChildren(
  h('span', { class: 'np-state__icon', 'aria-hidden': 'true' }, icon),
  h('span', { class: 'np-state__copy' }, text),
);

function showMessage(text) {
  openSheet({ title: 'Un mensaje para ti', body: h('p', { class: 'zg-msg zg-msg--solo' }, h('span', { class: 'zg-msg__text' }, text)) });
}

/** Crea (una sola vez) el diálogo en la raíz de modales. */
export function createNotificationsDialog({ client = createPushClient(), root = document.getElementById('zg-modal-root') || document.body, notify = showMessage } = {}) {
  const el = h('div', { id: 'push-settings-modal', class: 'np', hidden: true });
  el.innerHTML = MARKUP;
  root.append(el);
  const $ = (id) => el.querySelector(`#${id}`);
  const toggle = $('push-enabled');
  const save = $('btn-save-push-settings');
  const backendState = $('push-backend-state');
  const liveState = $('push-live-state');
  const status = $('push-settings-status');
  let available = false;
  let opener = null;
  let session = null; // { onClose }

  const background = () => document.querySelectorAll('.zg-header, #zg-main, .zg-nav-bottom');

  function renderLive() {
    const on = available && toggle.checked;
    liveState.classList.toggle('is-active', on);
    liveState.classList.toggle('is-paused', !on);
    if (!available) stateLine(liveState, 'i', 'Avisos no disponibles en esta versión de la página.');
    else if (on) stateLine(liveState, '✓', `Mensajes activos. Recibirás tu mensaje cada mañana alrededor de las ${DAILY_TIME_LABEL}`);
    else stateLine(liveState, '•', 'Mensajitos pausados por ahora.');
  }

  function renderBackend() {
    backendState.classList.toggle('is-hidden', available);
    backendState.classList.toggle('is-ready', available);
    backendState.classList.toggle('is-unavailable', !available);
    if (available) stateLine(backendState, '✓', `Backend listo para enviar notificaciones reales cada mañana alrededor de las ${DAILY_TIME_LABEL}`);
    else {
      stateLine(backendState, 'i', client.offHere ? 'Vista previa local: los avisos están desactivados aquí.' : client.isLocal
        ? 'Estás viendo la versión local. Para probar el envío real usa `npm start` y abre la página desde ese backend.'
        : 'En GitHub Pages el diseño sí se ve, pero el envío real solo funciona si conectas un backend push aparte.');
    }
    toggle.disabled = !available;
    save.disabled = !available;
    save.title = available ? '' : 'Necesitas un backend de notificaciones para guardar esto.';
    if (!available) toggle.checked = false;
  }

  function show() {
    if (!el.hidden) return;
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    el.hidden = false;
    for (const node of background()) node.setAttribute('inert', '');
    document.documentElement.classList.add('zg-modal-open');
  }

  /** Cierra el diálogo. `byUser`: lo cerró la persona (se avisa al router para salir de la ruta). */
  function hide({ byUser = false } = {}) {
    if (el.hidden) return;
    if (el.contains(document.activeElement)) document.activeElement.blur();
    el.hidden = true;
    status.textContent = '';
    for (const node of background()) node.removeAttribute('inert');
    document.documentElement.classList.remove('zg-modal-open');
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    const current = session;
    session = null;
    if (byUser) current?.onClose?.();
  }

  async function open({ onClose } = {}) {
    session = { onClose };
    const mine = session;
    status.textContent = '';
    available = await client.isAvailable();
    renderBackend();
    if (!available) status.textContent = client.unavailableMessage();
    else {
      try {
        const settings = await client.readSettings();
        toggle.checked = settings.enabled || settings.stale;
        if (settings.stale) status.textContent = 'Hay que volver a activarlos en este teléfono: deja el interruptor encendido y pulsa Guardar.';
        else if (settings.hasSubscription && !settings.registered) status.textContent = 'Este teléfono aún no está registrado con tu cuenta: enciende el interruptor y pulsa Guardar.';
        else if (!settings.hasSubscription && client.permission() !== 'granted') {
          status.textContent = 'Actívalos cuando quieras. Al guardar, el navegador te pedirá permiso para enviarte el mensajito diario.';
        }
      } catch (error) {
        status.textContent = error.message || 'No se pudieron cargar los ajustes.';
      }
    }
    renderLive();
    if (session === mine) show();
  }

  /** Cierra y, cuando el router ya salió de la ruta del diálogo, muestra el aviso (si no, el «atrás» se lo llevaría). */
  function closeAndNotify(text) {
    const left = new Promise((resolve) => {
      const done = () => { window.removeEventListener('popstate', done); resolve(); };
      window.addEventListener('popstate', done);
      setTimeout(done, 400);
    });
    hide({ byUser: true });
    left.then(() => notify(text));
  }

  async function submit() {
    status.textContent = '';
    if (!available || save.getAttribute('aria-busy') === 'true') return;
    save.setAttribute('aria-busy', 'true');
    try {
      if (toggle.checked) {
        let result;
        try { result = await client.enable(); } catch (error) {
          console.warn('No se pudieron activar las notificaciones:', error);
          notify(error.message || 'No se pudieron activar las notificaciones.');
          return;
        }
        closeAndNotify(result.immediate
          ? `Mensajitos diarios activados 💌 Como ya pasó la hora de hoy, te mandé el mensajito de una vez. Desde mañana llegará alrededor de las ${DAILY_TIME_LABEL}`
          : `Mensajitos diarios activados 💌 Llegarán cada mañana alrededor de las ${DAILY_TIME_LABEL}`);
      } else {
        await client.disable();
        closeAndNotify('Mensajitos diarios desactivados por ahora.');
      }
    } catch (error) {
      status.textContent = error.message || 'No se pudieron guardar los ajustes.';
    } finally {
      save.removeAttribute('aria-busy');
    }
  }

  $('btn-close-push-settings-x').addEventListener('click', () => hide({ byUser: true }));
  $('btn-cancel-push-settings').addEventListener('click', () => hide({ byUser: true }));
  el.addEventListener('click', (e) => { if (e.target === el) hide({ byUser: true }); });
  save.addEventListener('click', submit);
  toggle.addEventListener('change', renderLive);

  return { el, open, close: () => { session = null; hide(); } };
}

let dialog = null;

/** Abre el diálogo sobre la vista actual. `requestClose` avisa al router cuando la persona lo cierra. → { close() } */
export async function openNotifications({ requestClose } = {}) {
  await notificationsStyles();
  dialog ||= createNotificationsDialog();
  await dialog.open({ onClose: requestClose });
  return { close: () => dialog.close() };
}
