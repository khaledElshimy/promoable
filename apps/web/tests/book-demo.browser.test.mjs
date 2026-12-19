// The whole "Book a demo" journey in a browser: the exported website (out/) talking to the real
// API (server/src) and Postgres. Needs TEST_DATABASE_URL (wiped), Playwright with Chromium, the
// server's dependencies (cd server && npm ci), and a build made by `npm test` (API address
// https://api.invalid, which this test sends to the local API).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..', 'out');
const SERVER = join(HERE, '..', '..', '..', 'server', 'src');
const FAKE_API = 'https://api.invalid';
const require_ = createRequire(import.meta.url);

function builtForTest() {
  const dir = join(OUT, '_next', 'static', 'chunks');
  if (!existsSync(dir)) return false;
  const walk = (d) => readdirSync(d, { withFileTypes: true }).some((e) => (e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith('.js') && readFileSync(join(d, e.name), 'utf8').includes(FAKE_API)));
  return walk(dir);
}
let pw = null, server = null;
try { pw = require_('playwright'); } catch { /* skipped below */ }
try { server = { db: require_(join(SERVER, 'db.js')), app: require_(join(SERVER, 'app.js')), campaigns: require_(join(SERVER, 'campaigns.js')) }; } catch { /* skipped below */ }
const skip = !process.env.TEST_DATABASE_URL ? 'TEST_DATABASE_URL is not set'
  : !pw ? 'playwright is not installed'
  : !server ? 'server dependencies are not installed (cd server && npm ci)'
  : !builtForTest() ? `out/ was not built with NEXT_PUBLIC_API_URL=${FAKE_API} (run npm test)` : false;

// Sunday 20 Dec 2026, 07:00 Cairo. First open slot: Monday 21 Dec, 11:00 Cairo (09:00 UTC).
const NOW = Date.parse('2026-12-20T05:00:00Z');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.txt': 'text/plain', '.json': 'application/json', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

let db, site, api, siteBase, apiBase, browser, client = 0;

