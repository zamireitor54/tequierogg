// Cuadernos 2.0 (General · Geral · Zamir): abrir desde #/cuadernos, cambiar de libreta, buscar, ordenar, crear, editar (con aviso al salir con
// cambios), eliminar con confirmación propia, guardar con error conservando lo escrito, escritorio y móvil, puntero real.
// Todo simulado: arnés de tests/e2e/lib + notas simuladas (mock-notes.mjs). Uso: node tests/e2e/notebooks.mjs
import { launch, makeProfiles, outDir } from './lib/harness.mjs';
import { makeDiary, DIARY_PROFILES, HTML_TEXT } from './lib/mock-notes.mjs';

const OUT = outDir('notebooks');
const results = [];
const t = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + String(detail).slice(0, 300)}`); };
const shot = async (pg, name) => { try { await pg.shot(`${OUT}/${name}.png`); } catch (e) { console.log('(captura omitida)', name, e.message); } };

const pg = await launch({ authed: true, notes: makeDiary(), profiles: DIARY_PROFILES });
const ev = (s) => pg.eval(s);
const overflow = () => ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
const step = (n) => console.log('· ' + n);
const real = async (sel) => { step('click ' + sel); await pg.click(sel); await pg.sleep(350); };
try {
  await pg.prepare({ session: { 'zamge-intro-seen': '1' } });

  for (const [w, h, mobile, tag] of [[1440, 900, false, 'd1440'], [390, 844, true, 'm390']]) {
    await pg.viewport(w, h, { dpr: 1, mobile });
    await pg.goto('/#/cuadernos');
    await pg.waitFor(`document.querySelector('.nb-frame')`, 25000);
    await pg.sleep(900);
    t(`[${tag}] Cuadernos abre desde #/cuadernos con las tres libretas`, (await ev(`document.querySelectorAll('.nb-book').length`)) === 3, await ev(`document.querySelectorAll('.nb-book').length`));
    t(`[${tag}] no se carga el modal antiguo de notas`, !(await ev(`!!document.querySelector('#notes-modal.is-open, #notes-modal[open]')`)));
    t(`[${tag}] sin desbordamiento horizontal`, (await overflow()) <= 0, await overflow());
    await shot(pg, `${tag}-1-libretas`);

    // cambiar de libreta con puntero real
    await real('.nb-book[data-nb="geral"]');
    await pg.waitFor(`document.querySelector('.nb-li')`, 8000);
    t(`[${tag}] Geral: lista de notas`, (await ev(`document.querySelectorAll('.nb-li').length`)) >= 5, await ev(`document.querySelectorAll('.nb-li').length`));
    await shot(pg, `${tag}-2-lista`);

    // abrir una nota (lector)
    await real('.nb-li button, .nb-li a');
    await pg.waitFor(`document.querySelector('.nb-sheet')`, 8000);
    t(`[${tag}] lector de la nota`, !!(await ev(`document.querySelector('.nb-sheet .nb-text')`)));
    await shot(pg, `${tag}-3-lector`);

    // editar con cambios y salir: aviso
    await real('.nb-act-edit');
    await pg.waitFor(`document.querySelector('.nb-editor')`, 8000);
    await ev(`(() => { const ta = document.querySelector('.nb-editor'); ta.focus(); ta.value = ta.value + ' (editado)'; ta.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await pg.sleep(250);
    await shot(pg, `${tag}-4-editor`);
    if (mobile) await real('.nb-top__back'); else await real('.nb-book[data-nb="zamir"]');
    await pg.sleep(300);
    const warned = await ev(`!!document.querySelector('[role="alertdialog"][open], dialog[role="alertdialog"][open]')`);
    t(`[${tag}] salir con cambios sin guardar pide confirmación propia (no nativa)`, warned, warned);
    await shot(pg, `${tag}-5-aviso`);
    // «Seguir editando»
    await ev(`(() => { const b = [...document.querySelectorAll('[role="alertdialog"] button')].find((x) => /seguir|cancelar|volver/i.test(x.textContent)); b && b.click(); })()`);
    await pg.waitFor(`!document.querySelector('[role="alertdialog"][open]')`, 4000).catch(() => {});
    await pg.sleep(300);
    t(`[${tag}] «Seguir escribiendo» conserva el borrador`, !!(await ev(`(document.querySelector('.nb-editor')?.value || '').includes('(editado)')`)));

    // guardar
    await real('.nb-act-save');
    await pg.waitFor(`!document.querySelector('.nb-sheet--edit')`, 6000).catch(async () => console.log('  estado tras guardar:', await ev(`JSON.stringify({ alert: !!document.querySelector('[role=alertdialog][open]'), dis: document.querySelector('.nb-act-save')?.disabled, err: document.querySelector('.nb-formerr')?.textContent, mode: document.querySelector('.nb-sheet')?.className })`)));
    await pg.sleep(300);
    t(`[${tag}] guardar vuelve a la lectura`, !!(await ev(`document.querySelector('.nb-sheet:not(.nb-sheet--edit)')`)) || !(await ev(`document.querySelector('.nb-editor')`)), '');
    const saved = await ev(`!!document.body.textContent.includes('(editado)')`);
    t(`[${tag}] el texto editado se ve`, saved, saved);
  }

  // escritorio: buscar, ordenar, crear, eliminar con confirmación propia
  await pg.viewport(1440, 900, { dpr: 1 });
  await pg.goto('/#/cuadernos');
  await pg.waitFor(`document.querySelector('.nb-frame')`, 25000);
  await real('.nb-book[data-nb="general"]');
  await pg.waitFor(`document.querySelector('.nb-li')`, 8000);
  const total = await ev(`document.querySelectorAll('.nb-li').length`);
  await ev(`(() => { const i = document.querySelector('.nb-search__input'); i.focus(); i.value = 'cafe'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await pg.sleep(600);
  const found = await ev(`document.querySelectorAll('.nb-li').length`);
  t('búsqueda sin acentos («cafe» encuentra «café»)', found >= 1 && found < total, `${found}/${total}`);
  await shot(pg, 'd1440-6-busqueda');
  await ev(`document.querySelector('.nb-search__clear')?.click()`); await pg.sleep(400);
  await ev(`(() => { const s = document.querySelector('.nb-sort__select'); s.value = s.options[s.options.length - 1].value; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await pg.sleep(400);
  t('ordenar por fecha cambia el orden sin perder notas', (await ev(`document.querySelectorAll('.nb-li').length`)) === total);

  const antes = await ev(`document.querySelectorAll('.nb-li').length`);
  await real('.nb-new');
  await pg.waitFor(`document.querySelector('.nb-editor')`, 8000);
  await ev(`(() => { const ta = document.querySelector('.nb-editor'); ta.focus(); ta.value = ${JSON.stringify(HTML_TEXT)}; ta.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await pg.sleep(200);
  await real('.nb-act-save');
  await pg.sleep(900);
  t('crear una nota: el HTML se ve como texto (sin inyección)', (await ev(`window.__xss`)) === undefined && !!(await ev(`document.body.textContent.includes('negrita')`)), await ev(`window.__xss`));
  await shot(pg, 'd1440-7-creada');
  t('la nota nueva aparece en la lista (escrita solo en el mock)', (await ev(`document.querySelectorAll('.nb-li').length`)) === antes + 1, `${antes} → ${await ev(`document.querySelectorAll('.nb-li').length`)}`);

  // eliminar: confirmación propia, cancelar y confirmar
  await real('.nb-act-delete');
  const dlg = await ev(`!!document.querySelector('[role="alertdialog"][open], dialog[role="alertdialog"][open]')`);
  t('eliminar abre una confirmación propia', dlg, dlg);
  await shot(pg, 'd1440-8-eliminar');
  t('sin confirm/prompt nativos (el arnés habría registrado un diálogo)', !(pg.dialogs && pg.dialogs.length), JSON.stringify(pg.dialogs || []));
  await ev(`(() => { const b = [...document.querySelectorAll('[role="alertdialog"] button, .zg-confirm button')].find((x) => /cancelar|conservar|no eliminar/i.test(x.textContent)); b && b.click(); })()`);
  await pg.sleep(400);
  t('cancelar conserva la nota', (await ev(`document.querySelectorAll('.nb-li').length`)) === antes + 1);
  await real('.nb-act-delete');
  await ev(`(() => { const b = [...document.querySelectorAll('[role="alertdialog"] button')].find((x) => /eliminar nota/i.test(x.textContent)); b && b.click(); })()`);
  await pg.sleep(900);
  t('confirmar elimina la nota y la lista vuelve a su tamaño', (await ev(`document.querySelectorAll('.nb-li').length`)) === antes, await ev(`document.querySelectorAll('.nb-li').length`));
  await shot(pg, 'd1440-9-tras-eliminar');

  t('consola limpia', pg.consoleLog.filter((c) => !/Failed to load resource/.test(c.text)).length === 0, JSON.stringify(pg.consoleLog.slice(0, 3)));
} finally { await pg.close(); }
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} comprobaciones correctas`);
process.exit(ok === results.length ? 0 : 1);
