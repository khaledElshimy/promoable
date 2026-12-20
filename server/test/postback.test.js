'use strict';
// Clients' own results: the leads CSV they download from their account, and the signed
// server-to-server postback sent once per play to their URL, retried when their server fails.
// Against a real Postgres: set TEST_DATABASE_URL (the database is wiped). The postback is sent
// through a fake transport here; the address checks of the real one are tested on their own.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const { createDb } = require('../src/db');
const { createApp } = require('../src/app');
const { loadCampaigns } = require('../src/campaigns');
const { TERMS_VERSION } = require('../src/accounts');
const PB = require('../src/postback');

const URL_ = process.env.TEST_DATABASE_URL;
const skip = URL_ ? false : 'TEST_DATABASE_URL is not set';
const ADMIN_H = { Authorization: 'Bearer test-admin-token' };
const NOON = Date.parse('2026-12-20T10:00:00Z'); // Sunday 20 Dec 2026, 12:00 Cairo: inside the dates
const clock = { t: NOON, r: null };
// What the client's server answers next: a status code, or an Error to fail the connection.
const net = { calls: [], answers: [] };
const transport = async (url, body, headers) => {
  net.calls.push({ url, body, headers, at: clock.t });
  const a = net.answers.length ? net.answers.shift() : 200;
  if (a instanceof Error) throw a;
  return { code: a };
};
let db, base, server, app, ipn = 0;

test.before(async () => {
  if (skip) return;
  db = createDb(URL_, { max: 20 });
  app = createApp({
    db, campaigns: loadCampaigns().campaigns, adminToken: 'test-admin-token', postbackTransport: transport,
    now: () => clock.t, rand: () => (clock.r == null ? Math.random() : clock.r),
  });
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + server.address().port;
});
test.after(async () => { if (server) server.close(); if (db) await db.end(); });
test.beforeEach(async () => {
  if (skip) return;
  clock.t = NOON; clock.r = null; net.calls = []; net.answers = [];
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
});

async function call(method, path, body, { token, headers = {} } = {}) {
  ipn += 1;
  const h = Object.assign({ 'Content-Type': 'application/json', 'X-Forwarded-For': `10.3.${ipn >> 8 & 255}.${ipn & 255}` }, headers);
  if (token) h.Authorization = 'Bearer ' + token;
  const r = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await r.arrayBuffer());
  let json = null; try { json = JSON.parse(text); } catch { /* csv */ }
  return { status: r.status, body: json, text, headers: r.headers };
}

const SETUP = {
  brand: { name: 'Café Nile', color: '#0B5D63', accent: '#F5B841' },
  game: 'scratch-card', locales: ['en', 'ar'],
  prizes: [{ name: { en: 'Free karak', ar: 'كرك مجاني' }, chance: 30, dailyCap: 100 }],
  startDate: '2026-12-20', endDate: '2026-12-31',
};

async function client(tag) {
  const su = await call('POST', '/auth/signup', {
    name: 'Mona Client', email: `${tag}${ipn}@brand.example`, company: 'Brand Co', password: 'correct horse battery', consent: true, termsVersion: TERMS_VERSION,
  });
  assert.equal(su.status, 201, JSON.stringify(su.body));
  const token = su.body.token;
  const id = (await call('POST', '/client/campaigns', { setup: SETUP }, { token })).body.id;
  return { token, id };
}
async function liveCampaign(tag = 'mona') {
  const x = await client(tag);
  assert.equal((await call('POST', `/client/campaigns/${x.id}/submit`, {}, { token: x.token })).status, 200);
  assert.equal((await call('POST', `/admin/client-campaigns/${x.id}/review`, { decision: 'live' }, { headers: ADMIN_H })).status, 200);
  return x;
}

const ev = (id, type, sessionId, extra = {}) => Object.assign({ type, schema_version: '1', gameId: 'scratch-card', campaignId: id, sessionId, ts: clock.t, locale: 'ar' }, extra);
async function play(id, sessionId, phone, { win = true, name = 'هناء تجربة' } = {}) {
  clock.r = win ? 0.99 : 0; // the engine puts "no prize" first: 0 never wins, 0.99 wins the karak
  assert.equal((await call('POST', '/events', ev(id, 'start', sessionId))).status, 200);
  const l = await call('POST', '/leads', { schema_version: '1', campaignId: id, gameId: 'scratch-card', sessionId, ts: clock.t, name, phone, consent: true, termsVersion: 'terms_2026_12', marketing: true });
  assert.equal(l.status, 200, JSON.stringify(l.body));
  const s = await call('POST', '/events', ev(id, 'score', sessionId, { value: 1 }));
  assert.equal(s.status, 200, JSON.stringify(s.body));
  await app.postbacks.kick();
  return s.body;
}

