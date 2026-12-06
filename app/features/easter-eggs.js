// Pequeñas sorpresas de siempre, portadas de js/enhance.js y js/cinematic.js SIN estilos globales ni animaciones permanentes:
//   · Código Konami (↑↑↓↓←→←→ b a) → lluvia de corazones
//   · Escribir "teamo", "geral" o "love" (fuera de un campo de texto) → fuegos artificiales + mensajito
//   · Pestaña en segundo plano → el título cambia con mensajes cariñosos
// Todo es por evento (Web Animations API, 160–5000 ms) y se limpia solo. Con movimiento reducido solo se muestra el texto.
import { h, prefersReducedMotion } from '../utils/dom.js';

const Z = 'var(--zg-z-toast, 1200)';

/* ── Mensaje flotante breve ─────────────────────────────────────────────────────────────── */
function toast(text, ms = 2700) {
  const el = h('div', {
    role: 'status',
    style: `position:fixed;left:50%;top:max(24px,env(safe-area-inset-top));transform:translateX(-50%);z-index:${Z};` +
      'padding:12px 20px;border-radius:999px;background:var(--zg-white);color:var(--zg-purple-deep);' +
      'border:1px solid var(--zg-border);box-shadow:var(--zg-shadow-2);font-weight:500;font-size:.9375rem;pointer-events:none;',
  }, text);
  document.body.append(el);
  const anim = el.animate([{ opacity: 0, transform: 'translate(-50%,-8px)' }, { opacity: 1, transform: 'translate(-50%,0)' }],
    { duration: 220, easing: 'ease-out', fill: 'forwards' });
  setTimeout(() => {
    anim.cancel();
    const out = el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: 'forwards' });
    out.onfinish = () => el.remove();
  }, ms);
}

/* ── Lluvia de corazones (Konami) ───────────────────────────────────────────────────────── */
function heartRain() {
  if (prefersReducedMotion()) { toast('💗 Te quiero muchísimo 💗'); return; }
  const symbols = ['💗', '💖', '💕', '✨', '🌸', '💫', '🤍'];
  const layer = h('div', { 'aria-hidden': 'true', style: `position:fixed;inset:0;z-index:${Z};pointer-events:none;overflow:hidden;` });
  document.body.append(layer);
  const total = 60;
  for (let i = 0; i < total; i++) {
    setTimeout(() => {
      const heart = h('span', {
        style: `position:absolute;top:-8vh;left:${Math.random() * 100}%;font-size:${0.85 + Math.random() * 1.4}rem;`,
      }, symbols[Math.floor(Math.random() * symbols.length)]);
      layer.append(heart);
      const drift = (Math.random() - 0.5) * 120;
      heart.animate(
        [{ transform: 'translate3d(0,0,0) rotate(0deg)', opacity: 0.95 }, { transform: `translate3d(${drift}px,115vh,0) rotate(${drift}deg)`, opacity: 0.9 }],
        { duration: 2400 + Math.random() * 3000, easing: 'linear', fill: 'forwards' },
      ).onfinish = () => heart.remove();
    }, i * 55);
  }
  setTimeout(() => layer.remove(), total * 55 + 5800);
}

/* ── Fuegos artificiales ("teamo" / "geral" / "love") ───────────────────────────────────── */
const PALETTE = ['#e98dba', '#7945b8', '#f4b6d2', '#a87fd6', '#fcecf3', '#59318b'];

function burst(layer) {
  const cx = (0.2 + Math.random() * 0.6) * innerWidth;
  const cy = (0.2 + Math.random() * 0.5) * innerHeight;
  const base = 120 + Math.random() * 80;
  const color = PALETTE[Math.floor(Math.random() * PALETTE.length)];
  const count = 22;
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.25;
    const r = base * (0.6 + Math.random() * 0.6);
    const dot = h('span', { style: `position:absolute;left:${cx}px;top:${cy}px;width:6px;height:6px;border-radius:50%;background:${color};` });
    layer.append(dot);
    dot.animate(
      [{ transform: 'translate(0,0) scale(1)', opacity: 1 }, { transform: `translate(${Math.cos(angle) * r}px,${Math.sin(angle) * r + 24}px) scale(.4)`, opacity: 0 }],
      { duration: 1100 + Math.random() * 400, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'forwards' },
    ).onfinish = () => dot.remove();
  }
}

function fireworks(message) {
  if (message) toast(message);
  if (prefersReducedMotion()) return;
  const layer = h('div', { 'aria-hidden': 'true', style: `position:fixed;inset:0;z-index:${Z};pointer-events:none;overflow:hidden;` });
  document.body.append(layer);
  const bursts = 5;
  for (let b = 0; b < bursts; b++) setTimeout(() => burst(layer), b * 280);
  setTimeout(() => layer.remove(), bursts * 280 + 1800);
}

/* ── Instalación ────────────────────────────────────────────────────────────────────────── */
let installed = false;

/** @param {Event[]} [pendingEvents] Eventos que llegaron mientras se descargaba el módulo (se reproducen en orden para no perder teclas). */
export function installEasterEggs(pendingEvents = []) {
  if (installed) return;
  installed = true;

  // Konami
  const seq = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a'];
  let pos = 0;
  let last = 0;
  // Palabras secretas
  const words = { teamo: '💗 Yo más, mi niña 💗', geral: '✨ Hola hermosa ✨', love: '💖 Para siempre 💖' };
  let buffer = '';

  const onKey = (e) => {
    if (typeof e.key !== 'string' || !e.key) return;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const now = performance.now();

    // Konami (se reinicia tras 3 s sin teclas)
    if (now - last > 3000) pos = 0;
    last = now;
    if (key === seq[pos]) {
      pos += 1;
      if (pos === seq.length) { pos = 0; heartRain(); }
    } else {
      pos = key === seq[0] ? 1 : 0;
    }

    // Palabras: no mientras se escribe en un campo
    const tag = (e.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || e.target?.isContentEditable) return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
    buffer = (buffer + key).slice(-12);
    for (const word of Object.keys(words)) {
      if (buffer.endsWith(word)) { buffer = ''; fireworks(words[word]); break; }
    }
  };
  document.addEventListener('keydown', onKey);

  // Título de pestaña en segundo plano (mismo ciclo de siempre: 2,2 s)
  const away = ['💗 Vuelve, mi niña 💗', '✨ Te extraño ✨', '🌸 Mírame cuando puedas', '💖 No me olvides'];
  let original = document.title;
  let timer = null;
  let i = 0;
  const stop = () => { if (timer) clearInterval(timer); timer = null; if (original) document.title = original; };
  const onVisibility = () => {
    if (document.hidden) {
      stop();
      original = document.title;
      i = 0;
      document.title = away[i++ % away.length];
      timer = setInterval(() => { document.title = away[i++ % away.length]; }, 2200);
    } else {
      stop();
    }
  };
  document.addEventListener('visibilitychange', onVisibility);

  for (const event of pendingEvents) {
    if (event?.type === 'keydown') onKey(event);
    else if (event?.type === 'visibilitychange') onVisibility();
  }
}

export { heartRain, fireworks };
