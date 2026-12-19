// Unit tests for web/play/pick-a-gift-box on the shared engine and config v1. Run: npm test (in this folder)
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const GAME = path.resolve(__dirname, '..');
const ROOT = path.resolve(GAME, '../../..');
const ENGINE_FILE = path.join(ROOT, 'web/play/shared-engine/prize-engine.js');
const PE = require(ENGINE_FILE);
const page = fs.readFileSync(path.join(GAME, 'index.html'), 'utf8');
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/campaign-demo-gift-box.json'), 'utf8'));
const grab = (re) => { const m = page.match(re); assert.ok(m, 'not found in page: ' + re); return m[1]; };
const SERVER = JSON.parse(grab(/const SERVER_CONFIG=(\{.*\});\n/));
const PUBLIC = JSON.parse(grab(/const CONFIG=(\{.*\});\n/));
const GAME_TEXT = JSON.parse(grab(/const GAME_TEXT=(\{.*\});\n/));
const seq = (...xs) => { let i = 0; return () => xs[Math.min(i++, xs.length - 1)]; };

test('page embeds an exact copy of shared-engine/prize-engine.js', () => {
  const mod = fs.readFileSync(ENGINE_FILE, 'utf8').trimEnd();
  const a = page.indexOf('/* BEGIN shared-engine/prize-engine.js');
  const b = page.indexOf('/* END shared-engine/prize-engine.js */');
  assert.ok(a > 0 && b > a, 'engine markers missing');
  assert.equal(page.slice(a, b + '/* END shared-engine/prize-engine.js */'.length), mod);
});

test('campaign config file is valid config v1 for this game', () => {
  assert.deepEqual(PE.validateConfig(config), []);
  assert.equal(config.gameId, 'pick-a-gift-box');
  assert.equal(config.configVersion, '1');
  assert.equal(config.termsVersion, 'terms_2026_12');
  for (const k of ['title', 'intro', 'thankYou']) assert.ok(config.content[k].en && config.content[k].ar, 'content.' + k);
  assert.equal(config.leadForm.consentRequired, true);
});

test('server config in the page matches the config file', () => {
  assert.deepEqual(PE.validateConfig(SERVER), []);
  for (const k of ['configVersion', 'campaignId', 'gameId', 'termsVersion', 'brand', 'prizes']) assert.deepEqual(SERVER[k], config[k], k);
});

test('public config has no weights or caps, and labels match the config', () => {
  assert.equal(PUBLIC.gameId, config.gameId);
  assert.equal(PUBLIC.campaignId, config.campaignId);
  assert.deepEqual(PUBLIC.locales, ['en', 'ar']);
  assert.equal(PUBLIC.skin, 'soft-studio');
  assert.deepEqual(PUBLIC.prizes, config.prizes.map(p => ({ id: p.id, label: p.label })));
  assert.ok(!/"weight"|"dailyCap"|"voucherPool"/.test(JSON.stringify(PUBLIC)));
  assert.ok(PUBLIC.prizes.some(p => p.id === 'none'));
});

test('English and Arabic game text have the same keys and no empty strings', () => {
  assert.deepEqual(Object.keys(GAME_TEXT.ar).sort(), Object.keys(GAME_TEXT.en).sort());
  for (const l of ['en', 'ar']) for (const [k, v] of Object.entries(GAME_TEXT[l])) assert.ok(v.trim(), l + '.' + k);
  assert.ok(/[؀-ۿ]/.test(GAME_TEXT.ar.title), 'Arabic title is Arabic');
});

test('one draw per play: rand is called once and a capped prize is "none" with no redraw', () => {
  let calls = 0;
  const store = {};
  const e = PE.createPrizeEngine(config, { rand: () => { calls++; return 0; }, store, takeVoucher: () => 'X' });
  const cap = config.prizes[0].dailyCap;
  for (let i = 0; i < cap; i++) assert.equal(e.draw().prizeId, config.prizes[0].id);
  calls = 0;
  const r = e.draw();
  assert.equal(calls, 1);
  assert.equal(r.prizeId, 'none');
  assert.equal(r.capped, true);
});

test('odds follow the weights within 2% over 20,000 draws (caps off)', () => {
  const c = JSON.parse(JSON.stringify(config));
  c.prizes.forEach(p => { p.dailyCap = 0; });
  const e = PE.createPrizeEngine(c, { store: {} });
  const n = 20000, got = {};
  for (let i = 0; i < n; i++) { const r = e.draw(); got[r.prizeId] = (got[r.prizeId] || 0) + 1; }
  const total = c.prizes.reduce((s, p) => s + p.weight, 0);
  for (const p of c.prizes) assert.ok(Math.abs((got[p.id] || 0) / n - p.weight / total) < 0.02, p.id + ' share');
});

test('daily caps hold over 2,000 plays in one Cairo day', () => {
  const store = {};
  const e = PE.createPrizeEngine(config, { store, now: () => Date.UTC(2026, 11, 20, 10), takeVoucher: () => 'X' });
  for (let i = 0; i < 2000; i++) e.draw();
  for (const p of config.prizes) if (p.dailyCap > 0) assert.ok(e.wonToday(p.id) <= p.dailyCap, p.id);
});

test('empty voucher pool gives "none", capped', () => {
  const e = PE.createPrizeEngine(config, { rand: seq(0), store: {}, takeVoucher: () => null });
  const r = e.draw();
  assert.equal(r.prizeId, 'none');
  assert.equal(r.capped, true);
});

test('prize event has the v1 envelope', () => {
  const ev = PE.prizeEvent({ gameId: config.gameId, campaignId: config.campaignId, sessionId: 's', ts: 1765000000000.7 }, { prizeId: 'p1', capped: false });
  assert.deepEqual(ev, { type: 'prize', schema_version: '1', gameId: 'pick-a-gift-box', campaignId: config.campaignId, sessionId: 's', ts: 1765000000000, prizeId: 'p1', capped: false });
});

test('page uses the Soft Studio tokens and supports right-to-left', () => {
  assert.ok(page.includes('MODULE skin-pack/soft-studio.css v1.0.0'));
  assert.ok(page.includes('--primary:#6C5CE7') && page.includes('--prize:#F5B841'));
  assert.ok(page.includes('h.dir=I18N.locale==="ar"?"rtl":"ltr"'));
  assert.ok(page.includes('IBM Plex Sans Arabic'));
  assert.ok(/<\/html>\s*$/.test(page));
  const urls = page.match(/https?:\/\/[^"'\s)]+/g) || [];
  for (const u of urls) assert.ok(/^https:\/\/fonts\.(googleapis|gstatic)\.com/.test(u), 'external request: ' + u);
});
