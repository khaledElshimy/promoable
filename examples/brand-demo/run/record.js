'use strict';
// Records the whole Promoable experience with the Sabeel Cafe test brand, on staging, in parts:
//   node record.js client     sign up, brand the game in six steps (live preview), launch, set the postback
//   node record.js test       send a test postback to the brand's server and show it arrived
//   node record.js web        two players on the brand's website: English, then Arabic (plus already played)
//   node record.js android    one player in the Android app (emulator running, app installed)
//   node record.js results    the brand's results page, the players CSV, a live text edit, a held prize change, pause
// Needs Playwright (npm install --no-save playwright@1). Videos go to OUT (default ./recordings).
// STATE (a JSON file outside the repo) keeps the test account, campaign id and postback secret between parts.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { chromium, _android } = require('playwright');

const WEB = process.env.PROMOABLE_WEB || 'https://promoable-web-staging.onrender.com';
const SITE = process.env.BRAND_SITE || 'https://sabeel-cafe-test.onrender.com';
const OUT = process.env.OUT || path.join(process.cwd(), 'recordings');
const STATE = process.env.STATE || path.join(OUT, '.state.json');
const BRAND = path.join(__dirname, '..', 'brand');
const C = JSON.parse(fs.readFileSync(path.join(BRAND, 'campaign.json'), 'utf8'));
fs.mkdirSync(OUT, { recursive: true });
const load = () => (fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : {});
const keep = (o) => fs.writeFileSync(STATE, JSON.stringify(Object.assign(load(), o), null, 2), { mode: 0o600 });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// A caption at the bottom of the recording, so the video explains itself. Not part of any page.
async function caption(page, text) {
  await page.evaluate((t) => {
    let el = document.getElementById('rec-caption');
    if (!el) {
      el = document.createElement('div'); el.id = 'rec-caption';
      el.style.cssText = 'position:fixed;left:12px;right:12px;bottom:12px;z-index:2147483647;pointer-events:none;background:rgba(20,22,26,.88);color:#fff;font:600 15px/1.35 system-ui,sans-serif;padding:10px 14px;border-radius:10px;text-align:center;direction:ltr';
      document.documentElement.append(el);
    }
    el.textContent = t;
  }, text).catch(() => {});
}

// Whose view the video shows (top corner), and the postback secret blurred on every Promoable page.
const VIEW = { marketer: ['Marketer · Promoable account', '#E85D4A'], player: ['Player', '#2F7A68'], brand: ['Sabeel\'s server', '#8A4B2A'], sheet: ['Marketer · the CSV file', '#3B5BA9'] };
function marks(view) {
  const [label, color] = VIEW[view] || ['', ''];
  return `addEventListener('DOMContentLoaded',()=>{const st=document.createElement('style');st.textContent='#pb-secret{filter:blur(6px)}';document.head.append(st);
${label ? `const b=document.createElement('div');b.id='rec-view';b.textContent=${JSON.stringify(label)};b.style.cssText='position:fixed;top:8px;left:8px;z-index:2147483647;pointer-events:none;background:${color};color:#fff;font:700 13px/1 system-ui,sans-serif;padding:7px 11px;border-radius:999px;box-shadow:0 2px 8px rgba(0,0,0,.25);direction:ltr';if(window===top)document.documentElement.append(b);` : ''}})`;
}
async function context(browser, name, viewport, extra = {}, view = '') {
  const ctx = await browser.newContext(Object.assign({ viewport, timezoneId: 'Africa/Cairo', recordVideo: { dir: path.join(OUT, '.raw', name), size: viewport }, acceptDownloads: true }, extra));
  await ctx.addInitScript(marks(view));
  const page = await ctx.newPage();
  page.setDefaultTimeout(90000);
  return { ctx, page };
}
async function finish(ctx, page, name) {
  const v = page.video();
  await ctx.close();
  if (v) fs.renameSync(await v.path(), path.join(OUT, name + '.webm'));
  console.log('saved', name + '.webm');
}
const next = (page) => page.getByRole('button', { name: 'Save and continue' }).click();
const upload = async (page, label, file, alt) => {
  await page.getByLabel(label).setInputFiles(path.join(BRAND, file));
  if (alt) await page.getByRole('img', { name: alt }).waitFor();
};

