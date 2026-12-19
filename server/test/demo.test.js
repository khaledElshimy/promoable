'use strict';
// Book a demo: slots, bookings, the admin CSV and the email notifier, against a real Postgres.
// Set TEST_DATABASE_URL (the database is wiped).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createDb } = require('../src/db');
const { createApp } = require('../src/app');
const { loadCampaigns } = require('../src/campaigns');
const { resendNotifier, allSlots } = require('../src/demo');

const URL_ = process.env.TEST_DATABASE_URL;
const skip = URL_ ? false : 'TEST_DATABASE_URL is not set';
const TOKEN = 'test-admin-token';
// Sunday 20 Dec 2026, 07:00 Cairo (05:00 UTC). With 12 hours' notice the first open slot is Monday 11:00 Cairo.
const SUNDAY_7AM = Date.parse('2026-12-20T05:00:00Z');
const MONDAY_11 = '2026-12-21T09:00:00.000Z';
const MONDAY_1130 = '2026-12-21T09:30:00.000Z';

const clock = { t: SUNDAY_7AM };
const notified = [];
const notifier = { fail: false };
let db, base, server, ipn = 0;

test.before(async () => {
  if (skip) return;
  db = createDb(URL_, { max: 20 });
  server = http.createServer(createApp({
    db, campaigns: loadCampaigns().campaigns, adminToken: TOKEN, allowedOrigins: ['https://promoable-web-staging.onrender.com'],
    now: () => clock.t,
    notifyDemo: async (b) => { if (notifier.fail) throw new Error('mail down'); notified.push(b); },
  }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + server.address().port;
});
test.after(async () => { if (server) server.close(); if (db) await db.end(); });
test.beforeEach(async () => {
  if (skip) return;
  clock.t = SUNDAY_7AM; notified.length = 0; notifier.fail = false;
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
});

// Each call comes from its own client address unless one is given, so the hourly limit stays out of the way.
async function call(method, path, body, headers = {}) {
  ipn += 1;
  const h = Object.assign({ 'Content-Type': 'application/json', 'X-Forwarded-For': `10.0.${ipn >> 8 & 255}.${ipn & 255}` }, headers);
  const r = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await r.arrayBuffer());
  let json = null; try { json = JSON.parse(text); } catch { /* csv */ }
  return { status: r.status, body: json, text, headers: r.headers };
}
const booking = (extra = {}) => Object.assign({
  name: 'Mona Client', email: 'mona@brand.example', company: 'Brand Co', phone: '+20 100 123 4567',
  brief: 'Ramadan campaign, 50 EGP vouchers', slot: MONDAY_11, consent: true, marketing: false, locale: 'en',
}, extra);
const settle = () => new Promise((r) => setTimeout(r, 50));

test('slots: Sunday to Thursday, 11:00 to 16:30 Cairo time, 30 minutes apart, at least 12 hours ahead', { skip }, async () => {
  const r = await call('GET', '/demo/slots');
  assert.equal(r.status, 200);
  assert.equal(r.body.timeZone, 'Africa/Cairo');
  assert.equal(r.body.meetingMinutes, 20);
  const first = r.body.days[0];
  assert.equal(first.date, '2026-12-21', 'Sunday is too close (12 hours notice), so Monday comes first');
  assert.equal(first.slots[0], MONDAY_11);
  assert.equal(first.slots.length, 12);
  assert.equal(first.slots[11], '2026-12-21T14:30:00.000Z', 'last slot starts 16:30 Cairo');
  for (const d of r.body.days) {
    const wd = new Date(d.date + 'T12:00:00Z').getUTCDay();
    assert.ok(wd !== 5 && wd !== 6, `no slots on Friday or Saturday (${d.date})`);
  }
  assert.ok(r.body.days.length >= 9 && r.body.days.length <= 11, 'about two weeks ahead');
});

test('slots follow Egypt summer time (UTC+3)', { skip }, () => {
  // Saturday 3 Jul 2027, 21:00 Cairo summer time: 12 hours' notice reaches Sunday 09:00, so Sunday 11:00 is first.
  const s = allSlots(Date.parse('2027-07-03T18:00:00Z'));
  assert.equal(new Date(s[0]).toISOString(), '2027-07-04T08:00:00.000Z', '11:00 Cairo in summer is 08:00 UTC');
});

test('a booking is saved, its slot is no longer offered, and the team is notified', { skip }, async () => {
  const r = await call('POST', '/demo/bookings', booking({ name: 'منى أحمد' }), { Origin: 'https://promoable-web-staging.onrender.com' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.match(r.body.ref, /^D-[0-9A-F]{8}$/);
  assert.equal(r.body.slot, MONDAY_11);
  assert.equal(r.body.meetingMinutes, 20);
  assert.equal(r.headers.get('access-control-allow-origin'), 'https://promoable-web-staging.onrender.com');
  const s = await call('GET', '/demo/slots');
  assert.ok(!s.body.days[0].slots.includes(MONDAY_11), 'booked slot is gone');
  assert.ok(s.body.days[0].slots.includes(MONDAY_1130));
  await settle();
  assert.equal(notified.length, 1);
  assert.equal(notified[0].email, 'mona@brand.example');
  assert.equal(notified[0].name, 'منى أحمد');
  const row = (await db.query('SELECT * FROM demo_bookings')).rows[0];
  assert.equal(row.terms_version, 'site_terms_2026_12');
  assert.equal(row.phone, '+201001234567');
});

test('the same slot cannot be booked twice, and one email has one upcoming demo', { skip }, async () => {
  assert.equal((await call('POST', '/demo/bookings', booking())).status, 201);
  const other = await call('POST', '/demo/bookings', booking({ email: 'sara@other.example' }));
  assert.equal(other.status, 409);
  assert.match(other.body.error, /just booked/);
  const again = await call('POST', '/demo/bookings', booking({ email: 'MONA@brand.example', slot: MONDAY_1130 }));
  assert.equal(again.status, 409);
  assert.match(again.body.error, /already have a demo/);
  assert.equal(again.body.slot, MONDAY_11, 'tells the client when their demo is');
});

test('20 clients booking the same slot at once: exactly one gets it', { skip }, async () => {
  const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => call('POST', '/demo/bookings', booking({ email: `c${i}@brand.example` }))));
  assert.equal(rs.filter((r) => r.status === 201).length, 1);
  assert.equal(rs.filter((r) => r.status === 409).length, 19);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM demo_bookings')).rows[0].n, 1);
});

test('only offered slots can be booked: not Friday, not too soon, not off the half hour, not past the window', { skip }, async () => {
  for (const slot of ['2026-12-25T09:00:00.000Z', '2026-12-20T09:00:00.000Z', '2026-12-21T09:10:00.000Z', '2027-02-01T09:00:00.000Z', '2026-12-21T07:00:00.000Z']) {
    const r = await call('POST', '/demo/bookings', booking({ slot }));
    assert.equal(r.status, 409, slot);
  }
});

test('the form is checked: consent, name, work email, company, phone, brief length', { skip }, async () => {
  const cases = [
    [{ consent: false }, /consent/], [{ consent: undefined }, /consent/], [{ name: 'A' }, /name/], [{ email: 'nope' }, /email/],
    [{ email: 'a@b' }, /email/], [{ company: '' }, /company/], [{ phone: '12ab' }, /phone/], [{ brief: 'x'.repeat(1001) }, /brief/],
    [{ slot: 'tomorrow' }, /slot/], [{ marketing: 'yes' }, /marketing/],
  ];
  for (const [extra, msg] of cases) {
    const r = await call('POST', '/demo/bookings', booking(extra));
    assert.equal(r.status, 400, JSON.stringify(extra));
    assert.match(r.body.error, msg);
  }
  const ok = await call('POST', '/demo/bookings', booking({ phone: '٠١٠٠١٢٣٤٥٦٧', brief: '' }));
  assert.equal(ok.status, 201, 'Arabic digits in the phone number are accepted; brief is optional');
  assert.equal((await db.query('SELECT phone, brief FROM demo_bookings')).rows[0].phone, '01001234567');
});

test('a failed email does not lose the booking or fail the request', { skip }, async () => {
  notifier.fail = true;
  const r = await call('POST', '/demo/bookings', booking());
  assert.equal(r.status, 201);
  await settle();
  assert.equal((await db.query('SELECT count(*)::int AS n FROM demo_bookings')).rows[0].n, 1);
});

test('one client address can try at most 5 bookings an hour', { skip }, async () => {
  const ip = { 'X-Forwarded-For': '203.0.113.9' };
  for (let i = 0; i < 5; i++) assert.notEqual((await call('POST', '/demo/bookings', booking({ email: `r${i}@x.example`, consent: false }), ip)).status, 429);
  assert.equal((await call('POST', '/demo/bookings', booking(), ip)).status, 429);
  assert.equal((await call('POST', '/demo/bookings', booking(), { 'X-Forwarded-For': '6.6.6.6, 203.0.113.9' })).status, 429, 'a faked first address does not get around it');
  clock.t += 3600e3 + 1;
  assert.notEqual((await call('POST', '/demo/bookings', booking({ slot: '2026-12-22T09:00:00.000Z' }), ip)).status, 429, 'allowed again an hour later');
});

test('admin CSV lists bookings in Cairo time, keeps Arabic, guards formulas, needs the token', { skip }, async () => {
  await call('POST', '/demo/bookings', booking({ name: 'منى أحمد', company: '=HYPERLINK("x")' }));
  assert.equal((await call('GET', '/admin/demo-bookings.csv')).status, 401);
  const r = await call('GET', '/admin/demo-bookings.csv', undefined, { Authorization: 'Bearer ' + TOKEN });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/csv/);
  assert.ok(r.text.startsWith('\uFEFF"slot_cairo","name","email","company"'));
  assert.ok(r.text.includes('"2026-12-21 11:00"'), 'slot shown in Cairo time');
  assert.ok(r.text.includes('"منى أحمد"'));
  assert.ok(r.text.includes(`"'=HYPERLINK(""x"")"`), 'formula is neutralised');
});

