// Browser check for web/play/pick-a-gift-box in English and Arabic. Needs Playwright with Chromium.
// Run: npm run e2e (in this folder). Plays intro -> lead form -> game -> reveal -> thank-you on a 390x844 phone screen.
'use strict';
const path = require('node:path');
const { chromium } = require('playwright');

const FILE = 'file://' + path.resolve(__dirname, '../index.html');
const GAME = 'pick-a-gift-box';

async function play(page) {
  if (GAME === 'scratch-card') {
    await page.waitForSelector('#all:not([disabled])');
    const box = await page.locator('.sc canvas').boundingBox();
    // Scratch row by row, like a finger, until the page reveals the prize at 60%.
    await page.mouse.move(box.x + 4, box.y + 4);
    await page.mouse.down();
    for (let y = 8; y < box.height; y += 16) {
      await page.mouse.move(box.x + 4, box.y + y, { steps: 2 });
      await page.mouse.move(box.x + box.width - 4, box.y + y, { steps: 8 });
      if (await page.locator('.sc canvas.gone').count()) break;
    }
    await page.mouse.up();
    await page.waitForSelector('.sc canvas.gone', { timeout: 5000 });
  } else if (GAME === 'pick-a-gift-box') {
    await page.locator('.box').nth(1).click();
    await page.click('#open');
  } else {
    await page.locator('.cd').nth(2).click();
    await page.click('#see');
  }
}

(async () => {
  const browser = await chromium.launch();
  const failures = [];
  for (const locale of ['en', 'ar']) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: locale === 'ar' ? 'reduce' : 'no-preference' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(FILE + (locale === 'ar' ? '?locale=ar' : ''));
    const fail = m => failures.push(locale + ': ' + m);
    const dir = await page.evaluate(() => document.documentElement.dir);
    if (dir !== (locale === 'ar' ? 'rtl' : 'ltr')) fail('dir is ' + dir);
    await page.click('#go');
    await page.fill('#nm', locale === 'ar' ? 'هالة أحمد' : 'Hana Test');
    await page.fill('#ph', '01012345678');
    await page.check('#tc');
    await page.click('form button[type=submit]');
    await page.waitForSelector('#pill');
    await play(page);
    await page.waitForSelector('h1.won, .card .badge:text("🙂")', { timeout: 10000 });
    const won = await page.locator('h1.won').count();
    const code = won ? await page.locator('.code').textContent() : null;
    if (won && !/^GFT-[A-Z2-9]{8}$/.test(code)) fail('bad voucher code ' + code);
    await page.locator('.card button.btn').last().click();
    await page.waitForSelector('.card h1');
    const log = await page.locator('#log').textContent();
    const lines = log.trim().split('\n').map(l => { const i = l.indexOf(' '); return { path: l.slice(0, i), body: JSON.parse(l.slice(i + 1)) }; });
    const order = lines.map(l => l.path === '/leads' ? 'lead' : l.body.type).join(',');
    if (order !== 'start,lead,score,prize,finish') fail('event order ' + order);
    for (const l of lines) {
      if (l.body.gameId !== GAME) fail('event without gameId ' + JSON.stringify(l.body));
      if (!Number.isInteger(l.body.ts)) fail('ts not integer');
      if (l.body.schema_version !== '1') fail('post without schema_version "1": ' + l.path + ' ' + (l.body.type || ''));
    }
    const prize = lines.find(l => l.body.type === 'prize').body;
    if (typeof prize.capped !== 'boolean' || !prize.prizeId) fail('prize event shape');
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    if (sw > 390) fail('horizontal scroll ' + sw);
    // After a reload there is no Start button. A winner sees the same prize and code again;
    // anyone else sees "already played".
    await page.reload();
    await page.waitForSelector('#app .card');
    if (await page.locator('#go').count()) fail('replay not blocked: Start button shown');
    if (won) {
      // A winner first sees "already played" with a Show my prize button, then the same code.
      const first = await page.locator('.card p').first().textContent();
      if (!/already|من قبل/.test(first)) fail('no already-played screen: ' + first);
      if (await page.locator('.code').count()) fail('prize shown before Show my prize');
      await page.click('#showprize');
      await page.waitForSelector('.code');
      const codeAgain = await page.locator('.code').textContent().catch(() => null);
      if (codeAgain !== code) fail('prize not shown again after reload: ' + codeAgain);
    } else {
      const again = await page.locator('.card p').first().textContent();
      if (!/already|من قبل/.test(again)) fail('replay not blocked: ' + again);
    }
    if (errors.length) fail('script errors: ' + errors.join(' | '));
    console.log(locale + ': ' + (won ? 'won ' + prize.prizeId + ' ' + code : 'no prize') + ', events ' + order + ', scrollWidth ' + sw + ', errors ' + errors.length);
    await ctx.close();
  }
  await browser.close();
  if (failures.length) { console.error('E2E FAILED\n - ' + failures.join('\n - ')); process.exit(1); }
  console.log('E2E passed for ' + GAME + ' (en and ar)');
})();
