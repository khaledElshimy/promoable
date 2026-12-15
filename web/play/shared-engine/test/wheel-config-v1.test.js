// Sprint 80 t3: every wheel config copy is config v1 and they all agree.
// Run: node --test web/play/shared-engine/test/
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PE = require('../prize-engine.js');

const ROOT = path.resolve(__dirname, '../../../..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const json = (p) => JSON.parse(read(p));
const SOURCE = json('config/campaign-demo-spin.json');

function serverConfigFromPage() {
  const m = read('web/play/spin-the-wheel/index.html').match(/const SERVER_CONFIG=(\{[\s\S]*?\]\});/);
  assert.ok(m, 'SERVER_CONFIG found in the wheel page');
  return Function('return ' + m[1])();
}

test('staging mock-api/campaign-demo-spin.json is valid config v1', () => {
  assert.deepEqual(PE.validateConfig(json('mock-api/campaign-demo-spin.json')), []);
});

test('staging mock-api config is the same as config/campaign-demo-spin.json', () => {
  assert.deepEqual(json('mock-api/campaign-demo-spin.json'), SOURCE);
});

test('no wheel config uses old fields (odds, vouchers list, game, language, dates)', () => {
  for (const f of ['config/campaign-demo-spin.json', 'mock-api/campaign-demo-spin.json', 'config/fixtures/wheel-five-prizes.json']) {
    const c = json(f);
    for (const k of ['game', 'language', 'dates', 'playLimit']) assert.ok(!(k in c), f + ' has old field ' + k);
    for (const p of c.prizes) for (const k of ['odds', 'vouchers', 'probability']) assert.ok(!(k in p), f + ' ' + p.id + ' has old field ' + k);
  }
});

test('wheel page prize rules match the source config (weights, caps, noPrizeWeight)', () => {
  const s = serverConfigFromPage();
  assert.equal(s.noPrizeWeight, SOURCE.noPrizeWeight);
  assert.equal(s.gameId, SOURCE.gameId);
  assert.equal(s.termsVersion, SOURCE.termsVersion);
  const pick = (ps) => ps.map((p) => ({ id: p.id, weight: p.weight, dailyCap: p.dailyCap, voucherPool: p.voucherPool, label: p.label }));
  assert.deepEqual(pick(s.prizes), pick(SOURCE.prizes));
});

test('source config no-prize share is exactly noPrizeWeight / total (200 of 1000)', () => {
  let none = 0;
  for (let i = 0; i < 1000; i++) {
    const e = PE.createPrizeEngine(SOURCE, { rand: () => i / 1000, store: {} });
    if (e.draw().prizeId === 'none') none++;
  }
  assert.equal(none, 200);
});

test('source config caps reset at 00:00 Cairo, not 00:00 UTC (EGP 100 voucher, cap 5)', () => {
  const store = {};
  let t = Date.UTC(2026, 11, 15, 21, 0, 0); // 23:00 Cairo, 15 Dec
  const eng = PE.createPrizeEngine(SOURCE, { rand: () => 0.99, now: () => t, store });
  for (let i = 0; i < 5; i++) assert.equal(eng.draw().prizeId, 'p4');
  assert.equal(eng.draw().capped, true);
  t = Date.UTC(2026, 11, 15, 21, 59, 59); // 23:59:59 Cairo
  assert.equal(eng.draw().capped, true);
  t = Date.UTC(2026, 11, 15, 22, 0, 0); // 00:00 Cairo, 16 Dec
  assert.equal(eng.draw().prizeId, 'p4');
});

test('config format doc documents noPrizeWeight and the Cairo midnight reset', () => {
  const doc = read('config/CONFIG_FORMAT_V1.md');
  assert.match(doc, /noPrizeWeight/);
  assert.match(doc, /00:00 Cairo/);
});
