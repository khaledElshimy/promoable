'use strict';
// Client accounts and campaign setup ("Get started"), against a real Postgres.
// Set TEST_DATABASE_URL (the database is wiped).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createDb } = require('../src/db');
const { createApp } = require('../src/app');
const { loadCampaigns } = require('../src/campaigns');
const { TERMS_VERSION, verifyPassword } = require('../src/accounts');

const URL_ = process.env.TEST_DATABASE_URL;
const skip = URL_ ? false : 'TEST_DATABASE_URL is not set';
const ADMIN = 'test-admin-token';
const SITE = 'https://promoable-web-staging.onrender.com';
// Saturday 19 Dec 2026, 12:00 Cairo.
const NOON = Date.parse('2026-12-19T10:00:00Z');
const clock = { t: NOON };
let db, base, server, ipn = 0;

test.before(async () => {
  if (skip) return;
  db = createDb(URL_, { max: 10 });
  server = http.createServer(createApp({ db, campaigns: loadCampaigns().campaigns, adminToken: ADMIN, allowedOrigins: [SITE], now: () => clock.t }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + server.address().port;
});
test.after(async () => { if (server) server.close(); if (db) await db.end(); });
test.beforeEach(async () => {
  if (skip) return;
  clock.t = NOON;
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.migrate();
});

async function call(method, path, body, { token, ip, headers = {} } = {}) {
  ipn += 1;
  const h = Object.assign({ 'Content-Type': 'application/json', 'X-Forwarded-For': ip || `10.1.${ipn >> 8 & 255}.${ipn & 255}` }, headers);
  if (token) h.Authorization = 'Bearer ' + token;
  const r = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* empty */ }
  return { status: r.status, body: json, headers: r.headers };
}

const account = (extra = {}) => Object.assign({
  name: 'Mona Client', email: 'Mona@Brand.example', company: 'Brand Co', phone: '+20 ١٠٠ 123 4567',
  password: 'correct horse battery', consent: true, termsVersion: TERMS_VERSION, marketing: false,
}, extra);

const SETUP = {
  brand: { name: 'Brand Co', color: '#ff7a6b', accent: '#2B2340' },
  game: 'scratch-card',
  locales: ['ar', 'en'],
  prizes: [
    { name: { en: 'Free coffee', ar: 'قهوة مجانية' }, chance: 10, dailyCap: 50 },
    { name: { en: '20% off', ar: 'خصم ٢٠٪' }, chance: 25.5, dailyCap: 200 },
  ],
  startDate: '2026-12-30', endDate: '2027-01-15',
  notes: 'Ramadan teaser',
};

async function signedIn(extra) {
  const r = await call('POST', '/auth/signup', account(extra));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.token;
}

test('sign up: account created with a hashed password and a sign-in token', { skip }, async () => {
  const r = await call('POST', '/auth/signup', account({ marketing: true }));
  assert.equal(r.status, 201);
  assert.match(r.body.token, /^[A-Za-z0-9_-]{40,}$/);
  assert.deepEqual(r.body.client, { email: 'mona@brand.example', name: 'Mona Client', company: 'Brand Co' });
  const row = (await db.query('SELECT * FROM clients')).rows[0];
  assert.equal(row.phone, '+201001234567', 'Arabic digits and spaces are accepted');
  assert.equal(row.marketing, true);
  assert.equal(row.terms_version, TERMS_VERSION);
  assert.ok(!row.password_hash.includes('correct horse'), 'no plain password stored');
  assert.ok(await verifyPassword('correct horse battery', row.password_hash));
  const tok = (await db.query('SELECT token_hash FROM client_tokens')).rows[0].token_hash;
  assert.notEqual(tok, r.body.token, 'only a hash of the token is stored');

  const again = await call('POST', '/auth/signup', account({ email: 'MONA@brand.example' }));
  assert.equal(again.status, 409);
  assert.equal(again.body.error, 'an account with this email already exists');
});

test('sign up: consent, name, email, company, phone and password are checked', { skip }, async () => {
  const cases = [
    [{ consent: false }, 'terms consent is required'],
    [{ termsVersion: 'old' }, 'terms consent is required'],
    [{ name: ' ' }, 'name is required'],
    [{ email: 'not-an-email' }, 'a valid work email is required'],
    [{ company: '' }, 'company is required'],
    [{ phone: '12' }, 'phone must be 7 to 15 digits'],
    [{ password: 'short' }, 'password must be at least 10 characters'],
  ];
  for (const [extra, error] of cases) {
    const r = await call('POST', '/auth/signup', account(extra));
    assert.equal(r.status, 400, JSON.stringify(extra));
    assert.equal(r.body.error, error);
  }
  assert.equal((await db.query('SELECT count(*)::int AS n FROM clients')).rows[0].n, 0);
  const noPhone = await call('POST', '/auth/signup', account({ phone: '' }));
  assert.equal(noPhone.status, 201, 'phone is optional');
});

test('sign in, sign out and token expiry', { skip }, async () => {
  await signedIn();
  const wrong = await call('POST', '/auth/login', { email: 'mona@brand.example', password: 'wrong password!' });
  const unknown = await call('POST', '/auth/login', { email: 'nobody@brand.example', password: 'correct horse battery' });
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.equal(wrong.body.error, unknown.body.error, 'the same answer for a wrong password and an unknown email');

  const ok = await call('POST', '/auth/login', { email: ' MONA@brand.example ', password: 'correct horse battery' });
  assert.equal(ok.status, 200);
  const me = await call('GET', '/me', undefined, { token: ok.body.token });
  assert.equal(me.status, 200);
  assert.equal(me.body.client.company, 'Brand Co');
  assert.deepEqual(me.body.campaigns, []);

  assert.equal((await call('GET', '/me')).status, 401, 'no token');
  assert.equal((await call('GET', '/me', undefined, { token: 'nope' })).status, 401, 'unknown token');

  assert.equal((await call('POST', '/auth/logout', undefined, { token: ok.body.token })).status, 200);
  assert.equal((await call('GET', '/me', undefined, { token: ok.body.token })).status, 401, 'signed out');

  const later = (await call('POST', '/auth/login', { email: 'mona@brand.example', password: 'correct horse battery' })).body.token;
  clock.t = NOON + 31 * 864e5;
  assert.equal((await call('GET', '/me', undefined, { token: later })).status, 401, 'tokens expire after 30 days');
});

test('sign in: 10 failed tries per email in 15 minutes, then 429', { skip }, async () => {
  // Its own email: the API keeps failed tries in memory, also across these tests.
  await signedIn({ email: 'limit@brand.example' });
  const ok = () => call('POST', '/auth/login', { email: 'limit@brand.example', password: 'correct horse battery' });
  for (let i = 0; i < 3; i++) assert.equal((await ok()).status, 200, 'successful sign-ins do not count');
  for (let i = 0; i < 10; i++) assert.equal((await call('POST', '/auth/login', { email: 'limit@brand.example', password: 'x' + i })).status, 401);
  assert.equal((await ok()).status, 429);
  clock.t += 16 * 60e3;
  assert.equal((await ok()).status, 200);
});

test('campaign setup: drafts save partial setups, only for their owner', { skip }, async () => {
  const token = await signedIn();
  const other = await signedIn({ email: 'omar@other.example' });
  const c = await call('POST', '/client/campaigns', {}, { token });
  assert.equal(c.status, 201);
  assert.match(c.body.id, /^cc_[a-z0-9]{12}$/);
  assert.equal(c.body.status, 'draft');

  const partial = await call('PUT', `/client/campaigns/${c.body.id}`, { setup: { brand: { name: 'Brand Co' }, game: 'spin-the-wheel', extra: 'dropped' } }, { token });
  assert.equal(partial.status, 200);
  assert.equal(partial.body.setup.brand.name, 'Brand Co');
  assert.equal(partial.body.setup.extra, undefined, 'unknown fields are not stored');

  const full = await call('PUT', `/client/campaigns/${c.body.id}`, { setup: SETUP }, { token });
  assert.equal(full.status, 200);
  assert.equal(full.body.setup.brand.color, '#FF7A6B');
  assert.deepEqual(full.body.setup.locales, ['en', 'ar']);
  assert.equal(full.body.setup.prizes[1].name.ar, 'خصم ٢٠٪');

  assert.equal((await call('GET', `/client/campaigns/${c.body.id}`, undefined, { token: other })).status, 404, 'not visible to another client');
  assert.equal((await call('PUT', `/client/campaigns/${c.body.id}`, { setup: SETUP }, { token: other })).status, 404);
  assert.equal((await call('POST', `/client/campaigns/${c.body.id}/submit`, undefined, { token: other })).status, 404);
  const mine = await call('GET', '/me', undefined, { token });
  assert.deepEqual(mine.body.campaigns.map((x) => x.id), [c.body.id]);
  assert.deepEqual((await call('GET', '/me', undefined, { token: other })).body.campaigns, []);
});

test('campaign setup: bad values are refused', { skip }, async () => {
  const token = await signedIn();
  const id = (await call('POST', '/client/campaigns', {}, { token })).body.id;
  const put = (setup) => call('PUT', `/client/campaigns/${id}`, { setup }, { token });
  const cases = [
    [{ game: 'tetris' }, 'unknown game'],
    [{ brand: { color: 'red' } }, 'brand color must look like #FF7A6B'],
    [{ locales: ['fr'] }, 'languages must be en and/or ar'],
    [{ prizes: [{ chance: 60 }, { chance: 41 }] }, 'the chances add up to more than 100%'],
    [{ prizes: [{ chance: 0 }] }, 'prize 1: chance must be more than 0 and at most 100'],
    [{ prizes: [{ dailyCap: 1.5 }] }, 'prize 1: prizes per day must be a whole number from 1 to 100000'],
    [{ startDate: '2027-01-10', endDate: '2027-01-01' }, 'the end date is before the start date'],
    [{ startDate: '30/12/2026' }, 'start date must be YYYY-MM-DD'],
  ];
  for (const [setup, error] of cases) {
    const r = await put(setup);
    assert.equal(r.status, 400, JSON.stringify(setup));
    assert.equal(r.body.error, error);
  }
});

test('review: incomplete setups cannot be sent; the team asks for changes, then puts it live', { skip }, async () => {
  const token = await signedIn();
  const id = (await call('POST', '/client/campaigns', { setup: { brand: { name: 'Brand Co' } } }, { token })).body.id;

  const early = await call('POST', `/client/campaigns/${id}/submit`, undefined, { token });
  assert.equal(early.status, 400);
  assert.equal(early.body.error, 'brand color is required');
  const missingAr = await call('PUT', `/client/campaigns/${id}`, { setup: Object.assign({}, SETUP, { prizes: [{ name: { en: 'Free coffee' }, chance: 10, dailyCap: 5 }] }) }, { token });
  assert.equal(missingAr.status, 200, 'a draft may be missing the Arabic name');
  assert.equal((await call('POST', `/client/campaigns/${id}/submit`, undefined, { token })).body.error, 'prize 1 needs a name in Arabic');

  await call('PUT', `/client/campaigns/${id}`, { setup: SETUP }, { token });
  const sent = await call('POST', `/client/campaigns/${id}/submit`, undefined, { token });
  assert.equal(sent.status, 200);
  assert.equal(sent.body.status, 'submitted');
  assert.ok(sent.body.submittedAt);
  assert.equal((await call('PUT', `/client/campaigns/${id}`, { setup: SETUP }, { token })).status, 409, 'locked while with the team');
  assert.equal((await call('POST', `/client/campaigns/${id}/submit`, undefined, { token })).status, 409);

  // The team's side, with the admin token.
  assert.equal((await call('GET', '/admin/client-campaigns?status=submitted')).status, 401);
  assert.equal((await call('GET', '/admin/client-campaigns?status=submitted', undefined, { token })).status, 401, 'a client token is not an admin token');
  const list = await call('GET', '/admin/client-campaigns?status=submitted', undefined, { headers: { Authorization: 'Bearer ' + ADMIN } });
  assert.equal(list.status, 200);
  assert.equal(list.body.campaigns.length, 1);
  assert.equal(list.body.campaigns[0].client.email, 'mona@brand.example');
  assert.equal(list.body.campaigns[0].setup.game, 'scratch-card');

  const review = (body) => call('POST', `/admin/client-campaigns/${id}/review`, body, { headers: { Authorization: 'Bearer ' + ADMIN } });
  assert.equal((await review({ decision: 'changes_requested' })).body.error, 'say what to change in the note');
  const changes = await review({ decision: 'changes_requested', note: 'Please send your logo and lower the coffee chance to 5%.' });
  assert.equal(changes.status, 200);
  const seen = (await call('GET', '/me', undefined, { token })).body.campaigns[0];
  assert.equal(seen.status, 'changes_requested');
  assert.equal(seen.reviewNote, 'Please send your logo and lower the coffee chance to 5%.');

  const fixed = JSON.parse(JSON.stringify(SETUP)); fixed.prizes[0].chance = 5;
  assert.equal((await call('PUT', `/client/campaigns/${id}`, { setup: fixed }, { token })).status, 200, 'editable again');
  assert.equal((await call('POST', `/client/campaigns/${id}/submit`, undefined, { token })).body.status, 'submitted');

  assert.equal((await review({ decision: 'live' })).body.error, 'link must be the https address of the live game');
  assert.equal((await review({ decision: 'live', link: 'http://insecure.example/x' })).status, 400);
  const live = await review({ decision: 'live', link: 'https://khaledelshimy.github.io/promoable/play/scratch-card/' });
  assert.equal(live.status, 200);
  assert.equal(live.body.status, 'live');
  assert.equal((await review({ decision: 'live', link: 'https://x.example/again' })).status, 409, 'only submitted campaigns are reviewed');

  const done = (await call('GET', `/client/campaigns/${id}`, undefined, { token })).body;
  assert.equal(done.status, 'live');
  assert.equal(done.link, 'https://khaledelshimy.github.io/promoable/play/scratch-card/');
  assert.equal((await call('PUT', `/client/campaigns/${id}`, { setup: SETUP }, { token })).status, 409, 'live campaigns are locked');
});

test('review: an end date that has passed cannot be sent', { skip }, async () => {
  const token = await signedIn();
  const id = (await call('POST', '/client/campaigns', { setup: Object.assign({}, SETUP, { startDate: '2026-12-01', endDate: '2026-12-18' }) }, { token })).body.id;
  const r = await call('POST', `/client/campaigns/${id}/submit`, undefined, { token });
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'the end date has already passed');
});

