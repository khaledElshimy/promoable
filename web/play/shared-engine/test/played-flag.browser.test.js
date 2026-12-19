// A failed request must never leave a player locked out without their prize.
// 1. Each config v1 game marks the device as played (localStorage "played:<campaignId>") only after
//    the server has answered the draw ("score"). A failed draw, then a reload, gives Start again.
// 2. A won draw is kept on the device ("result:<campaignId>"). If a later step fails (the "prize"
//    event) and the player reloads, the page shows the same prize and voucher code again.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let pw = null;
try { pw = require('playwright'); } catch { pw = null; }
const skip = pw ? false : 'playwright is not installed (npm install --no-save playwright@1)';

const ROOT = path.resolve(__dirname, '../../../..');
const pageUrl = (game) => pathToFileURL(path.join(ROOT, 'web/play', game, 'index.html')).href;

// How each game asks for its draw once the lead form is done.
// win: a Math.random value that makes the page's mock prize engine draw p1.
const GAMES = {
  'spin-the-wheel': { campaignId: 'demo-spin', win: 0.3, draw: async (p) => { await p.click('#spin'); } },
  'scratch-card': { campaignId: 'demo-scratch', win: 0.05, draw: async () => {} }, // draws when the card screen opens
  'pick-a-gift-box': { campaignId: 'demo-gift-box', win: 0.05, draw: async (p) => { await p.locator('.box').nth(1).click(); await p.click('#open'); } },
  'card-flip': { campaignId: 'demo-card-flip', win: 0.05, draw: async (p) => { await p.locator('.cd').nth(2).click(); await p.click('#see'); } },
};

// Wraps whatever fetch the page installs (its mock API) so the test can fail the next event of a
// given type (window.__fail = 'score' or 'prize'). Math.random can be fixed with window.__r.
const INIT = () => {
  window.__fail = null; window.__r = null;
  const realRandom = Math.random;
  Math.random = () => (window.__r == null ? realRandom() : window.__r);
  const orig = window.fetch;
  let current = orig;
  Object.defineProperty(window, 'fetch', {
    configurable: true,
    get() { return current; },
    set(inner) {
      current = async (url, opt) => {
        if (window.__fail && String(url).endsWith('/events') && opt && JSON.parse(opt.body).type === window.__fail) {
          window.__fail = null;
          return new Response('{"error":"unavailable"}', { status: 503, headers: { 'Content-Type': 'application/json' } });
        }
        return inner(url, opt);
      };
    },
  });
};

async function toDraw(page, game) {
  await page.click('#go');
  await page.fill('#nm', 'Test Player');
  await page.fill('#ph', '01012345678');
  await page.check('#tc');
  await page.click('form button[type=submit]');
  await page.waitForSelector('form', { state: 'detached' });
  await GAMES[game].draw(page);
}

const played = (page, id) => page.evaluate((k) => localStorage.getItem(k), 'played:' + id);

for (const game of Object.keys(GAMES)) {
  test(`${game}: a failed draw does not mark the device as played; a successful one does`, { skip }, async (t) => {
    const browser = await pw.chromium.launch();
    t.after(() => browser.close());
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    await ctx.addInitScript(INIT);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const id = GAMES[game].campaignId;

    // 1. The draw fails: an error shows and the device is not marked as played.
    await page.goto(pageUrl(game));
    await page.evaluate(() => { window.__fail = 'score'; });
    await toDraw(page, game);
    await page.waitForFunction(() => [...document.querySelectorAll('.err')].some((e) => e.textContent.trim() !== ''));
    assert.equal(await played(page, id), null, 'not marked as played after a failed draw');

    // 2. After a reload the player gets the Start button again, not "already played".
    await page.reload();
    await page.waitForSelector('#go');

    // 3. A draw that succeeds marks the device as played, and a reload then blocks a replay.
    await toDraw(page, game);
    await page.waitForFunction((k) => localStorage.getItem(k) === '1', 'played:' + id);
    await page.reload();
    await page.waitForSelector('#app .card');
    assert.equal(await page.locator('#go').count(), 0, 'no Start button after a real play');
    assert.deepEqual(errors, []);
  });
}

const PLAYED = {
  en: 'You have already played this campaign on this device.',
  ar: 'لقد لعبت هذه الحملة من قبل على هذا الجهاز.',
};
const SHOW = { en: 'Show my prize', ar: 'اعرض جائزتي' };

const AGAIN = {
  en: 'You have already played this campaign on this device. Here is your prize again.',
  ar: 'لقد لعبت هذه الحملة من قبل على هذا الجهاز. هذه جائزتك مرة أخرى.',
};

for (const game of Object.keys(GAMES)) {
  for (const locale of ['en', 'ar']) {
    test(`${game} (${locale}): a win whose prize event fails shows the same voucher code after a reload`, { skip }, async (t) => {
      const browser = await pw.chromium.launch();
      t.after(() => browser.close());
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
      await ctx.addInitScript(INIT);
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const id = GAMES[game].campaignId;

      await page.goto(pageUrl(game) + (locale === 'ar' ? '?locale=ar' : ''));
      await page.evaluate(({ r }) => { window.__r = r; window.__fail = 'prize'; }, { r: GAMES[game].win });
      await toDraw(page, game);
      if (game === 'scratch-card') { await page.waitForSelector('#all:not([disabled])'); await page.click('#all'); }
      await page.waitForFunction(() => [...document.querySelectorAll('.err')].some((e) => e.textContent.trim() !== ''));
      const saved = JSON.parse(await page.evaluate((k) => localStorage.getItem(k), 'result:' + id));
      assert.equal(saved.prizeId, 'p1', 'the won draw is kept on the device');
      assert.match(saved.voucherCode, /^[A-Z]{3}-[A-Z2-9]{8}$/);
      assert.equal(await played(page, id), '1');

      await page.reload();
      // The page opens on an "already played" screen, not on the prize.
      await page.waitForSelector('#showprize');
      assert.equal((await page.textContent('.card p')).trim(), PLAYED[locale]);
      assert.equal(await page.locator('.code').count(), 0, 'prize not shown before the button');
      assert.equal((await page.textContent('#showprize')).trim(), SHOW[locale]);
      await page.click('#showprize');
      await page.waitForSelector('#again');
      assert.equal(await page.evaluate(() => document.documentElement.dir), locale === 'ar' ? 'rtl' : 'ltr');
      assert.equal((await page.textContent('#again')).trim(), AGAIN[locale]);
      assert.equal((await page.textContent('.code')).trim(), saved.voucherCode, 'same voucher code as the draw');
      assert.equal(await page.locator('#go').count(), 0, 'no replay');
      assert.deepEqual(errors, []);
    });
  }
}
