// A live client campaign (?c=<campaign id>, and the embed link play/embed/?c=<campaign id>), in the
// four config v1 games. The page loads the campaign from the API (GET /campaign/:id), shows the
// client's brand, intro text, logo and prizes, and plays against the real API (no mock): the lead
// and events go to the API, which draws the prize and gives the code. Pages are served with an API
// address filled in, as the staging deploy does; the API is stubbed in the browser.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');

let pw = null;
try { pw = require('playwright'); } catch { pw = null; }
const skip = pw ? false : 'playwright is not installed (npm install --no-save playwright@1)';

const PLAY = path.resolve(__dirname, '../..');
const API = 'https://api.test';
const ID = 'cc_abcdefghijkm';
const CLIENT = 'cl_abcdefghjk'; // the client's game links: /embed/?client=CLIENT&game=<game id>
const CODE = 'CAFE-7KQ2M9XP';
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4f70000000049454e44ae426082', 'hex');

const GAMES = {
  'spin-the-wheel': { draw: async (p) => { await p.click('#spin'); } },
  'scratch-card': { draw: async (p) => { await p.waitForSelector('#all:not([disabled])'); await p.click('#all'); } },
  'pick-a-gift-box': { draw: async (p) => { await p.locator('.box').nth(1).click(); await p.click('#open'); } },
  'card-flip': { draw: async (p) => { await p.locator('.cd').nth(2).click(); await p.click('#see'); } },
};
const INTRO = { title: { en: 'Win with Café Nile', ar: 'اكسب مع كافيه النيل' }, text: { en: 'One try for a free drink.', ar: 'محاولة واحدة لمشروب مجاني.' } };
const campaign = (gameId, extra = {}) => Object.assign({
  id: ID, gameId, locales: ['en', 'ar'],
  brand: { name: 'Café Nile', color: '#0B5D63', accent: '#F5B841' },
  prizes: [{ id: 'p1', name: { en: 'Free karak', ar: 'كرك مجاني' } }, { id: 'p2', name: { en: '10% off', ar: 'خصم ١٠٪' } }],
  intro: INTRO, logo: `/logo/${ID}?v=1`, termsVersion: 'terms_2026_12', startDate: '2026-12-20', endDate: '2026-12-31', state: 'active',
}, extra);