async function client() {
  const browser = await chromium.launch({ slowMo: 120 });
  const { ctx, page } = await context(browser, 'client', { width: 1280, height: 800 }, {}, 'marketer');
  const email = `sabeel-${Date.now().toString(36)}@example.com`;
  const password = crypto.randomBytes(12).toString('base64url');
  keep({ email, password });
  try {
    await page.goto(WEB + '/');
    await caption(page, '1 · A marketer at Sabeel Cafe (a test brand) opens Promoable and clicks Get started');
    await pause(2500);
    await page.getByRole('link', { name: 'Get started' }).first().click();
    await page.getByLabel('Full name').waitFor();
    await caption(page, '2 · Create an account: name, company, work email, password, terms');
    await page.getByLabel('Full name').fill('Sara Sabeel (test)');
    await page.getByLabel('Company or agency').fill(C.company);
    await page.getByLabel('Work email').fill(email);
    await page.getByLabel(/^Password/).fill(password);
    await page.getByLabel(/I agree to the/).check();
    await pause(800);
    await page.getByRole('button', { name: 'Create my account' }).click();
    await page.getByRole('button', { name: 'New campaign' }).click();
    await page.getByLabel('Brand name, as players will see it').waitFor();

    await caption(page, '3 · Brand: name, colours, light background, logo and a background image. The live preview updates as you type');
    await page.getByLabel('Brand name, as players will see it').fill(C.brand.name);
    await page.getByLabel('Main color code').fill(C.brand.color);
    await page.getByLabel('Second color code').fill(C.brand.accent);
    await page.getByLabel('Background color code').fill(C.brand.background);
    await page.locator('.logo-row input[type=file]').first().setInputFiles(path.join(BRAND, 'logo.png'));
    await page.getByRole('img', { name: /^Logo of/ }).waitFor();
    await upload(page, 'Choose a background image', 'background.jpg', 'Your background image');
    await pause(2000);
    await next(page);

    await caption(page, '4 · Game: the scratch card. Each game has its own look; the preview shows the game screen');
    await page.getByRole('radio', { name: /Scratch Card/ }).check();
    const look = C.looks['scratch-card'];
    await page.getByRole('heading', { name: 'Customize your Scratch Card' }).scrollIntoViewIfNeeded();
    await pause(2000);
    await caption(page, '4a · The cover: Sabeel\'s own picture, and the words printed on it in English and Arabic');
    await upload(page, 'Choose a scratch cover', look.images.cover, 'Your scratch cover');
    await page.getByLabel('Text on the cover in English').fill(look.settings.coverText.en);
    await page.getByLabel('Text on the cover in Arabic').fill(look.settings.coverText.ar);
    await pause(2500);
    await caption(page, `4b · Scratching: the prize shows by itself after ${look.settings.reveal}%, with a large coin`);
    await page.getByLabel(/^How much to scratch/).fill(String(look.settings.reveal));
    await page.getByLabel('Coin size').selectOption({ label: 'Large' });
    await pause(2500);
    await caption(page, '4c · Under the cover: a background picture behind the prize');
    await upload(page, 'Choose a scratch card background', look.images.card, 'Your scratch card background');
    await pause(4000);
    await next(page);

    await caption(page, '5 · Texts in English: the preview shows them before saving');
    const en = C.texts.en, ar = C.texts.ar;
    await page.getByLabel('Title in English', { exact: true }).fill(C.intro.title.en);
    await page.getByLabel('Line under the title in English', { exact: true }).fill(C.intro.text.en);
    await page.getByLabel('Start button in English', { exact: true }).fill(en.start);
    await page.getByLabel('Form title in English', { exact: true }).fill(en.formTitle);
    await page.getByLabel('Title when they win in English', { exact: true }).fill(en.won);
    await page.getByLabel('Thank-you line for winners in English', { exact: true }).fill(en.thanksWon);
    await page.getByLabel('Thank-you line for everyone else in English', { exact: true }).fill(en.thanksLost);
    await page.getByLabel('Terms link in English', { exact: true }).fill(SITE + C.termsPath.en);
    await pause(3000);
    await caption(page, '6 · Switch to Arabic: the boxes and the preview turn right to left');
    await page.getByRole('radiogroup', { name: 'Text language' }).getByRole('radio', { name: 'العربية' }).click();
    await page.getByLabel('Title in Arabic', { exact: true }).fill(C.intro.title.ar);
    await page.getByLabel('Line under the title in Arabic', { exact: true }).fill(C.intro.text.ar);
    await page.getByLabel('Start button in Arabic', { exact: true }).fill(ar.start);
    await page.getByLabel('Form title in Arabic', { exact: true }).fill(ar.formTitle);
    await page.getByLabel('Title when they win in Arabic', { exact: true }).fill(ar.won);
    await page.getByLabel('Thank-you line for winners in Arabic', { exact: true }).fill(ar.thanksWon);
    await page.getByLabel('Thank-you line for everyone else in Arabic', { exact: true }).fill(ar.thanksLost);
    await page.getByLabel('Terms link in Arabic', { exact: true }).fill(SITE + C.termsPath.ar);
    await pause(4000);
    await next(page);

    await caption(page, '7 · Prizes: a chance and a daily limit for each; the rest of the plays win nothing');
    for (const [i, p] of C.prizes.entries()) {
      await page.getByRole('button', { name: 'Add a prize' }).click();
      await page.getByLabel('Name in English').nth(i).fill(p.name.en);
      await page.getByLabel('Name in Arabic').nth(i).fill(p.name.ar);
      await page.getByLabel('Chance to win (%)').nth(i).fill(String(p.chance));
      await page.getByLabel('Prizes per day').nth(i).fill(String(p.dailyCap));
    }
    await pause(1500);
    await caption(page, '7a · A picture for each prize: it shows next to the name when a player wins');
    for (const [i, p] of C.prizes.entries()) {
      if (!p.picture) continue;
      await page.getByLabel('Choose a picture for prize ' + (i + 1)).setInputFiles(path.join(BRAND, p.picture));
      await page.getByRole('img', { name: 'Picture of prize ' + (i + 1) }).waitFor();
      await pause(800);
    }
    await pause(2500);
    await next(page);
    await caption(page, '8 · Dates the game runs (Cairo time)');
    await page.getByLabel('Start date').fill(C.startDate);
    await page.getByLabel('End date').fill(C.endDate);
    await pause(1500);
    await next(page);

    await caption(page, '9 · Review, then Launch: the game plays for real at once');
    await page.getByRole('heading', { name: 'Check and launch' }).waitFor();
    await pause(3000);
    await page.getByRole('button', { name: 'Launch game' }).click();
    await page.locator('.banner .status', { hasText: 'Live' }).waitFor();
    const id = (await page.evaluate(() => location.hash)).slice(1);
    const link = await page.locator('#live-link').inputValue();
    await page.locator('.live-box').scrollIntoViewIfNeeded();
    await caption(page, '10 · Live: one game link per game, for the brand\'s website and apps');
    await pause(4000);

    await caption(page, '11 · Results: the brand\'s server address for a signed postback per play');
    await page.locator('.results-box').scrollIntoViewIfNeeded();
    await page.getByLabel('Your server address (https)').fill(SITE + '/promoable/postback');
    await page.getByRole('button', { name: 'Save address' }).click();
    await page.locator('.results-box p.msg.ok').filter({ hasText: 'Saved.' }).waitFor();
    const secret = await page.getByLabel(/^Signing secret/).inputValue();
    await pause(3000);
    const token = await page.evaluate(() => localStorage.getItem('promoable.session'));
    keep({ id, link, secret, token, resultsKey: load().resultsKey || crypto.randomBytes(9).toString('base64url') });
    console.log('campaign', id, link);
  } finally {
    await finish(ctx, page, '1-client-setup');
    await browser.close();
  }
}

