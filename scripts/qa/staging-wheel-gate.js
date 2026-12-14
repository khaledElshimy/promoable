// Hana's staging gate script: Spin the Wheel gate items 1 to 8, plus a smoke check of
// scratch card, pick a gift box and card flip. Runs against the LIVE staging URLs.
//
// Run:  node scripts/qa/staging-wheel-gate.js [outDir]
// Env:  STAGING_BASE (default https://khaledelshimy.github.io/promoable)
//
// Devices are Playwright emulations (viewport, DPR, touch, user agent) in Chromium.
// They are NOT real phones. Real-phone runs go through the cloud device service once
// the founder approves it; this script is the same flow to run there.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { chromium, devices } = require('playwright');

const BASE = (process.env.STAGING_BASE || 'https://khaledelshimy.github.io/promoable').replace(/\/$/, '');
const OUT = path.resolve(process.argv[2] || 'qa-out');
fs.mkdirSync(OUT, { recursive: true });

const DEVICES = [
  { id: 'android-pixel-7', name: 'Pixel 7', os: 'Android' },
  { id: 'android-galaxy-s24', name: 'Galaxy S24', os: 'Android' },
  { id: 'android-galaxy-a55', name: 'Galaxy A55', os: 'Android' },
  { id: 'iphone-15', name: 'iPhone 15', os: 'iOS (emulated in Chromium, not WebKit)' },
];
const LOCALES = ['en', 'ar'];
const EXPECT_TITLE = { en: 'Spin the Wheel', ar: 'أدر العجلة' };

function parseLog(text) {
  return text.trim().split('\n').filter(Boolean).map(l => {
    const i = l.indexOf(' ');
    return { path: l.slice(0, i), body: JSON.parse(l.slice(i + 1)) };
  });
}

