// La carta de bienvenida en Inicio. main.js solo la pide si hay algo configurado (WELCOME_ID en app/config.js, hoy vacío) o en la vista previa privada.
// · Debajo del saludo queda «Una carta para ti ♡» (home-banner.js): abrirla, continuarla donde quedó o volver a escucharla.
// · La primera vez de quien la recibe, además se abre sola con el sobre cerrado (nada suena ni cuenta como visto hasta que toca abrirlo). Solo
//   esa vez: si la cierra o la deja a medias, la espera el aviso, sin ventanas que se impongan.
import { EXPERIENCES, isOpenable } from './registry.js';
import { viewRecord } from './view-record.js';
import { PREVIEW_EXPERIENCE, PREVIEW_USER, isLocalPreview, takeFreshStart } from './private-preview.js';
import { loadDefinition, playExperience, sessionUserId, syncViews } from './play.js';
import { createHomeBanner } from './home-banner.js';

const OTHERS = 'zamge.experiences.notforme.v1';

/** Qué hacer al llegar: 'open' (nunca se le ha ofrecido: se abre sola, además del aviso) o 'banner' (solo el aviso). */
export function welcomePlan({ seen, done, offered }) { return seen || done || offered ? 'banner' : 'open'; }

const onHome = () => /^(#\/?)?$/.test(location.hash);

// Quien NO la recibe (quien la grabó) no vuelve a descargar el guion en cada entrada.
const notForMe = (key) => { try { return localStorage.getItem(`${OTHERS}:${key}`) === '1'; } catch { return false; } };
const rememberNotForMe = (key) => { try { localStorage.setItem(`${OTHERS}:${key}`, '1'); } catch { /* sin almacenamiento: se volverá a comprobar */ } };

let running = false;
let shown = null;   // { userId, banner } — el aviso puesto en Inicio (llegan varios avisos de sesión)

function removeBanner() { shown?.banner.destroy(); shown = null; }

/** @param {{ id?: string|null, record?: object, autoOpen?: boolean }} [o]  `autoOpen`: solo cuando se entra directamente a Inicio */
export async function startWelcome({ id = null, record = viewRecord, autoOpen = true } = {}) {
  const preview = isLocalPreview();
  if (preview && takeFreshStart()) record.forget(PREVIEW_USER, PREVIEW_EXPERIENCE.id);
  const def = preview ? PREVIEW_EXPERIENCE : EXPERIENCES.find((e) => e.id === id);
  if (!def || !isOpenable(def) || running) return null;
  running = true;
  try {
    const userId = preview ? PREVIEW_USER : await sessionUserId();
    if (shown && shown.userId !== userId) removeBanner();      // se cerró la sesión o entró otra persona: su aviso no se queda
    if (!userId || shown) { shown?.banner.render(); return null; }
    if (!preview) await syncViews(userId, record);
    const plan = welcomePlan({ seen: record.isSeen(userId, def.id), done: record.progress(userId, def.id).done, offered: record.wasOffered(userId, def.id) });
    let loaded = null;
    if (!preview && plan === 'open') {                           // todavía no se sabe si es para esta persona: solo el guion lo dice
      if (notForMe(`${userId}:${def.id}`)) return null;
      loaded = await loadDefinition(def);
      if (loaded.recipient !== userId) { rememberNotForMe(`${userId}:${def.id}`); return null; }
    }
    const host = document.getElementById('home-letter');
    if (!host) return null;
    const banner = createHomeBanner({ host, def, userId, record, preview, play: ({ mode, onClose }) => playExperience(def, { userId, record, mode, onClose }) });
    await banner.show();
    shown = { userId, banner };
    if (plan === 'open' && autoOpen && onHome() && !document.querySelector('dialog.ex-stage')) {
      record.offer(userId, def.id);
      await playExperience(def, { userId, loaded, record, onClose: () => banner.render() });
      return 'open';
    }
    return 'banner';
  } finally { running = false; }
}
