'use strict';
// API tests against a real Postgres. Set TEST_DATABASE_URL (the database is wiped).
// Local example: TEST_DATABASE_URL=postgres://localhost:5432/promoable_test npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createDb } = require('../src/db');
const { createApp } = require('../src/app');
const { loadCampaigns } = require('../src/campaigns');
const { normalizeEgyptMobile } = require('../src/phone');
const { seedDemoVouchers } = require('../src/index');

const URL_ = process.env.TEST_DATABASE_URL;
const skip = URL_ ? false : 'TEST_DATABASE_URL is not set';

const TOKEN = 'test-admin-token';
const ORIGIN = 'https://khaledelshimy.github.io';
// 21 Dec 2026, 12:00 Cairo (10:00 UTC): inside every demo campaign's dates.
const NOON = Date.parse('2026-12-21T10:00:00Z');

const clock = { t: NOON, r: null };
let db, base, server, campaigns;

test.before(async () => {
  if (skip) return;
  db = createDb(URL_, { max: 30 });
  campaigns = loadCampaigns().campaigns;
  server = http.createServer(createApp({
    db, campaigns, adminToken: TOKEN, allowedOrigins: [ORIGIN],
    now: () => clock.t, rand: () => (clock.r == null ? Math.random() : clock.r),
  }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + server.address().port;
});
test.after(async () => { if (server) server.close(); if (db) await db.end(); });
test.beforeEach(async () => {
  if (skip) return;
  clock.t = NOON; clock.r = null;
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
  await seedDemoVouchers(db, campaigns, 50);
});

async function call(method, path, body, headers = {}) {
  const r = await fetch(base + path, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, headers), body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) });
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await r.arrayBuffer()); // keep a byte order mark
  let json = null; try { json = JSON.parse(text); } catch { /* csv */ }
  return { status: r.status, body: json, text, headers: r.headers };
}

const SPIN = { campaignId: 'demo-spin', gameId: 'spin-the-wheel' };
const ev = (type, sessionId, extra = {}, c = SPIN) => Object.assign({ type, schema_version: '1', gameId: c.gameId, campaignId: c.campaignId, sessionId, ts: clock.t, locale: 'en' }, extra);
const lead = (sessionId, phone = '01012345678', extra = {}, c = SPIN) => Object.assign({ schema_version: '1', campaignId: c.campaignId, gameId: c.gameId, sessionId, ts: clock.t, name: 'Hana Test', phone, consent: true, termsVersion: 'terms_2026_12', marketing: false }, extra);

// A full play the way a game page does it. Returns the score (draw) reply.
async function play(sessionId, phone, c = SPIN) {
  assert.equal((await call('POST', '/events', ev('start', sessionId, {}, c))).status, 200);
  assert.equal((await call('POST', '/leads', lead(sessionId, phone, {}, c))).status, 200);
  const s = await call('POST', '/events', ev('score', sessionId, { value: 1 }, c));
  assert.equal(s.status, 200, JSON.stringify(s.body));
  return s.body;
}

test('phone numbers become +201XXXXXXXXX', () => {
  assert.equal(normalizeEgyptMobile('01012345678'), '+201012345678');
  assert.equal(normalizeEgyptMobile('010 1234-5678'), '+201012345678');
  assert.equal(normalizeEgyptMobile('+201012345678'), '+201012345678');
  assert.equal(normalizeEgyptMobile('00201012345678'), '+201012345678');
  assert.equal(normalizeEgyptMobile('٠١٠١٢٣٤٥٦٧٨'), '+201012345678');
  assert.equal(normalizeEgyptMobile('01312345678'), null);
  assert.equal(normalizeEgyptMobile('12345'), null);
});

test('every v1 campaign config loads', () => {
  const { campaigns: all, skipped } = loadCampaigns();
  assert.deepEqual([...all.keys()].sort(), ['demo-card-flip', 'demo-gift-box', 'demo-scratch', 'demo-spin']);
  assert.ok(skipped.some((s) => s.startsWith('campaign-demo-instant.json')), 'the legacy instant-win config is skipped');
});

