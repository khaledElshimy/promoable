// Unit tests for shared-engine/prize-engine.js. Run: node --test web/play/shared-engine/test/
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PE = require('../prize-engine.js');

const ROOT = path.resolve(__dirname, '../../../..');

function cfg(over) {
  return Object.assign({
    configVersion: '1', campaignId: 'c1', gameId: 'spin-the-wheel', termsVersion: 'terms_2026_12',
    brand: { name: 'Brand', logoUrl: '', primaryColor: '#6C5CE7', secondaryColor: null },
    noPrizeWeight: 0,
    prizes: [{ id: 'a', label: { en: 'A', ar: 'أ' }, weight: 1, dailyCap: 2, voucherPool: null }],
  }, over || {});
}
// rand that always returns the given values in order
const seq = (...xs) => { let i = 0; return () => xs[Math.min(i++, xs.length - 1)]; };

// 2026-12-14 23:59:59 Cairo = 21:59:59 UTC (Cairo is UTC+2 in December)
const BEFORE_MIDNIGHT = Date.UTC(2026, 11, 14, 21, 59, 59);
const CAIRO_MIDNIGHT = Date.UTC(2026, 11, 14, 22, 0, 0);
const UTC_MIDNIGHT = Date.UTC(2026, 11, 15, 0, 0, 0);

test('cairoDayKey uses Africa/Cairo, not UTC', () => {
  assert.equal(PE.cairoDayKey(BEFORE_MIDNIGHT), '2026-12-14');
  assert.equal(PE.cairoDayKey(CAIRO_MIDNIGHT), '2026-12-15');
  // At 23:30 UTC on the 14th it is already the 15th in Cairo
  assert.equal(PE.cairoDayKey(Date.UTC(2026, 11, 14, 23, 30)), '2026-12-15');
});

test('daily cap resets at 00:00 Cairo time', () => {
  let t = BEFORE_MIDNIGHT;
  const e = PE.createPrizeEngine(cfg(), { rand: () => 0, now: () => t, store: {} });
  assert.equal(e.draw().prizeId, 'a');
  assert.equal(e.draw().prizeId, 'a');
  const capped = e.draw();
  assert.equal(capped.prizeId, 'none');
  assert.equal(capped.capped, true);
  t = CAIRO_MIDNIGHT; // new Cairo day, two hours before UTC midnight
  const r = e.draw();
  assert.equal(r.prizeId, 'a');
  assert.equal(r.capped, false);
  assert.equal(e.wonToday('a'), 1);
});

test('cap does NOT reset at UTC midnight when the Cairo day has not changed', () => {
  let t = CAIRO_MIDNIGHT;
  const e = PE.createPrizeEngine(cfg(), { rand: () => 0, now: () => t, store: {} });
  e.draw(); e.draw();
  t = UTC_MIDNIGHT; // 02:00 Cairo, same Cairo day
  assert.equal(e.draw().capped, true);
});

test('daily cap resets at 00:00 Cairo summer time (UTC+3, Egypt DST)', () => {
  // July: Cairo is UTC+3, so midnight Cairo is 21:00 UTC, not 22:00 UTC
  const SUMMER_BEFORE = Date.UTC(2026, 6, 14, 20, 59, 59);
  const SUMMER_MIDNIGHT = Date.UTC(2026, 6, 14, 21, 0, 0);
  assert.equal(PE.cairoDayKey(SUMMER_BEFORE), '2026-07-14');
  assert.equal(PE.cairoDayKey(SUMMER_MIDNIGHT), '2026-07-15');
  let t = SUMMER_BEFORE;
  const e = PE.createPrizeEngine(cfg(), { rand: () => 0, now: () => t, store: {} });
  e.draw(); e.draw();
  assert.equal(e.draw().capped, true);
  t = SUMMER_MIDNIGHT;
  assert.equal(e.draw().prizeId, 'a');
});