// The account page, already signed in (the token from the client part).
async function account(browser, name, viewport) {
  const s = load();
  const { ctx, page } = await context(browser, name, viewport, {}, 'marketer');
  await page.goto(WEB + '/');
  await page.evaluate((t) => localStorage.setItem('promoable.session', t), s.token);
  await page.goto(WEB + '/account/#' + s.id);
  await page.locator('.banner .status').waitFor();
  return { ctx, page, s };
}

async function testPostback() {
  const browser = await chromium.launch({ slowMo: 120 });
  const { ctx, page, s } = await account(browser, 'test', { width: 1280, height: 800 });
  try {
    await page.locator('.results-box').scrollIntoViewIfNeeded();
    await caption(page, '12 · The brand\'s developer put the secret in their server. Send a test postback');
    await pause(1500);
    for (let i = 0; i < 4; i++) {
      await page.getByRole('button', { name: 'Send a test' }).click();
      const m = page.locator('.results-box p.msg').last();
      await m.waitFor();
      await pause(1500);
      if (/answered 200/.test(await m.textContent())) break;
      await pause(8000); // the free test server may still be waking up
    }
    await pause(2500);
    const health = await (await fetch(SITE + '/health')).json();
    if (health.secret) {
      await page.goto(`${SITE}/results?key=${s.resultsKey}`);
      await caption(page, '13 · On the brand\'s server: the test arrived, and its signature checks out');
    } else {
      await caption(page, '13 · The brand\'s server answered 200: the test arrived (it checks signatures once its secrets are set)');
    }
    await pause(5000);
  } finally {
    await finish(ctx, page, '2-test-postback');
    await browser.close();
  }
}

