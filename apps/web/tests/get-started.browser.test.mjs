// "Get started" in a browser: the exported website (out/) talking to the real API (server/src)
// and Postgres. A client creates an account, sets up a campaign in five steps, sends it for review;
// launches it, then changes it while it is live. Needs TEST_DATABASE_URL (wiped), Playwright with
// Chromium, the server's dependencies (cd server && npm ci), and a build made by `npm test`
// (API address https://api.invalid, which this test sends to the local API).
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
const PLAY = join(HERE, '..', '..', '..', 'web', 'play'); // the games, served at /play/ as on staging
const SERVER = join(HERE, '..', '..', '..', 'server', 'src');
const FAKE_API = 'https://api.invalid';
const ADMIN = 'test-admin';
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

// Saturday 19 Dec 2026, 12:00 Cairo.
const NOW = Date.parse('2026-12-19T10:00:00Z');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.txt': 'text/plain', '.json': 'application/json', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

let db, site, api, handler, siteBase, apiBase, browser, client = 0;
// The client's server for postbacks: each POST is recorded and answered with the next status.
const hooks = { calls: [], answers: [] };
const postbackTransport = async (url, body, headers) => { hooks.calls.push({ url, body, headers }); return { code: hooks.answers.length ? hooks.answers.shift() : 200 }; };

