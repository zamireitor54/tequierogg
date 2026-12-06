// Realces de color de la carta con voz. Todo lo de aquí es INVENTADO: las expresiones de la carta real viven en private/ y no entran en el código.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { HIGHLIGHT_STYLES, highlightClasses, validHighlights } from '../../app/experiences/highlights.js';
import { validateNarration } from '../../app/experiences/narration.js';
import { unitsOf } from '../../app/experiences/reveal.js';
import { DEFAULT_GROUPS, MAX_SHARE, cleanGroups, findPhrase, highlightStats, phraseAt, plainWord, proposeHighlights, resolveHighlights } from '../../tools/carta-editor/highlights.mjs';
import { applyCorrections, cleanCorrections, emptyCorrections } from '../../tools/carta-editor/apply.mjs';
import { currentManifest } from '../../tools/carta-editor/files.mjs';
import { fictitiousLetter, letterTree } from '../fixtures/carta-fixture.mjs';

const GROUPS = [
  { style: 'amor', list: ['adoro los faroles'], every: 1 },
  { style: 'idea', list: ['el puente verde'], every: 6 },
  { style: 'ternura', list: ['mi cometa'], every: 9 },
];
const FILL = 'El tren de juguete cruza la maqueta sin prisa y vuelve a su estación de cartón';
const build = (texts) => texts.map((text, i) => ({ id: `s${String(i + 1).padStart(3, '0')}`, startMs: i * 4000, endMs: i * 4000 + 3500, text }));
const segments = build(Array.from({ length: 60 }, (_, i) => {
  if (i % 10 === 2) return 'Desde ahí se ve el puente verde del dibujo';
  if (i % 10 === 6) return 'Ay, mi cometa';
  if (i % 10 === 8) return 'Y adoro los faroles de la plaza';
  if (i === 4) return 'Adoro los faroles, y la ventana pintada deja ver un patio de piedra bajo la lluvia lenta';
  return FILL;
}));
const words = (s) => unitsOf(s.text).map(plainWord);

test('las palabras se comparan sin acentos ni signos', () => {
  assert.equal(plainWord('¿Estación?'), 'estacion');
  assert.equal(findPhrase(['a', 'b', 'c'], ['b', 'c']), 1);
  assert.equal(findPhrase(['a'], ['a', 'b']), -1);
  assert.equal(phraseAt(segments[2], 4, 6), 'el puente verde');
});

test('la propuesta es repetible, no toca el texto, no solapa colores y no satura la carta', () => {
  const before = JSON.stringify(segments);
  const proposal = proposeHighlights(segments, { groups: GROUPS });
  assert.deepEqual(proposal, proposeHighlights(segments, { groups: GROUPS }));
  assert.equal(JSON.stringify(segments), before);
  for (const segment of segments) {
    const list = proposal[segment.id] || [];
    assert.ok(validHighlights(list, unitsOf(segment.text).length), segment.id);
    const colored = list.filter((h) => h.style !== 'fondo');
    colored.forEach((h, i) => { if (i) assert.ok(h.from > colored[i - 1].to, `solape en ${segment.id}`); });
  }
  const stats = highlightStats(segments, proposal);
  assert.ok(stats.share > 0 && stats.share <= MAX_SHARE * 100, String(stats.share));
  assert.ok(proposal.s003.some((h) => h.style === 'idea' && phraseAt(segments[2], h.from, h.to) === 'el puente verde'));
  assert.ok(proposal.s005.some((h) => phraseAt(segments[4], h.from, h.to) === 'adoro los faroles'));
  assert.ok((stats.byStyle.ternura || 0) >= 1);
  assert.ok((stats.byStyle.fondo || 0) >= 1 && stats.byStyle.fondo < stats.byStyle.amor);
});

test('tus realces mandan sobre la propuesta y se recolocan si la frase se movió', () => {
  const mine = { s003: [{ from: 0, to: 0, style: 'linea', phrase: 'desde' }], s005: [], s001: [{ from: 40, to: 41, style: 'idea', phrase: 'la maqueta' }], s002: [{ from: 0, to: 1, style: 'amor', phrase: 'no esta' }] };
  const { highlights, problems } = resolveHighlights(segments, { overrides: mine, groups: GROUPS });
  assert.deepEqual(highlights.s003, [{ from: 0, to: 0, style: 'linea' }]);
  assert.equal(highlights.s005, undefined);
  const at = words(segments[0]).indexOf('la');
  assert.deepEqual(highlights.s001, [{ from: at, to: at + 1, style: 'idea' }]);
  assert.equal(highlights.s002, undefined);
  assert.equal(problems.length, 1);
  assert.deepEqual(Object.keys(resolveHighlights(segments, { automatic: false }).highlights), []);
});