// Plays once in the game inside a page (the brand's site or an app's web view).
// How each game is played once the form is sent (the same steps as the games' own tests).
const DRAW = {
  'scratch-card': async (page, game) => {
    const canvas = game.locator('.sc canvas');
    await game.locator('#all:not([disabled])').waitFor();
    const box = await canvas.boundingBox();
    if (box) { // scratch by hand for the video, then reveal the rest
      await page.mouse.move(box.x + 20, box.y + 20); await page.mouse.down();
      for (let k = 0; k < 4; k++) { await page.mouse.move(box.x + box.width - 20, box.y + 30 + k * 25, { steps: 12 }); await page.mouse.move(box.x + 20, box.y + 45 + k * 25, { steps: 12 }); }
      await page.mouse.up();
    }
    await pause(800);
    if (await game.locator('#all:not([disabled])').count()) await game.locator('#all').click();
  },
  'spin-the-wheel': async (page, game) => { await game.locator('#spin').click(); },
  'card-flip': async (page, game) => { await game.locator('.cd').nth(2).click(); await pause(700); await game.locator('#see').click(); },
  'pick-a-gift-box': async (page, game) => { await game.locator('.box').nth(1).click(); await pause(700); await game.locator('#open').click(); },
};
const HOW = { 'scratch-card': 'scratch the brand\'s cover', 'spin-the-wheel': 'spin the wheel', 'card-flip': 'pick a card and flip it', 'pick-a-gift-box': 'pick a gift box and open it' };

// One play: tap the game's button on the brand's page, play it in the pop-up, and let the pop-up close.
async function play(page, { id, name, phone, locale, label }) {
  phone = process.env.PHONE_OVERRIDE || phone; // rehearsals use a spare test number
  await caption(page, `${label}: four buttons, one Promoable game each. Tap "${C.games[id].button.en}"`);
  await pause(2000);
  await page.locator(`.games button[data-game="${id}"]`).click();
  const game = page.frameLocator('#pop iframe');
  const start = game.locator('#go');
  await start.waitFor({ timeout: 120000 });
  await caption(page, `${label}: the game opens in a pop-up, in Sabeel's colours, logo and texts`);
  await pause(3000);
  await start.click();
  await caption(page, `${label}: the lead form, with the required terms consent and the optional offers box`);
  await game.locator('#nm').fill(name);
  await game.locator('#ph').fill(phone);
  await game.locator('#tc').check();
  await pause(1500);
  await game.locator('form button[type=submit]').click();
  await caption(page, `${label}: ${HOW[id]}`);
  await DRAW[id](page, game);
  await game.locator('h1').filter({ hasText: locale === 'ar' ? /مبروك|ليس هذه المرة/ : /You won|Not this time/ }).first().waitFor();
  await caption(page, `${label}: the prize the server drew, with a unique code`);
  await pause(4000);
  await game.locator('#app .btn').last().click();
  await caption(page, `${label}: thank you. The game tells the page it is done, so the pop-up closes by itself`);
  await page.waitForFunction(() => !document.getElementById('pop').open, null, { timeout: 15000 });
  await caption(page, `${label}: back on Sabeel's page; the button shows the game was played`);
  await pause(3000);
}

// The website: an English player tries two games, an Arabic player the other two, then comes back.
async function web() {
  const browser = await chromium.launch({ slowMo: 80 });
  const plan = { en: [0, ['scratch-card', 'spin-the-wheel']], ar: [1, ['card-flip', 'pick-a-gift-box']] };
  for (const locale of ['en', 'ar']) {
    const [i, games] = plan[locale];
    const { ctx, page } = await context(browser, 'web-' + locale, { width: 390, height: 844 }, { isMobile: true, hasTouch: false });
    try {
      await page.goto(SITE + (locale === 'ar' ? '/ar' : '/'));
      const label = locale === 'ar' ? '14b · Arabic website' : '14a · Brand website';
      for (const id of games) await play(page, { id, name: C.testPlayers[i].name, phone: C.testPlayers[i].phone, locale, label });
      await page.locator(`.games button[data-game="${games[0]}"]`).click();
      await page.frameLocator('#pop iframe').locator('#showprize, #app h1').first().waitFor();
      await caption(page, `${label}: opening a played game again shows "already played", with the prize; the pop-up stays open`);
      await pause(4500);
      await page.locator('#pop .x').click();
      await pause(1500);
    } finally {
      await finish(ctx, page, `3-web-${locale}`);
    }
  }
  await browser.close();
}