test('the website may send a sign-in token and save with PUT (CORS)', { skip }, async () => {
  const r = await fetch(base + '/me', { method: 'OPTIONS', headers: { Origin: SITE, 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'authorization,content-type' } });
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('access-control-allow-origin'), SITE);
  assert.match(r.headers.get('access-control-allow-methods'), /PUT/);
  assert.match(r.headers.get('access-control-allow-headers'), /Authorization/);
  const other = await fetch(base + '/me', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } });
  assert.equal(other.headers.get('access-control-allow-origin'), null);
});

test('preview: public brand, game and prizes of a draft, without the client\'s details or notes', { skip }, async () => {
  const token = await signedIn();
  const id = (await call('POST', '/client/campaigns', { setup: { brand: { name: '' } } }, { token })).body.id;
  const early = await call('GET', `/preview/${id}`);
  assert.equal(early.status, 409, 'no game or prize yet');
  assert.equal(early.body.error, 'choose a game and add a prize with a name and a chance to preview it');

  const setup = JSON.parse(JSON.stringify(SETUP));
  setup.brand = { name: '' };
  setup.prizes.push({ name: { en: 'No chance yet' } });
  await call('PUT', `/client/campaigns/${id}`, { setup }, { token });
  const r = await call('GET', `/preview/${id}`);
  assert.equal(r.status, 200, 'no sign-in needed');
  assert.deepEqual(r.body, {
    id, gameId: 'scratch-card', locales: ['en', 'ar'],
    brand: { name: 'Brand Co', color: '#FF7A6B', accent: '#2B2340' },
    prizes: [
      { id: 'p1', name: { en: 'Free coffee', ar: 'قهوة مجانية' }, chance: 10, dailyCap: 50 },
      { id: 'p2', name: { en: '20% off', ar: 'خصم ٢٠٪' }, chance: 25.5, dailyCap: 200 },
    ],
    intro: { title: { en: '', ar: '' }, text: { en: '', ar: '' } },
    logo: null,
  }, 'company name and default colours fill in; a prize without a chance is left out; no notes or email');
  assert.equal((await call('GET', '/preview/cc_aaaaaaaaaaaa')).status, 404);
  assert.equal((await call('GET', '/preview/cc_SHORT')).status, 404, 'malformed id');
});