test('store is shared between engine instances and only keeps today', () => {
  const store = {};
  const now = () => BEFORE_MIDNIGHT;
  PE.createPrizeEngine(cfg(), { rand: () => 0, now, store }).draw();
  PE.createPrizeEngine(cfg(), { rand: () => 0, now, store }).draw();
  assert.equal(store.day, '2026-12-14');
  assert.deepEqual(store.counts, { a: 2 });
  assert.equal(PE.createPrizeEngine(cfg(), { rand: () => 0, now, store }).draw().capped, true);
});

test('noPrizeWeight adds a no-prize share before the prizes', () => {
  const c = cfg({ noPrizeWeight: 3, prizes: [{ id: 'a', label: { en: 'A', ar: 'أ' }, weight: 1, dailyCap: 0, voucherPool: null }] });
  // total 4: r=0..2 no prize, r=3 prize a
  const e = PE.createPrizeEngine(c, { rand: seq(0, 0.5, 0.74, 0.75, 0.99), now: () => BEFORE_MIDNIGHT });
  const ids = [1, 2, 3, 4, 5].map(() => e.draw());
  assert.deepEqual(ids.map((r) => r.prizeId), ['none', 'none', 'none', 'a', 'a']);
  assert.ok(ids.slice(0, 3).every((r) => r.capped === false && r.prize === null));
});

test('noPrizeWeight odds are close to weight / total over many draws', () => {
  const c = cfg({ noPrizeWeight: 600, prizes: [{ id: 'a', label: { en: 'A', ar: 'أ' }, weight: 400, dailyCap: 0, voucherPool: null }] });
  let s = 42; const rand = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
  const e = PE.createPrizeEngine(c, { rand, now: () => BEFORE_MIDNIGHT });
  let none = 0; for (let i = 0; i < 20000; i++) if (e.draw().prizeId === 'none') none++;
  assert.ok(Math.abs(none / 20000 - 0.6) < 0.02, 'no-prize share ' + none / 20000);
});

test('dailyCap 0 means unlimited', () => {
  const c = cfg({ prizes: [{ id: 'a', label: { en: 'A', ar: 'أ' }, weight: 1, dailyCap: 0, voucherPool: null }] });
  const e = PE.createPrizeEngine(c, { rand: () => 0, now: () => BEFORE_MIDNIGHT });
  for (let i = 0; i < 500; i++) assert.equal(e.draw().prizeId, 'a');
});

test('no redraw on a capped prize: rand is called once per play and result is no prize', () => {
  const c = cfg({ noPrizeWeight: 1, prizes: [
    { id: 'big', label: { en: 'Big', ar: 'كبير' }, weight: 1, dailyCap: 1, voucherPool: null },
    { id: 'small', label: { en: 'Small', ar: 'صغير' }, weight: 98, dailyCap: 0, voucherPool: null }] });
  let calls = 0;
  const rand = () => { calls++; return 0.01; }; // total 100 -> r=1 -> "big"
  const e = PE.createPrizeEngine(c, { rand, now: () => BEFORE_MIDNIGHT });
  assert.equal(e.draw().prizeId, 'big');
  calls = 0;
  const r = e.draw();
  assert.equal(calls, 1, 'engine must not draw a second time');
  assert.equal(r.prizeId, 'none');
  assert.equal(r.capped, true);
  assert.equal(r.drawnId, 'big');
  assert.equal(r.reason, 'dailyCap');
  assert.equal(e.wonToday('small'), 0, 'capped play must not fall through to another prize');
});

test('empty voucher pool gives no prize, capped, no redraw, cap not counted', () => {
  const c = cfg({ prizes: [{ id: 'a', label: { en: 'A', ar: 'أ' }, weight: 1, dailyCap: 5, voucherPool: 'pool_a' }] });
  const codes = ['C1'];
  const e = PE.createPrizeEngine(c, { rand: () => 0, now: () => BEFORE_MIDNIGHT, takeVoucher: () => codes.shift() || null });
  const first = e.draw();
  assert.equal(first.voucherCode, 'C1');
  const second = e.draw();
  assert.equal(second.prizeId, 'none');
  assert.equal(second.capped, true);
  assert.equal(second.reason, 'poolEmpty');
  assert.equal(e.wonToday('a'), 1);
});

