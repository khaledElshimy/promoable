// Preview of a client's campaign setup (?preview=<campaign id>), in the four config v1 games.
// The page loads the setup from the API (GET /preview/:id), shows the client's brand, colour and
// prizes, plays with its built-in mock and sends nothing else to the API. Pages are served with an
// API address filled in (as the staging deploy does); the API is stubbed in the browser.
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

// How each game gets to its draw once the lead form is done.
const GAMES = {
  'spin-the-wheel': { demo: 'demo-spin', draw: async (p) => { await p.click('#spin'); } },
  'scratch-card': { demo: 'demo-scratch', draw: async (p) => { await p.waitForSelector('#all:not([disabled])'); await p.click('#all'); } },
  'pick-a-gift-box': { demo: 'demo-gift-box', draw: async (p) => { await p.locator('.box').nth(1).click(); await p.click('#open'); } },
  'card-flip': { demo: 'demo-card-flip', draw: async (p) => { await p.locator('.cd').nth(2).click(); await p.click('#see'); } },
};
const BAR = {
  en: 'Preview of your campaign. Prizes and codes are samples, and nothing is saved.',
  ar: 'معاينة لحملتك. الجوائز والرموز للتجربة فقط، ولا يتم حفظ أي شيء.',
};
const setup = (gameId, extra = {}) => Object.assign({
  id: ID, gameId, locales: ['en', 'ar'],
  brand: { name: 'Café Nile', color: '#0B5D63', accent: '#F5B841' },
  // 100% chance: every play wins it, so the reveal is known.
  prizes: [{ id: 'p1', name: { en: 'Free karak', ar: 'كرك مجاني' }, chance: 100, dailyCap: 5 }],
}, extra);

// A 1x1 PNG, as GET /logo/:id serves it.
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4f70000000049454e44ae426082', 'hex');
// An 8x8 red PNG, as GET /image/:id/:kind serves a campaign image.
const RED = Buffer.from('89504e470d0a1a0a0000000d49484452000000080000000808020000004b6d29dc0000001149444154789c633821a78115310c2d0900884e4381c4c81cb40000000049454e44ae426082', 'hex');
const INTRO = {
  title: { en: 'Win with Café Nile', ar: 'اكسب مع كافيه النيل' },
  text: { en: 'One try for a free drink.', ar: 'محاولة واحدة لمشروب مجاني.' },
};

