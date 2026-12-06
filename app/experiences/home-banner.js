// «Una carta para ti ♡» en Inicio, debajo del saludo. Solo lo enseña welcome.js cuando hay algo que ofrecer (la vista previa de este equipo o la
// carta activada para quien la recibe). Cuenta el avance guardado de ESA persona y no pide el guion, la voz ni las fotos hasta que se toca.
import { h } from '../utils/dom.js';
import { iconSvg } from '../components/icons.js';
import { viewRecord } from './view-record.js';
import { experiencesStyles } from './styles.js';

const clock = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

export const BANNER_TITLES = Object.freeze({ recipient: 'Una carta para ti ♡', author: 'Nuestra carta especial' });

/**
 * Qué cuenta el aviso según lo guardado. Nunca inventa avance: sin tiempos guardados no hay barra. Sin DOM.
 * `role`: 'recipient' (quien la recibe) o 'author' (quien la grabó: la escucha con SU propio avance, que nunca toca el de ella).
 * Devuelve también `canRead`: si se ofrece «Leer nuestra carta» (a quien la recibe, solo después de escucharla entera: la voz va primero).
 */
export function bannerView({ seen = false, done = false, positionMs = 0, durationMs = 0, role = 'recipient' } = {}) {
  const author = role === 'author';
  const known = durationMs > 0 && positionMs >= 1000 && positionMs < durationMs;
  const ratio = known ? positionMs / durationMs : 0;
  const times = known ? `${clock(positionMs)} de ${clock(durationMs)}` : '';
  const base = { title: author ? BANNER_TITLES.author : BANNER_TITLES.recipient, canRead: author || done };
  if (done) return { ...base, state: 'done', cta: 'Volver a escuchar', line: times ? `Escuchándola otra vez: ${times}` : 'Ya la escuchaste completa.', ratio };
  if (seen) return { ...base, state: 'progress', cta: 'Continuar escuchando', line: times || 'La dejaste justo al comenzar.', ratio };
  return { ...base, state: 'new', cta: author ? 'Escuchar nuestra carta' : 'Abrir mi carta', line: author ? 'Tu voz y sus fotos, tal como ella las recibe.' : 'Tiene mi voz. Ábrela cuando quieras.', ratio: 0 };
}

const onHome = () => /^(#\/?)?$/.test(location.hash);

/**
 * @param {{ host: HTMLElement, def: object, userId: string, record?: object, preview?: boolean,
 *           play: (o: { mode: 'read'|null, onClose: ()=>void }) => Promise<unknown> }} o  `host`: la sección #home-letter de Inicio
 */
export function createHomeBanner({ host, def, userId, record = viewRecord, preview = false, role = 'recipient', play }) {
  let busy = false;
  let problem = '';
  const line = h('p', { class: 'home-letter__line', role: 'status' });
  const fill = h('span');
  const bar = h('div', { class: 'home-letter__bar', 'aria-hidden': 'true' }, fill);
  const cta = h('button', { type: 'button', class: 'zg-btn zg-btn--primary home-letter__cta', onClick: () => void open(null) });
  const read = h('button', { type: 'button', class: 'home-letter__link home-letter__read', onClick: () => void open('read') }, 'Leer nuestra carta');
  const reset = preview
    ? h('button', { type: 'button', class: 'home-letter__link home-letter__reset', onClick: () => { record.forget(userId, def.id); render(); cta.focus({ preventScroll: true }); } }, 'Desde cero')
    : null;
  const mark = h('span', { class: 'home-letter__mark', 'aria-hidden': 'true' });
  mark.innerHTML = iconSvg('mail');   // SVG propio del sistema de iconos
  const parts = [
    mark,
    h('div', { class: 'home-letter__body' }, h('h2', { class: 'home-letter__t', id: 'home-letter-t' }, role === 'author' ? BANNER_TITLES.author : BANNER_TITLES.recipient), line, bar),
    h('div', { class: 'home-letter__act' }, cta, read),
    preview ? h('p', { class: 'home-letter__preview' }, h('span', {}, 'Vista previa privada: solo en este equipo'), reset) : null,
  ];

  function render() {
    const view = bannerView({ seen: record.isSeen(userId, def.id), ...record.progress(userId, def.id), role });
    host.dataset.state = view.state;
    host.dataset.role = role;
    host.setAttribute('aria-busy', busy ? 'true' : 'false');
    line.textContent = problem || view.line;
    line.classList.toggle('is-problem', !!problem);
    bar.hidden = !view.ratio;
    fill.style.transform = `scaleX(${view.ratio.toFixed(4)})`;
    cta.textContent = busy ? 'Abriendo…' : view.cta;
    read.hidden = !view.canRead;
    if (reset) reset.hidden = view.state === 'new';
  }

  // El botón no se desactiva mientras abre: así, al cerrar la carta, el foco vuelve a él.
  async function open(mode) {
    if (busy) return;
    busy = true; problem = ''; render();
    try {
      await play({ mode, onClose: () => { busy = false; render(); } });
    } catch (e) {
      problem = 'No se pudo abrir ahora. Inténtalo de nuevo.';
      console.warn('[carta] no se pudo abrir desde Inicio', e?.message || e);
    } finally { busy = false; render(); }
  }

  const onRoute = () => { if (onHome()) render(); };

  return {
    render,
    async show() {
      await experiencesStyles().catch(() => {});
      host.replaceChildren(...parts.filter(Boolean));
      render();
      host.hidden = false;
      window.addEventListener('hashchange', onRoute);
    },
    destroy() {
      window.removeEventListener('hashchange', onRoute);
      host.hidden = true;
      host.replaceChildren();
    },
  };
}
