// Navegación principal (dirección de Inicio, Cartas y navegación): exactamente cinco pestañas «Inicio | Recuerdos | Lugares | Cartas | Más»
// en escritorio y móvil; Universo está fuera de servicio: no hay enlaces a él y las URL antiguas (#/universo, #/universo?x=1) redirigen
// limpiamente a Inicio SIN pedir ni iniciar nada del universo archivado (archive/universo/); #/lugares marca su propia pestaña.
// Todo simulado con el arnés de tests/e2e/lib. Uso: node tests/e2e/navigation.mjs
import { launch, makePhotos, makeProfiles, outDir } from './lib/harness.mjs';

const OUT = outDir('navigation');
const results = [];
const t = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' → ' + String(detail).slice(0, 300)}`); };

const pg = await launch({ photos: makePhotos(12, {}), profiles: makeProfiles(), gzip: true });
const ev = (s) => pg.eval(s);
const labels = (sel) => ev(`[...document.querySelectorAll('${sel} .zg-nav-item')].map((a) => a.textContent.trim()).join('|')`);
const current = (sel) => ev(`[...document.querySelectorAll('${sel} [aria-current=page]')].map((a) => a.dataset.nav).join()`);
const asked = (re) => pg.network().list.filter((r) => re.test(r.url)).map((r) => r.url);

try {
  for (const [w, h, mobile, tag] of [[1440, 900, false, 'd'], [390, 844, true, 'm']]) {
    const bar = mobile ? '.zg-nav-bottom' : '.zg-nav-top';
    await pg.viewport(w, h, { dpr: 1, mobile });
    await pg.prepare({ session: { 'zamge-intro-seen': '1' } });

    // URL antigua de Universo → Inicio, sin motor antiguo
    for (const old of ['#/universo', '#/universo?estrella=3']) {
      await pg.goto(`/${old}`);
      await pg.waitFor(`document.querySelector('#view-home:not([hidden])')`, 20000);
      await pg.sleep(700);
      t(`[${tag}] ${old} redirige a #/`, (await ev('location.hash')) === '#/', await ev('location.hash'));
      t(`[${tag}] ${old}: se ve Inicio y ninguna otra vista`, (await ev(`[...document.querySelectorAll('.zg-view')].filter((v) => !v.hidden).map((v) => v.dataset.view).join()`)) === 'home');
      t(`[${tag}] ${old}: no se pidió nada del universo archivado`, asked(/nightsky|\/archive\//).length === 0, asked(/nightsky|\/archive\//).join(', '));
      t(`[${tag}] ${old}: no existe el motor antiguo en la página`, !(await ev(`!!(window.nightSky || window.nightskyModule || document.querySelector('.ns-root, #nightSky, .night-sky'))`)));
    }
    // El botón atrás no devuelve a la URL retirada
    await pg.goto('/'); await pg.sleep(500);
    await pg.click(`${bar} [data-nav=recuerdos]`); await pg.sleep(600);
    await pg.eval(`location.hash = '#/universo'`);
    await pg.waitFor(`location.hash === '#/' && document.querySelector('#view-home:not([hidden])')`, 20000);
    await pg.eval('history.back()'); await pg.sleep(700);
    t(`[${tag}] atrás desde la redirección vuelve a Recuerdos, no a #/universo`, (await ev('location.hash')) === '#/recuerdos', await ev('location.hash'));

    // Cinco pestañas exactas, sin Universo
    await pg.goto('/#/'); await pg.sleep(400);
    t(`[${tag}] navegación: Inicio | Recuerdos | Lugares | Cartas | Más`, (await labels(bar)) === 'Inicio|Recuerdos|Lugares|Cartas|Más', await labels(bar));
    t(`[${tag}] ambas barras tienen cinco pestañas`, (await ev(`document.querySelectorAll('.zg-nav-top .zg-nav-item').length`)) === 5 && (await ev(`document.querySelectorAll('.zg-nav-bottom .zg-nav-item').length`)) === 5);
    t(`[${tag}] ningún enlace ni pestaña apunta a Universo`, !(await ev(`!!document.querySelector('a[href*="universo"], [data-nav="universo"], [data-detail="universo"], [data-view="universo"]')`)));
    t(`[${tag}] la pestaña Lugares usa un icono lineal de ubicación`, (await ev(`document.querySelector('${bar} [data-nav=lugares] use')?.getAttribute('href')`)) === '#zg-i-mapPin', await ev(`document.querySelector('${bar} [data-nav=lugares] use')?.getAttribute('href')`));

    // Cada pestaña lleva a su ruta y se marca a sí misma (Lugares ya no cuelga de Más)
    for (const [nav, view, hash] of [['recuerdos', 'recuerdos', '#/recuerdos'], ['lugares', 'lugares', '#/lugares'], ['cartas', 'cartas', '#/cartas'], ['mas', 'mas', '#/mas'], ['home', 'home', '#/']]) {
      await pg.click(`${bar} [data-nav=${nav}]`);
      await pg.waitFor(`document.querySelector('[data-view=${view}]:not([hidden]) ') && !document.querySelector('[data-view=${view}] .zg-loading')`, 25000).catch(() => {});
      await pg.sleep(500);
      const hh = await ev('location.hash');
      t(`[${tag}] «${nav}» → ${hash}`, hh === hash || (hash === '#/' && hh === ''), hh);
      t(`[${tag}] «${nav}» queda marcada como única activa`, (await current(bar)) === nav, await current(bar));
    }
    await pg.goto('/#/lugares'); await pg.sleep(900);
    t(`[${tag}] cargar #/lugares directamente marca «lugares» (no «mas»)`, (await current(bar)) === 'lugares', await current(bar));
    await pg.goto('/#/mas'); await pg.sleep(700);
    t(`[${tag}] #/mas marca «mas»`, (await current(bar)) === 'mas', await current(bar));
    try { await pg.shot(`${OUT}/nav-${tag}.png`); } catch { /* captura opcional */ }
  }
} finally { await pg.close(); }

const fails = results.filter((r) => !r).length;
console.log(`\n${results.length - fails}/${results.length}`);
process.exit(fails ? 1 : 0);