test('health answers with the campaigns', { skip }, async () => {
  const r = await call('GET', '/health');
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
});

test('lead: schema_version, consent, terms version, name and phone are checked', { skip }, async () => {
  const cases = [
    [{ schema_version: undefined }, 'schema_version must be "1"'],
    [{ schema_version: 1 }, 'schema_version must be "1"'],
    [{ consent: false }, 'consent version'],
    [{ termsVersion: 'terms_old' }, 'consent version'],
    [{ name: ' ' }, 'name is required'],
    [{ phone: '12345' }, 'phone must be an Egyptian mobile number'],
    [{ campaignId: 'nope' }, 'unknown campaign'],
    [{ gameId: 'scratch-card' }, 'gameId is required'],
    [{ marketing: 'yes' }, 'marketing must be true or false'],
  ];
  for (const [patch, error] of cases) {
    const body = lead('s1', '01012345678', patch);
    for (const k of Object.keys(patch)) if (patch[k] === undefined) delete body[k];
    const r = await call('POST', '/leads', body);
    assert.equal(r.status, 400, JSON.stringify(patch));
    assert.equal(r.body.error, error);
  }
  assert.equal((await call('POST', '/leads', lead('s1', '٠١٠١٢٣٤٥٦٧٨', { marketing: true }))).status, 200);
  const row = (await db.query('SELECT phone, consent, terms_version, marketing FROM leads')).rows[0];
  assert.deepEqual(row, { phone: '+201012345678', consent: true, terms_version: 'terms_2026_12', marketing: true });
});

test('events: the v1 envelope is enforced', { skip }, async () => {
  const cases = [
    [{ schema_version: undefined }, 'schema_version must be "1"'],
    [{ schema_version: '2' }, 'schema_version must be "1"'],
    [{ gameId: 'card-flip' }, 'gameId is required'],
    [{ type: 'game_start' }, 'unknown event type'],
    [{ ts: '2026-12-21T10:00:00Z' }, 'invalid envelope'],
    [{ ts: 1.5 }, 'invalid envelope'],
    [{ sessionId: '' }, 'invalid envelope'],
    [{ phone: '01012345678' }, 'personal data is not allowed in events'],
    [{ locale: 'fr' }, 'locale must be en or ar'],
  ];
  for (const [patch, error] of cases) {
    const body = ev('start', 's1', patch);
    for (const k of Object.keys(patch)) if (patch[k] === undefined) delete body[k];
    const r = await call('POST', '/events', body);
    assert.equal(r.status, 400, JSON.stringify(patch));
    assert.equal(r.body.error, error);
  }
  assert.equal((await call('POST', '/events', '{not json')).status, 400);
});

test('a play: start, lead, score draws once, prize must match, finish; all events stored', { skip }, async () => {
  clock.r = 0.25; // noPrizeWeight 200 then p1 300: r = 250 -> p1
  assert.equal((await call('POST', '/events', ev('start', 'sA'))).status, 200);
  const early = await call('POST', '/events', ev('score', 'sA', { value: 1 }));
  assert.deepEqual([early.status, early.body.error], [400, 'lead required before play']);
  assert.equal((await call('POST', '/leads', lead('sA'))).status, 200);
  const s = await call('POST', '/events', ev('score', 'sA', { value: 1 }));
  assert.equal(s.body.prizeId, 'p1');
  assert.match(s.body.voucherCode, /^SPN-[A-Z2-9]{8}$/);
  assert.equal(s.body.capped, false);
  clock.r = 0.1; // a second score in the same session does not draw again
  assert.deepEqual((await call('POST', '/events', ev('score', 'sA', { value: 1 }))).body, s.body);
  const wrong = await call('POST', '/events', ev('prize', 'sA', { prizeId: 'none', capped: false }));
  assert.deepEqual([wrong.status, wrong.body.error], [400, 'prize mismatch']);
  assert.equal((await call('POST', '/events', ev('prize', 'sA', { prizeId: 'p1', capped: false }))).status, 200);
  assert.equal((await call('POST', '/events', ev('finish', 'sA', { durationMs: 1234 }))).status, 200);
  const types = (await db.query('SELECT type FROM events ORDER BY id')).rows.map((r) => r.type);
  assert.deepEqual(types, ['start', 'score', 'score', 'prize', 'finish']);
  assert.equal((await db.query('SELECT count(*)::int n FROM vouchers WHERE used_at IS NOT NULL')).rows[0].n, 1);
});