let server, base, browser;
test.before(async () => {
  if (skip) return;
  // Serves web/play with the API address filled in, like scripts/set-api-url.mjs on staging.
  server = http.createServer(async (req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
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

// A page whose API answers GET /preview/:id with `answer` (an object, or a status number).
async function open(game, query, answer, width = 390, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const errors = [], calls = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.route(API + '/**', (route) => {
    const u = new URL(route.request().url());
    calls.push(route.request().method() + ' ' + u.pathname);
    const cors = { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' };
    const im = u.pathname.match(new RegExp('^/image/' + ID + '/(background|cover|gift)$'));
    if (im) return opts.missing ? route.fulfill({ status: 404, headers: cors, body: '{"error":"no image"}' }) : route.fulfill({ status: 200, headers: { 'Content-Type': 'image/png', 'Access-Control-Allow-Origin': '*' }, body: RED });
    if (u.pathname === '/logo/' + ID) return route.fulfill({ status: 200, headers: { 'Content-Type': 'image/png' }, body: PNG });
    if (u.pathname === '/preview/' + ID) {
      const a = typeof answer === 'function' ? answer() : answer;
      return typeof a === 'number' ? route.fulfill({ status: a, headers: cors, body: '{"error":"x"}' }) : route.fulfill({ status: 200, headers: cors, body: JSON.stringify(a) });
    }
    return route.fulfill({ status: 500, headers: cors, body: '{"error":"the preview must not call the API"}' });
  });
  await page.goto(`${base}/${game}/?preview=${ID}${query || ''}`);
  return { ctx, page, errors, calls };
}

async function toDraw(page, game) {
  await page.click('#go');
  await page.fill('#nm', 'Test Player');
  await page.fill('#ph', '01012345678');
  await page.check('#tc');
  await page.click('form button[type=submit]');
  await page.waitForSelector('form', { state: 'detached' });
  await GAMES[game].draw(page);
}

for (const game of Object.keys(GAMES)) {
  for (const locale of ['en', 'ar']) {
    test(`${game} (${locale}): the preview shows the client's brand and prizes, plays with the mock and saves nothing`, { skip }, async () => {
      const { ctx, page, errors, calls } = await open(game, locale === 'ar' ? '&locale=ar' : '', setup(game));
      try {
        await page.waitForSelector('#go');
        assert.equal((await page.textContent('#preview-bar span')).trim(), BAR[locale]);
        assert.equal(await page.evaluate(() => document.documentElement.dir), locale === 'ar' ? 'rtl' : 'ltr');
        assert.equal((await page.textContent('#brand')).trim(), 'Café Nile');
        assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()), '#0B5D63');
        await toDraw(page, game);
        await page.waitForSelector('.code', { timeout: 15000 });
        const reveal = await page.textContent('#app');
        assert.ok(reveal.includes(locale === 'ar' ? 'كرك مجاني' : 'Free karak'), `the client's prize is revealed: ${reveal.slice(0, 200)}`);
        assert.deepEqual(calls, [`GET /preview/${ID}`], 'only the preview is read from the API: no lead, no event');
        const keys = await page.evaluate(() => Object.keys(localStorage));
        assert.ok(!keys.some((k) => k.endsWith(GAMES[game].demo)), 'the real demo campaign is not marked as played');

        // Play again starts over: no "already played" screen.
        await page.click('#preview-bar button');
        await page.waitForSelector('#go');
        assert.equal(await page.locator('#showprize').count(), 0);
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    });
  }
}

// The pages show names as text (the wheel escapes them; the other games use textContent), and the
// preview also strips < > & " from the client's names. Either one keeps this test green.
test('spin-the-wheel: the wheel shows the client\'s prizes; markup in a name is shown as text, never run', { skip }, async () => {
  const s = setup('spin-the-wheel', {
    prizes: [
      { id: 'p1', name: { en: 'Free karak', ar: 'كرك مجاني' }, chance: 10, dailyCap: 5 },
      { id: 'p2', name: { en: '<img/src=x/onerror=window.__x=1>Mug', ar: '' }, chance: 5, dailyCap: 5 },
    ],
  });
  const { ctx, page, errors } = await open('spin-the-wheel', '', s);
  try {
    await page.click('#go');
    await page.fill('#nm', 'Test Player');
    await page.fill('#ph', '01012345678');
    await page.check('#tc');
    await page.click('form button[type=submit]');
    await page.waitForSelector('#spin');
    const labels = await page.locator('#app svg text').allTextContents();
    const all = labels.join(' ');
    assert.ok(all.includes('Free') && all.includes('karak'), all);
    assert.ok(!all.includes('Free coffee'), 'no demo prize on the wheel');
    assert.equal(await page.locator('svg image, svg img, #app img').count(), 0, 'no element made from the name');
    assert.equal(await page.evaluate(() => window.__x), undefined);
    assert.deepEqual(errors, []);
  } finally {
    await ctx.close();
  }
});

test('an Arabic-only campaign opens in Arabic without the language button', { skip }, async () => {
  const { ctx, page, errors } = await open('scratch-card', '', setup('scratch-card', { locales: ['ar'] }));
  try {
    await page.waitForSelector('#go');
    assert.equal(await page.evaluate(() => document.documentElement.dir), 'rtl');
    assert.equal(await page.isVisible('#lang'), false);
    assert.equal((await page.textContent('#preview-bar span')).trim(), BAR.ar);
    assert.deepEqual(errors, []);
  } finally {
    await ctx.close();
  }
});

test('a link to another game opens the client\'s game; an unfinished setup says what is missing', { skip }, async () => {
  const a = await open('scratch-card', '&locale=ar', setup('card-flip'));
  try {
    await a.page.waitForURL(new RegExp(`/card-flip/\\?preview=${ID}&locale=ar$`));
    await a.page.waitForSelector('#go');
    assert.equal((await a.page.textContent('#brand')).trim(), 'Café Nile');
  } finally {
    await a.ctx.close();
  }
  const b = await open('pick-a-gift-box', '', 409);
  try {
    await b.page.waitForSelector('.err');
    assert.match(await b.page.textContent('.err'), /Choose a game and add a prize with a name and a chance/);
    assert.equal(await b.page.locator('#go').count(), 0);
    assert.deepEqual(b.errors, []);
  } finally {
    await b.ctx.close();
  }
});

for (const game of Object.keys(GAMES)) {
  test(`${game}: the campaign's intro text and logo show in English and Arabic`, { skip }, async () => {
    for (const locale of ['en', 'ar']) {
      const { ctx, page, errors, calls } = await open(game, locale === 'ar' ? '&locale=ar' : '', setup(game, { intro: INTRO, logo: `/logo/${ID}?v=1766140000000` }));
      await page.waitForSelector('#go');
      assert.equal((await page.textContent('#app h1')).trim(), INTRO.title[locale]);
      assert.ok((await page.textContent('#app')).includes(INTRO.text[locale]), 'the line under the title');
      const logo = page.locator('#brand #brand-logo');
      await logo.waitFor();
      assert.equal(await logo.getAttribute('src'), `${API}/logo/${ID}?v=1766140000000`);
      assert.ok(await logo.evaluate((i) => i.complete && i.naturalWidth > 0), 'the logo loaded');
      assert.equal(await logo.getAttribute('alt'), 'Café Nile', 'the logo stands for the brand name');
      assert.equal((await page.textContent('#brand')).trim(), '', 'the logo shows in place of the name');
      assert.ok(calls.includes(`GET /logo/${ID}`));
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  });
}

test('without intro text or logo the game keeps its own title and shows no logo', { skip }, async () => {
  const { ctx, page, errors } = await open('scratch-card', '', setup('scratch-card', { intro: { title: { en: '', ar: '' }, text: { en: '', ar: '' } }, logo: null }));
  await page.waitForSelector('#go');
  assert.equal((await page.textContent('#app h1')).trim(), 'Scratch Card');
  assert.equal(await page.locator('#brand-logo').count(), 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});

// The longest brand name allowed (60 characters), with and without a logo, on small phones:
// the top bar stays one line. With a logo the logo stands in for the name; without one the
// name is cut short with "…" at its own end, in either page language.
const LONG = 'Nile Valley Coffee Roasters and Bakery Company of Heliopolis';
for (const game of Object.keys(GAMES)) {
  test(`${game}: a long brand name keeps the top bar on one line, with and without a logo, at 320 and 390 px, in English and Arabic`, { skip }, async () => {
    assert.equal(LONG.length, 60);
    for (const withLogo of [true, false]) {
      for (const width of [320, 390]) {
        for (const locale of ['en', 'ar']) {
          const s = setup(game, { logo: withLogo ? `/logo/${ID}?v=1` : null, brand: { name: LONG, color: '#0B5D63', accent: '#F5B841' } });
          const { ctx, page, errors } = await open(game, locale === 'ar' ? '&locale=ar' : '', s, width);
          await page.waitForSelector('#go');
          if (withLogo) await page.waitForFunction(() => { const i = document.getElementById('brand-logo'); return i && i.complete; });
          const m = await page.evaluate(() => {
            const r = (el) => el && el.getBoundingClientRect();
            const h = document.querySelector('header'), b = document.getElementById('brand'), l = document.getElementById('lang'), p = document.getElementById('pill');
            const i = document.getElementById('brand-logo');
            return {
              headerH: r(h).height, cut: b.scrollWidth > b.clientWidth, text: b.textContent, alt: i && i.alt,
              logoFits: !i || (r(i).width > 0 && r(i).right <= r(b).right + 1 && r(i).left >= r(b).left - 1),
              langFits: l.scrollWidth <= l.clientWidth + 1 && r(l).height < 44,
              pillFits: !p || !p.textContent || (p.scrollWidth <= p.clientWidth + 1 && r(p).height < 30),
              inside: [b, l, p].filter(Boolean).every((e) => r(e).left >= r(h).left - 1 && r(e).right <= r(h).right + 1),
              sideways: document.documentElement.scrollWidth > innerWidth,
              start: (() => { const rg = document.createRange(); rg.setStart(b.firstChild || b, 0); rg.setEnd(b.firstChild || b, b.firstChild && b.firstChild.nodeType === 3 ? 1 : 0); const x = rg.getBoundingClientRect(); return x.width ? x.left - r(b).left : 0; })(),
            };
          });
          const at = `${width}px ${locale} ${withLogo ? 'logo' : 'no logo'}`;
          assert.ok(m.headerH <= 72, `${at}: top bar on one line (${m.headerH}px tall)`);
          if (withLogo) {
            assert.equal(m.alt, LONG, `${at}: the logo's alt text is the brand name`);
            assert.equal(m.text, '', `${at}: the logo is shown in place of the name`);
            assert.ok(m.logoFits, `${at}: the logo fits`);
          } else {
            assert.ok(m.cut, `${at}: the long name is cut short`);
            assert.equal(m.text, LONG, `${at}: the full name is still there for screen readers`);
            assert.ok(m.start < 2, `${at}: the name shows from its first letter (${m.start}px in)`);
          }
          assert.ok(m.langFits, `${at}: language button not squeezed`);
          assert.ok(m.pillFits, `${at}: tag not squeezed`);
          assert.ok(m.inside, `${at}: everything inside the top bar`);
          assert.equal(m.sideways, false, `${at}: no sideways scrolling`);
          assert.deepEqual(errors, []);
          await ctx.close();
        }
      }
    }
  });
}

test('if the logo cannot load, the brand name shows instead', { skip }, async () => {
  const { ctx, page, errors } = await open('spin-the-wheel', '', setup('spin-the-wheel', { logo: '/logo/cc_zzzzzzzzzzzz?v=1' }));
  await page.waitForSelector('#go');
  await page.waitForFunction(() => !document.getElementById('brand-logo'));
  assert.equal((await page.textContent('#brand')).trim(), 'Café Nile');
  assert.deepEqual(errors, []);
  await ctx.close();
});

// The client's own texts, terms link and colours (20 Dec 2026). A light main colour (#F5B841) gets
// dark button text; a dark one keeps white. Each game's pieces use the brand colours.
const TEXTS = {
  en: { start: 'Play now', formTitle: 'Tell us who you are', won: 'Mabrouk!', thanks: 'Shukran!', thanksWon: 'Show this code at any Café Nile branch.' },
  ar: { start: 'العب الآن', formTitle: 'عرّفنا بنفسك', won: 'مبروك!', thanks: 'شكرًا جزيلًا!', thanksWon: 'اعرض هذا الرمز في أي فرع لكافيه النيل.' },
};
const SKIN = {
  'spin-the-wheel': () => [...document.querySelectorAll('#wheel path, svg path')].map((x) => x.getAttribute('fill').toUpperCase()),
  'pick-a-gift-box': () => [...document.querySelectorAll('.box')].map((x) => getComputedStyle(x).backgroundColor),
  'scratch-card': () => [ScratchSkin.cover, ScratchSkin.stripe], // eslint-disable-line no-undef
  'card-flip': () => [getComputedStyle(document.querySelector('.cd .back, .cd') || document.body).backgroundColor],
};
for (const game of Object.keys(GAMES)) {
  test(`${game}: the client's texts, terms link and colours show in English and Arabic`, { skip }, async () => {
    for (const locale of ['en', 'ar']) {
      const s = setup(game, {
        brand: { name: 'Café Nile', color: '#F5B841', accent: '#0B5D63', background: '#FFF3E0' },
        texts: TEXTS, termsUrl: { en: 'https://brand.example/terms', ar: 'https://brand.example/ar/terms' },
      });
      const { ctx, page, errors } = await open(game, locale === 'ar' ? '&locale=ar' : '', s);
      try {
        await page.waitForSelector('#go');
        const css = (v) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), v);
        assert.equal(await css('--bg'), '#FFF3E0');
        assert.equal(await css('--on-primary'), '#2D2A32', 'dark text on a light main colour');
        assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('go')).color), 'rgb(45, 42, 50)');
        const brandInk = await page.evaluate(() => getComputedStyle(document.getElementById('brand')).color);
        assert.notEqual(brandInk, 'rgb(245, 184, 65)', 'the light main colour is darkened for the brand name: ' + brandInk);
        assert.equal((await page.textContent('#go')).trim(), TEXTS[locale].start);
        await page.click('#go');
        await page.waitForSelector('form');
        assert.equal((await page.textContent('#app h1')).trim(), TEXTS[locale].formTitle);
        const link = page.locator('.legal a');
        assert.equal(await link.getAttribute('href'), locale === 'ar' ? 'https://brand.example/ar/terms' : 'https://brand.example/terms');
        await page.fill('#nm', 'Test Player');
        await page.fill('#ph', '01012345678');
        await page.check('#tc');
        await page.click('form button[type=submit]');
        await page.waitForSelector('form', { state: 'detached' });
        const skin = await page.evaluate(SKIN[game]);
        if (game === 'spin-the-wheel') assert.ok(skin.includes('#F5B841') && skin.includes('#0B5D63'), 'wheel slices in the brand colours: ' + skin);
        if (game === 'pick-a-gift-box') assert.deepEqual(skin, ['rgb(11, 93, 99)', 'rgb(245, 184, 65)', 'rgb(128, 139, 82)']);
        if (game === 'scratch-card') assert.deepEqual(skin, ['#FDEFD5', '#FBE4B7'], 'a light tint of the main colour');
        await GAMES[game].draw(page);
        await page.waitForSelector('.code', { timeout: 15000 });
        assert.equal((await page.textContent('h1.won')).trim(), TEXTS[locale].won);
        await page.locator('#app .btn').last().click();
        await page.waitForFunction((t) => document.querySelector('#app h1') && document.querySelector('#app h1').textContent.trim() === t, TEXTS[locale].thanks);
        assert.ok((await page.textContent('#app')).includes(TEXTS[locale].thanksWon));
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    }
  });
}

test('a dark main colour keeps white button text; a dark background is ignored', { skip }, async () => {
  const { ctx, page } = await open('scratch-card', '', setup('scratch-card', { brand: { name: 'Café Nile', color: '#0B5D63', accent: '#F5B841', background: '#111111' } }));
  try {
    await page.waitForSelector('#go');
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--on-primary').trim()), '#FFFFFF');
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()), '#FFF8F3');
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--primary-text').trim()), '#0B5D63', 'a dark main colour is used as it is');
  } finally {
    await ctx.close();
  }
});

