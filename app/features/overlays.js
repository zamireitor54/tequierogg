// Rutas "overlay": abren un diálogo encima de la vista actual. Cuando la persona lo cierra por su cuenta (X, fondo, Esc), avisan al
// router con ctx.requestClose(). Cada módulo se descarga al abrirlo y devuelve { close() } para cuando cierra el router.

/**
 * Cuadernos 2.0 (General / Geral / Zamir): módulo nativo app/notebooks/, a pantalla completa.
 * Acepta el contexto del router ({ params: { libreta, nota }, requestClose }) o un destino directo { notebook, noteId }.
 */
export async function openNotebooks(ctx = {}) {
  const { openNotebooksOverlay } = await import('../notebooks/overlay.js');
  return openNotebooksOverlay(ctx);
}

/** Notificaciones: diálogo de los mensajitos diarios (app/notifications/). */
export async function openNotifications(ctx) {
  const { openNotifications: open } = await import('../notifications/index.js');
  return open({ requestClose: ctx.requestClose });
}

/** Cuenta: inicio / cierre de sesión. Diálogo nativo de Recuerdos 2.0 (app/gallery/auth-ui.js); la autenticación vive en el almacén. */
export async function openAccount(ctx) {
  const [{ store }, { openAuthDialog }] = await Promise.all([import('../gallery/store.js'), import('../gallery/auth-ui.js')]);
  // Crea el cliente de datos y lee la sesión. Si algo falla, el diálogo se abre igual y muestra su propio error.
  await store.init().catch((e) => console.warn('No se pudieron preparar los recuerdos:', e?.message || e));
  const dialog = openAuthDialog();
  let routerClosing = false;
  dialog.closed.then(() => { if (!routerClosing) ctx.requestClose(); });
  return { close() { routerClosing = true; dialog.close(); } };
}

/** Un detalle entre los dos (#/detalle?id=…): app/rincon/detail-overlay.js. */
export async function openDetail(ctx) {
  const { openDetail: open } = await import('../rincon/detail-overlay.js');
  return open({ params: ctx.params, requestClose: ctx.requestClose });
}