test('one play per phone number: a new session with the same phone gets the same result back', { skip }, async () => {
  clock.r = 0.25;
  const first = await play('s1', '01012345678');
  clock.r = 0.1; // would be no prize if it drew again
  const again = await play('s2', '+20 10 1234 5678');
  assert.deepEqual(again, first);
  assert.equal((await db.query('SELECT count(*)::int n FROM draws')).rows[0].n, 1);
  assert.equal((await db.query('SELECT count(*)::int n FROM leads')).rows[0].n, 1);
  assert.equal((await call('POST', '/events', ev('prize', 's2', { prizeId: 'p1', capped: false }))).status, 200);
  const other = await play('s3', '01112345678'); // another phone draws for itself
  assert.equal(other.prizeId, null);
});

test('daily cap holds and resets at 00:00 Cairo, not 00:00 UTC', { skip }, async () => {
  clock.r = 0.96; // r = 960 -> p4, EGP 100 voucher, dailyCap 5
  for (let i = 0; i < 5; i++) assert.equal((await play('c' + i, '0101234567' + i)).prizeId, 'p4');
  const capped = await play('c5', '01012345675');
  assert.deepEqual(capped, { ok: true, prizeId: null, voucherCode: null, capped: true });
  clock.t = Date.parse('2026-12-21T21:59:00Z'); // 23:59 Cairo, same day
  assert.equal((await play('c6', '01012345676')).capped, true);
  clock.t = Date.parse('2026-12-21T22:00:00Z'); // 00:00 Cairo next day (22:00 UTC in winter)
  assert.equal((await play('c7', '01012345677')).prizeId, 'p4');
});

test('parallel plays never pass a daily cap or reuse a voucher', { skip }, async () => {
  clock.r = 0.96; // everyone draws p4 (cap 5)
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => play('p' + i, '0122' + String(1000000 + i).slice(-7))));
  const won = results.filter((r) => r.prizeId === 'p4');
  assert.equal(won.length, 5);
  assert.equal(new Set(won.map((r) => r.voucherCode)).size, 5);
  assert.equal(results.filter((r) => r.capped).length, 15);
});

test('an empty voucher pool gives no prize, capped', { skip }, async () => {
  await db.query('UPDATE vouchers SET used_at = now() WHERE pool_id = $1', ['pool_spn']);
  clock.r = 0.25;
  assert.deepEqual(await play('e1', '01012345678'), { ok: true, prizeId: null, voucherCode: null, capped: true });
  assert.equal((await db.query('SELECT count(*)::int n FROM daily_counts')).rows[0].n, 0);
});

test('plays outside the campaign dates are refused', { skip }, async () => {
  clock.t = Date.parse('2026-12-19T21:59:00Z'); // 23:59 Cairo on 19 Dec, before the 20 Dec start
  const r = await call('POST', '/events', ev('start', 'd1'));
  assert.deepEqual([r.status, r.body.error], [403, 'campaign not active']);
  clock.t = Date.parse('2026-12-19T22:00:00Z'); // 00:00 Cairo on 20 Dec
  assert.equal((await call('POST', '/events', ev('start', 'd1'))).status, 200);
  clock.t = Date.parse('2027-01-31T22:00:00Z'); // 00:00 Cairo on 1 Feb, after the 31 Jan end
  assert.equal((await call('POST', '/events', ev('start', 'd2'))).status, 403);
});

