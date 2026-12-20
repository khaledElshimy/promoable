'use strict';
// Live client campaigns: once the team puts a campaign live, its embed link plays for real, built
// from the client's setup (no config file), with a generated code for each win. Against a real
// Postgres: set TEST_DATABASE_URL (the database is wiped).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createDb } = require('../src/db');
const { createApp } = require('../src/app');
const { loadCampaigns } = require('../src/campaigns');
const { TERMS_VERSION } = require('../src/accounts');

const URL_ = process.env.TEST_DATABASE_URL;
const skip = URL_ ? false : 'TEST_DATABASE_URL is not set';
const ADMIN = 'test-admin-token';
const ADMIN_H = { Authorization: 'Bearer ' + ADMIN };
// Saturday 19 Dec 2026, 12:00 Cairo.
const NOON = Date.parse('2026-12-19T10:00:00Z');
const DAY = 864e5;
const clock = { t: NOON, r: null };
let db, base, server, ipn = 0;

test.before(async () => {
  if (skip) return;
  db = createDb(URL_, { max: 20 });
  server = http.createServer(createApp({
    db, campaigns: loadCampaigns().campaigns, adminToken: ADMIN, now: () => clock.t, rand: () => (clock.r == null ? Math.random() : clock.r),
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
});

async function call(method, path, body, { token, headers = {} } = {}) {
  ipn += 1;
  const h = Object.assign({ 'Content-Type': 'application/json', 'X-Forwarded-For': `10.2.${ipn >> 8 & 255}.${ipn & 255}` }, headers);
  if (token) h.Authorization = 'Bearer ' + token;
  const r = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await r.arrayBuffer());
  let json = null; try { json = JSON.parse(text); } catch { /* csv */ }
  return { status: r.status, body: json, text };
}

const SETUP = {
  brand: { name: 'Café Nile', color: '#0B5D63', accent: '#F5B841' },
  game: 'scratch-card',
  locales: ['en', 'ar'],
  intro: { title: { en: 'Win with Café Nile', ar: 'اكسب مع كافيه النيل' }, text: { en: '', ar: '' } },
  prizes: [
    { name: { en: 'Free karak', ar: 'كرك مجاني' }, chance: 30, dailyCap: 2 },
    { name: { en: '10% off', ar: 'خصم ١٠٪' }, chance: 20.5, dailyCap: 100 },
  ],
  startDate: '2026-12-20', endDate: '2026-12-31',
};

// A client with a campaign set up but not launched yet. Returns { token, id }.
async function submitted(setup = SETUP) {
  const su = await call('POST', '/auth/signup', {
    name: 'Mona Client', email: `mona${ipn}@brand.example`, company: 'Brand Co', password: 'correct horse battery', consent: true, termsVersion: TERMS_VERSION,
  });
  const token = su.body.token;
  const id = (await call('POST', '/client/campaigns', { setup }, { token })).body.id;
  tokens[id] = token;
  return { token, id };
}
// The client launches (no review since 20 Dec 2026). Returns the campaign as the API gives it.
let tokens = {};
const goLive = async (id) => { const r = await call('POST', `/client/campaigns/${id}/launch`, {}, { token: tokens[id] }); return r; };

const C = (id) => ({ campaignId: id, gameId: 'scratch-card' });
const ev = (c, type, sessionId, extra = {}) => Object.assign({ type, schema_version: '1', gameId: c.gameId, campaignId: c.campaignId, sessionId, ts: clock.t, locale: 'ar' }, extra);
const lead = (c, sessionId, phone) => ({ schema_version: '1', campaignId: c.campaignId, gameId: c.gameId, sessionId, ts: clock.t, name: 'هناء', phone, consent: true, termsVersion: 'terms_2026_12', marketing: true });

async function play(c, sessionId, phone) {
  const st = await call('POST', '/events', ev(c, 'start', sessionId));
  if (st.status !== 200) return st;
  assert.equal((await call('POST', '/leads', lead(c, sessionId, phone))).status, 200);
  return call('POST', '/events', ev(c, 'score', sessionId, { value: 1 }));
}

test('the embed link loads nothing until the client launches the campaign', { skip }, async () => {
  const { id } = await submitted();
  const before = await call('GET', `/campaign/${id}`);
  assert.equal(before.status, 409);
  assert.equal(before.body.error, 'not live');
  clock.t = NOON + DAY; // inside the dates
  assert.equal((await play(C(id), 's0', '01012345678')).body.error, 'unknown campaign', 'a campaign that is not live cannot be played');

  const live = await goLive(id);
  assert.equal(live.status, 200, JSON.stringify(live.body));
  assert.equal(live.body.status, 'live');
  assert.equal(live.body.link, null, 'the website shows the embed link');

  const r = await call('GET', `/campaign/${id}`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, {
    id, gameId: 'scratch-card', locales: ['en', 'ar'],
    brand: { name: 'Café Nile', color: '#0B5D63', accent: '#F5B841', background: '' },
    prizes: [{ id: 'p1', name: { en: 'Free karak', ar: 'كرك مجاني' }, image: '' }, { id: 'p2', name: { en: '10% off', ar: 'خصم ١٠٪' }, image: '' }],
    intro: SETUP.intro, texts: { en: {}, ar: {} }, termsUrl: { en: '', ar: '' }, logo: null, images: {}, settings: {}, noPrize: true, termsVersion: 'terms_2026_12', startDate: '2026-12-20', endDate: '2026-12-31', state: 'active',
  }, 'names only: no chances, caps, notes or client details');
  assert.equal((await call('GET', '/campaign/cc_aaaaaaaaaaaa')).status, 404);
});

test('a live campaign plays for real: one draw per phone, a generated code for each win, daily caps hold', { skip }, async () => {
  const { id } = await submitted();
  await goLive(id);
  clock.t = NOON + DAY;
  const c = C(id);

  // The engine puts "no prize" first: 4950 of 10000, then Free karak 3000, then 10% off 2050.
  clock.r = 0.5; // Free karak (30%, 2 a day)
  const a = await play(c, 'sa', '01011111111');
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(a.body.prizeId, 'p1');
  assert.match(a.body.voucherCode, /^CAFE-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/, 'brand letters, a dash and 8 characters');
  const again = await play(c, 'sa2', '01011111111');
  assert.deepEqual([again.body.prizeId, again.body.voucherCode], ['p1', a.body.voucherCode], 'same phone, same result');

  const b = await play(c, 'sb', '01022222222');
  assert.equal(b.body.prizeId, 'p1');
  assert.notEqual(b.body.voucherCode, a.body.voucherCode, 'every win has its own code');
  const capped = await play(c, 'sc', '01033333333');
  assert.deepEqual([capped.body.prizeId, capped.body.capped, capped.body.voucherCode], [null, true, null], 'daily cap of 2 reached');

  clock.r = 0; // no prize (49.5%)
  const none = await play(c, 'sd', '01044444444');
  assert.deepEqual([none.body.prizeId, none.body.capped, none.body.voucherCode], [null, false, null]);

  const codes = (await db.query('SELECT code, campaign_id, session_id, used_at FROM vouchers WHERE pool_id = $1 ORDER BY code', ['gen:' + id])).rows;
  assert.equal(codes.length, 2, 'only wins get codes');
  assert.ok(codes.every((x) => x.campaign_id === id && x.used_at), 'stored as given out');

  const prize = await call('POST', '/events', ev(c, 'prize', 'sa', { prizeId: 'p1', capped: false }));
  assert.equal(prize.status, 200, 'the prize event matches the draw');

  const csv = await call('GET', `/admin/leads.csv?campaignId=${id}`, undefined, { headers: ADMIN_H });
  assert.equal(csv.status, 200);
  assert.ok(csv.text.includes('"هناء"') && csv.text.includes(a.body.voucherCode), 'leads export works for client campaigns');
});

test('live campaigns play only between their Cairo dates, and the embed link says so', { skip }, async () => {
  const { id } = await submitted();
  await goLive(id);
  // 19 Dec, before the 20 Dec start.
  assert.equal((await call('GET', `/campaign/${id}`)).body.state, 'upcoming');
  assert.equal((await play(C(id), 's1', '01055555555')).status, 403);
  // 20 Dec 00:30 Cairo = 19 Dec 22:30 UTC: already the first day in Cairo.
  clock.t = Date.parse('2026-12-19T22:30:00Z');
  assert.equal((await call('GET', `/campaign/${id}`)).body.state, 'active');
  assert.equal((await play(C(id), 's2', '01055555555')).status, 200);
  // 1 Jan 2027, 00:30 Cairo.
  clock.t = Date.parse('2026-12-31T22:30:00Z');
  assert.equal((await call('GET', `/campaign/${id}`)).body.state, 'ended');
  assert.equal((await play(C(id), 's3', '01066666666')).status, 403);
});

test('codes start WIN- when the brand name has no Latin letters; a non-live id cannot export leads', { skip }, async () => {
  const setup = JSON.parse(JSON.stringify(SETUP));
  setup.brand.name = 'كافيه النيل';
  setup.prizes = [{ name: { en: 'Free karak', ar: 'كرك مجاني' }, chance: 100, dailyCap: 10 }];
  const { id } = await submitted(setup);
  const csv = await call('GET', `/admin/leads.csv?campaignId=${id}`, undefined, { headers: ADMIN_H });
  assert.equal(csv.status, 400, 'not live yet');
  await goLive(id);
  clock.t = NOON + DAY;
  const r = await play(C(id), 's1', '01077777777');
  assert.match(r.body.voucherCode, /^WIN-[A-Z2-9]{8}$/);
});

test('a link given by the team still replaces the embed link (older campaigns sent for review)', { skip }, async () => {
  const { id, token } = await submitted();
  await db.query("UPDATE client_campaigns SET status = 'submitted' WHERE id = $1", [id]);
  const r = await call('POST', `/admin/client-campaigns/${id}/review`, { decision: 'live', link: 'https://brand.example/game' }, { headers: ADMIN_H });
  assert.equal(r.body.link, 'https://brand.example/game');
  assert.equal((await call('GET', '/me', undefined, { token })).body.campaigns[0].link, 'https://brand.example/game');
});
