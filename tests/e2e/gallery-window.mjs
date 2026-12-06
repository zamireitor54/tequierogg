// Ventana de montaje del mosaico (misión P01): con muchos recuerdos solo las tarjetas cercanas a la vista están en el DOM, sin romper foco,
// enlaces profundos ni la restauración del visor. Uso: node tests/e2e/gallery-window.mjs
// Todo simulado (arnés de tests/e2e/lib): ninguna petición real.
import { launch, makePhotos } from './lib/harness.mjs';

const results = [];
const t = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + String(detail).slice(0, 300)}`); };
const RATIOS = [1.5, 0.75, 1, 0.6667, 1.7778, 0.5625, 1.3333, 0.8];
const photos = makePhotos(1000, { ratios: RATIOS, ext: 'png', albums: 8 });
const pg = await launch({ photos });
const cards = () => pg.eval(`document.querySelectorAll('.gg-grid .gg-card').length`);
const docH = () => pg.eval(`document.documentElement.scrollHeight`);
const visibleCards = () => pg.eval(`[...document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)')].filter((c) => { const r = c.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; }).length`);
try {
  await pg.viewport(1440, 900, { dpr: 1 });
  await pg.prepare({ session: { 'zamge-intro-seen': '1' } });
  await pg.goto('/#/recuerdos');
  await pg.waitFor(`document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length >= 12`, 25000);
  await pg.sleep(1500);

  // Baja por tandas hasta que el mosaico mida mucho (render progresivo).
  let h = await docH();
  for (let i = 0; i < 40 && h < 24000; i += 1) { await pg.scrollTo(h); await pg.sleep(450); h = await docH(); }
  t(`el mosaico creció a ${h} px de alto con 1000 recuerdos`, h >= 24000, h);
  const total = await cards();
  t(`en el DOM solo hay una ventana de tarjetas (${total}), no cientos`, total > 8 && total < 260, total);

  // Salto a mitad de la lista: las tarjetas cercanas aparecen y las lejanas no están.
  await pg.scrollTo(Math.round(h * 0.45)); await pg.sleep(900);
  const near = await visibleCards();
  t(`tras saltar a mitad de lista hay tarjetas visibles montadas (${near})`, near >= 6, near);
  t('el DOM sigue acotado tras el salto', (await cards()) < 300, await cards());
  const order = await pg.eval(`(() => { const ys = [...document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)')].map((c) => c.getBoundingClientRect().top + scrollY); const ids = [...document.querySelectorAll('.gg-grid .gg-card')].map((c) => c.dataset.id); return { ids, unique: new Set(ids).size === ids.length }; })()`);
  t('sin tarjetas duplicadas en el DOM', order.unique);

  // Foco: la tarjeta enfocada no se retira aunque se aleje el scroll.
  const focusedId = await pg.eval(`(() => { const c = [...document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)')].find((x) => { const r = x.getBoundingClientRect(); return r.top > 100 && r.bottom < innerHeight - 50; }); c.focus({ preventScroll: true }); return c.dataset.id; })()`);
  await pg.scrollTo(0); await pg.sleep(1200);
  t('la tarjeta con foco sigue montada tras alejarse del scroll', await pg.eval(`document.activeElement && document.activeElement.dataset && document.activeElement.dataset.id === ${JSON.stringify(focusedId)} && document.contains(document.activeElement)`), focusedId);

  // Enlace profundo a un recuerdo lejano: el visor se abre exactamente en ese recuerdo (la tarjeta se monta aunque esté lejos).
  await pg.goto('/#/recuerdos?photo=700');
  await pg.waitFor(`import('/app/gallery/viewer.js').then((m) => m.isViewerOpen())`, 25000);
  t('#/recuerdos?photo=700 abre exactamente ese recuerdo', await pg.eval(`/photo=700$/.test(location.hash)`), await pg.eval('location.hash'));

  // Visor: abrir una tarjeta, avanzar 120 recuerdos con el teclado (el destino queda a miles de px) y cerrar → la tarjeta de DESTINO se
  // monta, recibe el foco y queda a la vista (restauración de posición con la ventana de montaje).
  await pg.goto('/#/recuerdos');
  await pg.waitFor(`document.querySelectorAll('.gg-grid .gg-card:not(.is-pending)').length >= 12`, 25000);
  await pg.sleep(1200);
  const openedId = await pg.eval(`document.querySelector('.gg-grid .gg-card:not(.is-pending)').dataset.id`);
  await pg.click('.gg-grid .gg-card:not(.is-pending)');
  await pg.waitFor(`import('/app/gallery/viewer.js').then((m) => m.isViewerOpen())`, 25000);
  for (let i = 0; i < 120; i += 1) { await pg.press('ArrowRight', { code: 'ArrowRight', vk: 39 }); await pg.sleep(25); }
  await pg.sleep(800);
  const targetId = await pg.eval(`new URLSearchParams(location.hash.split('?')[1] || '').get('photo')`);
  t(`el visor avanzó a otro recuerdo (${openedId} → ${targetId})`, !!targetId && targetId !== openedId, `${openedId} → ${targetId}`);
  await pg.press('Escape', { code: 'Escape', vk: 27 }); await pg.sleep(1800);
  const back = await pg.eval(`(() => { const a = document.activeElement; const c = document.querySelector('.gg-grid .gg-card[data-id="${targetId}"]'); if (!c) return { found: false, hash: location.hash }; const r = c.getBoundingClientRect(); return { found: true, focused: a === c, inView: r.bottom > 0 && r.top < innerHeight, hash: location.hash, cards: document.querySelectorAll('.gg-grid .gg-card').length }; })()`);
  t('al cerrar el visor la tarjeta de destino está montada', back.found, JSON.stringify(back));
  t('el foco vuelve a la tarjeta de destino', back.focused, JSON.stringify(back));
  t('la tarjeta de destino queda a la vista (posición restaurada)', back.inView, JSON.stringify(back));
  t('la ruta vuelve a #/recuerdos', back.hash === '#/recuerdos', back.hash);
  t('el DOM sigue acotado tras la restauración', back.cards < 300, back.cards);

  // Teclado: Tab avanza por tarjetas contiguas montadas.
  const cur = await pg.eval(`document.activeElement && document.activeElement.classList.contains('gg-card') ? document.activeElement.dataset.id : null`);
  await pg.press('Tab', { code: 'Tab', vk: 9 }); await pg.sleep(300);
  const next = await pg.eval(`document.activeElement && document.activeElement.classList.contains('gg-card') ? document.activeElement.dataset.id : null`);
  t(`Tab desde la tarjeta ${cur} llega a otra tarjeta del mosaico (${next})`, cur !== null && next !== null && next !== cur, `${cur} → ${next}`);
  t('consola limpia', pg.consoleLog.filter((c) => !/Failed to load resource/.test(c.text)).length === 0, JSON.stringify(pg.consoleLog.slice(0, 3)));
} finally { await pg.close(); }
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} comprobaciones correctas`);
process.exit(ok === results.length ? 0 : 1);
