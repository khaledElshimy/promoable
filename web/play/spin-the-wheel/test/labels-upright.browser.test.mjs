// Wheel labels read upright wherever their slice is: a label in the lower half turns half a turn about
// its own middle (unreadable upside down, above all in Arabic), and labels are set again for where the
// wheel stops, so the prize under the pointer reads upright.
import test from 'node:test';
import assert from 'node:assert/strict';
import { skip, openPage } from './helpers.mjs';

const look = (rotation) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'wheel'); document.body.append(svg);
  Wheel.render(svg, Wheel.visible(CONFIG.segments), I18N.locale);
  if (rotation != null) { svg.style.transform = `rotate(${rotation}deg)`; Wheel.orient(svg); }
  const out = [...svg.querySelectorAll('.wl')].map((g) => {
    const t = g.querySelector('text');
    return { a: +g.dataset.a, flipped: /^rotate\(180 /.test(t.getAttribute('transform') || ''), size: t.getAttribute('font-size'), lines: [...t.querySelectorAll('tspan')].map((s) => s.textContent) };
  });
  svg.remove();
  return out;
};
const upsideDown = (a) => { const e = ((a % 360) + 360) % 360; return e > 90.5 && e < 269.5; };

for (const locale of ['en', 'ar']) {
  test(`wheel page (${locale}): labels in the lower half are turned upright, and set again where the wheel stops`, { skip }, async (t) => {
    const { page, errors } = await openPage(t, { locale });
    const rest = await page.evaluate(look, null);
    assert.ok(rest.length >= 4);
    assert.ok(rest.some((l) => l.flipped) && rest.some((l) => !l.flipped), 'some upper, some lower labels');
    for (const l of rest) assert.equal(l.flipped, upsideDown(l.a), `label at ${l.a}°`);
    assert.equal(rest[0].size, locale === 'ar' ? '10' : '9', 'Arabic one size larger');

    const turned = await page.evaluate(look, 1800 + 180); // stopped half a turn round
    for (const l of turned) assert.equal(l.flipped, upsideDown(l.a + 180), `label at ${l.a}° after the spin`);
    // the slice under the pointer (0°) reads upright, whichever it is
    const top = await page.evaluate(look, 3600 - 108);
    assert.equal(top.find((l) => Math.abs(l.a - 108) < 0.01).flipped, false);

    const two = rest.find((l) => l.lines.length === 2);
    if (two) assert.deepEqual(two.lines, (await page.evaluate(look, 0)).find((l) => l.a === two.a).lines, 'lines keep their order');
    assert.deepEqual(errors, []);
  });
}