test('a "none" prize entry (config v1 style) is a no-prize result, never capped', () => {
  const c = cfg({ prizes: [{ id: 'none', label: { en: 'Try again', ar: 'حاول مرة أخرى' }, weight: 5, dailyCap: 0, voucherPool: null }] });
  const r = PE.createPrizeEngine(c, { rand: () => 0, now: () => BEFORE_MIDNIGHT }).draw();
  assert.equal(r.prizeId, 'none'); assert.equal(r.capped, false); assert.equal(r.prize, null);
});

test('rand returning 1 or NaN does not crash or pick past the end', () => {
  const e = PE.createPrizeEngine(cfg({ prizes: [{ id: 'a', label: { en: 'A', ar: 'أ' }, weight: 1, dailyCap: 0, voucherPool: null }] }), { rand: seq(1, NaN), now: () => BEFORE_MIDNIGHT });
  assert.equal(e.draw().prizeId, 'a');
  assert.equal(e.draw().prizeId, 'a');
});

test('valid config has no problems', () => {
  assert.deepEqual(PE.validateConfig(cfg()), []);
  assert.deepEqual(PE.validateConfig(cfg({ noPrizeWeight: undefined })), []);
});

test('brand is validated', () => {
  const has = (c, msg) => assert.ok(PE.validateConfig(c).some((e) => e.includes(msg)), msg + ' -> ' + PE.validateConfig(c).join(' | '));
  has(cfg({ brand: undefined }), 'brand is required');
  has(cfg({ brand: null }), 'brand is required');
  has(cfg({ brand: { primaryColor: '#fff' } }), 'brand.name is required');
  has(cfg({ brand: { name: '  ', primaryColor: '#fff' } }), 'brand.name is required');
  has(cfg({ brand: { name: 'B', primaryColor: 'purple' } }), 'brand.primaryColor');
  has(cfg({ brand: { name: 'B', primaryColor: '#fff', secondaryColor: 'red' } }), 'brand.secondaryColor');
  has(cfg({ brand: { name: 'B', primaryColor: '#fff', logoUrl: 'javascript:alert(1)' } }), 'brand.logoUrl');
  assert.deepEqual(PE.validateConfig(cfg({ brand: { name: 'B', primaryColor: '#ABCDEF', logoUrl: 'https://x.test/l.png' } })), []);
});

test('null and broken prizes are rejected, not crashed on', () => {
  const has = (c, msg) => assert.ok(PE.validateConfig(c).some((e) => e.includes(msg)), msg + ' -> ' + PE.validateConfig(c).join(' | '));
  const base = cfg().prizes[0];
  has(cfg({ prizes: [base, null] }), 'prizes[1] is empty');
  has(cfg({ prizes: [undefined] }), 'prizes[0] is empty');
  has(cfg({ prizes: ['x'] }), 'prizes[0] is empty');
  has(cfg({ prizes: [] }), 'non-empty');
  has(cfg({ prizes: null }), 'non-empty');
  has(cfg({ prizes: [Object.assign({}, base, { label: null })] }), 'label needs en and ar');
  has(cfg({ prizes: [Object.assign({}, base, { label: { en: 'A' } })] }), 'label needs en and ar');
  has(cfg({ prizes: [Object.assign({}, base, { weight: null })] }), 'weight must be a whole number');
  has(cfg({ prizes: [Object.assign({}, base, { weight: 0.5 })] }), 'weight must be a whole number');
  has(cfg({ prizes: [Object.assign({}, base, { dailyCap: null })] }), 'dailyCap must be a whole number');
  has(cfg({ prizes: [Object.assign({}, base, { id: null })] }), 'id is required');
  has(cfg({ prizes: [base, base] }), 'is repeated');
  has(cfg({ prizes: [Object.assign({}, base, { odds: '3%' })] }), 'use weight');
  has(cfg({ prizes: [Object.assign({}, base, { weight: 0 })] }), 'more than 0');
  assert.throws(() => PE.createPrizeEngine(cfg({ prizes: [null] })), /Invalid config v1/);
});

