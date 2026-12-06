// La carta de bienvenida en Inicio. main.js solo la pide si hay algo configurado (WELCOME_ID en app/config.js) o en la vista previa privada.
// · Quien la recibe (el guion privado dice su cuenta) ve «Una carta para ti ♡»; quien la grabó, «Nuestra carta especial» (home-banner.js).
//   Cada cuenta con SU avance: escucharla una no toca lo visto ni el avance de la otra.
// · La primera vez de quien la recibe, además se abre sola con el sobre cerrado (nada suena ni cuenta como visto hasta que toca abrirlo). Solo
//   esa vez: si la cierra o la deja a medias, la espera el aviso, sin ventanas que se impongan. A quien la grabó nunca se le abre sola.
import { EXPERIENCES, isOpenable } from './registry.js';
import { viewRecord } from './view-record.js';
import { PREVIEW_EXPERIENCE, PREVIEW_USER, isLocalPreview, takeFreshStart } from './private-preview.js';
import { loadDefinition, playExperience, sessionUserId, syncViews } from './play.js';
import { createHomeBanner } from './home-banner.js';

const OTHERS = 'zamge.experiences.notforme.v1';

/**
 * Qué hacer al llegar: 'open' (quien la recibe y nunca se le ha ofrecido: se abre sola, además del aviso) o 'banner' (solo el aviso).
 * A quien la grabó (role 'author') nunca se le abre sola: tiene su aviso «Nuestra carta especial» con su propio avance.
 */
export function welcomePlan({ seen, done, offered, role = 'recipient' }) { return role === 'author' || seen || done || offered ? 'banner' : 'open'; }

const onHome = () => /^(#\/?)?$/.test(location.hash);

// Para quién es solo lo dice el guion privado: se descarga una vez por cuenta y dispositivo y se recuerda el papel ('1' = no es para mí).
const ROLES = 'zamge.experiences.role.v1';
function knownRole(key) {
  try {
    if (localStorage.getItem(`${OTHERS}:${key}`) === '1') return 'author';
    const r = localStorage.getItem(`${ROLES}:${key}`);
    return r === 'recipient' || r === 'author' ? r : null;
  } catch { return null; }
}
const rememberRole = (key, role) => { try { localStorage.setItem(`${ROLES}:${key}`, role); } catch { /* sin almacenamiento: se volverá a comprobar */ } };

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
    const state = { seen: record.isSeen(userId, def.id), done: record.progress(userId, def.id).done, offered: record.wasOffered(userId, def.id) };
    let role = preview ? 'recipient' : knownRole(`${userId}:${def.id}`);
    let loaded = null;
    if (!role) {
      loaded = await loadDefinition(def);
      role = loaded.recipient === userId ? 'recipient' : 'author';
      rememberRole(`${userId}:${def.id}`, role);
    }
    const plan = welcomePlan({ ...state, role });
    if (plan !== 'open') loaded = null;   // se volverá a preparar (con direcciones firmadas frescas) cuando se toque el aviso
    const host = document.getElementById('home-letter');
    if (!host) return null;
    const banner = createHomeBanner({ host, def, userId, record, preview, role, play: ({ mode, onClose }) => playExperience(def, { userId, record, mode, onClose }) });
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
