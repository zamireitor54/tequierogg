// Estructura general: marca la pestaña activa y refleja el estado de la cuenta en la cabecera.
import { hasStoredSession } from '../services/photos.js';

export function initShell() {
  const navItems = Array.from(document.querySelectorAll('[data-nav]'));
  const account = document.getElementById('zg-btn-account');
  const bell = document.getElementById('zg-btn-notifications');

  function setActiveNav(navId, overlayId) {
    for (const a of navItems) {
      if (a.dataset.nav === navId) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
    // Los botones de la cabecera se marcan solo mientras su modal está abierto.
    bell?.classList.toggle('is-active', overlayId === 'notificaciones');
    account?.classList.toggle('is-active', overlayId === 'cuenta');
  }

  function setSignedIn(value) {
    if (account) account.dataset.signedIn = value ? 'true' : 'false';
    if (account) account.setAttribute('aria-label', value ? 'Cuenta (sesión iniciada)' : 'Cuenta');
  }

  // Sin cargar el SDK: ¿hay una sesión guardada en este navegador?
  setSignedIn(hasStoredSession());

  // Cuando exista el cliente de datos (tras abrir Recuerdos, Cuenta…), photo-service avisa de cada cambio de sesión real.
  window.addEventListener('zg:session', (e) => setSignedIn(!!e.detail?.signedIn));

  return {
    /** Llamada del router en cada cambio de vista u overlay. */
    onRouteChange({ route, base }) {
      setActiveNav(base?.nav || route.nav, route.overlay ? route.id : null);
    },
  };
}
