// Shared helpers for the Spin the Wheel browser tests.
// They open the real index.html in headless Chromium and talk to its built-in mock API
// (MODULE 2) with the same event envelope the game sends: schema_version "1", gameId and integer ts (config v1).
// Math.random and Date.now are made controllable before the page loads, so a test can pick
// which wheel entry the prize engine lands on and what time it is in Cairo.
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { createRequire } from 'node:module';

export const PAGE = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'index.html')).href;
export const GAME_ID = 'spin-the-wheel';
export const CAMPAIGN_ID = 'demo-spin';

// SERVER_CONFIG in index.html: noPrizeWeight 200, p1 300, p2 250, p3 200, p4 50 (total 1000).
// rand x picks r = floor(x * 1000): 0-199 no prize, 200-499 p1, 500-749 p2, 750-949 p3, 950-999 p4.
export const RAND = { noPrize: 0.1, p1: 0.2, p4: 0.96 };
export const P4_DAILY_CAP = 5;

// Local install first; then a global one (NODE_PATH), which only require() looks at.
let pw = null;
try { pw = await import('playwright'); } catch {
  try { pw = createRequire(import.meta.url)('playwright'); } catch { pw = null; }
}
export const skip = pw ? false : 'playwright is not installed (npm install --no-save playwright@1)';

const INIT = () => {
  window.__now = null; window.__r = null; window.__calls = 0;
  const realNow = Date.now.bind(Date);
  Date.now = () => (window.__now == null ? realNow() : window.__now);
  const realRandom = Math.random;
  Math.random = () => { window.__calls++; return window.__r == null ? realRandom() : window.__r; };
};

export async function openPage(t, { locale = 'en' } = {}) {
  const browser = await pw.chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  await context.addInitScript(INIT);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(PAGE + (locale === 'ar' ? '?locale=ar' : ''));
  await page.waitForSelector('#go');
  return { page, errors };
}

export const setRand = (page, x) => page.evaluate((v) => { window.__r = v; }, x);
export const setNow = (page, ms) => page.evaluate((v) => { window.__now = v; }, ms);

// One play through the mock API: lead with consent, then the "score" event that draws the prize.
// Returns { prizeId, voucherCode, capped, randCalls } where randCalls counts Math.random during the draw.
export function apiPlay(page) {
  return page.evaluate(async ({ GAME_ID, CAMPAIGN_ID }) => {
    const sessionId = crypto.randomUUID();
    const post = (p, body) => fetch(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
    await post('/leads', { schema_version: '1', campaignId: CAMPAIGN_ID, gameId: GAME_ID, sessionId, ts: Date.now(), consent: true, termsVersion: 'terms_2026_12' });
    window.__calls = 0;
    const r = await post('/events', { type: 'score', schema_version: '1', gameId: GAME_ID, campaignId: CAMPAIGN_ID, sessionId, ts: Date.now(), value: 1 });
    return { prizeId: r.prizeId, voucherCode: r.voucherCode, capped: r.capped, randCalls: window.__calls };
  }, { GAME_ID, CAMPAIGN_ID });
}

// A full play through the real screens: start, lead form, spin, prize reveal.
// Returns the reveal heading and the "prize" event the page sent.
export async function uiPlay(page) {
  await page.click('#go');
  await page.fill('#nm', 'Test Player');
  await page.fill('#ph', '01012345678');
  await page.check('#tc');
  await page.click('form button[type=submit]');
  await page.waitForSelector('#spin');
  await page.click('#spin');
  await page.waitForSelector('.card .badge + h1', { timeout: 15000 });
  const heading = (await page.textContent('#app h1')).trim();
  const events = await page.evaluate(() => MockAPI.store.map((e) => ({ ...e })));
  const prizeEvent = events.filter((e) => e.type === 'prize').pop();
  const dir = await page.evaluate(() => document.documentElement.dir);
  return { heading, prizeEvent, events, dir };
}

export function assertEnvelope(assert, ev) {
  assert.ok(ev, 'a prize event was sent');
  assert.equal(ev.schema_version, '1', 'schema_version is "1"');
  assert.equal(ev.gameId, GAME_ID);
  assert.equal(ev.campaignId, CAMPAIGN_ID);
  assert.ok(Number.isInteger(ev.ts), 'ts is an integer epoch ms: ' + ev.ts);
}