test('staging switch: STAGING_IGNORE_DATES lets plays happen before the start date', { skip }, async () => {
  const s = http.createServer(createApp({ db, campaigns, ignoreDates: true, now: () => Date.parse('2026-12-18T10:00:00Z') }));
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  try {
    const r = await fetch('http://127.0.0.1:' + s.address().port + '/events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ev('start', 'st1')) });
    assert.equal(r.status, 200);
  } finally { s.close(); }
});

test('a session belongs to one campaign', { skip }, async () => {
  await play('x1', '01012345678');
  const r = await call('POST', '/events', ev('finish', 'x1', {}, { campaignId: 'demo-scratch', gameId: 'scratch-card' }));
  assert.deepEqual([r.status, r.body.error], [400, 'unknown campaign']);
});

test('all four demo campaigns play through', { skip }, async () => {
  const games = [['demo-scratch', 'scratch-card', 'SCR'], ['demo-card-flip', 'card-flip', 'FLP'], ['demo-gift-box', 'pick-a-gift-box', 'GFT'], ['demo-spin', 'spin-the-wheel', 'SPN']];
  clock.r = 0; // first entry of each draw: p1 for the card games, no prize for the wheel (noPrizeWeight first)
  for (const [campaignId, gameId, prefix] of games) {
    const r = await play('g-' + campaignId, '01012345678', { campaignId, gameId });
    if (campaignId === 'demo-spin') assert.equal(r.prizeId, null);
    else { assert.equal(r.prizeId, 'p1'); assert.ok(r.voucherCode.startsWith(prefix + '-'), r.voucherCode); }
  }
});

test('CORS: only allowed origins get the header', { skip }, async () => {
  const ok = await call('OPTIONS', '/events', undefined, { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST' });
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('access-control-allow-origin'), ORIGIN);
  const no = await call('POST', '/events', ev('start', 'o1'), { Origin: 'https://evil.example' });
  assert.equal(no.headers.get('access-control-allow-origin'), null);
});

test('admin: token required; vouchers upload; leads CSV keeps Arabic and blocks formulas', { skip }, async () => {
  assert.equal((await call('GET', '/admin/leads.csv?campaignId=demo-spin')).status, 401);
  assert.equal((await call('GET', '/admin/leads.csv?campaignId=demo-spin', undefined, { Authorization: 'Bearer wrong' })).status, 401);
  const auth = { Authorization: 'Bearer ' + TOKEN };

  const up = await call('POST', '/admin/vouchers', { poolId: 'pool_brand', codes: ['BRAND-0001', 'BRAND-0002', 'BRAND-0001'] }, auth);
  assert.deepEqual(up.body, { ok: true, added: 2, duplicates: 1, free: 2 });
  assert.equal((await call('POST', '/admin/vouchers', { poolId: 'pool_brand', codes: ['=cmd'] }, auth)).status, 400);

  clock.r = 0.25;
  await call('POST', '/events', ev('start', 'a1'));
  await call('POST', '/leads', lead('a1', '01012345678', { name: 'هالة أحمد', marketing: true }));
  await call('POST', '/events', ev('score', 'a1', { value: 1 }));
  await call('POST', '/events', ev('start', 'a2'));
  await call('POST', '/leads', lead('a2', '01112345678', { name: '=HYPERLINK("x")' }));
  const csv = await call('GET', '/admin/leads.csv?campaignId=demo-spin', undefined, auth);
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.ok(csv.text.startsWith('\uFEFF"created_at_cairo","name","phone"'), 'BOM and header');
  const lines = csv.text.trim().split('\r\n');
  assert.equal(lines.length, 3);
  assert.match(lines[1], /^"\d{4}-\d\d-\d\d \d\d:\d\d:\d\d","هالة أحمد","\+201012345678","true","terms_2026_12","true","p1","SPN-[A-Z2-9]{8}"$/);
  assert.match(lines[2], /"'=HYPERLINK\(""x""\)"/);
  assert.match(lines[2], /"none",""$/);
});
