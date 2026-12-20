'use strict';
// The test brand's site: pages in both languages, and the postback receiver's signature check.
process.env.POSTBACK_SECRET = 'whsec_other, whsec_test'; // one secret per campaign
process.env.RESULTS_KEY = 'k1';
process.env.GAME_LINK = 'https://games.example/play/embed/?c=cc_abcdefghijkm'; // ignored: games.json has links
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { server, plays } = require('../server');

let base;
test.before(() => new Promise((r) => server.listen(0, '127.0.0.1', () => { base = 'http://127.0.0.1:' + server.address().port; r(); })));
test.after(() => server.close());

const sign = (body, secret = 'whsec_test', t = Math.floor(Date.now() / 1000)) => `t=${t},v1=` + crypto.createHmac('sha256', secret).update(t + '.' + body).digest('hex');
const post = (body, sig, id = 'pb_1') => fetch(base + '/promoable/postback', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Promoable-Signature': sig, 'Promoable-Delivery': id }, body });

const LINKS = require('../../brand/games.json').links;

test('pages: a button per game in English and Arabic, one pop-up, terms in both languages', async () => {
  const en = await (await fetch(base + '/')).text();
  assert.match(en, /<html lang="en" dir="ltr">/);
  for (const link of Object.values(LINKS)) assert.ok(en.includes(`data-src="${link.replace(/&/g, "&amp;")}"`), link);
  assert.equal((en.match(/<button type="button" data-game=/g) || []).length, 4);
  assert.ok(!en.includes('games.example'), 'games.json wins over GAME_LINK');
  assert.ok(en.includes('"https://khaledelshimy.github.io"'), 'messages are only taken from the games\' site');
  assert.equal((en.match(/<iframe/g) || []).length, 1, 'one iframe, reused for every game');
  const ar = await (await fetch(base + '/ar')).text();
  assert.match(ar, /<html lang="ar" dir="rtl">/);
  assert.ok(ar.includes(LINKS['spin-the-wheel'].replace(/&/g, '&amp;') + '&amp;locale=ar'));
  for (const label of ['خربش البطاقة', 'لِف العجلة', 'اقلب بطاقة', 'علبة الهدايا', 'العب واكسب مكافأة', 'إغلاق']) assert.ok(ar.includes(label), label);
  assert.ok((await (await fetch(base + '/ar/terms')).text()).includes('بطاقة خربشة واحدة لكل رقم هاتف'));
  assert.equal((await fetch(base + '/brand/logo.png')).headers.get('content-type'), 'image/png');
  assert.equal((await fetch(base + '/brand/../server.js')).status, 404);
});

test('postback: a signed play is kept once; a bad or old signature is refused', async () => {
  const body = JSON.stringify({ id: 'pb_1', type: 'play.completed', player: { name: 'اختبار', phone: '+201099991771' }, prize: { won: true, name: { en: 'Free pastry', ar: 'معجنات مجانية' } }, voucherCode: 'SABE-7KQ2M9XP', locale: 'ar' });
  const ok = await post(body, sign(body));
  assert.equal(ok.status, 200);
  assert.equal((await post(body, sign(body))).status, 200, 'a retry is accepted');
  assert.equal(plays.filter((p) => p.id === 'pb_1').length, 1, 'and kept once');
  assert.equal(plays[0].tries, 2);
  assert.equal(plays[0].signed, true);
  assert.equal((await post(body, sign(body, 'whsec_other'), 'pb_5')).status, 200, 'any of the campaigns\' secrets');
  assert.equal((await post(body, sign(body, 'wrong'), 'pb_2')).status, 401);
  assert.equal((await post(body, sign(body, 'whsec_test', Math.floor(Date.now() / 1000) - 600), 'pb_3')).status, 401, 'older than 5 minutes');
  assert.equal((await post(body + ' ', sign(body), 'pb_4')).status, 401, 'the body was changed');
});

test('results: only with the key; phones partly hidden', async () => {
  assert.equal((await fetch(base + '/results')).status, 401);
  const html = await (await fetch(base + '/results?key=k1')).text();
  assert.ok(html.includes('SABE-7KQ2M9XP'));
  assert.ok(html.includes('+20109•••771'));
  assert.ok(!html.includes('+201099991771'));
  assert.ok(html.includes('Signed OK'));
});

// The pop-up in a real browser, with a stand-in for the game that sends the messages a Promoable game sends.
let pw = null; try { pw = require('playwright'); } catch { /* skipped below */ }
test('pop-up: a button opens its game; it closes after the thank-you screen, not for a returning player', { skip: pw ? false : 'playwright is not installed' }, async () => {
  const browser = await pw.chromium.launch();
  try {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    await page.route('https://khaledelshimy.github.io/**', (r) => r.fulfill({ contentType: 'text/html', body: `<body><p id="u"></p><script>
      document.getElementById("u").textContent=location.search;
      const say=(step,done)=>parent.postMessage({type:"promoable:step",step,done},"*");
      window.go=(steps)=>steps.forEach(([s,d])=>say(s,d));parent.postMessage({type:"promoable:height",height:500},"*")</script></body>` }));
    await page.goto(base + '/ar');
    const frame = () => page.frames().find((f) => f.url().startsWith('https://khaledelshimy.github.io/'));
    await page.getByRole('button', { name: /لِف العجلة/ }).click();
    await page.waitForFunction(() => document.getElementById('pop').open);
    await page.waitForFunction(() => document.querySelector('#pop iframe').style.height === '500px');
    assert.equal(await page.textContent('#pop-t'), 'لِف العجلة');
    assert.match(await frame().textContent('#u'), /locale=ar/);
    await frame().evaluate(() => window.go([['intro', false], ['lead', false], ['play', false], ['reveal', false], ['thanks', true]]));
    await page.waitForFunction(() => !document.getElementById('pop').open, null, { timeout: 6000 });
    assert.equal(await page.locator('[data-game="spin-the-wheel"] .p').isVisible(), true, 'the button now says played');
    assert.equal(await page.getAttribute('#pop iframe', 'src'), 'about:blank', 'the game is unloaded');

    await page.getByRole('button', { name: /خربش البطاقة/ }).click();
    await page.waitForFunction(() => document.getElementById('pop').open);
    await page.waitForFunction(() => document.querySelector('#pop iframe').style.height === '500px');
    await frame().waitForFunction(() => window.go);
    await frame().evaluate(() => window.go([['played', true]]));
    await page.waitForTimeout(4500);
    assert.equal(await page.evaluate(() => document.getElementById('pop').open), true, 'a returning player can still look at their prize');
    await page.getByRole('button', { name: /إغلاق/ }).click();
    assert.equal(await page.evaluate(() => document.getElementById('pop').open), false);
    assert.equal(await page.evaluate(() => document.activeElement.dataset.game), 'scratch-card', 'focus goes back to the button');
  } finally {
    await browser.close();
  }
});
