// Beta polish in the four config v1 games:
// 1. The QA panel (event log and Reset demo) is hidden from players and shown with ?qa=1.
// 2. CONFIG.legal adds terms and privacy links under the consent boxes (https only, per locale).
// 3. The wheel's no-prize segment says "Better luck next time", not "Try again" (one spin only).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let pw = null;
try { pw = require('playwright'); } catch { pw = null; }
const skip = pw ? false : 'playwright is not installed (npm install --no-save playwright@1)';

const ROOT = path.resolve(__dirname, '../../../..');
const GAMES = ['spin-the-wheel', 'scratch-card', 'card-flip', 'pick-a-gift-box'];
const pageFile = (game) => path.join(ROOT, 'web/play', game, 'index.html');

// A copy of the page with CONFIG.legal set. The English privacy address is not https, so it
// must not become a link.
const LEGAL = '{termsUrl:{en:"https://example.com/terms",ar:"https://example.com/ar/terms"},privacyUrl:{en:"javascript:alert(1)",ar:"https://example.com/ar/privacy"}}';
function withLegal(game) {
  const html = fs.readFileSync(pageFile(game), 'utf8');
  assert.equal(html.split('\nconst CONFIG={').length, 2, 'one CONFIG line');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'promoable-legal-'));
  const file = path.join(dir, 'index.html');
  fs.writeFileSync(file, html.replace('\nconst CONFIG={', `\nconst CONFIG={legal:${LEGAL},`));
  return pathToFileURL(file).href;
}

let browser;
test.before(async () => { if (!skip) browser = await pw.chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); });

async function open(url) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url);
  return { ctx, page, errors };
}

for (const game of GAMES) {
  test(`${game}: the QA panel is hidden from players and shown with ?qa=1`, { skip }, async () => {
    const base = pathToFileURL(pageFile(game)).href;
    for (const [query, visible] of [['', false], ['?locale=ar', false], ['?qa=1', true], ['?locale=ar&qa=1', true]]) {
      const { ctx, page, errors } = await open(base + query);
      assert.equal(await page.locator('details.qa').isVisible(), visible, `QA panel with "${query}"`);
      if (visible) {
        await page.click('details.qa summary');
        assert.equal(await page.locator('#reset').isVisible(), true, 'Reset demo inside the QA panel');
      }
      // The log still records posts when hidden (the e2e scripts read it).
      await page.click('#go');
      await page.waitForSelector('form');
      assert.match(await page.locator('#log').textContent(), /\/events /);
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  });

  test(`${game}: terms and privacy links come from CONFIG.legal, https only, per locale`, { skip }, async () => {
    // Without CONFIG.legal (the pages in git today) there is no link and nothing changes.
    {
      const { ctx, page, errors } = await open(pathToFileURL(pageFile(game)).href);
      await page.click('#go');
      await page.waitForSelector('form');
      assert.equal(await page.locator('.legal').isVisible(), false);
      assert.equal(await page.locator('.legal a').count(), 0);
      assert.deepEqual(errors, []);
      await ctx.close();
    }
    const url = withLegal(game);
    const expect = {
      en: [['Terms', 'https://example.com/terms']],
      ar: [['الشروط', 'https://example.com/ar/terms'], ['سياسة الخصوصية', 'https://example.com/ar/privacy']],
    };
    for (const locale of ['en', 'ar']) {
      const { ctx, page, errors } = await open(url + (locale === 'ar' ? '?locale=ar' : ''));
      await page.click('#go');
      await page.waitForSelector('form');
      assert.equal(await page.locator('.legal').isVisible(), true);
      const links = await page.$$eval('.legal a', (as) => as.map((a) => [a.textContent, a.href, a.target, a.rel]));
      assert.deepEqual(links, expect[locale].map(([text, href]) => [text, href, '_blank', 'noopener']), `${locale} links`);
      // The links sit outside the consent label: opening one does not tick the box.
      assert.equal(await page.locator('label.chk .legal').count(), 0);
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  });
}

test('spin-the-wheel: the no-prize segment says "Better luck next time" in English and Arabic', { skip }, async () => {
  for (const [locale, words] of [['en', ['Better luck', 'next time']], ['ar', ['حظ أوفر', 'المرة القادمة']]]) {
    const { ctx, page, errors } = await open(pathToFileURL(pageFile('spin-the-wheel')).href + (locale === 'ar' ? '?locale=ar' : ''));
    await page.click('#go');
    await page.fill('#nm', locale === 'ar' ? 'هالة أحمد' : 'Hana Test');
    await page.fill('#ph', '01012345678');
    await page.check('#tc');
    await page.click('form button[type=submit]');
    await page.waitForSelector('#spin');
    const labels = await page.$$eval('svg tspan', (ts) => ts.map((t) => t.textContent));
    for (const w of words) assert.ok(labels.includes(w), `${locale}: "${w}" on the wheel (${labels.join(' | ')})`);
    assert.ok(!labels.some((l) => /Try again|حاول/.test(l)), 'no "Try again" on the wheel');
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

// 4. Players see the campaign's brand name in the header (the demo campaigns use "Promoable
//    Demo"), never the design style's name. 5. Both consent boxes are named by their text,
//    so screen readers read them out properly in English and Arabic.
for (const game of GAMES) {
  test(`${game}: header shows the demo brand, and the consent boxes are named by their text`, { skip }, async () => {
    const names = {
      en: ['I agree to the terms and the privacy policy.', /send me offers/i],
      ar: ['أوافق على الشروط وسياسة الخصوصية.', /العروض/],
    };
    for (const locale of ['en', 'ar']) {
      const { ctx, page, errors } = await open(pathToFileURL(pageFile(game)).href + (locale === 'ar' ? '?locale=ar' : ''));
      assert.equal((await page.locator('#brand').textContent()).trim(), 'Promoable Demo');
      assert.equal(await page.getByText('Soft Studio').count(), 0, 'the style name is not shown to players');
      await page.click('#go');
      await page.waitForSelector('form');
      assert.equal(await page.getByRole('checkbox', { name: names[locale][0], exact: true }).count(), 1, `${locale}: terms box named`);
      assert.equal(await page.getByRole('checkbox', { name: names[locale][1] }).count(), 1, `${locale}: offers box named`);
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  });
}