// The Android app: the screen is recorded on the emulator, and the app's web view is driven from
// here through its debug port (debug builds only) with Playwright's Android driver.
async function android() {
  const { execFileSync } = require('node:child_process');
  // On some Macs an adb call is now and then killed (signal 9) for no reason of its own: try it again.
  const adb = (...a) => {
    for (let i = 0; ; i++) {
      try { return execFileSync(process.env.ADB || 'adb', a, { encoding: 'utf8' }).trim(); } catch (e) { if (e.signal !== 'SIGKILL' || i >= 4) throw e; }
    }
  };
  const pkg = 'com.promoable.sabeel.test';
  adb('shell', 'pm', 'clear', pkg); // a fresh install: no earlier play remembered
  // The screen recorder runs on the device on its own, so a dropped adb connection cannot stop it half-way.
  adb('shell', 'rm -f /sdcard/sabeel.mp4; nohup screenrecord --time-limit 170 /sdcard/sabeel.mp4 >/dev/null 2>&1 &');
  await pause(1500);
  adb('shell', 'am', 'start', '-n', pkg + '/com.promoable.sabeel.MainActivity'); // no -W: the web view is waited for below
  const [device] = await _android.devices();
  if (!device) throw new Error('no Android device: start the emulator first');
  const page = await (await device.webView({ pkg }, { timeout: 60000 })).page();
  await page.waitForURL(SITE + '/**', { timeout: 60000 });
  page.setDefaultTimeout(120000);
  const p = C.testPlayers[2];
  try {
    await play(page, { id: 'pick-a-gift-box', name: p.name, phone: p.phone, locale: 'en', label: '15 · Android app' });
  } finally {
    await pause(1500);
    try { adb('shell', 'pkill', '-2', 'screenrecord'); } catch {}
    for (let i = 0; i < 30; i++) { // the file is only complete once screenrecord has exited
      let up = ''; try { up = adb('shell', 'pidof', 'screenrecord'); } catch {}
      if (!up) break; await pause(500);
    }
    await pause(1000);
    const size = Number(adb('shell', 'stat', '-c', '%s', '/sdcard/sabeel.mp4') || 0);
    if (!size) throw new Error('the screen recording on the device is empty');
    adb('pull', '/sdcard/sabeel.mp4', path.join(OUT, '4-android.mp4'));
    console.log('saved 4-android.mp4');
    await device.close().catch(() => {});
  }
}

async function results() {
  const browser = await chromium.launch({ slowMo: 120 });
  const s = load();
  const srv = await context(browser, 'server', { width: 1280, height: 800 }, {}, 'brand');
  try {
    await srv.page.goto(`${SITE}/results?key=${s.resultsKey}`);
    await caption(srv.page, '17 · Sabeel\'s server: one signed postback per play, from the website, the Arabic website, Android and iPhone');
    await pause(8000);
  } finally {
    await finish(srv.ctx, srv.page, '6-server-summary');
  }
  const { ctx, page } = await context(browser, 'results', { width: 1280, height: 800 }, {}, 'marketer');
  try {
    await page.goto(WEB + '/');
    await page.evaluate((t) => localStorage.setItem('promoable.session', t), s.token);
    await page.goto(WEB + '/account/#' + s.id);
    await page.locator('.results-box').scrollIntoViewIfNeeded();
    await caption(page, '18 · In Promoable: every delivery to Sabeel\'s server, and the scratch card\'s players as a CSV (each game has its own)');
    await pause(2500);
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download players (CSV)' }).click()]);
    await file.saveAs(path.join(OUT, 'sabeel-players.csv'));
    await pause(2000);
  } finally {
    await finish(ctx, page, '6-results');
  }
  await sheet(browser, path.join(OUT, 'sabeel-players.csv'));
  await browser.close();
}