// Campaign images: the background behind every game, the scratch card's cover and the gift box picture.
const IMAGES = { background: `/image/${ID}/background?v=1`, cover: `/image/${ID}/cover?v=1`, gift: `/image/${ID}/gift?v=1` };
for (const game of Object.keys(GAMES)) {
  test(`${game}: the client's images show, in English and Arabic, and the game still plays`, { skip }, async () => {
    for (const locale of ['en', 'ar']) {
      const { ctx, page, errors } = await open(game, locale === 'ar' ? '&locale=ar' : '', setup(game, { images: IMAGES }));
      try {
        await page.waitForSelector('#go');
        assert.equal(await page.evaluate(() => document.body.classList.contains('bg-img')), true);
        const bg = await page.evaluate(() => getComputedStyle(document.body, '::before').backgroundImage);
        assert.ok(bg.includes(`/image/${ID}/background?v=1`), 'the background image is behind the page: ' + bg);
        assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('header')).backgroundColor), 'rgb(255, 255, 255)', 'the top bar stays readable');
        await page.click('#go');
        await page.fill('#nm', 'Test Player');
        await page.fill('#ph', '01012345678');
        await page.check('#tc');
        await page.click('form button[type=submit]');
        await page.waitForSelector('form', { state: 'detached' });
        if (game === 'scratch-card') {
          assert.equal((await page.textContent('#app p')).trim(), locale === 'ar' ? 'خربش البطاقة لتكشف جائزتك' : 'Scratch the card to reveal your prize', 'not "silver" on a branded card');
          await page.waitForSelector('#all:not([disabled])');
          await page.waitForFunction(() => ScratchSkin.image && ScratchSkin.image.complete); // eslint-disable-line no-undef
          // The canvas stays readable (the image came with CORS) and shows the image, not the stripes.
          const px = await page.evaluate(() => { const c = document.querySelector('.sc canvas'); return [...c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1).data]; });
          assert.deepEqual(px, [200, 30, 40, 255]);
        }
        if (game === 'pick-a-gift-box') {
          const boxes = await page.evaluate(() => [...document.querySelectorAll('.box')].map((b) => [b.classList.contains('pic'), getComputedStyle(b).backgroundImage, getComputedStyle(b.querySelector('.lid')).display]));
          assert.equal(boxes.length, 3);
          for (const [pic, img, lid] of boxes) {
            assert.equal(pic, true);
            assert.ok(img.includes(`/image/${ID}/gift?v=1`), img);
            assert.equal(lid, 'none', 'the drawn lid gives way to the picture');
          }
        }
        await GAMES[game].draw(page);
        await page.waitForSelector('.code', { timeout: 15000 });
        assert.ok((await page.textContent('#app')).includes(locale === 'ar' ? 'كرك مجاني' : 'Free karak'));
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    }
  });
}