test('noPrizeWeight is validated', () => {
  const has = (c, msg) => assert.ok(PE.validateConfig(c).some((e) => e.includes(msg)), msg);
  has(cfg({ noPrizeWeight: -1 }), 'noPrizeWeight');
  has(cfg({ noPrizeWeight: 2.5 }), 'noPrizeWeight');
  has(cfg({ noPrizeWeight: '10' }), 'noPrizeWeight');
  has(cfg({ noPrizeWeight: 5, prizes: [cfg().prizes[0], { id: 'none', label: { en: 'No', ar: 'لا' }, weight: 1, dailyCap: 0, voucherPool: null }] }), 'not both');
  // noPrizeWeight alone can carry the whole total
  assert.deepEqual(PE.validateConfig(cfg({ noPrizeWeight: 5, prizes: [Object.assign({}, cfg().prizes[0], { weight: 0 })] })), []);
});

test('top-level config v1 fields are validated', () => {
  const errs = PE.validateConfig(cfg({ configVersion: 1, gameId: '', termsVersion: 'terms_2026_11', locale: 'fr' }));
  ['configVersion', 'gameId', 'termsVersion', 'locale'].forEach((k) => assert.ok(errs.some((e) => e.startsWith(k)), k));
  assert.deepEqual(PE.validateConfig(null), ['config must be an object']);
});

test('prize event follows config v1: type, gameId, integer ts, prizeId or "none", capped', () => {
  const ev = PE.prizeEvent({ gameId: 'g', campaignId: 'c', sessionId: 's', ts: 1765800000000.7 }, { prizeId: null, capped: true });
  assert.deepEqual(ev, { type: 'prize', schema_version: '1', gameId: 'g', campaignId: 'c', sessionId: 's', ts: 1765800000000, prizeId: 'none', capped: true });
});

test('config/campaign-demo-spin.json is valid config v1', () => {
  const c = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/campaign-demo-spin.json'), 'utf8'));
  assert.deepEqual(PE.validateConfig(c), []);
});

test('pages embed an exact copy of prize-engine.js (no drift)', () => {
  const src = fs.readFileSync(path.join(__dirname, '../prize-engine.js'), 'utf8').trim();
  for (const page of ['web/play/spin-the-wheel/index.html', 'web/play/shared-engine/index.html',
    'web/play/scratch-card/index.html', 'web/play/pick-a-gift-box/index.html', 'web/play/card-flip/index.html']) {
    const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
    const a = html.indexOf('/* BEGIN shared-engine/prize-engine.js');
    const b = html.indexOf('/* END shared-engine/prize-engine.js */');
    assert.ok(a >= 0 && b > a, page + ' has the engine markers');
    assert.equal(html.slice(a, b + '/* END shared-engine/prize-engine.js */'.length), src, page + ' copy matches');
  }
});

test('wheel page server config is valid v1 and segments match its prizes', () => {
  const html = fs.readFileSync(path.join(ROOT, 'web/play/spin-the-wheel/index.html'), 'utf8');
  const m = html.match(/const SERVER_CONFIG=(\{[\s\S]*?\]\});/);
  assert.ok(m, 'SERVER_CONFIG found');
  const server = Function('return ' + m[1])();
  assert.deepEqual(PE.validateConfig(server), []);
  const segBlock = html.match(/segments:\[([\s\S]*?)\]\};/);
  assert.ok(segBlock, 'public segments found');
  const segIds = [...segBlock[1].matchAll(/\{id:"([^"]+)",label:/g)].map((x) => x[1]);
  for (const p of server.prizes) assert.ok(segIds.includes(p.id), 'segment for ' + p.id);
  assert.ok(segIds.includes('none'));
});
