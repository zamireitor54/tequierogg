// Aparición progresiva del texto de una carta. Dos partes:
//   · planReveal / unitsOf: PURO (sin DOM), calcula qué se muestra y cuándo; se prueba en tests/unit.
//   · createReveal: adaptador de DOM con UN solo temporizador (no uno por palabra), cancelable, que respeta «reducir movimiento».
//
// El texto COMPLETO siempre está en el DOM (los lectores de pantalla lo leen entero); solo se atenúan las palabras que aún no «llegan».

/** Parte un párrafo en palabras conservando el espacio posterior; la puntuación viaja con su palabra. */
export function unitsOf(text) {
  return String(text ?? '').match(/\S+\s*/g) || [];
}

/**
 * Calcula el calendario de aparición.
 * @param {string[]} paragraphs
 * @param {{wordsPerSecond?: number, paragraphPauseMs?: number, sentencePauseMs?: number}} [o]
 * @returns {{ items: {p: number, w: number, at: number}[], total: number }}  `at` en ms desde el inicio
 */
export function planReveal(paragraphs, { wordsPerSecond = 4.2, paragraphPauseMs = 650, sentencePauseMs = 220 } = {}) {
  const per = 1000 / Math.max(0.5, wordsPerSecond);
  const items = [];
  let t = 0;
  (paragraphs || []).forEach((para, p) => {
    if (p > 0) t += paragraphPauseMs;
    unitsOf(para).forEach((word, w) => {
      items.push({ p, w, at: Math.round(t) });
      t += per;
      if (/[.!?…]["»”)]*\s*$/.test(word)) t += sentencePauseMs;
    });
  });
  return { items, total: Math.round(t) };
}

/** Cuántas unidades ya deben verse a los `elapsed` ms (búsqueda lineal: el plan está ordenado). */
export function visibleCount(plan, elapsed) {
  let n = 0;
  while (n < plan.items.length && plan.items[n].at <= elapsed) n += 1;
  return n;
}

/**
 * Pinta los párrafos en `host` y los va revelando.
 * @param {HTMLElement} host
 * @param {string[]} paragraphs
 * @param {{reduced?: boolean, onDone?: () => void, wordsPerSecond?: number}} [o]
 * @returns {{ skip(): void, destroy(): void, done: boolean }}
 */
export function createReveal(host, paragraphs, { reduced = false, onDone = () => {}, wordsPerSecond } = {}) {
  const plan = planReveal(paragraphs, { wordsPerSecond });
  const spans = [];
  host.replaceChildren();
  (paragraphs || []).forEach((para) => {
    const p = document.createElement('p');
    p.className = 'ex-para';
    for (const word of unitsOf(para)) {
      const s = document.createElement('span');
      s.className = reduced ? 'ex-w is-in' : 'ex-w';
      s.textContent = word;
      p.append(s);
      spans.push(s);
    }
    host.append(p);
  });

  let shown = reduced ? spans.length : 0;
  let timer = 0;
  let started = 0;
  const api = { done: false, skip, destroy };

  function finish() {
    if (api.done) return;
    api.done = true;
    clearTimeout(timer);
    try { onDone(); } catch { /* un oyente no rompe la lectura */ }
  }
  function show(upTo) {
    for (; shown < upTo && shown < spans.length; shown += 1) spans[shown].classList.add('is-in');
  }
  function tick() {
    timer = 0;
    const elapsed = performance.now() - started;
    show(visibleCount(plan, elapsed));
    if (shown >= spans.length) { finish(); return; }
    const next = plan.items[shown].at - elapsed;
    timer = setTimeout(tick, Math.max(40, next)); // un temporizador a la vez, sin agruparlo por palabra
  }
  function skip() {
    clearTimeout(timer); timer = 0;
    show(spans.length);
    finish();
  }
  function destroy() { clearTimeout(timer); timer = 0; api.done = true; }

  if (reduced || spans.length === 0) { finish(); return api; }
  started = performance.now();
  timer = setTimeout(tick, 320); // un instante para que el papel se asiente antes de empezar
  started += 320;
  return api;
}
