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

async function context(browser, name, viewport, extra = {}) {
  const ctx = await browser.newContext(Object.assign({ viewport, timezoneId: 'Africa/Cairo', recordVideo: { dir: path.join(OUT, '.raw', name), size: viewport }, acceptDownloads: true }, extra));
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
  const { ctx, page } = await context(browser, 'client', { width: 1280, height: 800 });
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

    await caption(page, '4 · Game: the scratch card, with the brand\'s own cover picture; English and Arabic');
    await page.getByRole('radio', { name: /Scratch Card/ }).check();
    await upload(page, 'Choose a scratch cover', 'cover.png', 'Your scratch cover');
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
    await caption(page, '10 · Live: the game link and the embed code for the brand\'s website and apps');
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
  const { ctx, page } = await context(browser, name, viewport);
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
  const { execFileSync, spawn } = require('node:child_process');
  const adb = (...a) => execFileSync(process.env.ADB || 'adb', a, { encoding: 'utf8' }).trim();
  const pkg = 'com.promoable.sabeel.test';
  adb('shell', 'pm', 'clear', pkg); // a fresh install: no earlier play remembered
  const rec = spawn(process.env.ADB || 'adb', ['shell', 'screenrecord', '--time-limit', '170', '/sdcard/sabeel.mp4']);
  await pause(1000);
  adb('shell', 'am', 'start', '-W', '-n', pkg + '/com.promoable.sabeel.MainActivity');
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
    rec.kill(); await pause(1000);
    adb('pull', '/sdcard/sabeel.mp4', path.join(OUT, '4-android.mp4'));
    console.log('saved 4-android.mp4');
    await device.close().catch(() => {});
  }
}

async function results() {
  const browser = await chromium.launch({ slowMo: 120 });
  const s = load();
  const { ctx, page } = await context(browser, 'results', { width: 1280, height: 800 });
  try {
    await page.goto(`${SITE}/results?key=${s.resultsKey}`);
    await caption(page, '17 · The brand\'s server got one signed postback per play: web, Arabic web, Android and iPhone');
    await pause(7000);
    await page.goto(WEB + '/');
    await page.evaluate((t) => localStorage.setItem('promoable.session', t), s.token);
    await page.goto(WEB + '/account/#' + s.id);
    await page.locator('.results-box').scrollIntoViewIfNeeded();
    await caption(page, '18 · In Promoable: every delivery, and the players as a CSV that opens in Excel with Arabic intact');
    await pause(2500);
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download players (CSV)' }).click()]);
    await file.saveAs(path.join(OUT, 'sabeel-players.csv'));
    await pause(3000);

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
    const site = await ctx.newPage();
    await site.goto(SITE + '/');
    await caption(site, '22 · The brand\'s website while paused: "not available yet"');
    await pause(5000);
    await site.close();
    await caption(page, '23 · Restart: the game plays again');
    await page.getByRole('button', { name: 'Restart game' }).click();
    await page.locator('.banner .status', { hasText: 'Live' }).waitFor();
    await pause(3000);
  } finally {
    await finish(ctx, page, '6-results-and-changes');
    await browser.close();
  }
}

const parts = { client, test: testPostback, web, android, results };
const part = process.argv[2];
if (!parts[part]) { console.error('usage: node record.js ' + Object.keys(parts).join('|')); process.exit(2); }
parts[part]().catch((e) => { console.error(e); process.exit(1); });