let server, base, browser;
test.before(async () => {
  if (skip) return;
  server = http.createServer(async (req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p === '/host.html') { // a client's page with the embed code
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!DOCTYPE html><body style="margin:0"><iframe id="f" src="/embed/?c=${ID}&locale=ar" style="width:390px;height:300px;border:0"></iframe>
<script>window.heights=[];window.steps=[];addEventListener("message",e=>{if(e.data&&e.data.type==="promoable:step")steps.push(e.data);if(e.data&&e.data.type==="promoable:height"){heights.push(e.data);document.getElementById("f").style.height=e.data.height+"px"}})</script></body>`);
      return;
    }
    if (p.endsWith('/')) p += 'index.html';
    try {
      let body = await fs.readFile(path.join(PLAY, p));
      if (p.endsWith('.html')) body = body.toString('utf8').replace(/(\bapi|"api"):""/, `$1:"${API}"`);
      res.writeHead(200, { 'content-type': p.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/octet-stream' });
      res.end(body);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + server.address().port;
  browser = await pw.chromium.launch();
});
test.after(async () => { if (browser) await browser.close(); if (server) server.close(); });

// A browser whose API answers like the real one for a live campaign. `answer` is the
// GET /campaign/:id reply (an object, or a status number). Returns what the page sent.
async function context(answer, viewport = { width: 390, height: 844 }) {
  const ctx = await browser.newContext({ viewport, reducedMotion: 'reduce' });
  const sent = [], errors = [];
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await ctx.route(API + '/**', (route) => {
    const req = route.request(), u = new URL(req.url());
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Content-Type': 'application/json' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const body = req.postData() ? JSON.parse(req.postData()) : null;
    sent.push({ method: req.method(), path: u.pathname, body });
    if (u.pathname === `/logo/${ID}`) return route.fulfill({ status: 200, headers: { 'Content-Type': 'image/png' }, body: PNG });
    if (u.pathname.startsWith(`/image/${ID}/`)) return route.fulfill({ status: 200, headers: { 'Content-Type': 'image/png', 'Access-Control-Allow-Origin': '*' }, body: PNG });
    if (u.pathname.startsWith('/link/')) { // the client has launched a card flip only
      const ok = u.pathname === `/link/${CLIENT}/card-flip`;
      return route.fulfill({ status: ok ? 200 : 404, headers: cors, body: JSON.stringify(ok ? { campaignId: ID, gameId: 'card-flip' } : { error: 'game not found' }) });
    }
    if (u.pathname === `/campaign/${ID}`) {
      return typeof answer === 'number' ? route.fulfill({ status: answer, headers: cors, body: '{"error":"not live"}' }) : route.fulfill({ status: 200, headers: cors, body: JSON.stringify(answer) });
    }
    if (u.pathname === '/leads') return route.fulfill({ status: 200, headers: cors, body: '{"ok":true}' });
    if (u.pathname === '/events') {
      const reply = body.type === 'score' ? { ok: true, prizeId: 'p1', voucherCode: CODE, capped: false } : { ok: true };
      return route.fulfill({ status: 200, headers: cors, body: JSON.stringify(reply) });
    }
    return route.fulfill({ status: 404, headers: cors, body: '{"error":"not found"}' });
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  return { ctx, page, sent, errors };
}

async function play(page, game) {
  await page.click('#go');
  await page.fill('#nm', 'هناء تجربة');
  await page.fill('#ph', '01012345678');
  await page.check('#tc');
  await page.click('form button[type=submit]');
  await page.waitForSelector('form', { state: 'detached' });
  await GAMES[game].draw(page);
  await page.waitForSelector('.code', { timeout: 15000 });
}

// Each game's own look (setup.gameSettings) and a picture next to a prize's name.
const PIC = `/image/${ID}/prize-abc123?v=1`;
const LOOK = {
  'spin-the-wheel': { colors: ['#112233', '#445566'], spin: 'short', logoCenter: true, rim: '#AA0000' },
  'scratch-card': { cover: '#222222', coverText: { en: 'Scratch here', ar: 'خربش هنا' }, reveal: 35, coin: 'large', card: '#FFEEDD' },
  'card-flip': { cards: 9, back: '#123456', front: '#FEDCBA', speed: 'slow' },
  'pick-a-gift-box': { boxes: 5, colors: ['#AA0000', '#00AA00'], effect: 'pop', size: 'small' },
};
for (const game of Object.keys(GAMES)) {
  test(`${game}: the client's own settings for this game, and the prize picture on the result`, { skip }, async () => {
    const prizes = [{ id: 'p1', name: { en: 'Free karak', ar: 'كرك مجاني' }, image: PIC }, { id: 'p2', name: { en: '10% off', ar: 'خصم ١٠٪' }, image: '' }];
    const { ctx, page, errors } = await context(campaign(game, { prizes, settings: LOOK[game], noPrize: false }));
    try {
      await page.goto(`${base}/${game}/?c=${ID}`);
      await page.waitForSelector('#go');
      const rule = (expr) => page.evaluate(expr);
      if (game === 'scratch-card') {
        assert.deepEqual(await rule('[ScratchRules.showAt, ScratchRules.brush, ScratchSkin.cover, ScratchSkin.text.ar]'), [35, 32, '#222222', 'خربش هنا']);
        assert.equal(await rule('getComputedStyle(document.documentElement).getPropertyValue("--sc-bg").trim()'), '#FFEEDD');
      }
      if (game === 'card-flip') assert.deepEqual(await rule('[FlipRules.flipMs, getComputedStyle(document.documentElement).getPropertyValue("--card-back").trim()]'), [800, '#123456']);
      if (game === 'pick-a-gift-box') assert.deepEqual(await rule('[GiftRules.effect, GiftRules.size, GiftRules.own[1]]'), ['pop', 64, '#00AA00']);
      if (game === 'spin-the-wheel') assert.equal(await rule('WheelRules.spinMs'), 3000);

      await page.click('#go');
      await page.fill('#nm', 'Test');
      await page.fill('#ph', '01012345678');
      await page.check('#tc');
      await page.click('form button[type=submit]');
      await page.waitForSelector('form', { state: 'detached' });
      if (game === 'spin-the-wheel') {
        assert.equal(await page.locator('svg.wheel path').count(), 2, 'one slice per prize: all chances add up to 100%, so no "try again" slice');
        assert.deepEqual(await page.$$eval('svg.wheel path', (ps) => ps.map((x) => x.getAttribute('fill'))), ['#112233', '#445566']);
        assert.equal(await page.locator('svg.wheel image').count(), 1, 'the prize picture on its slice');
        assert.equal(await page.locator('.hub-logo').count(), 1, 'the logo in the middle');
      }
      if (game === 'card-flip') assert.equal(await page.locator('.cd').count(), 9);
      if (game === 'pick-a-gift-box') {
        assert.equal(await page.locator('.box').count(), 5);
        assert.equal(await page.locator('.boxes.fx-pop').count(), 1);
        assert.equal(await page.locator('.box').nth(1).evaluate((b) => getComputedStyle(b).backgroundColor), 'rgb(0, 170, 0)');
      }
      await GAMES[game].draw(page);
      await page.waitForSelector('.code', { timeout: 15000 });
      assert.equal(await page.locator('.prize-pic').getAttribute('src'), API + PIC, 'the won prize\'s picture next to its name');
      assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
  });
}

test('spin-the-wheel: a "try again" slice only when a play can end with no prize', { skip }, async () => {
  const { ctx, page } = await context(campaign('spin-the-wheel', { noPrize: true }));
  try {
    await page.goto(`${base}/spin-the-wheel/?c=${ID}`);
    await page.click('#go'); await page.fill('#nm', 'Test'); await page.fill('#ph', '01012345678'); await page.check('#tc');
    await page.click('form button[type=submit]');
    await page.waitForSelector('svg.wheel path');
    assert.equal(await page.locator('svg.wheel path').count(), 3);
  } finally { await ctx.close(); }
});

for (const game of Object.keys(GAMES)) {
  for (const locale of ['en', 'ar']) {
    test(`${game} (${locale}): a live campaign shows the client's brand, intro and logo and plays against the real API`, { skip }, async () => {
      const { ctx, page, sent, errors } = await context(campaign(game));
      try {
        await page.goto(`${base}/${game}/?c=${ID}${locale === 'ar' ? '&locale=ar' : ''}`);
        await page.waitForSelector('#go');
        assert.equal(await page.evaluate(() => document.documentElement.dir), locale === 'ar' ? 'rtl' : 'ltr');
        assert.equal((await page.textContent('#app h1')).trim(), INTRO.title[locale]);
        assert.ok((await page.textContent('#app')).includes(INTRO.text[locale]));
        assert.equal(await page.locator('#brand-logo').getAttribute('alt'), 'Café Nile');
        assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()), '#0B5D63');
        assert.equal(await page.locator('#preview-bar').count(), 0, 'no preview bar on a live game');

        await play(page, game);
        const reveal = await page.textContent('#app');
        assert.ok(reveal.includes(CODE), 'the code from the API is shown');
        assert.ok(reveal.includes(locale === 'ar' ? 'كرك مجاني' : 'Free karak'), 'with the client\'s prize name');

        const leads = sent.filter((x) => x.path === '/leads');
        assert.equal(leads.length, 1, 'the lead goes to the API, not a mock');
        assert.equal(leads[0].body.campaignId, ID);
        assert.equal(leads[0].body.gameId, game);
        assert.equal(leads[0].body.termsVersion, 'terms_2026_12');
        assert.equal(leads[0].body.name, 'هناء تجربة');
        const types = sent.filter((x) => x.path === '/events').map((x) => x.body.type);
        assert.ok(types.includes('start') && types.includes('score') && types.includes('prize'), types.join(','));
        assert.ok(sent.filter((x) => x.path === '/events').every((x) => x.body.campaignId === ID && x.body.schema_version === '1' && !('phone' in x.body)));

        const keys = await page.evaluate(() => Object.keys(localStorage));
        assert.ok(keys.includes('played:' + ID), 'one play per device, for this campaign');
        await page.reload();
        await page.waitForSelector('#showprize');
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    });
  }
}

test('a campaign that is not live, not started or ended says so in the player\'s language, and does not play', { skip }, async () => {
  const cases = [
    [409, '', 'This game is not available yet. Please check back soon.'],
    [409, '&locale=ar', 'هذه اللعبة غير متاحة بعد. يرجى العودة قريبًا.'],
    [campaign('scratch-card', { state: 'upcoming' }), '', 'This game starts on 20 December 2026. Please come back then.'],
    [campaign('scratch-card', { state: 'upcoming' }), '&locale=ar', 'تبدأ هذه اللعبة يوم ٢٠ ديسمبر ٢٠٢٦. يرجى العودة حينها.'],
    [campaign('scratch-card', { state: 'ended' }), '&locale=ar', 'انتهت هذه اللعبة. شكرًا لاهتمامك.'],
    [500, '', 'We could not load the game. Please check your connection and try again.'],
  ];
  for (const [answer, q, text] of cases) {
    const { ctx, page, sent, errors } = await context(answer);
    await page.goto(`${base}/scratch-card/?c=${ID}${q}`);
    await page.waitForFunction((t) => document.getElementById('app').textContent.includes(t), text);
    assert.equal(await page.locator('#go').count(), 0, 'no start button');
    assert.ok(await page.locator('#lang').isDisabled());
    assert.deepEqual(sent.filter((x) => x.method === 'POST'), [], 'nothing sent');
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test('the embed link opens the campaign\'s game, and a link to the wrong game moves to the right one', { skip }, async () => {
  for (const start of [`/embed/?c=${ID}&locale=ar`, `/spin-the-wheel/?c=${ID}&locale=ar`]) {
    const { ctx, page, errors } = await context(campaign('card-flip'));
    await page.goto(base + start);
    await page.waitForURL((u) => u.pathname === '/card-flip/' && u.search === `?c=${ID}&locale=ar`);
    await page.waitForSelector('#go');
    assert.equal((await page.textContent('#app h1')).trim(), INTRO.title.ar);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
  for (const [url, answer, text] of [
    ['/embed/?c=nope', campaign('card-flip'), 'This game link is not complete. Please check it and try again.'],
    [`/embed/?c=${ID}&locale=ar`, 409, 'هذه اللعبة غير متاحة بعد. يرجى العودة قريبًا.'],
  ]) {
    const { ctx, page } = await context(answer);
    await page.goto(base + url);
    await page.waitForFunction((t) => document.getElementById('msg').textContent === t, text);
    await ctx.close();
  }
});

test('a client\'s game link (?client=<client id>&game=<game id>) opens their campaign of that game', { skip }, async () => {
  const { ctx, page, errors, sent } = await context(campaign('card-flip'));
  await page.goto(`${base}/embed/?client=${CLIENT}&game=card-flip&locale=ar`);
  await page.waitForURL((u) => u.pathname === '/card-flip/' && u.search === `?locale=ar&c=${ID}`);
  await page.waitForSelector('#go');
  assert.equal((await page.textContent('#app h1')).trim(), INTRO.title.ar);
  assert.equal(sent[0].path, `/link/${CLIENT}/card-flip`);
  assert.deepEqual(errors, []);
  await ctx.close();
  for (const [url, text] of [
    [`/embed/?client=${CLIENT}&game=spin-the-wheel`, 'This game is not available yet. Please check back soon.'],
    [`/embed/?client=${CLIENT}&game=spin-the-wheel&locale=ar`, 'هذه اللعبة غير متاحة بعد. يرجى العودة قريبًا.'],
    [`/embed/?client=${CLIENT}`, 'This game link is not complete. Please check it and try again.'],
    ['/embed/?client=nope&game=card-flip', 'This game link is not complete. Please check it and try again.'],
  ]) {
    const c = await context(campaign('card-flip'));
    await c.page.goto(base + url);
    await c.page.waitForFunction((t) => document.getElementById('msg').textContent === t, text);
    await c.ctx.close();
  }
});

test('in an iframe, the game tells the host page its height, which settles instead of growing', { skip }, async () => {
  const { ctx, page, errors } = await context(campaign('scratch-card'), { width: 600, height: 900 });
  await page.goto(base + '/host.html');
  const frame = () => page.frames().find((f) => f.url().includes('/scratch-card/'));
  await page.waitForFunction(() => window.heights.length > 0);
  await page.waitForTimeout(800);
  const first = await page.evaluate(() => window.heights.map((h) => h.height));
  // First the short loading card, then the game.
  assert.ok(first.every((h) => h > 100 && h < 1400) && first[first.length - 1] > 300, `sensible heights: ${first}`);
  assert.equal((await page.evaluate(() => window.heights[0].campaignId)), ID);
  await page.waitForTimeout(800);
  const later = await page.evaluate(() => window.heights.length);
  assert.ok(later <= first.length + 1, 'no endless resizing');
  const f = frame();
  assert.ok(f, 'the embed link opened the game inside the frame');
  const box = await page.locator('#f').boundingBox();
  const inner = await f.evaluate(() => document.getElementById('app').getBoundingClientRect().bottom);
  assert.ok(box.height >= inner, 'the frame shows the whole game');
  assert.deepEqual(errors, []);
  await ctx.close();
});

for (const game of Object.keys(GAMES)) {
  test(`${game}: in an iframe, the game tells the host page each step and when it is done, without personal data`, { skip }, async () => {
    const { ctx, page, errors } = await context(campaign(game), { width: 600, height: 900 });
    try {
      await page.goto(base + '/host.html');
      let f;
      await page.waitForFunction(() => window.steps.length > 0);
      f = page.frames().find((x) => x.url().includes('/' + game + '/'));
      await play(f, game);
      await f.click('#ct');
      await f.waitForSelector('.badge');
      await page.waitForFunction(() => window.steps.some((x) => x.step === 'thanks'));
      const steps = await page.evaluate(() => window.steps);
      assert.deepEqual(steps.map((x) => x.step), ['intro', 'lead', 'play', 'reveal', 'thanks']);
      assert.ok(steps.every((x) => x.campaignId === ID && x.gameId === game));
      assert.deepEqual(steps.map((x) => x.done), [false, false, false, false, true], 'done only on the thank-you screen');
      assert.equal(steps.find((x) => x.step === 'reveal').won, true);
      const text = JSON.stringify(steps);
      assert.ok(!text.includes(CODE) && !text.includes('01012345678') && !text.includes('هناء'), 'no code, phone or name');

      await page.evaluate(() => { window.steps = []; });
      await f.evaluate(() => location.reload());
      await page.waitForFunction(() => window.steps.length > 0);
      const again = await page.evaluate(() => window.steps[0]);
      assert.equal(again.step, 'played', 'a returning player is done straight away');
      assert.equal(again.done, true);
      assert.deepEqual(errors, []);
    } finally {
      await ctx.close();
    }
  });
}

for (const game of Object.keys(GAMES)) {
  test(`${game}: the voucher code stays on one line in a narrow frame`, { skip }, async () => {
    const { ctx, page, errors } = await context(campaign(game), { width: 300, height: 700 });
    try {
      await page.goto(`${base}/${game}/?c=${ID}`);
      await page.waitForSelector('#go');
      await play(page, game);
      const m = await page.evaluate(() => { const el = document.querySelector('.code'); const r = document.createRange(); r.selectNodeContents(el);
        return { lines: r.getClientRects().length, fits: el.scrollWidth <= el.clientWidth, size: parseFloat(getComputedStyle(el).fontSize), text: el.textContent }; });
      assert.equal(m.text, CODE);
      assert.equal(m.lines, 1, 'one line');
      assert.ok(m.fits, 'nothing cut off');
      assert.ok(m.size >= 12, `still readable: ${m.size}px`);
      await page.setViewportSize({ width: 480, height: 700 });
      await page.waitForFunction(() => parseFloat(getComputedStyle(document.querySelector('.code')).fontSize) === 24);
      assert.deepEqual(errors, []);
    } finally {
      await ctx.close();
    }
  });
}