// Sets the scratch card's English start button through the API (the account page does the same).
async function setStart(s, text) {
  const API = process.env.PROMOABLE_API || 'https://promoable-api-staging.onrender.com';
  const h = { Authorization: 'Bearer ' + s.token, 'Content-Type': 'application/json' };
  const c = await (await fetch(`${API}/client/campaigns/${s.id}`, { headers: h })).json();
  c.setup.texts.en.start = text;
  const r = await fetch(`${API}/client/campaigns/${s.id}`, { method: 'PUT', headers: h, body: JSON.stringify({ setup: c.setup }) });
  if (!r.ok) console.error('could not put the start button back:', r.status);
}

// Running the campaign after launch: a live text change, a prize change for review, pause and restart.
async function changes() {
  const browser = await chromium.launch({ slowMo: 120 });
  const s = load();
  const { ctx, page } = await context(browser, 'changes', { width: 1280, height: 800 }, {}, 'marketer');
  try {
    await page.goto(WEB + '/');
    await page.evaluate((t) => localStorage.setItem('promoable.session', t), s.token);
    await page.goto(WEB + '/account/#' + s.id);
    await page.locator('.banner .status').waitFor();
    await caption(page, '19 · A live text change shows on the game at once');
    await page.getByRole('button', { name: /3 Texts/ }).click();
    await page.getByLabel('Start button in English', { exact: true }).fill('Scratch to win');
    await pause(2500);
    await page.getByRole('button', { name: 'Save and continue' }).click();
    await page.locator('p.msg.ok').waitFor();
    await pause(2500);

    await caption(page, '20 · A prize change waits for Promoable\'s team; players keep the current chances');
    await page.getByRole('button', { name: /4 Prizes/ }).click();
    await page.getByLabel('Chance to win (%)').first().fill('35');
    await page.getByRole('button', { name: 'Save and continue' }).click();
    await page.locator('.banner.pending').waitFor();
    await page.locator('.banner.pending').scrollIntoViewIfNeeded();
    await pause(4000);
    await caption(page, '21 · The client can withdraw it (here) or the team approves it with the admin token');
    await page.getByRole('button', { name: 'Withdraw these changes' }).click();
    await page.locator('p.msg.ok', { hasText: 'withdrawn' }).waitFor();
    await pause(2500);

    await caption(page, '22 · Pause: new plays stop at once');
    await page.locator('.live-box').scrollIntoViewIfNeeded();
    await page.getByRole('button', { name: 'Pause game' }).click();
    await page.locator('.banner .status', { hasText: 'Paused' }).waitFor();
    await pause(2000);
    await page.goto(SITE + '/'); // same tab, so it is in the video
    await page.locator('.games button[data-game="scratch-card"]').click();
    await page.frameLocator('#pop iframe').locator('#msg, #app').first().waitFor();
    await pause(1500);
    await caption(page, '22 · Sabeel\'s website while paused: the scratch card says it is not available yet');
    await pause(5000);
    await page.goto(WEB + '/account/#' + s.id);
    await page.locator('.banner .status', { hasText: 'Paused' }).waitFor();
    await caption(page, '23 · Restart: the game plays again');
    await page.getByRole('button', { name: 'Restart game' }).click();
    await page.locator('.banner .status', { hasText: 'Live' }).waitFor();
    await pause(3000);
  } finally {
    await finish(ctx, page, '7-changes');
    await setStart(s, C.texts.en.start); // put the start button back, off camera
    await browser.close();
  }
}


// The marketer's account after launch: the four live games, the game link (client id + game id), when to close a pop-up,
// and where results go (postback address, the secret blurred, the deliveries).
async function tour() {
  const browser = await chromium.launch({ slowMo: 100 });
  const s = load();
  const { ctx, page } = await context(browser, 'tour', { width: 1280, height: 800 }, {}, 'marketer');
  try {
    await page.goto(WEB + '/');
    await page.evaluate((t) => localStorage.setItem('promoable.session', t), s.token);
    await page.goto(WEB + '/account/');
    await page.locator('ul.camps li').first().waitFor();
    await caption(page, 'Sabeel\'s account: four live campaigns, one per game, set up as in the video before (the other three are copies with their own texts)');
    await pause(6000);
    await page.locator('ul.camps li').filter({ hasText: /scratch/i }).getByRole('button', { name: 'Manage' }).click().catch(() => page.locator('ul.camps li').first().getByRole('button', { name: 'Manage' }).click());
    await page.locator('.live-box').waitFor();
    await page.locator('.live-box').scrollIntoViewIfNeeded();
    await caption(page, 'The game link: Sabeel\'s client id, then the game id. Sabeel opens it in an iframe on the website and in a WebView in the apps');
    await pause(6000);
    await caption(page, 'One link per game: change the game id at the end (scratch-card, spin-the-wheel, card-flip, pick-a-gift-box) to open another of Sabeel\'s games');
    await pause(6000);
    await page.locator('.live-box details summary').first().click();
    await caption(page, 'For pop-ups: the game says each step, and when it is done, so the page knows when to close it');
    await pause(6000);
    await page.locator('.results-box').scrollIntoViewIfNeeded();
    await caption(page, 'Results: Sabeel\'s server address gets one signed POST per play. The signing secret stays on their server (blurred here)');
    await pause(6000);
  } finally {
    await finish(ctx, page, '1b-account-tour');
    await browser.close();
  }
}

