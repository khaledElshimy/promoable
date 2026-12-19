// Validation test for config/fixtures/wheel-five-prizes.json (config format v1).
// Run: cd web/play/shared-engine && npm test
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PE = require('../prize-engine.js');

const ROOT = path.resolve(__dirname, '../../../..');
const FIXTURE = path.join(ROOT, 'config/fixtures/wheel-five-prizes.json');
const PREVIEW = path.join(ROOT, 'web/play/spin-the-wheel/fixtures/five-prizes.html');
const load = () => JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
const seq = (...xs) => { let i = 0; return () => xs[Math.min(i++, xs.length - 1)]; };

test('fixture passes the config v1 validator', () => {
  assert.deepEqual(PE.validateConfig(load()), []);
});

test('wheel game, exactly five prizes with unique ids', () => {
  const c = load();
  assert.equal(c.gameId, 'spin-the-wheel');
  assert.equal(c.prizes.length, 5);
  assert.equal(new Set(c.prizes.map((p) => p.id)).size, 5);
  assert.ok(!c.prizes.some((p) => p.id === PE.NONE), 'no-prize is set by noPrizeWeight, not a "none" entry');
});

test('weights, noPrizeWeight and dailyCap are whole numbers', () => {
  const c = load();
  assert.ok(Number.isInteger(c.noPrizeWeight) && c.noPrizeWeight > 0, 'noPrizeWeight must be a whole number above 0');
  for (const p of c.prizes) {
    assert.ok(Number.isInteger(p.weight) && p.weight > 0, p.id + ' weight');
    assert.ok(Number.isInteger(p.dailyCap) && p.dailyCap > 0, p.id + ' dailyCap must be set (not unlimited)');
    for (const k of ['odds', 'probability', 'chance']) assert.ok(!(k in p), p.id + ' must not use ' + k);
  }
  const total = c.noPrizeWeight + c.prizes.reduce((s, p) => s + p.weight, 0);
  assert.equal(total, 1000, 'weights add up to 1000 so each weight reads as chance per 1000 spins');
});

test('vouchers and discounts only, each with its own voucher pool', () => {
  const c = load();
  const pools = c.prizes.map((p) => p.voucherPool);
  assert.ok(pools.every((x) => typeof x === 'string' && x.length), 'every prize needs a voucherPool');
  assert.equal(new Set(pools).size, 5, 'pools are not shared');
  for (const p of c.prizes) {
    assert.match(p.label.en, /(voucher|discount)$/i, p.id + ' en label');
    assert.match(p.label.ar, /(قسيمة|خصم)/, p.id + ' ar label');
  }
});

test('labels and content in English and Arabic', () => {
  const c = load();
  for (const k of ['title', 'intro', 'thankYou']) {
    assert.ok(c.content[k].en && c.content[k].ar, 'content.' + k);
  }
  assert.ok(c.leadForm.consentRequired === true && c.leadForm.consentText.ar);
});

test('engine draws every prize at its weight boundary', () => {
  const c = load();
  const total = 1000;
  // r = floor(x * 1000): 0..399 none, 400..649 disc10, 650..799 disc20, 800..899 voucher50, 900..969 voucher100, 970..999 disc50
  const cases = [[0, 'none'], [399, 'none'], [400, 'disc10'], [649, 'disc10'], [650, 'disc20'], [800, 'voucher50'], [900, 'voucher100'], [969, 'voucher100'], [970, 'disc50'], [999, 'disc50']];
  for (const [r, want] of cases) {
    const e = PE.createPrizeEngine(c, { rand: () => r / total, store: {} });
    assert.equal(e.draw().prizeId, want, 'r=' + r);
  }
});

test('capped prize gives no prize, with no redraw', () => {
  const c = load();
  const now = Date.UTC(2026, 11, 20, 10, 0, 0);
  const e = PE.createPrizeEngine(c, { rand: () => 0.98, now: () => now, store: {} });
  for (let i = 0; i < 3; i++) assert.equal(e.draw().prizeId, 'disc50');
  const r = e.draw();
  assert.equal(r.prizeId, 'none');
  assert.equal(r.capped, true);
  assert.equal(r.drawnId, 'disc50');
});

test('empty voucher pool gives no prize', () => {
  const e = PE.createPrizeEngine(load(), { rand: seq(0.5), store: {}, takeVoucher: () => null });
  const r = e.draw();
  assert.equal(r.prizeId, 'none');
  assert.equal(r.reason, 'poolEmpty');
});

test('preview page embeds the same fixture', () => {
  const html = fs.readFileSync(PREVIEW, 'utf8');
  const m = html.match(/<script type="application\/json" id="fixture">([\s\S]*?)<\/script>/);
  assert.ok(m, 'preview page has the fixture block');
  assert.deepEqual(JSON.parse(m[1]), load());
});