test('cada palabra recibe sus clases', () => {
  const segment = { text: 'uno dos tres cuatro', hl: [{ from: 0, to: 3, style: 'fondo' }, { from: 1, to: 2, style: 'amor' }] };
  assert.deepEqual(highlightClasses(segment, 4), ['nx-h-fondo', 'nx-h-fondo nx-h-amor', 'nx-h-fondo nx-h-amor', 'nx-h-fondo nx-h-end-fondo']);
  assert.deepEqual(highlightClasses({ text: 'uno dos' }, 2), ['', '']);
  assert.equal(Object.keys(HIGHLIGHT_STYLES).length, 5);
});

test('el guion no admite realces fuera del tramo ni de estilos inventados', () => {
  const narration = fictitiousLetter().narration;
  const check = (hl) => validateNarration({ ...narration, scenes: undefined, segments: narration.segments.map((s, i) => (i ? s : { ...s, hl })) }, { photoIds: [] }).ok;
  assert.equal(check([{ from: 0, to: 1, style: 'idea' }]), true);
  assert.equal(check([{ from: 0, to: 99, style: 'idea' }]), false);
  assert.equal(check([{ from: 0, to: 0, style: 'rojo' }]), false);
});

test('las correcciones llevan realces, fotos para variar y escenas fijas sin tocar el guion construido', () => {
  const base = fictitiousLetter();
  const s1 = base.narration.segments[0];
  const fix = {
    ...emptyCorrections(),
    segments: { s001: { base: s1.text, text: 'Esta carta de ejemplo dice: gracias por probar.' } },
    highlights: { s002: [{ from: 0, to: 1, style: 'idea', phrase: 'la escribio' }], s003: [{ from: 0, to: 0, style: 'rojo', phrase: 'aqui' }] },
    variety: { extra: ['F003', 'F003'] }, photos: { F003: { alt: 'Cuadro de ejemplo tres' } },
    scenes: [{ id: 'x1', startMs: 0, layout: 'una', photos: ['F001'], fija: true }],
  };
  const clean = cleanCorrections(fix);
  assert.deepEqual([clean.variety.extra, clean.scenes[0].fija, clean.highlights.s003, clean.autoHighlights], [['F003'], true, [], true]);
  const { manifest, problems } = applyCorrections(base, fix, { catalog: new Map([['F003', { width: 4, height: 3 }]]) });
  assert.deepEqual(problems, []);
  const [a, b] = manifest.narration.segments;
  assert.ok(a.hl.some((h) => h.style === 'idea' && phraseAt(a, h.from, h.to) === 'gracias por'));
  assert.deepEqual(b.hl, [{ from: 0, to: 1, style: 'idea' }]);
  assert.deepEqual(manifest.montage.pool, ['F003']);
  assert.ok(manifest.photos.some((p) => p.id === 'F003'));
  assert.equal(base.narration.segments[0].hl, undefined);
});

test('las expresiones propias de la carta se leen de su carpeta privada, no del código', () => {
  assert.deepEqual(
    cleanGroups({ version: 1, groups: [{ style: 'amor', list: ['a b', 3, '  '], every: 0 }, { style: 'rojo', list: ['x'] }, { style: 'idea', list: ['y'], every: 4, reach: 2 }] }),
    [{ style: 'amor', list: ['a b'], every: 1 }, { style: 'idea', list: ['y'], every: 4, reach: 2 }],
  );
  assert.throws(() => cleanGroups({ groups: [] }));
  assert.ok(DEFAULT_GROUPS.reduce((n, g) => n + g.list.length, 0) <= 6, 'en el código solo quedan unas pocas expresiones genéricas');
  const tree = letterTree();
  try {
    const marked = () => currentManifest(tree.dir).manifest.narration.segments[1].hl || [];
    assert.deepEqual(marked(), []);
    fs.writeFileSync(path.join(tree.root, 'realces-frases.json'), JSON.stringify({ version: 1, groups: [{ style: 'ternura', list: ['una persona'], every: 1 }] }));
    assert.ok(marked().some((h) => h.style === 'ternura'));
  } finally { tree.remove(); }
});