test('names cannot carry markup: < and > are refused in the brand and prize names', { skip }, async () => {
  const token = await signedIn();
  const id = (await call('POST', '/client/campaigns', {}, { token })).body.id;
  const a = await call('PUT', `/client/campaigns/${id}`, { setup: { brand: { name: '<b>Brand</b>' } } }, { token });
  assert.equal(a.body.error, 'brand name cannot contain < or >');
  const b = await call('PUT', `/client/campaigns/${id}`, { setup: { prizes: [{ name: { ar: '<img src=x onerror=alert(1)>' } }] } }, { token });
  assert.equal(b.body.error, 'prize 1 name cannot contain < or >');
});

test('intro text: optional per language, length-checked, shown in the preview', { skip }, async () => {
  const token = await signedIn();
  const id = (await call('POST', '/client/campaigns', {}, { token })).body.id;
  const setup = JSON.parse(JSON.stringify(SETUP));
  setup.intro = { title: { en: '  Win with Brand Co  ', ar: 'اربح مع براند' }, text: { en: 'One try a day.', ar: 'محاولة واحدة يوميًا.' } };
  const r = await call('PUT', `/client/campaigns/${id}`, { setup }, { token });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.setup.intro, { title: { en: 'Win with Brand Co', ar: 'اربح مع براند' }, text: { en: 'One try a day.', ar: 'محاولة واحدة يوميًا.' } });
  assert.deepEqual((await call('GET', `/preview/${id}`)).body.intro, r.body.setup.intro);

  const long = await call('PUT', `/client/campaigns/${id}`, { setup: { intro: { title: { ar: 'ا'.repeat(41) } } } }, { token });
  assert.equal(long.body.error, 'intro title must be up to 40 characters');
  const long2 = await call('PUT', `/client/campaigns/${id}`, { setup: { intro: { text: { en: 'x'.repeat(161) } } } }, { token });
  assert.equal(long2.body.error, 'intro text must be up to 160 characters');
  const tag = await call('PUT', `/client/campaigns/${id}`, { setup: { intro: { text: { en: '<script>' } } } }, { token });
  assert.equal(tag.body.error, 'intro text cannot contain < or >');
  // Empty intro is fine for sending: the game's own text is used.
  await call('PUT', `/client/campaigns/${id}`, { setup: SETUP }, { token });
  assert.equal((await call('POST', `/client/campaigns/${id}/submit`, {}, { token })).status, 200);
});

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4f70000000049454e44ae426082', 'hex');
const dataUrl = (type, bytes) => `data:${type};base64,${bytes.toString('base64')}`;