async function wheelRun(browser, dev, locale, marketing) {
  const d = devices[dev.name];
  const ctx = await browser.newContext({ ...d, reducedMotion: 'no-preference' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const url = BASE + '/play/spin-the-wheel/' + (locale === 'ar' ? '?locale=ar' : '');
  const resp = await page.goto(url, { waitUntil: 'load' });
  const r = { device: dev.id, os: dev.os, locale, url, status: resp.status(), screens: [], checks: {}, errors };
  const vw = d.viewport.width;
  const h1 = async () => (await page.locator('#app h1').first().textContent()).trim();

  // Item 1 / 2: page, skin, brand, direction
  r.title = await page.title();
  r.dir = await page.evaluate(() => document.documentElement.dir);
  r.lang = await page.evaluate(() => document.documentElement.lang);
  r.brand = (await page.locator('#brand').textContent()).trim();
  r.skin = await page.evaluate(() => CONFIG.skin);
  r.primary = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--primary').trim());
  r.resetLabel = (await page.locator('#reset').textContent()).trim();
  r.qaPanelVisible = await page.locator('details.qa').isVisible();

  // Item 3: screens in order (intro -> lead -> play -> reveal -> thanks)
  r.screens.push('intro: ' + await h1());
  await page.screenshot({ path: path.join(OUT, `wheel-${dev.id}-${locale}-1-intro.png`) });
  await page.click('#go');
  await page.waitForSelector('#nm');
  r.screens.push('lead: ' + await h1());

  // Item 4: consent defaults and validation
  r.checks.termsDefaultUnchecked = !(await page.isChecked('#tc'));
  r.checks.marketingDefaultUnchecked = !(await page.isChecked('#mk'));
  r.termsText = (await page.locator('label.chk').nth(0).textContent()).trim();
  r.marketingText = (await page.locator('label.chk').nth(1).textContent()).trim();
  await page.fill('#nm', locale === 'ar' ? 'هناء اختبار' : 'Hana Test');
  await page.fill('#ph', '01012345678');
  await page.click('form button[type=submit]');
  r.checks.blockedWithoutTerms = (await page.locator('#nm').count()) === 1 && (await page.locator('.err').textContent()).trim().length > 0;
  r.noTermsError = (await page.locator('.err').textContent()).trim();
  await page.fill('#ph', '12345');
  await page.check('#tc');
  await page.click('form button[type=submit]');
  r.checks.blockedBadPhone = (await page.locator('#nm').count()) === 1;
  await page.fill('#ph', '01012345678');
  if (marketing) await page.check('#mk');
  await page.screenshot({ path: path.join(OUT, `wheel-${dev.id}-${locale}-2-form.png`) });
  await page.click('form button[type=submit]');
  await page.waitForSelector('#spin');
  r.screens.push('play: ' + await h1());
  r.checks.langLockedDuringSpin = null;
  await page.click('#spin');
  r.checks.langLockedDuringSpin = await page.locator('#lang').isDisabled();
  await page.waitForSelector('h1.won, .badge:text("🙂")', { timeout: 15000 });
  r.screens.push('reveal: ' + await h1());
  r.won = (await page.locator('h1.won').count()) > 0;
  r.prizeShown = r.won ? (await page.locator('.card p').first().textContent()).trim() : null;
  r.voucherCode = r.won ? (await page.locator('.code').textContent()).trim() : null;
  await page.screenshot({ path: path.join(OUT, `wheel-${dev.id}-${locale}-3-reveal.png`) });
  await page.locator('.card button.btn').last().click();
  await page.waitForFunction(() => /💜/.test(document.querySelector('#app').textContent));
  r.screens.push('thanks: ' + await h1());

  // Item 5: events
  const lines = parseLog(await page.locator('#log').textContent());
  r.eventOrder = lines.map(l => l.path === '/leads' ? 'lead' : l.body.type).join(',');
  const sessions = new Set(lines.map(l => l.body.sessionId));
  r.checks.eventsOk = r.eventOrder === 'start,lead,score,prize,finish'
    && lines.every(l => l.body.gameId === 'spin-the-wheel' && l.body.campaignId === 'demo-spin' && Number.isInteger(l.body.ts))
    && sessions.size === 1;
  const lead = lines.find(l => l.path === '/leads').body;
  r.lead = { consent: lead.consent, termsVersion: lead.termsVersion, marketing: lead.marketing };
  r.checks.leadConsentOk = lead.consent === true && lead.termsVersion === 'terms_2026_12' && lead.marketing === marketing;
  const prize = lines.find(l => l.body.type === 'prize').body;
  r.prizeEvent = { prizeId: prize.prizeId, capped: prize.capped };
  r.checks.prizeMatchesReveal = r.won ? prize.prizeId !== 'none' : prize.prizeId === 'none';
  r.scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  r.checks.noSideScroll = r.scrollWidth <= vw;

  // One play per device
  await page.reload();
  r.replayText = (await page.locator('.card p').first().textContent()).trim();
  r.checks.replayBlocked = /already|من قبل/.test(r.replayText);

  r.checks.titleOk = r.title === EXPECT_TITLE[locale];
  r.checks.dirOk = r.dir === (locale === 'ar' ? 'rtl' : 'ltr') && r.lang === locale;
  r.checks.skinOk = r.skin === 'soft-studio' && r.brand === 'Soft Studio' && r.primary.toUpperCase() === '#6C5CE7';
  r.checks.noErrors = errors.length === 0;
  await ctx.close();
  return r;
}

// Items 6, 7, 8: where the draw runs, odds, caps, codes. Uses the page's own objects.
async function engineChecks(browser) {
  const ctx = await browser.newContext({ ...devices['Pixel 7'] });
  const out = {};
  const page = await ctx.newPage();
  const url = BASE + '/play/spin-the-wheel/';
  await page.goto(url);
  const html = await (await ctx.request.get(url)).text();

  // Item 6: is the weighted table in the public page, and where does the draw run?
  out.weightsInPublicPage = /weight:\s*\d+/.test(html) && /dailyCap:\s*\d+/.test(html);
  out.mockApiInPage = /MODULE 2 mock-api/.test(html);
  out.fetchIsPatched = await page.evaluate(() => !/native code/.test(String(window.fetch)));
  out.drawCallableFromConsole = await page.evaluate(() => typeof MockAPI.engine.draw === 'function');
  const m = html.match(/const SERVER_CONFIG=(\{[\s\S]*?\]\});/);
  const pageCfg = m ? Function('return ' + m[1])() : null;
  const fileCfg = JSON.parse(fs.readFileSync(path.join(__dirname, '../../config/campaign-demo-spin.json'), 'utf8'));
  const pick = c => JSON.stringify({ npw: c.noPrizeWeight, p: c.prizes.map(p => [p.id, p.weight, p.dailyCap, p.voucherPool]) });
  out.pageTableMatchesConfigFile = !!pageCfg && pick(pageCfg) === pick(fileCfg);
  // Odds: 100,000 draws on the page's engine with caps lifted (dailyCap 0 = unlimited), same weights.
  out.odds = await page.evaluate(cfg => {
    cfg = JSON.parse(cfg);
    cfg.prizes.forEach(p => { p.dailyCap = 0; p.voucherPool = null; });
    const e = PrizeEngine.createPrizeEngine(cfg, { store: {} });
    const N = 100000, n = {};
    for (let i = 0; i < N; i++) { const id = e.draw().prizeId; n[id] = (n[id] || 0) + 1; }
    const total = (cfg.noPrizeWeight || 0) + cfg.prizes.reduce((a, p) => a + p.weight, 0);
    const exp = { none: (cfg.noPrizeWeight || 0) / total };
    cfg.prizes.forEach(p => { exp[p.id] = p.weight / total; });
    return Object.keys(exp).map(k => ({ id: k, expected: +(exp[k] * 100).toFixed(2), observed: +((n[k] || 0) / N * 100).toFixed(2) }));
  }, JSON.stringify(fileCfg));
  out.oddsWithin1pt = out.odds.every(o => Math.abs(o.expected - o.observed) <= 1);

  // Item 7: caps. Draw 2,000 times on the page's live engine, count wins per prize.
  const drawMany = n => page.evaluate(n => {
    const c = {}, codes = [];
    for (let i = 0; i < n; i++) { const r = MockAPI.engine.draw(); c[r.prizeId] = (c[r.prizeId] || 0) + 1; if (r.voucherCode) codes.push(r.voucherCode); }
    return { counts: c, codes };
  }, n);
  const tab1 = await drawMany(2000);
  out.capsTab1 = tab1.counts;
  out.cairoDayKey = await page.evaluate(() => PrizeEngine.cairoDayKey(new Date()));
  out.cairoMidnightCheck = await page.evaluate(() => ({
    '2026-12-14T21:59:59Z': PrizeEngine.cairoDayKey(new Date('2026-12-14T21:59:59Z')),
    '2026-12-14T22:00:00Z': PrizeEngine.cairoDayKey(new Date('2026-12-14T22:00:00Z')),
    '2026-12-14T23:59:59Z': PrizeEngine.cairoDayKey(new Date('2026-12-14T23:59:59Z')),
  }));
  // Same browser, reload: do the caps carry over?
  await page.reload();
  const tab2 = await drawMany(2000);
  out.capsAfterReload = tab2.counts;
  // A second phone (new context): does it share caps or codes?
  const ctx2 = await browser.newContext({ ...devices['Galaxy S24'] });
  const p2 = await ctx2.newPage();
  await p2.goto(url);
  const tab3 = await p2.evaluate(n => {
    const c = {}, codes = [];
    for (let i = 0; i < n; i++) { const r = MockAPI.engine.draw(); c[r.prizeId] = (c[r.prizeId] || 0) + 1; if (r.voucherCode) codes.push(r.voucherCode); }
    return { counts: c, codes };
  }, 2000);
  out.capsSecondPhone = tab3.counts;
  const caps = Object.fromEntries(fileCfg.prizes.map(p => [p.id, p.dailyCap]));
  out.capsHeldPerTab = [tab1, tab2, tab3].every(t => Object.keys(caps).every(k => (t.counts[k] || 0) <= caps[k]));
  out.capsSharedAcrossReloadOrPhones = Object.keys(caps).every(k => (tab1.counts[k] || 0) + (tab2.counts[k] || 0) + (tab3.counts[k] || 0) <= caps[k]);

  // Item 8: voucher codes
  const all = [...tab1.codes, ...tab2.codes, ...tab3.codes];
  out.codesIssued = all.length;
  out.codesUnique = new Set(all).size === all.length;
  out.codeFormatOk = all.every(c => /^SPN-[A-Z2-9]{8}$/.test(c));
  out.codeSample = all.slice(0, 3);
  out.uniquenessRegistry = 'issued Set inside the page (per tab), no server registry, no preloaded pool';
  await ctx2.close();
  await ctx.close();
  return out;
}

async function smoke(browser, game, prefix, locale, playFn) {
  const ctx = await browser.newContext({ ...devices['Pixel 7'], reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const url = BASE + '/play/' + game + '/' + (locale === 'ar' ? '?locale=ar' : '');
  const resp = await page.goto(url);
  const r = { game, locale, status: resp.status(), errors };
  try {
    r.dir = await page.evaluate(() => document.documentElement.dir);
    r.title = await page.title();
    await page.click('#go');
    await page.fill('#nm', 'Hana Test');
    await page.fill('#ph', '01012345678');
    await page.check('#tc');
    await page.click('form button[type=submit]');
    await page.waitForSelector('#pill');
    await playFn(page);
    await page.waitForSelector('h1.won, .card .badge:text("🙂")', { timeout: 10000 });
    r.won = (await page.locator('h1.won').count()) > 0;
    r.code = r.won ? (await page.locator('.code').textContent()).trim() : null;
    r.codeOk = !r.won || new RegExp('^' + prefix + '-[A-Z2-9]{8}$').test(r.code);
    await page.screenshot({ path: path.join(OUT, `smoke-${game}-${locale}.png`) });
    await page.locator('.card button.btn').last().click();
    await page.waitForSelector('.card h1');
    const lines = parseLog(await page.locator('#log').textContent());
    r.eventOrder = lines.map(l => l.path === '/leads' ? 'lead' : l.body.type).join(',');
    r.scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    r.pass = r.status === 200 && r.dir === (locale === 'ar' ? 'rtl' : 'ltr') && r.eventOrder === 'start,lead,score,prize,finish' && r.codeOk && r.scrollWidth <= 412 && errors.length === 0;
  } catch (e) {
    r.pass = false; r.failure = e.message.split('\n')[0];
  }
  await ctx.close();
  return r;
}

const PLAY = {
  'scratch-card': async page => {
    await page.waitForSelector('#all:not([disabled])');
    const box = await page.locator('.sc canvas').boundingBox();
    await page.mouse.move(box.x + 4, box.y + 4); await page.mouse.down();
    for (let y = 8; y < box.height; y += 16) {
      await page.mouse.move(box.x + 4, box.y + y, { steps: 2 });
      await page.mouse.move(box.x + box.width - 4, box.y + y, { steps: 8 });
      if (await page.locator('.sc canvas.gone').count()) break;
    }
    await page.mouse.up();
    await page.waitForSelector('.sc canvas.gone', { timeout: 5000 });
  },
  'pick-a-gift-box': async page => { await page.locator('.box').nth(1).click(); await page.click('#open'); },
  'card-flip': async page => { await page.locator('.cd').nth(2).click(); await page.click('#see'); },
};
const PREFIX = { 'scratch-card': 'SCR', 'pick-a-gift-box': 'GFT', 'card-flip': 'FLP' };

(async () => {
  const browser = await chromium.launch();
  const started = new Date().toISOString();
  const wheel = [];
  let i = 0;
  for (const dev of DEVICES) for (const locale of LOCALES) {
    try { wheel.push(await wheelRun(browser, dev, locale, (i++ % 2) === 1)); }
    catch (e) { wheel.push({ device: dev.id, locale, failure: e.message.split('\n')[0] }); }
  }
  const engine = await engineChecks(browser);
  const smokeRuns = [];
  for (const g of Object.keys(PLAY)) for (const l of LOCALES) smokeRuns.push(await smoke(browser, g, PREFIX[g], l, PLAY[g]));
  await browser.close();
  const result = { base: BASE, started, finished: new Date().toISOString(), wheel, engine, smoke: smokeRuns };
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(result, null, 2));
  for (const r of wheel) console.log('wheel', r.device, r.locale, r.failure || Object.entries(r.checks).filter(([, v]) => v === false).map(([k]) => k).join(',') || 'all checks true', r.won ? r.voucherCode : 'no prize');
  console.log('engine', JSON.stringify(engine));
  for (const s of smokeRuns) console.log('smoke', s.game, s.locale, s.pass ? 'PASS' : 'FAIL', s.failure || '', s.eventOrder || '');
})();
