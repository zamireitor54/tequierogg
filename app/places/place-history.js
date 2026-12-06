// «Atrás» del navegador (o del teléfono) desde un lugar elegido: vuelve al listado de nuestros lugares sin salir de la vista.
//
// Al elegir un lugar con la mano (lista, marcador, buscador) se añade UNA entrada propia al historial con la MISMA URL: el hash no
// cambia, así que el router no la ve ni vuelve a montar nada. Cambiar de lugar reemplaza esa entrada (no se apilan). Quitar la
// selección por la interfaz («Nuestros lugares», la X, Escape, el fondo del mapa) la retira con history.back(), así que nunca queda
// un «Atrás» que no haga nada. Los enlaces existentes (#/lugares, #/lugares?place=…) no cambian: la entrada solo guarda la clave.
// El oyente de popstate solo existe mientras la vista está visible (attach en show, detach en hide).
const TAG = 'zgPlace';
const POP_TIMEOUT_MS = 600;            // espera máxima del popstate de nuestro propio history.back()
const HERE = /^#\/lugares(?:[?/]|$)/;

/** @param {{ onPop: (key: string) => void }} o  `onPop(clave)`: Atrás/Adelante llegó a una entrada de Lugares (clave '' = el listado). */
export function createPlaceHistory({ onPop }) {
  let listening = false;
  let popping = false;
  let popTimer = 0;
  let deferred = '';                     // lugar elegido mientras se esperaba nuestro propio popstate: se escribe al llegar

  const current = () => { try { return String(history.state?.[TAG] || ''); } catch { return ''; } };
  const write = (key, push) => {
    try {
      const st = { ...(history.state || {}), [TAG]: key };
      if (push) history.pushState(st, ''); else history.replaceState(st, '');
    } catch { /* sin historial: la vista funciona igual */ }
  };
  const settlePop = () => {
    popping = false;
    clearTimeout(popTimer); popTimer = 0;
    if (deferred) { const k = deferred; deferred = ''; write(k, !current()); }
  };
  function onPopState() {
    if (popping) { settlePop(); return; }
    if (!HERE.test(location.hash)) return;              // se está saliendo de Lugares: lo atiende el router
    onPop(current());
  }

  return {
    /** Clave del lugar guardada en la entrada actual ('' si no es nuestra). */
    get key() { return current(); },
    attach() { if (!listening) { window.addEventListener('popstate', onPopState); listening = true; } },
    detach() {
      if (listening) { window.removeEventListener('popstate', onPopState); listening = false; }
      clearTimeout(popTimer); popTimer = 0; popping = false; deferred = '';
    },
    /** Se eligió un lugar. `push`: elección de la persona (crea la entrada si aún no existe); si no, solo se actualiza la nuestra. */
    enter(key, { push = false } = {}) {
      if (!key) return;
      if (popping) { if (push || deferred) deferred = key; return; }
      if (current()) { if (current() !== key) write(key, false); return; }
      if (push) write(key, true);
    },
    /** Se quitó la selección desde la interfaz: retira nuestra entrada (si la actual lo es). */
    leave() {
      deferred = '';
      if (popping || !current()) return;
      popping = true;
      popTimer = setTimeout(settlePop, POP_TIMEOUT_MS);
      try { history.back(); } catch { settlePop(); }
    },
  };
}