test('email notifier: off without settings; sends one email through Resend with the booking', async () => {
  assert.equal(resendNotifier({ apiKey: '', to: 'team@x.example' }), null);
  assert.equal(resendNotifier({ apiKey: 'k', to: '' }), null);
  const sent = [];
  const notify = resendNotifier({ apiKey: 're_test', to: 'team@x.example', fetchImpl: async (url, opt) => { sent.push({ url, opt }); return { ok: true }; } });
  await notify({ ref: 'D-1234ABCD', slot: MONDAY_11, name: 'Mona', email: 'mona@brand.example', company: 'Brand Co', phone: null, brief: null });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://api.resend.com/emails');
  assert.equal(sent[0].opt.headers.Authorization, 'Bearer re_test');
  const body = JSON.parse(sent[0].opt.body);
  assert.deepEqual(body.to, ['team@x.example']);
  assert.equal(body.reply_to, 'mona@brand.example');
  assert.match(body.subject, /Brand Co, Monday 21 December/);
  assert.match(body.text, /11:00 \(Cairo time\)/);
  const failing = resendNotifier({ apiKey: 'k', to: 't@x.example', fetchImpl: async () => ({ ok: false, status: 403 }) });
  await assert.rejects(failing({ ref: 'D-1', slot: MONDAY_11, name: 'a', email: 'b@c.de', company: 'c' }), /403/);
});