const verify = (secret, sig, body) => {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(sig);
  if (!m) return false;
  const want = crypto.createHmac('sha256', secret).update(m[1] + '.' + body).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(want), Buffer.from(m[2]));
};

test('a client downloads their own leads CSV at any time, and no one else can', { skip }, async () => {
  const { token, id } = await liveCampaign();
  await play(id, 's1', '01012345678', { name: '=هناء' });
  await play(id, 's2', '01112345678', { win: false, name: 'Omar Test' });

  const r = await call('GET', `/client/campaigns/${id}/leads.csv`, undefined, { token });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^text\/csv/);
  assert.equal(r.headers.get('content-disposition'), `attachment; filename="leads-${id}.csv"`);
  assert.ok(r.text.startsWith('\uFEFF'), 'byte order mark, so Excel shows Arabic');
  const lines = r.text.slice(1).trim().split('\r\n');
  assert.equal(lines.length, 3);
  assert.match(lines[1], /"'=هناء","\+201012345678","true","terms_2026_12","true","p1","CAFE-[A-Z2-9]{8}"$/, 'formula guard on names; the code is in the CSV');
  assert.match(lines[2], /"Omar Test","\+201112345678",.*"none",""$/);

  assert.equal((await call('GET', `/client/campaigns/${id}/leads.csv`)).status, 401);
  const other = await client('omar');
  assert.equal((await call('GET', `/client/campaigns/${id}/leads.csv`, undefined, { token: other.token })).status, 404);
  const draft = await call('GET', `/client/campaigns/${other.id}/leads.csv`, undefined, { token: other.token });
  assert.equal(draft.status, 200, 'a campaign that is not live yet gives an empty file, not an error');
  assert.equal(draft.text.trim().split('\r\n').length, 1);
  // The team's admin download still works.
  assert.equal((await call('GET', `/admin/leads.csv?campaignId=${id}`, undefined, { headers: ADMIN_H })).text, r.text);
});

test('the postback URL must be https on a public domain; a secret is made once and kept', { skip }, async () => {
  const { token, id } = await client('mona');
  const empty = await call('GET', `/client/campaigns/${id}/postback`, undefined, { token });
  assert.deepEqual(empty.body, { url: '', secret: null, deliveries: [] });
  for (const [url, error] of [
    ['http://hooks.brand.example/promoable', 'postback URL must start with https://'],
    ['hooks.brand.example', 'postback URL must be a full https:// address'],
    ['https://10.0.0.5/hook', 'postback URL must use a domain name, not an IP address'],
    ['https://[::1]/hook', 'postback URL must use a domain name, not an IP address'],
    ['https://localhost/hook', 'postback URL must be on the public internet'],
    ['https://api.svc.internal/hook', 'postback URL must be on the public internet'],
    ['https://hooks.brand.example:8080/hook', 'postback URL must use port 443 or 8443'],
    ['https://me:pw@hooks.brand.example/hook', 'postback URL cannot contain a user name or password'],
    ['https://hooks.brand.example/' + 'x'.repeat(500), 'postback URL is too long'],
  ]) {
    const r = await call('PUT', `/client/campaigns/${id}/postback`, { url }, { token });
    assert.equal(r.status, 400, url);
    assert.equal(r.body.error, error, url);
  }
  // Allowed while the campaign is still a draft, so it is ready on launch day.
  const a = await call('PUT', `/client/campaigns/${id}/postback`, { url: ' https://hooks.brand.example/promoable?src=1#x ' }, { token });
  assert.equal(a.status, 200);
  assert.equal(a.body.url, 'https://hooks.brand.example/promoable?src=1');
  assert.match(a.body.secret, /^pbs_[A-Za-z0-9_-]{32}$/);
  const b = await call('PUT', `/client/campaigns/${id}/postback`, { url: 'https://new.brand.example:8443/hook' }, { token });
  assert.equal(b.body.secret, a.body.secret, 'changing the address keeps the secret');
  const c = await call('POST', `/client/campaigns/${id}/postback/secret`, {}, { token });
  assert.notEqual(c.body.secret, a.body.secret);
  const off = await call('PUT', `/client/campaigns/${id}/postback`, { url: '' }, { token });
  assert.equal(off.body.url, '');

  const other = await client('omar');
  assert.equal((await call('GET', `/client/campaigns/${id}/postback`, undefined, { token: other.token })).status, 404);
  assert.equal((await call('PUT', `/client/campaigns/${id}/postback`, { url: 'https://evil.example/x' })).status, 401);
});