before(async () => {
  if (skip) return;
  db = server.db.createDb(process.env.TEST_DATABASE_URL, { max: 5 });
  site = http.createServer(async (req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    try { const b = await readFile(join(OUT, p)); res.writeHead(200, { 'content-type': MIME[extname(p)] || 'application/octet-stream' }); res.end(b); }
    catch { res.writeHead(404); res.end('not found'); }
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  siteBase = 'http://127.0.0.1:' + site.address().port;
  api = http.createServer(server.app.createApp({
    db, campaigns: server.campaigns.loadCampaigns().campaigns, adminToken: 't', allowedOrigins: [siteBase], now: () => NOW,
  }));
  await new Promise((r) => api.listen(0, '127.0.0.1', r));
  apiBase = 'http://127.0.0.1:' + api.address().port;
  browser = await pw.chromium.launch();
});
after(async () => {
  if (browser) await browser.close();
  if (site) site.close();
  if (api) api.close();
  if (db) await db.end();
});
beforeEach(async () => {
  if (skip) return;
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
});

// A page whose API calls go to the local API. down = true makes the API unreachable.
async function open({ width = 390, height = 844, timezoneId = 'Africa/Cairo', down = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, timezoneId, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const errors = [];
  const ip = `10.9.0.${++client}`; // each page is its own client for the API's hourly booking limit
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.route(FAKE_API + '/**', async (route) => {
    if (down) return route.abort('connectionrefused');
    const headers = Object.assign({}, route.request().headers(), { 'x-forwarded-for': ip });
    const response = await route.fetch({ url: route.request().url().replace(FAKE_API, apiBase), headers });
    return route.fulfill({ response });
  });
  await page.goto(siteBase + '/#book');
  return { ctx, page, errors };
}

async function pickTime(page, day, time) {
  await page.getByRole('group', { name: 'Day' }).getByRole('button', { name: day }).click();
  await page.getByRole('group', { name: 'Time' }).getByRole('button', { name: time, exact: true }).click();
  await page.getByRole('button', { name: 'Next' }).click();
}

async function fill(page, extra = {}) {
  const v = Object.assign({ name: 'Mona Client', email: 'mona@brand.example', company: 'Brand Co', phone: '01001234567', brief: 'Ramadan campaign' }, extra);
  await page.getByLabel('Full name').fill(v.name);
  await page.getByLabel('Work email').fill(v.email);
  await page.getByLabel('Company or agency').fill(v.company);
  await page.getByLabel('Mobile or WhatsApp (optional)').fill(v.phone);
  await page.getByLabel('What is your campaign about? (optional)').fill(v.brief);
  await page.getByLabel(/I agree to the/).check();
}

for (const vp of [{ name: 'phone', width: 390, height: 844 }, { name: 'desktop', width: 1280, height: 900 }]) {
  test(`${vp.name}: pick a day and time, leave details, see the confirmation; the booking is saved and the slot is gone`, { skip }, async () => {
    const { ctx, page, errors } = await open(vp);
    try {
      const days = page.getByRole('group', { name: 'Day' }).getByRole('button');
      await days.first().waitFor();
      assert.equal(await days.first().textContent(), 'Mon 21 Dec');
      assert.equal(await page.getByRole('group', { name: 'Day' }).getByRole('button', { name: /Fri|Sat/ }).count(), 0, 'no Friday or Saturday');
      assert.ok(await page.getByRole('button', { name: 'Next' }).isDisabled(), 'Next waits for a time');
      const fit = await page.evaluate(() => {
        const r = (s) => document.querySelector(s).getBoundingClientRect();
        const times = [...document.querySelectorAll('[aria-label=Time] button')].map((b) => b.getBoundingClientRect().right);
        return { card: r('.book').right, next: r('.book .btn.pri').right, times: Math.max(...times), width: window.innerWidth };
      });
      assert.ok(fit.card <= fit.width && fit.next <= fit.width && fit.times <= fit.width, `the booking card fits the screen: ${JSON.stringify(fit)}`);
      assert.match(await page.locator('.book h3').nth(1).textContent(), /Cairo time \(GMT\+2\)/);
      await pickTime(page, 'Mon 21 Dec', '11:00');
      assert.match(await page.locator('.when').textContent(), /Monday 21 December at 11:00 Cairo time/);
      assert.equal(await page.locator('.when').textContent().then((t) => t.includes('your time')), false, 'no local time shown in Cairo');
      await fill(page);
      await page.getByRole('button', { name: 'Book my demo' }).click();
      await page.getByRole('heading', { name: 'Your demo is booked' }).waitFor();
      const done = await page.locator('.done').textContent();
      assert.match(done, /Monday 21 December at 11:00 Cairo time, 20 minutes/);
      assert.match(done, /mona@brand\.example/);
      const ref = (await page.locator('.ref').textContent()).trim();
      assert.match(ref, /^D-[0-9A-F]{8}$/);
      const google = await page.getByRole('link', { name: 'Add to Google Calendar' }).getAttribute('href');
      assert.ok(google.startsWith('https://calendar.google.com/calendar/render?'));
      assert.ok(google.includes('dates=20261221T090000Z%2F20261221T092000Z'), google);
      const ics = decodeURIComponent((await page.getByRole('link', { name: 'Add to Apple or Outlook' }).getAttribute('href')).split(',')[1]);
      assert.ok(ics.includes('DTSTART:20261221T090000Z') && ics.includes('DTEND:20261221T092000Z') && ics.includes(`UID:${ref}@promoable`));
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 0, `no sideways scrolling (${overflow}px)`);
      assert.deepEqual(errors, []);

      const row = (await db.query('SELECT * FROM demo_bookings')).rows[0];
      assert.equal(row.ref, ref);
      assert.equal(row.slot_start.toISOString(), '2026-12-21T09:00:00.000Z');
      assert.equal(row.company, 'Brand Co');
      assert.equal(row.marketing, false);

      const second = await open(vp);
      await second.page.getByRole('group', { name: 'Day' }).getByRole('button', { name: 'Mon 21 Dec' }).click();
      const times = await second.page.getByRole('group', { name: 'Time' }).getByRole('button').allTextContents();
      assert.ok(!times.includes('11:00') && times.includes('11:30'), 'the booked time is no longer offered');
      await second.ctx.close();
    } finally {
      await ctx.close();
    }
  });
}

test('someone takes the time first: the client is told and picks another; the same email cannot book twice', { skip }, async () => {
  const { ctx, page } = await open();
  try {
    await page.getByRole('group', { name: 'Day' }).getByRole('button').first().waitFor();
    await pickTime(page, 'Mon 21 Dec', '11:30');
    await fill(page);
    const r = await fetch(apiBase + '/demo/bookings', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Other', email: 'other@x.example', company: 'Other Co', slot: '2026-12-21T09:30:00.000Z', consent: true }) });
    assert.equal(r.status, 201);
    await page.getByRole('button', { name: 'Book my demo' }).click();
    await page.getByText('someone just took that time').waitFor();
    const times = await page.getByRole('group', { name: 'Time' }).getByRole('button').allTextContents();
    assert.ok(!times.includes('11:30'), 'the taken time is gone from the list');
    await pickTime(page, 'Mon 21 Dec', '12:00');
    await fill(page);
    await page.getByRole('button', { name: 'Book my demo' }).click();
    await page.getByRole('heading', { name: 'Your demo is booked' }).waitFor();

    const again = await open();
    await again.page.getByRole('group', { name: 'Day' }).getByRole('button').first().waitFor();
    await pickTime(again.page, 'Tue 22 Dec', '11:00');
    await fill(again.page);
    await again.page.getByRole('button', { name: 'Book my demo' }).click();
    await again.page.getByText(/You already have a demo booked for Monday 21 December at 12:00/).waitFor();
    await again.ctx.close();
    assert.equal((await db.query('SELECT count(*)::int AS n FROM demo_bookings')).rows[0].n, 2);
  } finally {
    await ctx.close();
  }
});

test('a client in Dubai also sees the time in their own zone', { skip }, async () => {
  const { ctx, page } = await open({ timezoneId: 'Asia/Dubai' });
  try {
    await page.getByRole('group', { name: 'Day' }).getByRole('button').first().waitFor();
    await pickTime(page, 'Mon 21 Dec', '11:00');
    assert.match(await page.locator('.when').textContent(), /11:00 Cairo time \(13:00 your time\)/);
  } finally {
    await ctx.close();
  }
});

test('the browser checks the form before sending: terms must be accepted', { skip }, async () => {
  const { ctx, page } = await open();
  try {
    await page.getByRole('group', { name: 'Day' }).getByRole('button').first().waitFor();
    await pickTime(page, 'Mon 21 Dec', '11:00');
    await fill(page);
    await page.getByLabel(/I agree to the/).uncheck();
    await page.getByRole('button', { name: 'Book my demo' }).click();
    await page.waitForTimeout(300);
    assert.equal(await page.getByRole('heading', { name: 'Your demo is booked' }).count(), 0);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM demo_bookings')).rows[0].n, 0);
  } finally {
    await ctx.close();
  }
});

test('API unreachable: the client sees a clear message and a Try again button, not a spinner', { skip }, async () => {
  const { ctx, page } = await open({ down: true });
  try {
    await page.getByRole('heading', { name: 'Booking is not available right now' }).waitFor({ timeout: 20000 });
    assert.equal(await page.getByRole('button', { name: 'Try again' }).count(), 1);
  } finally {
    await ctx.close();
  }
});