test('logo: PNG, JPEG or WebP up to 300 KB; served publicly with its real type; never SVG', { skip }, async () => {
  const token = await signedIn();
  const id = (await call('POST', '/client/campaigns', { setup: SETUP }, { token })).body.id;
  const up = await call('PUT', `/client/campaigns/${id}/logo`, { dataUrl: dataUrl('image/png', PNG) }, { token });
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.match(up.body.logo, new RegExp(`^/logo/${id}\\?v=\\d+$`));
  assert.equal((await call('GET', '/me', undefined, { token })).body.campaigns[0].logo, up.body.logo);
  assert.equal((await call('GET', `/preview/${id}`)).body.logo, up.body.logo);

  const img = await fetch(base + `/logo/${id}`);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.equal(img.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(img.headers.get('content-security-policy'), "default-src 'none'");
  assert.ok(Buffer.from(await img.arrayBuffer()).equals(PNG));

  const svg = await call('PUT', `/client/campaigns/${id}/logo`, { dataUrl: 'data:image/svg+xml;base64,' + Buffer.from('<svg onload="alert(1)"/>').toString('base64') }, { token });
  assert.equal(svg.body.error, 'the logo must be a PNG, JPEG or WebP image');
  const fake = await call('PUT', `/client/campaigns/${id}/logo`, { dataUrl: dataUrl('image/png', Buffer.from('<html>not an image</html>')) }, { token });
  assert.equal(fake.body.error, 'the logo must be a PNG, JPEG or WebP image', 'the bytes are checked, not only the label');
  const big = Buffer.concat([PNG, Buffer.alloc(300 * 1024)]);
  const tooBig = await call('PUT', `/client/campaigns/${id}/logo`, { dataUrl: dataUrl('image/png', big) }, { token });
  assert.equal(tooBig.status, 413);

  const other = await signedIn({ email: 'other@brand.example' });
  assert.equal((await call('PUT', `/client/campaigns/${id}/logo`, { dataUrl: dataUrl('image/png', PNG) }, { token: other })).status, 404, 'only the owner');
  assert.equal((await call('PUT', `/client/campaigns/${id}/logo`, { dataUrl: null })).status, 401);

  const gone = await call('PUT', `/client/campaigns/${id}/logo`, { dataUrl: null }, { token });
  assert.equal(gone.body.logo, null);
  assert.equal((await fetch(base + `/logo/${id}`)).status, 404);

  await call('PUT', `/client/campaigns/${id}/logo`, { dataUrl: dataUrl('image/png', PNG) }, { token });
  await call('POST', `/client/campaigns/${id}/submit`, {}, { token });
  const locked = await call('PUT', `/client/campaigns/${id}/logo`, { dataUrl: null }, { token });
  assert.equal(locked.status, 409, 'not while with the team');
  const admin = await call('GET', '/admin/client-campaigns?status=submitted', undefined, { headers: { Authorization: 'Bearer ' + ADMIN } });
  assert.match(admin.body.campaigns[0].logo, new RegExp(`^/logo/${id}\\?v=\\d+$`), 'the team sees the logo link');
});