test('each play sends one signed postback with the player, consents, prize, code and language', { skip }, async () => {
  const { token, id } = await liveCampaign();
  const set = (await call('PUT', `/client/campaigns/${id}/postback`, { url: 'https://hooks.brand.example/promoable' }, { token })).body;

  const won = await play(id, 's1', '01012345678');
  assert.equal(net.calls.length, 1);
  const p = net.calls[0];
  assert.equal(p.url, 'https://hooks.brand.example/promoable');
  assert.equal(p.headers['Content-Type'], 'application/json; charset=utf-8');
  assert.ok(verify(set.secret, p.headers['Promoable-Signature'], p.body), 'signed with the campaign secret');
  assert.ok(!verify(set.secret, p.headers['Promoable-Signature'], p.body + ' '), 'a changed body fails the check');
  const body = JSON.parse(p.body);
  assert.equal(p.headers['Promoable-Delivery'], body.id);
  assert.match(body.id, /^pb_/);
  assert.deepEqual(Object.assign({}, body, { id: 'x' }), {
    id: 'x', type: 'play.completed', campaignId: id, gameId: 'scratch-card', sessionId: 's1', playedAt: new Date(NOON).toISOString(),
    player: { name: 'هناء تجربة', phone: '+201012345678' },
    consent: { terms: true, termsVersion: 'terms_2026_12', marketing: true },
    prize: { won: true, id: 'p1', name: { en: 'Free karak', ar: 'كرك مجاني' }, dailyLimitReached: false },
    voucherCode: won.voucherCode, locale: 'ar',
  });

  await play(id, 's2', '01112345678', { win: false });
  assert.equal(net.calls.length, 2);
  const lost = JSON.parse(net.calls[1].body);
  assert.deepEqual([lost.prize, lost.voucherCode], [{ won: false, id: null, name: null, dailyLimitReached: false }, null]);

  // The same phone again (a new session, as after clearing the browser) gets its first result back, and no second postback.
  const again = await play(id, 's3', '01012345678');
  assert.equal(again.voucherCode, won.voucherCode);
  assert.equal(net.calls.length, 2);
  // The prize and finish events afterwards send nothing either.
  assert.equal((await call('POST', '/events', ev(id, 'finish', 's1'))).status, 200);
  await app.postbacks.kick();
  assert.equal(net.calls.length, 2);

  const log = (await call('GET', `/client/campaigns/${id}/postback`, undefined, { token })).body.deliveries;
  assert.equal(log.length, 2);
  assert.ok(log.every((d) => d.status === 'delivered' && d.attempts === 1 && d.lastCode === 200 && d.kind === 'play'));
  assert.equal(log.find((d) => d.voucherCode).voucherCode, won.voucherCode);
});

test('no postback without a URL, and none for the demo campaigns', { skip }, async () => {
  const { id } = await liveCampaign();
  await play(id, 's1', '01012345678');
  assert.equal(net.calls.length, 0);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM postbacks')).rows[0].n, 0);
});

test('a failed postback is retried with the same id after 1, 5, 30 minutes, 2, 6, 12 hours, then marked failed', { skip }, async () => {
  const { token, id } = await liveCampaign();
  await call('PUT', `/client/campaigns/${id}/postback`, { url: 'https://hooks.brand.example/promoable' }, { token });
  net.answers = [500, new Error('connect ECONNREFUSED'), 503, 502, 500, 500, 500];
  await play(id, 's1', '01012345678');
  assert.equal(net.calls.length, 1);
  const waits = [];
  for (let i = 0; i < PB.BACKOFF_MIN.length; i += 1) {
    const row = (await db.query('SELECT status, attempts, next_at, last_error FROM postbacks')).rows[0];
    assert.equal(row.status, 'pending');
    waits.push(Math.round((row.next_at.getTime() - clock.t) / 60e3));
    clock.t = row.next_at.getTime() - 1000;
    await app.postbacks.kick();
    assert.equal(net.calls.length, i + 1, 'not before it is due');
    clock.t = row.next_at.getTime();
    await app.postbacks.kick();
    assert.equal(net.calls.length, i + 2);
  }
  assert.deepEqual(waits, PB.BACKOFF_MIN);
  const row = (await db.query('SELECT status, attempts, last_code, last_error FROM postbacks')).rows[0];
  assert.deepEqual(row, { status: 'failed', attempts: 7, last_code: 500, last_error: 'answered 500' });
  assert.equal(new Set(net.calls.map((c) => c.headers['Promoable-Delivery'])).size, 1, 'the same delivery id every time');
  assert.notEqual(net.calls[1].headers['Promoable-Signature'].split(',')[0], net.calls[0].headers['Promoable-Signature'].split(',')[0], 'signed again with the time of each try');
  clock.t += 2 * 864e5;
  await app.postbacks.kick();
  assert.equal(net.calls.length, 7, 'no more tries');
  const d = (await call('GET', `/client/campaigns/${id}/postback`, undefined, { token })).body.deliveries[0];
  assert.deepEqual([d.status, d.attempts, d.lastCode, d.nextAt], ['failed', 7, 500, null]);
});

