'use strict';
// The four config v1 game pages, played in headless Chromium against this API and a real Postgres,
// the way staging runs once STAGING_API_URL is set: the page is served from another origin with
// CONFIG.api written in by scripts/set-api-url.mjs, so it does not install its mock.
// Needs TEST_DATABASE_URL (the database is wiped) and Playwright (npm install --no-save playwright@1
// at the repo root, plus npx playwright install chromium).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createDb } = require('../src/db');
const { createApp } = require('../src/app');
const { loadCampaigns } = require('../src/campaigns');
const { seedDemoVouchers } = require('../src/index');

let pw = null;
try { pw = require('playwright'); } catch { pw = null; }
const URL_ = process.env.TEST_DATABASE_URL;
const skip = !URL_ ? 'TEST_DATABASE_URL is not set' : !pw ? 'playwright is not installed' : false;

const WEB = path.resolve(__dirname, '../../web');

// How each game gets from the lead form to its prize reveal. win and lose: values of the server's
// random number that draw p1 and "no prize" with config/campaign-demo-*.json (the wheel's
// noPrizeWeight comes before its prizes; the card games list "none" last).
const GAMES = {
  'spin-the-wheel': { campaignId: 'demo-spin', win: 0.25, lose: 0.001, draw: async (p) => { await p.click('#spin'); } },
  'scratch-card': { campaignId: 'demo-scratch', win: 0.001, lose: 0.999, draw: async (p) => { await p.waitForSelector('#all:not([disabled])'); await p.click('#all'); } },
  'pick-a-gift-box': { campaignId: 'demo-gift-box', win: 0.001, lose: 0.999, draw: async (p) => { await p.locator('.box').nth(1).click(); await p.click('#open'); } },
  'card-flip': { campaignId: 'demo-card-flip', win: 0.001, lose: 0.999, draw: async (p) => { await p.locator('.cd').nth(2).click(); await p.click('#see'); } },
};
const NAME = { en: 'Hana Test', ar: 'هالة أحمد' };

const rnd = { r: null };
let db, api, site, apiBase, siteBase, browser, setApi;
const apiCalls = [];

