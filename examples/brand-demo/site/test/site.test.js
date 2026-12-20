'use strict';
// The test brand's site: pages in both languages, and the postback receiver's signature check.
process.env.POSTBACK_SECRET = 'whsec_test';
process.env.RESULTS_KEY = 'k1';
process.env.GAME_LINK = 'https://games.example/play/embed/?c=cc_abcdefghijkm';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { server, plays } = require('../server');

let base;
test.before(() => new Promise((r) => server.listen(0, '127.0.0.1', () => { base = 'http://127.0.0.1:' + server.address().port; r(); })));
test.after(() => server.close());

const sign = (body, secret = 'whsec_test', t = Math.floor(Date.now() / 1000)) => `t=${t},v1=` + crypto.createHmac('sha256', secret).update(t + '.' + body).digest('hex');
const post = (body, sig, id = 'pb_1') => fetch(base + '/promoable/postback', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Promoable-Signature': sig, 'Promoable-Delivery': id }, body });

test('pages: English and Arabic home with the embedded game, terms in both languages', async () => {
  const en = await (await fetch(base + '/')).text();
  assert.match(en, /<html lang="en" dir="ltr">/);
  assert.ok(en.includes('src="https://games.example/play/embed/?c=cc_abcdefghijkm"'));
  assert.ok(en.includes('e.origin!=="https://games.example"'), 'the height script only listens to the game');
  const ar = await (await fetch(base + '/ar')).text();
  assert.match(ar, /<html lang="ar" dir="rtl">/);
  assert.ok(ar.includes('?c=cc_abcdefghijkm&amp;locale=ar'));
  assert.ok(ar.includes('خربش البطاقة واكسب'));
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