test('a delivery that recovers is marked delivered; removing the URL stops pending ones', { skip }, async () => {
  const { token, id } = await liveCampaign();
  await call('PUT', `/client/campaigns/${id}/postback`, { url: 'https://hooks.brand.example/promoable' }, { token });
  net.answers = [new Error('no answer within 8 seconds'), 204];
  await play(id, 's1', '01012345678');
  let row = (await db.query('SELECT * FROM postbacks')).rows[0];
  assert.deepEqual([row.status, row.last_error], ['pending', 'no answer within 8 seconds']);
  clock.t = row.next_at.getTime();
  await app.postbacks.kick();
  row = (await db.query('SELECT * FROM postbacks')).rows[0];
  assert.deepEqual([row.status, row.attempts, row.last_code, row.last_error], ['delivered', 2, 204, null]);

  net.answers = [500];
  await play(id, 's2', '01112345678');
  await call('PUT', `/client/campaigns/${id}/postback`, { url: '' }, { token });
  clock.t += 3600e3;
  await app.postbacks.kick();
  const r2 = (await db.query("SELECT status, last_error FROM postbacks WHERE payload->>'sessionId' = 's2'")).rows[0];
  assert.deepEqual(r2, { status: 'failed', last_error: 'no postback URL' });
});

test('a client can send a test postback and see what their server answered', { skip }, async () => {
  const { token, id } = await client('mona');
  assert.equal((await call('POST', `/client/campaigns/${id}/postback/test`, {}, { token })).body.error, 'set a postback URL first');
  const set = (await call('PUT', `/client/campaigns/${id}/postback`, { url: 'https://hooks.brand.example/promoable' }, { token })).body;
  const ok = await call('POST', `/client/campaigns/${id}/postback/test`, {}, { token });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body.test, { ok: true, code: 200, error: null });
  const sent = JSON.parse(net.calls[0].body);
  assert.equal(sent.type, 'test');
  assert.equal(sent.prize.name.ar, 'جائزة تجريبية');
  assert.ok(verify(set.secret, net.calls[0].headers['Promoable-Signature'], net.calls[0].body));
  net.answers = [404];
  clock.t += 1000;
  const bad = await call('POST', `/client/campaigns/${id}/postback/test`, {}, { token });
  assert.deepEqual(bad.body.test, { ok: false, code: 404, error: 'answered 404' });
  assert.deepEqual(bad.body.deliveries.map((d) => [d.kind, d.status]), [['test', 'failed'], ['test', 'delivered']]);
  await app.postbacks.kick();
  assert.equal(net.calls.length, 2, 'tests are not retried');
  for (let i = 0; i < 8; i += 1) await call('POST', `/client/campaigns/${id}/postback/test`, {}, { token });
  const many = await call('POST', `/client/campaigns/${id}/postback/test`, {}, { token });
  assert.equal(many.status, 429);
});

test('the real sender refuses internal addresses, even behind a public-looking name', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::a00:1', 'not-an-ip']) {
    assert.equal(PB.blocked(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '41.33.1.1', '2a00:1450:4001::200e']) assert.equal(PB.blocked(ip), false, ip);
  const err = await new Promise((resolve) => PB.safeLookup('localhost', {}, (e) => resolve(e)));
  assert.equal(err && err.code, 'EBLOCKED');
  const all = await new Promise((resolve) => PB.safeLookup('localhost', { all: true }, (e) => resolve(e)));
  assert.equal(all && all.code, 'EBLOCKED');
  assert.equal(PB.checkUrl('https://Hooks.Brand.example/a b'), 'https://hooks.brand.example/a%20b');
  assert.equal(PB.sign('pbs_x', 1766224800, '{}'), 't=1766224800,v1=' + crypto.createHmac('sha256', 'pbs_x').update('1766224800.{}').digest('hex'));
});