test.before(async () => {
  if (skip) return;
  ({ setApi } = await import('../../scripts/set-api-url.mjs'));
  db = createDb(URL_, { max: 10 });
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  const { campaigns } = loadCampaigns();
  await seedDemoVouchers(db, campaigns, 20);

  // The site and the API on two different origins, as on staging (GitHub Pages and Render).
  site = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    let file = path.join(WEB, decodeURIComponent(u.pathname));
    if (!file.startsWith(WEB)) { res.writeHead(403); return res.end(); }
    if (file.endsWith('/')) file += 'index.html';
    fs.readFile(file, 'utf8', (err, body) => {
      if (err) { res.writeHead(404); return res.end(); }
      const game = Object.keys(GAMES).find((g) => file === path.join(WEB, 'play', g, 'index.html'));
      if (game) body = setApi(body, apiBase);
      res.writeHead(200, { 'Content-Type': file.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/octet-stream' });
      res.end(body);
    });
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  siteBase = 'http://127.0.0.1:' + site.address().port;

  const handle = createApp({
    db, campaigns, allowedOrigins: [siteBase], ignoreDates: true,
    rand: () => (rnd.r == null ? Math.random() : rnd.r),
  });
  api = http.createServer((req, res) => { apiCalls.push(`${req.method} ${req.url}`); return handle(req, res); });
  await new Promise((r) => api.listen(0, '127.0.0.1', r));
  apiBase = 'http://127.0.0.1:' + api.address().port;
  browser = await pw.chromium.launch();
});

test.after(async () => {
  if (browser) await browser.close();
  if (site) site.close();
  if (api) api.close();
  if (db) await db.end();
});

// One player on a fresh device (new browser context). Returns what the page showed.
async function playOnNewDevice(game, locale, phone) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  try {
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${siteBase}/play/${game}/index.html${locale === 'ar' ? '?locale=ar' : ''}`);
    assert.equal(await page.evaluate(() => document.documentElement.dir), locale === 'ar' ? 'rtl' : 'ltr');
    await page.click('#go');
    await page.fill('#nm', NAME[locale]);
    await page.fill('#ph', phone);
    await page.check('#tc');
    await page.click('form button[type=submit]');
    await page.waitForSelector('form', { state: 'detached' });
    await GAMES[game].draw(page);
    await page.waitForSelector('h1.won, .card .badge:text("🙂")', { timeout: 15000 });
    const won = (await page.locator('h1.won').count()) > 0;
    const code = won ? (await page.textContent('.code')).trim() : null;
    await page.locator('.card button.btn').last().click();
    await page.waitForSelector('.card .badge:text("💜")');
    // The mock was not installed: it saw no lead and no event.
    const mock = await page.evaluate(() => MockAPI.store.length + MockAPI.leads.length);
    return { won, code, mock, errors };
  } finally {
    await ctx.close();
  }
}

const one = async (sql, args) => (await db.query(sql, args)).rows[0];

let n = 0;
for (const game of Object.keys(GAMES)) {
  for (const locale of ['en', 'ar']) {
    test(`${game} (${locale}): a full play goes to the API and Postgres, and a second device gets the same result`, { skip }, async () => {
      const { campaignId, win, lose } = GAMES[game];
      // A different Egyptian mobile number for each test; the first draws p1 (win), the second "no prize".
      n += 1;
      const phone = '0101234' + String(5000 + n).padStart(4, '0');
      const e164 = '+20' + phone.slice(1);
      rnd.r = n % 2 ? win : lose;
      const before = apiCalls.length;

      const first = await playOnNewDevice(game, locale, phone);
      assert.deepEqual(first.errors, []);
      assert.equal(first.mock, 0, 'the in-page mock saw nothing');
      assert.ok(apiCalls.slice(before).filter((c) => c === 'POST /events').length >= 4, 'events went to the API');
      assert.ok(apiCalls.slice(before).includes('POST /leads'), 'the lead went to the API');

      // Postgres has the lead (name as typed, phone as +20...), the draw, and the four events in order.
      const lead = await one('SELECT name, consent, terms_version, session_id FROM leads WHERE campaign_id = $1 AND phone = $2', [campaignId, e164]);
      assert.ok(lead, 'lead stored');
      assert.equal(lead.name, NAME[locale]);
      assert.equal(lead.consent, true);
      assert.equal(lead.terms_version, 'terms_2026_12');
      const draw = await one('SELECT prize_id, voucher_code FROM draws WHERE campaign_id = $1 AND phone = $2', [campaignId, e164]);
      assert.equal(first.won, !!draw.prize_id, 'the page shows what the server drew');
      assert.equal(first.code, draw.voucher_code, 'the page shows the voucher code the server gave out');
      if (n % 2) {
        assert.equal(draw.prize_id, 'p1');
        assert.match(draw.voucher_code, /^[A-Z]{3}-[A-Z2-9]{8}$/);
        const v = await one('SELECT used_at, session_id FROM vouchers WHERE code = $1', [draw.voucher_code]);
        assert.ok(v.used_at, 'the code is marked as given out');
      } else {
        assert.equal(draw.prize_id, null);
      }
      const events = (await db.query('SELECT type, body FROM events WHERE session_id = $1 ORDER BY id', [lead.session_id])).rows;
      assert.deepEqual(events.map((e) => e.type), ['start', 'score', 'prize', 'finish']);
      for (const e of events) {
        assert.equal(e.body.schema_version, '1');
        assert.equal(e.body.gameId, game);
        assert.ok(Number.isInteger(e.body.ts));
        assert.equal(e.body.locale, locale);
        assert.ok(!('phone' in e.body) && !('name' in e.body), 'no personal data in events');
      }

      // The same phone number on another device: the server gives the first result back.
      rnd.r = n % 2 ? lose : win; // a new draw would now give the other outcome
      const second = await playOnNewDevice(game, locale, phone);
      assert.deepEqual(second.errors, []);
      assert.equal(second.won, first.won, 'same outcome on the second device');
      assert.equal(second.code, first.code, 'same voucher code on the second device');
      assert.equal((await one('SELECT count(*)::int AS n FROM draws WHERE campaign_id = $1 AND phone = $2', [campaignId, e164])).n, 1, 'one draw per phone');
      assert.equal((await one('SELECT count(*)::int AS n FROM leads WHERE campaign_id = $1 AND phone = $2', [campaignId, e164])).n, 1, 'one lead per phone');
    });
  }
}

test('a page whose API is unreachable shows an error instead of hanging, and the mock stays off', { skip }, async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  try {
    const page = await ctx.newPage();
    // Every call to the API fails at the network level.
    await page.route(apiBase + '/**', (route) => route.abort('connectionrefused'));
    await page.goto(`${siteBase}/play/spin-the-wheel/index.html`);
    await page.click('#go');
    await page.waitForFunction(() => [...document.querySelectorAll('.err')].some((e) => e.textContent.trim() !== ''));
    assert.equal(await page.evaluate(() => MockAPI.store.length + MockAPI.leads.length), 0);
    assert.equal(await page.evaluate(() => localStorage.getItem('played:demo-spin')), null);
  } finally {
    await ctx.close();
  }
});