// Each of the other three games in its own look: the Game step of each campaign, with the preview on the game screen.
const LOOK_SAYS = {
  'spin-the-wheel': 'The wheel: a colour and a picture per prize slice, a "try again" slice, a long spin, the logo in the middle',
  'card-flip': 'Card flip: six cards, Sabeel\'s card back picture, a cream front, a slow flip',
  'pick-a-gift-box': 'Gift box: four boxes in four colours, large, with a shake before they open',
};
async function looks() {
  const API = process.env.PROMOABLE_API || 'https://promoable-api-staging.onrender.com';
  const browser = await chromium.launch({ slowMo: 100 });
  const s = load();
  const me = await (await fetch(API + '/me', { headers: { Authorization: 'Bearer ' + s.token } })).json();
  const { ctx, page } = await context(browser, 'looks', { width: 1280, height: 800 }, {}, 'marketer');
  try {
    await page.goto(WEB + '/');
    await page.evaluate((t) => localStorage.setItem('promoable.session', t), s.token);
    await caption(page, 'Sabeel\'s other three games: each campaign has its own look, set in its Game step');
    await pause(2500);
    for (const game of Object.keys(LOOK_SAYS)) {
      const cc = me.campaigns.find((x) => x.setup && x.setup.game === game && x.status === 'live');
      if (!cc) { console.log('no live campaign for', game); continue; }
      await page.goto(WEB + '/account/#' + cc.id);
      await page.reload(); // a new #id alone does not open another campaign
      await page.locator('.banner .status').waitFor();
      await page.getByRole('button', { name: /2 Game/ }).click();
      const h = page.getByRole('heading', { name: /^Customize your/ });
      await h.waitFor();
      await h.scrollIntoViewIfNeeded();
      await caption(page, LOOK_SAYS[game]);
      await page.frameLocator('.live-preview iframe').locator('#app').waitFor();
      await pause(4000);
      await page.mouse.wheel(0, 380);
      await pause(4500);
    }
  } finally {
    await finish(ctx, page, '1c-game-looks');
    await browser.close();
  }
}

// The player and Sabeel's server at the same moment, recorded side by side: the play on the left,
// the postback arriving on the right a few seconds after the result shows.
async function live() {
  const locale = process.env.LOCALE === 'ar' ? 'ar' : 'en';
  const games = locale === 'ar' ? ['card-flip', 'pick-a-gift-box'] : ['scratch-card', 'spin-the-wheel'];
  const who = C.testPlayers[locale === 'ar' ? 1 : 0];
  const s = load();
  const browser = await chromium.launch({ slowMo: 80 });
  const H = 844;
  const p = await context(browser, 'live-player-' + locale, { width: 390, height: H }, { isMobile: true }, 'player');
  const b = await context(browser, 'live-brand-' + locale, { width: 890, height: H }, {}, 'brand');
  try {
    await b.ctx.addInitScript(`addEventListener('DOMContentLoaded',()=>{const st=document.createElement('style');st.textContent='main{max-width:none}tbody tr:first-child{background:#fff4d1}table{font-size:12px}';document.head.append(st)})`);
    await b.page.goto(`${SITE}/results?key=${s.resultsKey}`);
    await caption(b.page, 'Sabeel\'s server: the postbacks it received (refreshes every 5 seconds)');
    await p.page.goto(SITE + (locale === 'ar' ? '/ar' : '/'));
    const label = locale === 'ar' ? 'Arabic website' : 'Brand website';
    for (const id of games) await play(p.page, { id, name: who.name, phone: who.phone, locale, label });
    await caption(p.page, `${label}: the code the player got is the code Sabeel's server just received`);
    await pause(7000);
  } finally {
    await finish(p.ctx, p.page, `3-live-player-${locale}`);
    await finish(b.ctx, b.page, `3-live-brand-${locale}`);
    await browser.close();
  }
}