test('images that cannot load, or links that are not campaign images, leave the game as it was', { skip }, async () => {
  for (const [images, opts] of [
    [IMAGES, { missing: true }],
    [{ background: 'https://evil.example/x.png', cover: `/image/cc_zzzzzzzzzzzz/cover?v=1`, gift: '/logo/' + ID + '?v=1' }, {}],
  ]) {
    for (const game of ['scratch-card', 'pick-a-gift-box']) {
      const { ctx, page, errors } = await open(game, '', setup(game, { images }), 390, opts);
      try {
        await page.waitForSelector('#go');
        const hasBg = await page.evaluate(() => document.body.classList.contains('bg-img'));
        assert.equal(hasBg, !!opts.missing, 'only a real campaign image path is used');
        await toDraw(page, game).catch(() => {});
        if (game === 'scratch-card') assert.equal(await page.evaluate(() => ScratchSkin.image), null, 'the coloured cover stays'); // eslint-disable-line no-undef
        if (game === 'pick-a-gift-box') assert.equal(await page.locator('.box.pic').count(), opts.missing ? 3 : 0);
        await page.waitForSelector('.code', { timeout: 15000 });
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    }
  }
});

// The account page's editor frames the preview and sends each change before it is saved.
test('framed by the editor, the preview shows each change at once, in either language; others cannot change it', { skip }, async () => {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 }, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.route(API + '/**', (route) => {
    const u = new URL(route.request().url());
    const cors = { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' };
    if (u.pathname === '/preview/' + ID) return route.fulfill({ status: 409, headers: cors, body: '{"error":"no prize yet"}' });
    if (u.pathname.startsWith('/image/')) return route.fulfill({ status: 200, headers: { 'Content-Type': 'image/png', 'Access-Control-Allow-Origin': '*' }, body: RED });
    return route.fulfill({ status: 500, headers: cors, body: '{}' });
  });
  try {
    await page.goto(base + '/scratch-card/test/');
    await page.setContent(`<iframe id="f" src="${base}/scratch-card/?preview=${ID}" style="width:390px;height:800px"></iframe>
      <script>window.ready = 0; addEventListener('message', (e) => { if (e.data && e.data.type === 'promoable:preview-ready') window.ready++; });</script>`);
    await page.waitForFunction(() => window.ready === 1);
    const frame = page.frameLocator('#f');
    // The saved setup has no prize yet: the preview says what is missing.
    await frame.locator('p.err').waitFor();
    const send = (setup, locale) => page.evaluate(([s, l]) => document.getElementById('f').contentWindow.postMessage({ type: 'promoable:preview', setup: s, locale: l }, '*'), [setup, locale]);

    await send(setup('scratch-card', { texts: { en: { start: 'Play now' } } }), 'en');
    await frame.locator('#go', { hasText: 'Play now' }).waitFor();
    assert.equal((await frame.locator('#brand').textContent()).trim(), 'Café Nile');

    // A change: new colour, Arabic, a background; the removed English text goes back to the game's own.
    await send(setup('scratch-card', { brand: { name: 'Café Nile', color: '#F5B841', accent: '#0B5D63' }, texts: { ar: { start: 'العب الآن' } }, images: { background: `/image/${ID}/background?v=2` } }), 'ar');
    await frame.locator('#go', { hasText: 'العب الآن' }).waitFor();
    const f = page.frames().find((x) => x.url().includes('preview='));
    assert.equal(await f.evaluate(() => document.documentElement.dir), 'rtl');
    assert.equal(await f.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()), '#F5B841');
    assert.equal(await f.evaluate(() => document.body.classList.contains('bg-img')), true);
    assert.equal(await f.evaluate(() => TEXT.en.start), 'Start', 'a removed text goes back to the default'); // eslint-disable-line no-undef

    await send(setup('scratch-card'), 'en');
    await frame.locator('#go', { hasText: 'Start' }).waitFor();
    assert.equal(await f.evaluate(() => document.body.classList.contains('bg-img')), false, 'a removed image goes away');
    assert.equal(await f.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()), '#0B5D63');

    // Ignored: another campaign, another game, or a message from the page itself (not its parent).
    await send(Object.assign(setup('scratch-card'), { id: 'cc_zzzzzzzzzzzz', brand: { name: 'Evil', color: '#000000', accent: '#000000' } }), 'en');
    await send(Object.assign(setup('spin-the-wheel'), { brand: { name: 'Evil', color: '#000000', accent: '#000000' } }), 'en');
    await f.evaluate((s) => window.postMessage({ type: 'promoable:preview', setup: s, locale: 'en' }, '*'), Object.assign(setup('scratch-card'), { brand: { name: 'Evil', color: '#000000', accent: '#000000' } }));
    await page.waitForTimeout(300);
    assert.equal((await frame.locator('#brand').textContent()).trim(), 'Café Nile');

    // An unfinished setup says what is missing; the next good one plays again.
    await send(setup('scratch-card', { prizes: [] }), 'en');
    await frame.locator('p.err').waitFor();
    await send(setup('scratch-card'), 'en');
    await frame.locator('#go').click();
    await frame.locator('#nm').fill('Test Player');
    await frame.locator('#ph').fill('01012345678');
    await frame.locator('#tc').check();
    await frame.locator('form button[type=submit]').click();
    await frame.locator('#all:not([disabled])').click();
    await frame.locator('.code').waitFor({ timeout: 15000 });
    assert.ok((await frame.locator('#app').textContent()).includes('Free karak'));
    assert.deepEqual(errors, []);
  } finally {
    await ctx.close();
  }
});
