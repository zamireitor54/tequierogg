// Abre el lector inmersivo de Cartas SOBRE Inicio con `openLetterReader` (app/letters/reader-overlay.js): no hay otro lector ni se cambia de vista.
// Carga diferida: el lector y los estilos de Cartas se piden al tocar (o con la intención: puntero/foco sobre el mensaje o el calendario) y se
// reutilizan después. El lector tiene su propia entrada de historial: «atrás», Esc, «Cerrar» y «Volver a Inicio» lo cierran y dejan Inicio
// exactamente como estaba (scroll y foco).

let warmed = null;
/** Pide (una sola vez) el lector y la hoja de estilos de Cartas. Se puede llamar antes de tiempo para que abrir sea inmediato. */
export function warmReader() {
  warmed ??= Promise.all([import('../letters/reader-overlay.js'), import('../letters/styles.js').then((m) => m.lettersStyles())])
    .then(([overlay]) => overlay)
    .catch((e) => { warmed = null; throw e; });
  return warmed;
}

/**
 * @param {{ content: object, today: () => string, onClosed?: (lastLetter: object|null) => void }} deps
 */
export function createHomeReader({ content, today, onClosed }) {
  const isReadable = (l) => !!l && !l.isDraft && !l.isScheduled && (!l.dateKey || l.dateKey <= today());
  const neighbours = (letter) => {
    const { previous, next } = content.adjacentByDate(letter.id, { today: today() });
    return { prev: isReadable(previous) ? previous : null, next: isReadable(next) ? next : null };
  };
  let overlay = null;

  return {
    get isOpen() { return !!overlay?.isLetterReaderOpen?.(); },
    warm: warmReader,

    /** Abre la carta `id`. Devuelve false si no existe o aún no se puede leer. */
    async open(id) {
      const letter = content.byId(id);
      if (!isReadable(letter)) return false;
      overlay = await warmReader();
      await overlay.openLetterReader(letter, { backLabel: 'Volver a Inicio', neighbours, onClose: (last) => onClosed?.(last) });
      return true;
    },

    /** Al salir de Inicio (hide): cierra el lector si estaba abierto. */
    dismiss() { if (overlay?.isLetterReaderOpen?.()) overlay.closeLetterReader(); },
    destroy() { this.dismiss(); },
  };
}