// The downloaded CSV, opened as a sheet: the real file's rows and columns, each column explained.
const COLS = {
  created_at_cairo: 'when the player sent the form (Cairo time)', name: 'the name they typed, Arabic kept as Arabic', phone: 'their mobile, in +20 format',
  terms_consent: 'they accepted the terms (required)', terms_version: 'which terms text they accepted', marketing_consent: 'they asked for offers (optional)',
  prize_id: 'the prize they won (p1, p2, p3) or none', voucher_code: 'their unique code, the same one sent in the postback',
};
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
async function sheet(browser, file) {
  const rows = parseCsv(fs.readFileSync(file, 'utf8')); // exactly as in the file
  const { ctx, page } = await context(browser, 'sheet', { width: 1280, height: 800 }, {}, 'sheet');
  try {
    const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    const letters = rows[0].map((_, i) => String.fromCharCode(65 + i));
    await page.setContent(`<!DOCTYPE html><html><head><meta charset="utf-8"><style>
body{margin:0;font:13px/1.3 -apple-system,system-ui,sans-serif;background:#fff}.bar{background:#1F6E43;color:#fff;padding:12px 16px 10px 140px;font-weight:600}
.bar small{opacity:.85;font-weight:400;margin-left:10px}.wrap{overflow:auto;height:calc(100vh - 150px)}table{border-collapse:collapse}
td,th{border:1px solid #d9d9d9;padding:5px 9px;white-space:nowrap}th{background:#f3f3f3;color:#555;font-weight:500}tr.h td{font-weight:700;background:#fafafa}
td.n,th.n{background:#f3f3f3;color:#777;text-align:center;min-width:28px}.on{background:#fff4c2!important;outline:2px solid #E9B44C}
.explain{position:fixed;left:0;right:0;bottom:56px;padding:10px 16px;font:600 16px/1.4 system-ui;background:#eef6f0;border-top:1px solid #cfe5d6;color:#1F3B2C}
</style></head><body><div class="bar">${esc(path.basename(file))}<small>downloaded from Promoable: ${rows.length - 1} player${rows.length === 2 ? '' : 's'}, ${rows[0].length} columns, UTF-8 so Excel shows Arabic</small></div>
<div class="wrap"><table><tr><th class="n"></th>${letters.map((l) => `<th>${l}</th>`).join('')}</tr>
${rows.map((r, i) => `<tr class="${i === 0 ? 'h' : ''}"><td class="n">${i + 1}</td>${r.map((c, j) => `<td data-col="${j}" ${/[\u0600-\u06FF]/.test(c) ? 'dir="rtl"' : ''}>${esc(c)}</td>`).join('')}</tr>`).join('')}</table></div>
<div class="explain" id="ex">One row per player who sent the form, oldest first.</div></body></html>`);
    await caption(page, '18b · The players file as a sheet: the same file a marketer opens in Excel or Google Sheets');
    await pause(5000);
    for (let j = 0; j < rows[0].length; j++) {
      await page.evaluate(([j, text]) => {
        document.querySelectorAll('.on').forEach((e) => e.classList.remove('on'));
        document.querySelectorAll(`td[data-col="${j}"]`).forEach((e) => e.classList.add('on'));
        document.getElementById('ex').textContent = text;
      }, [j, `${String.fromCharCode(65 + j)} · ${rows[0][j]}: ${COLS[rows[0][j]] || ''}`]);
      await pause(2600);
    }
    await page.evaluate(() => { document.querySelectorAll('.on').forEach((e) => e.classList.remove('on')); document.getElementById('ex').textContent = 'Every voucher code here was also sent to Sabeel\'s server in the postback, so staff can check a code at the counter.'; });
    await pause(5000);
  } finally {
    await finish(ctx, page, '6a-csv-sheet');
  }
}

async function sheetOnly() { const browser = await chromium.launch(); try { await sheet(browser, process.env.CSV || path.join(OUT, 'sabeel-players.csv')); } finally { await browser.close(); } }
async function restore() { await setStart(load(), C.texts.en.start); }
const parts = { restore, sheet: sheetOnly, client, looks, tour, test: testPostback, web, live, android, results, changes };
const part = process.argv[2];
if (!parts[part]) { console.error('usage: node record.js ' + Object.keys(parts).join('|')); process.exit(2); }
parts[part]().catch((e) => { console.error(e); process.exit(1); });