before(async () => {
  if (skip) return;
  db = server.db.createDb(process.env.TEST_DATABASE_URL, { max: 5 });
  site = http.createServer(async (req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    if (p.startsWith('/play/')) {
      // The game pages, with the API address filled in as the staging deploy does (scripts/set-api-url.mjs).
      try { let b = await readFile(join(PLAY, p.slice(6))); if (p.endsWith('.html')) b = b.toString('utf8').replace(/(\bapi|"api"):""/, `$1:"${apiBase}"`); res.writeHead(200, { 'content-type': MIME[extname(p)] || 'application/octet-stream' }); res.end(b); }
      catch { res.writeHead(404); res.end('not found'); }
      return;
    }
    try { const b = await readFile(join(OUT, p)); res.writeHead(200, { 'content-type': MIME[extname(p)] || 'application/octet-stream' }); res.end(b); }
    catch { res.writeHead(404); res.end('not found'); }
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  siteBase = 'http://127.0.0.1:' + site.address().port;
  handler = server.app.createApp({
    db, campaigns: server.campaigns.loadCampaigns().campaigns, adminToken: ADMIN, allowedOrigins: [siteBase], now: () => NOW, postbackTransport,
  });
  api = http.createServer(handler);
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
async function open(path, { width = 390, height = 844, down = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, timezoneId: 'Africa/Cairo', reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const errors = [];
  const ip = `10.8.0.${++client}`;
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.route(FAKE_API + '/**', async (route) => {
    if (down) return route.abort('connectionrefused');
    const headers = Object.assign({}, route.request().headers(), { 'x-forwarded-for': ip });
    const response = await route.fetch({ url: route.request().url().replace(FAKE_API, apiBase), headers });
    return route.fulfill({ response });
  });
  await page.goto(siteBase + path);
  return { ctx, page, errors };
}

async function admin(method, path, body) {
  const r = await fetch(apiBase + path, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ADMIN }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
}

async function signUp(page, extra = {}) {
  const v = Object.assign({ name: 'Mona Client', company: 'Brand Co', email: 'mona@brand.example', phone: '01001234567', password: 'correct horse battery' }, extra);
  await page.getByLabel('Full name').fill(v.name);
  await page.getByLabel('Company or agency').fill(v.company);
  await page.getByLabel('Work email').fill(v.email);
  await page.getByLabel('Mobile or WhatsApp (optional)').fill(v.phone);
  await page.getByLabel(/^Password/).fill(v.password);
  await page.getByLabel(/I agree to the/).check();
  await page.getByRole('button', { name: 'Create my account' }).click();
}

// The form's message (not Next's own route announcer, which is also role="alert"), once it shows.
async function alertText(page) {
  const m = page.locator('p.msg[role=alert]');
  await m.waitFor();
  return m.textContent();
}
// A 1x1 PNG.
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4f70000000049454e44ae426082', 'hex');
const next = (page) => page.getByRole('button', { name: 'Save and continue' }).click();
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

// Brand, game, prizes and dates, filled in from the brand step.
// images: also upload a background (Brand step) and a scratch cover (Game step), and check each shows.
async function upload(page, label, alt) {
  await page.getByLabel(label).setInputFiles({ name: 'pic.png', mimeType: 'image/png', buffer: PNG });
  const shown = page.getByRole('img', { name: alt });
  await shown.waitFor();
  assert.ok(await shown.evaluate((i) => i.complete && i.naturalWidth > 0), alt + ' shows');
}
async function setUp(page, { images = false } = {}) {
  await page.getByLabel('Brand name, as players will see it').fill('Café Nile');
  await page.getByLabel('Main color code').fill('#0B5D63');
  if (images) await upload(page, 'Choose a background image', 'Your background image');
  await next(page);
  assert.equal(await page.getByLabel('Choose a scratch cover').count(), 0, 'no cover before the scratch card is chosen');
  await page.getByRole('radio', { name: /Scratch Card/ }).check();
  if (images) {
    await upload(page, 'Choose a scratch cover', 'Your scratch cover');
    assert.equal(await page.getByLabel('Choose a gift box picture').count(), 0, 'only the chosen game\'s image');
  }
  await next(page);
  // One language at a time: English first, then the Arabic boxes after switching.
  await page.getByLabel('Title in English', { exact: true }).fill('Win with Café Nile');
  assert.equal(await page.getByLabel('Start button in English').getAttribute('placeholder'), 'Start', 'the game\'s own text is the hint');
  await page.getByLabel('Start button in English').fill('Play now');
  await page.getByLabel('Terms link in English').fill('https://cafenile.example/terms');
  assert.equal(await page.getByLabel('Start button in Arabic').count(), 0, 'only the chosen language shows');
  await page.getByRole('radiogroup', { name: 'Text language' }).getByRole('radio', { name: 'العربية' }).click();
  await page.getByLabel('Title in Arabic', { exact: true }).fill('اكسب مع كافيه النيل');
  assert.equal(await page.getByLabel('Title in Arabic', { exact: true }).getAttribute('dir'), 'rtl');
  await page.getByLabel('Line under the title in Arabic').fill('محاولة واحدة لمشروب مجاني.');
  assert.equal(await page.getByLabel('Start button in Arabic').getAttribute('placeholder'), 'ابدأ');
  await page.getByLabel('Start button in Arabic').fill('العب الآن');
  await page.getByLabel('Thank-you line for winners in Arabic').fill('اعرض هذا الرمز في أي فرع.');
  await page.getByRole('radiogroup', { name: 'Text language' }).getByRole('radio', { name: 'English' }).click();
  assert.equal(await page.getByLabel('Title in English', { exact: true }).inputValue(), 'Win with Café Nile', 'switching keeps what was typed');
  await next(page);
  await page.getByRole('button', { name: 'Add a prize' }).click();
  await page.getByLabel('Name in English').fill('Free coffee');
  await page.getByLabel('Name in Arabic').fill('قهوة مجانية');
  await page.getByLabel('Chance to win (%)').fill('10');
  await page.getByLabel('Prizes per day').fill('50');
  await page.getByRole('button', { name: 'Add a prize' }).click();
  await page.getByLabel('Name in English').nth(1).fill('20% off');
  await page.getByLabel('Name in Arabic').nth(1).fill('خصم ٢٠٪');
  await page.getByLabel('Chance to win (%)').nth(1).fill('25');
  await page.getByLabel('Prizes per day').nth(1).fill('200');
  await page.locator('.total', { hasText: 'Chance of any prize: 35%. No prize: 65%.' }).waitFor(); // after the page has updated
  await next(page);
  await page.getByLabel('Start date').fill('2026-12-30');
  await page.getByLabel('End date').fill('2027-01-15');
  await next(page);
}

for (const vp of [{ name: 'phone', width: 390, height: 844 }, { name: 'desktop', width: 1280, height: 900 }]) {
  test(`${vp.name}: Get started, create an account, set up a campaign in five steps and launch it`, { skip }, async () => {
    const { ctx, page, errors } = await open('/', vp);
    try {
      await page.locator('nav.top').getByRole('link', { name: 'Get started' }).click();
      await page.waitForURL(/\/start\/$/);
      await signUp(page);
      await page.waitForURL(/\/account\/$/);
      await page.getByRole('heading', { name: 'Your campaigns' }).waitFor();
      assert.match(await page.locator('.acct-head .note').textContent(), /Mona Client, Brand Co \(mona@brand\.example\)/);

      await page.getByRole('button', { name: 'New campaign' }).click();
      await page.getByLabel('Brand name, as players will see it').waitFor();
      assert.equal(await page.getByLabel('Brand name, as players will see it').inputValue(), 'Brand Co', 'starts from the company name');
      assert.equal(await page.locator('.banner .status').textContent(), 'Draft');
      assert.ok((await noSideways(page)) <= 0, 'no sideways scrolling on the brand step');
      assert.ok(await page.getByRole('button', { name: 'Preview in English' }).isDisabled(), 'no preview before a game and a prize');

      // Logo: the wrong kind or size is explained; a PNG is saved straight away and shown.
      const file = page.locator('.logo-row input[type=file]').first();
      await file.setInputFiles({ name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') });
      assert.equal(await alertText(page), 'Please choose a PNG, JPEG or WebP image. SVG files are not accepted.');
      await file.setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: Buffer.concat([PNG, Buffer.alloc(310 * 1024)]) });
      assert.match(await page.locator('p.msg[role=alert]').textContent(), /^Your logo is 3\d\d KB\. Please choose one of 300 KB or smaller\.$/);
      await file.setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: PNG });
      const shown = page.getByRole('img', { name: 'Logo of Brand Co' });
      await shown.waitFor();
      assert.ok(await shown.evaluate((i) => i.complete && i.naturalWidth > 0), 'the uploaded logo shows');
      assert.equal(await page.getByRole('button', { name: 'Remove logo' }).count(), 1);
      await setUp(page, { images: true });

      await page.getByRole('heading', { name: 'Check and launch' }).waitFor();
      const review = await page.locator('.review dl').textContent();
      assert.equal(await page.locator('.review img.logo-img').count(), 3, 'review shows the logo, the background and the cover');
      for (const s of ['Win with Café Nile', 'اكسب مع كافيه النيل محاولة واحدة لمشروب مجاني.', 'Café Nile', 'Scratch Card', 'English, Arabic', 'قهوة مجانية', '10% chance, up to 50 a day', '2026-12-30 to 2027-01-15', 'Your own: 1 in English, 2 in Arabic', 'https://cafenile.example/terms']) assert.ok(review.includes(s), `review shows ${s}`);
      assert.ok((await noSideways(page)) <= 0, 'no sideways scrolling on the review');

      // Preview: saves, then opens the game page with the campaign id, in each language.
      const id = (await db.query('SELECT id FROM client_campaigns')).rows[0].id;
      for (const [label, query] of [['Preview in English', ''], ['Preview in Arabic', '&locale=ar']]) {
        const [tab] = await Promise.all([ctx.waitForEvent('page'), page.getByRole('button', { name: label }).click()]);
        await tab.waitForURL((u) => u.pathname === '/play/scratch-card/' && u.search === `?preview=${id}${query}`);
        await tab.close();
      }
      const preview = await (await fetch(apiBase + '/preview/' + id)).json();
      assert.equal(preview.brand.name, 'Café Nile', 'what the preview shows was saved first');
      assert.deepEqual(preview.prizes.map((p) => p.name.ar), ['قهوة مجانية', 'خصم ٢٠٪']);
      assert.deepEqual(preview.intro, { title: { en: 'Win with Café Nile', ar: 'اكسب مع كافيه النيل' }, text: { en: '', ar: 'محاولة واحدة لمشروب مجاني.' } });
      assert.deepEqual(preview.texts, { en: { start: 'Play now' }, ar: { start: 'العب الآن', thanksWon: 'اعرض هذا الرمز في أي فرع.' } });
      assert.deepEqual(preview.termsUrl, { en: 'https://cafenile.example/terms', ar: '' });
      assert.ok(Buffer.from(await (await fetch(apiBase + preview.logo)).arrayBuffer()).equals(PNG), 'the preview links the uploaded logo');
      assert.deepEqual(Object.keys(preview.images).sort(), ['background', 'cover']);
      assert.ok(Buffer.from(await (await fetch(apiBase + preview.images.cover)).arrayBuffer()).equals(PNG), 'the preview links the uploaded cover');

      assert.match(await page.locator('.review').textContent(), /plays for real at its link straight away/);
      await page.getByRole('button', { name: 'Launch game' }).click();
      await page.locator('.banner .status', { hasText: 'Live' }).waitFor();
      assert.equal(await page.locator('p.msg.ok[role=status]').textContent(), 'Your game is live. Open the link below in your website or app, or share it.');

      const row = (await db.query('SELECT * FROM client_campaigns')).rows[0];
      assert.equal(row.status, 'live');
      assert.equal(row.setup.brand.color, '#0B5D63');
      assert.equal(row.setup.game, 'scratch-card');
      assert.deepEqual(row.setup.prizes.map((p) => [p.name.ar, p.chance, p.dailyCap]), [['قهوة مجانية', 10, 50], ['خصم ٢٠٪', 25, 200]]);

      // Live straight away, with no review; after a reload too.
      assert.equal((await (await fetch(apiBase + '/campaign/' + row.id)).json()).brand.name, 'Café Nile');
      await page.reload();
      await page.locator('.banner .status', { hasText: 'Live' }).waitFor();
      // One link per client and game: client id, then game id; no embed code to paste.
      const pub = (await db.query('SELECT public_id FROM clients')).rows[0].public_id;
      assert.match(pub, /^cl_[a-z0-9]{10}$/);
      const embed = `${siteBase}/play/embed/?client=${pub}&game=scratch-card`;
      assert.deepEqual(await (await fetch(`${apiBase}/link/${pub}/scratch-card`)).json(), { campaignId: row.id, gameId: 'scratch-card' });
      assert.equal(await page.getByRole('link', { name: 'Open your game' }).getAttribute('href'), embed);
      assert.equal(await page.getByRole('link', { name: 'Open in Arabic' }).getAttribute('href'), embed + '&locale=ar');
      assert.equal(await page.getByLabel('Game link').inputValue(), embed);
      assert.equal(await page.getByLabel('Embed code').count(), 0);
      assert.match(await page.locator('.live-box').textContent(), new RegExp(`client id, ${pub}, then the game id, scratch-card`));
      await page.getByRole('button', { name: 'Copy link' }).click();
      await page.locator('.live-box .note[role=status]').filter({ hasText: /copied|Selected/ }).waitFor();
      assert.match(await page.locator('.live-box .note[role=status]').textContent(), /^(Link copied\.|Selected: press Ctrl\+C or ⌘C to copy\.)$/);
      const [tab] = await Promise.all([ctx.waitForEvent('page'), page.getByRole('button', { name: 'Preview in Arabic' }).click()]);
      await tab.waitForURL(/\/play\/scratch-card\/\?preview=cc_[a-z0-9]{12}&locale=ar$/);
      await tab.close();
      await page.getByRole('button', { name: 'All campaigns' }).click();
      assert.match(await page.locator('.camps').textContent(), /Café Nile.*Scratch Card, 2026-12-30 to 2027-01-15.*Live/s);
      assert.ok((await noSideways(page)) <= 0);
      assert.deepEqual(errors, []);
    } finally {
      await ctx.close();
    }
  });
}

test('a live game: the brand changes at once, a prize change waits for the team, the client can withdraw it or pause the game', { skip }, async () => {
  const { ctx, page, errors } = await open('/start/');
  try {
    await signUp(page);
    await page.getByRole('button', { name: 'New campaign' }).click();
    await setUp(page);
    await page.getByRole('button', { name: 'Launch game' }).click();
    await page.locator('.banner .status', { hasText: 'Live' }).waitFor();
    const id = (await db.query('SELECT id FROM client_campaigns')).rows[0].id;
    const live = async () => (await fetch(apiBase + '/campaign/' + id)).json();

    // The live preview beside the settings: the game, with the changes being typed, before they are saved.
    const game = page.frameLocator('.live-preview iframe');
    await game.locator('#go', { hasText: 'Play now' }).waitFor({ timeout: 20000 });
    await page.getByRole('button', { name: /1 Brand/ }).click();
    await page.getByLabel('Brand name, as players will see it').fill('Café Nile Zamalek');
    await game.locator('#brand', { hasText: 'Café Nile Zamalek' }).waitFor();
    assert.notEqual((await live()).brand.name, 'Café Nile Zamalek', 'not saved yet');
    await page.getByRole('radiogroup', { name: 'Preview language' }).getByRole('radio', { name: 'العربية' }).click();
    await game.locator('#go', { hasText: 'العب الآن' }).waitFor();
    assert.equal(await game.locator('html').getAttribute('dir'), 'rtl');
    await page.getByRole('radiogroup', { name: 'Preview language' }).getByRole('radio', { name: 'English' }).click();
    await game.locator('#go', { hasText: 'Play now' }).waitFor();

    // The brand name: on the live game at once.
    await next(page);
    await page.locator('p.msg.ok', { hasText: 'Your live game shows the changes now.' }).waitFor();
    assert.equal((await live()).brand.name, 'Café Nile Zamalek');

    // A prize chance: waits for the team; players keep 10%; the step shows the new value.
    await page.getByRole('button', { name: /4 Prizes/ }).click();
    await page.getByLabel('Chance to win (%)').first().fill('40');
    await next(page);
    await page.locator('.banner.pending').waitFor();
    assert.match(await page.locator('.banner.pending').textContent(), /You changed the prizes\. Players keep the current ones until we approve/);
    assert.equal(await page.locator('p.msg.ok').textContent(), 'Saved. Your brand and texts are live now. Your other changes are waiting for our team.');
    assert.equal((await (await fetch(apiBase + '/preview/' + id)).json()).prizes[0].chance, 40, 'the preview shows the change');
    let row = (await db.query('SELECT setup, pending FROM client_campaigns')).rows[0];
    assert.deepEqual([row.setup.prizes[0].chance, row.pending.prizes[0].chance], [10, 40]);
    await page.reload();
    await page.getByRole('button', { name: /4 Prizes/ }).click();
    assert.equal(await page.getByLabel('Chance to win (%)').first().inputValue(), '40', 'after a reload too');

    // Withdrawn: nothing waits any more, and the form is back to 10%.
    await page.getByRole('button', { name: 'Withdraw these changes' }).click();
    await page.locator('p.msg.ok', { hasText: 'Your changes were withdrawn.' }).waitFor();
    assert.equal(await page.locator('.banner.pending').count(), 0);
    assert.equal(await page.getByLabel('Chance to win (%)').first().inputValue(), '10');

    // Turned down by the team, with a note the client sees.
    await page.getByLabel('Chance to win (%)').first().fill('60');
    await next(page);
    await page.locator('.banner.pending').waitFor();
    assert.equal((await admin('POST', `/admin/client-campaigns/${id}/review`, { decision: 'reject_changes', note: '60% is too high; please keep it under 40%.' })).status, 200);
    await page.reload();
    await page.locator('.review-note', { hasText: 'Our team did not accept your last change: 60% is too high; please keep it under 40%.' }).waitFor();

    // Paused by the client: players see "not available"; restarted.
    await page.getByRole('button', { name: 'Pause game' }).click();
    await page.locator('.banner .status', { hasText: 'Paused' }).waitFor();
    assert.equal((await fetch(apiBase + '/campaign/' + id)).status, 409);
    await page.getByRole('button', { name: 'Restart game' }).click();
    await page.locator('.banner .status', { hasText: 'Live' }).waitFor();
    assert.equal((await fetch(apiBase + '/campaign/' + id)).status, 200);
    // Paused by the team: the client cannot restart it.
    await admin('POST', `/admin/client-campaigns/${id}/review`, { decision: 'pause', note: 'Checking your prize terms.' });
    await page.reload();
    await page.locator('.review-note', { hasText: 'Paused by our team: Checking your prize terms. Please contact us to restart it.' }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Restart game' }).count(), 0);
    await page.getByRole('button', { name: 'All campaigns' }).click();
    assert.match(await page.locator('.camps').textContent(), /Café Nile Zamalek.*Paused.*Manage/s);
    row = (await db.query('SELECT status, paused_by FROM client_campaigns')).rows[0];
    assert.deepEqual(row, { status: 'paused', paused_by: 'team' });
    assert.deepEqual(errors, []);
  } finally {
    await ctx.close();
  }
});

test('mistakes are explained: chances over 100%, a missing game, an existing email, a wrong password', { skip }, async () => {
  const { ctx, page, errors } = await open('/start/');
  try {
    await signUp(page);
    await page.getByRole('button', { name: 'New campaign' }).click();
    await page.getByRole('button', { name: /6 Review/ }).click();
    await page.getByRole('button', { name: 'Launch game' }).click();
    assert.equal(await alertText(page), 'Choose a game.');

    await page.getByRole('button', { name: /4 Prizes/ }).click();
    await page.getByRole('button', { name: 'Add a prize' }).click();
    await page.getByLabel('Chance to win (%)').fill('70');
    await page.getByRole('button', { name: 'Add a prize' }).click();
    await page.getByLabel('Chance to win (%)').nth(1).fill('40');
    assert.equal(await page.locator('.total.over').count(), 1, 'the total turns red');
    await next(page);
    assert.equal(await alertText(page), 'The chances add up to more than 100%.');
    assert.equal(await page.getByRole('heading', { name: 'Your prizes' }).count(), 1, 'stays on the prizes step');

    // Signed out, the same email cannot sign up again; the page switches to Sign in.
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL(/\/start\/#signin$/);
    await page.getByRole('tab', { name: 'Create account' }).click();
    await signUp(page);
    assert.equal(await alertText(page), 'An account with this email already exists. Sign in instead.');
    assert.equal(await page.getByRole('tab', { name: 'Sign in' }).getAttribute('aria-selected'), 'true');
    await page.getByLabel('Work email').fill('mona@brand.example');
    await page.getByLabel('Password').fill('wrong password');
    await page.getByRole('button', { name: 'Sign in' }).last().click();
    assert.equal(await alertText(page), 'Wrong email or password.');
    await page.getByLabel('Password').fill('correct horse battery');
    await page.getByRole('button', { name: 'Sign in' }).last().click();
    await page.waitForURL(/\/account\/$/);
    await page.getByRole('button', { name: 'Continue setup' }).waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await ctx.close();
  }
});

test('signed out, the account page asks to sign in; with the API down, sign-up says so', { skip }, async () => {
  const a = await open('/account/');
  try {
    await a.page.getByRole('heading', { name: 'Please sign in' }).waitFor();
    assert.deepEqual(a.errors, []);
  } finally {
    await a.ctx.close();
  }
  const b = await open('/start/', { down: true });
  try {
    await signUp(b.page);
    assert.equal(await alertText(b.page), 'We could not reach Promoable. Check your connection and try again.');
    assert.equal(await b.page.getByRole('button', { name: 'Create my account' }).isEnabled(), true, 'the client can try again');
    assert.deepEqual(b.errors, []);
  } finally {
    await b.ctx.close();
  }
});

test('a live client downloads their players and gets each result on their own server', { skip }, async () => {
  hooks.calls = []; hooks.answers = [];
  // An account with a live campaign, made through the API; the browser signs in with its token.
  const call = async (method, path, body, token) => {
    const r = await fetch(apiBase + path, { method, headers: Object.assign({ 'Content-Type': 'application/json', 'X-Forwarded-For': `10.9.0.${++client}` }, token ? { Authorization: 'Bearer ' + token } : {}), body: body && JSON.stringify(body) });
    return r.json();
  };
  const { token } = await call('POST', '/auth/signup', { name: 'Mona Client', email: 'results@brand.example', company: 'Brand Co', password: 'correct horse battery', consent: true, termsVersion: 'site_terms_2026_12' });
  const setup = {
    brand: { name: 'Café Nile', color: '#0B5D63', accent: '#F5B841' }, game: 'scratch-card', locales: ['en', 'ar'],
    prizes: [{ name: { en: 'Free karak', ar: 'كرك مجاني' }, chance: 100, dailyCap: 100 }], startDate: '2026-12-19', endDate: '2026-12-31',
  };
  const { id } = await call('POST', '/client/campaigns', { setup }, token);
  assert.equal((await call('POST', `/client/campaigns/${id}/launch`, {}, token)).status, 'live');
  // One player, in Arabic, before any postback address is set.
  const ev = (type, extra) => call('POST', '/events', Object.assign({ type, schema_version: '1', gameId: 'scratch-card', campaignId: id, sessionId: 's1', ts: NOW, locale: 'ar' }, extra));
  await ev('start');
  await call('POST', '/leads', { schema_version: '1', gameId: 'scratch-card', campaignId: id, sessionId: 's1', ts: NOW, name: 'هناء تجربة', phone: '01012345678', consent: true, termsVersion: 'terms_2026_12', marketing: false });
  const won = await ev('score', { value: 1 });
  assert.match(won.voucherCode, /^CAFE-/);

  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Africa/Cairo', reducedMotion: 'reduce', acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.route(FAKE_API + '/**', async (route) => route.fulfill({ response: await route.fetch({ url: route.request().url().replace(FAKE_API, apiBase) }) }));
  try {
    await page.goto(siteBase + '/');
    await page.evaluate((t) => localStorage.setItem('promoable.session', t), token);
    await page.goto(siteBase + '/account/');
    await page.getByRole('button', { name: 'Manage', exact: true }).click();
    await page.locator('.results-box').waitFor();

    // The CSV: the player, their consents and their code, with a byte order mark for Excel.
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download players (CSV)' }).click()]);
    assert.equal(file.suggestedFilename(), `promoable-leads-${id}.csv`);
    const csv = readFileSync(await file.path(), 'utf8');
    assert.ok(csv.startsWith('\uFEFF'));
    assert.match(csv, new RegExp(`"هناء تجربة","\\+201012345678","true","terms_2026_12","false","p1","${won.voucherCode}"`));

    // A wrong address is explained; a good one is saved and gets a secret; a test goes out signed.
    const addr = page.getByLabel('Your server address (https)');
    await addr.fill('http://hooks.brand.example/promoable');
    await page.getByRole('button', { name: 'Save address' }).click();
    assert.equal(await page.locator('.results-box p.msg[role=alert]').textContent(), 'The address must start with https://.');
    await addr.fill('https://hooks.brand.example/promoable');
    await page.getByRole('button', { name: 'Save address' }).click();
    await page.locator('.results-box p.msg.ok').filter({ hasText: 'Saved.' }).waitFor();
    const secret = await page.getByLabel(/^Signing secret/).inputValue();
    assert.match(secret, /^pbs_/);
    hooks.answers = [500];
    await page.getByRole('button', { name: 'Send a test' }).click();
    await page.locator('.results-box p.msg[role=alert]').filter({ hasText: 'Test failed' }).waitFor();
    assert.match(await page.locator('.results-box p.msg[role=alert]').textContent(), /^Test failed: answered 500\./);
    await page.getByRole('button', { name: 'Send a test' }).click();
    await page.locator('.results-box p.msg.ok').filter({ hasText: 'Test sent: your server answered 200.' }).waitFor();
    assert.equal(hooks.calls.length, 2);
    assert.equal(JSON.parse(hooks.calls[1].body).type, 'test');

    // A new player is sent to the client's server and shows in the list after a reload.
    await call('POST', '/events', { type: 'start', schema_version: '1', gameId: 'scratch-card', campaignId: id, sessionId: 's2', ts: NOW, locale: 'en' });
    await call('POST', '/leads', { schema_version: '1', gameId: 'scratch-card', campaignId: id, sessionId: 's2', ts: NOW, name: 'Omar Test', phone: '01112345678', consent: true, termsVersion: 'terms_2026_12', marketing: true });
    const second = await call('POST', '/events', { type: 'score', schema_version: '1', gameId: 'scratch-card', campaignId: id, sessionId: 's2', ts: NOW, locale: 'en', value: 1 });
    await handler.postbacks.kick();
    assert.equal(hooks.calls.length, 3);
    const sent = JSON.parse(hooks.calls[2].body);
    assert.deepEqual([sent.type, sent.player.name, sent.voucherCode, sent.locale], ['play.completed', 'Omar Test', second.voucherCode, 'en']);
    await page.reload();
    await page.locator('.results-box').waitFor(); // the campaign that was open stays open
    const rows = page.locator('.deliveries tbody tr');
    await rows.first().waitFor();
    assert.equal(await rows.count(), 3);
    assert.match(await page.locator('.deliveries').textContent(), new RegExp(`Win · ${second.voucherCode}Delivered · answered 200`));
    assert.equal(await page.getByLabel(/^Signing secret/).inputValue(), secret);

    // The developer notes show what is sent and how to check it.
    await page.getByText('For your developer: what we send and how to check it').click();
    assert.match(await page.locator('details.dev').textContent(), /Promoable-Signature: t=…,v1=…[\s\S]*createHmac\('sha256', secret\)/);
    assert.deepEqual((await rows.allTextContents()).map((t) => t.replace(/^.*?12:00/, '')).sort(), [`Test${'Delivered · answered 200'}`, 'TestFailed · answered 500', `Win · ${second.voucherCode}Delivered · answered 200`].sort());
    assert.ok((await noSideways(page)) <= 0, 'no sideways scrolling at 390 px');
    assert.deepEqual(errors, []);
  } finally {
    await ctx.close();
  }
});

test('each game has its own look, and each prize may have a picture: in the live preview at once, saved per game', { skip }, async () => {
  const { ctx, page, errors } = await open('/start/');
  try {
    await signUp(page, { email: 'look@brand.example' });
    await page.waitForURL(/\/account\/$/);
    await page.getByRole('button', { name: 'New campaign' }).click();
    await page.getByLabel('Brand name, as players will see it').waitFor();
    await next(page);
    await page.getByRole('radio', { name: /Spin the Wheel/ }).check();
    await page.getByRole('heading', { name: 'Customize your Spin the Wheel' }).waitFor();
    // Before any prize: the game with sample prizes, so the client sees it while choosing its look; on the
    // Game step the preview opens on the game itself.
    await page.frameLocator('.live-preview iframe').locator('svg.wheel path').first().waitFor({ timeout: 20000 });
    assert.equal(await page.locator('.lp-sample').count(), 1, 'says the prizes are samples');
    await page.getByRole('button', { name: /4 Prizes/ }).click();
    for (const [i, en, ar] of [[0, 'Free coffee', 'قهوة مجانية'], [1, 'Free cake', 'كيكة مجانية']]) {
      await page.getByRole('button', { name: 'Add a prize' }).click();
      await page.getByLabel('Name in English').nth(i).fill(en);
      await page.getByLabel('Name in Arabic').nth(i).fill(ar);
      await page.getByLabel('Chance to win (%)').nth(i).fill('50');
      await page.getByLabel('Prizes per day').nth(i).fill('100');
    }
    await page.getByLabel('Choose a picture for prize 1').setInputFiles({ name: 'cup.png', mimeType: 'image/png', buffer: PNG });
    await page.getByRole('img', { name: 'Picture of prize 1' }).waitFor();
    assert.equal(await page.getByRole('img', { name: 'Picture of prize 2' }).count(), 0);

    await page.getByRole('button', { name: /2 Game/ }).click();
    assert.equal(await page.getByLabel('"Try again" slice code', { exact: true }).count(), 0, 'chances add up to 100%: no "try again" slice');
    await page.getByLabel('Slice for Free coffee code', { exact: true }).fill('#112233');
    await page.getByLabel('Spin length').selectOption('short');
    const frame = () => page.frames().find((f) => /\/play\/spin-the-wheel\//.test(f.url()));
    await (await (async () => { for (let i = 0; i < 100 && !frame(); i++) await page.waitForTimeout(100); return frame(); })())
      .waitForFunction(() => WheelRules.spinMs === 3000 && WheelSkin.slice[0] === '#112233' && /\/prize-[a-z0-9]{6}\?v=\d+$/.test(CONFIG.segments[0].image), null, { timeout: 20000 });
    const game = page.frameLocator('.live-preview iframe');
    await game.locator('svg.wheel path').first().waitFor();
    assert.equal(await game.locator('svg.wheel path').count(), 2, 'one slice per prize');
    assert.equal(await game.locator('svg.wheel path').first().getAttribute('fill'), '#112233');
    assert.equal(await game.locator('svg.wheel image').count(), 1, 'the picture on its slice');

    // Another game keeps its own look; the wheel's is kept for when it comes back.
    await page.getByRole('radio', { name: /Scratch Card/ }).check();
    await page.getByLabel('Coin size').selectOption('large');
    for (let i = 0; i < 100 && !page.frames().some((f) => /\/play\/scratch-card\//.test(f.url())); i++) await page.waitForTimeout(100);
    await page.frames().find((f) => /\/play\/scratch-card\//.test(f.url())).waitForFunction(() => ScratchRules.brush === 32, null, { timeout: 20000 });
    await page.getByLabel('Cover color code', { exact: true }).fill('#222222');
    await next(page);
    await page.getByRole('heading', { name: 'Texts' }).waitFor();
    const setup = (await db.query('SELECT setup FROM client_campaigns ORDER BY created_at DESC LIMIT 1')).rows[0].setup;
    assert.deepEqual(setup.gameSettings, { 'spin-the-wheel': { colors: ['#112233'], spin: 'short' }, 'scratch-card': { coin: 'large', cover: '#222222' } });
    assert.match(setup.prizes[0].key, /^[a-z0-9]{6}$/);
    await page.getByRole('button', { name: /6 Review/ }).click();
    assert.match(await page.locator('.review').textContent(), /LookCover #222222, large coin/);

    // The default saved as itself (6 cards, as the API allows) shows as "6 cards", not as the first option.
    await db.query(`UPDATE client_campaigns SET setup = jsonb_set(setup, '{gameSettings,card-flip}', '{"cards":6}') WHERE id = (SELECT id FROM client_campaigns ORDER BY created_at DESC LIMIT 1)`);
    await page.reload();
    await page.getByRole('button', { name: /2 Game/ }).click();
    await page.getByRole('radio', { name: /Card Flip/ }).check();
    assert.equal(await page.getByLabel('Number of cards').evaluate((el) => el.selectedOptions[0].textContent), '6 cards');
    assert.deepEqual(errors, []);
  } finally {
    await ctx.close();
  }
});
