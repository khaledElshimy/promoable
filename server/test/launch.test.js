'use strict';
// Self-serve launch (20 Dec 2026): the client launches without a review. On a live campaign,
// brand, logo and texts change at once; changes to the game, languages, prizes, chances, limits
// or dates wait for the team while players keep the current ones. Client and team can pause.
// Against a real Postgres: set TEST_DATABASE_URL (the database is wiped).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createDb } = require('../src/db');
const { createApp } = require('../src/app');
const { loadCampaigns } = require('../src/campaigns');
const { TERMS_VERSION } = require('../src/accounts');

const URL_ = process.env.TEST_DATABASE_URL;
const skip = URL_ ? false : 'TEST_DATABASE_URL is not set';
const ADMIN_H = { Authorization: 'Bearer test-admin-token' };
const NOON = Date.parse('2026-12-20T10:00:00Z'); // Sunday 20 Dec 2026, 12:00 Cairo
const clock = { t: NOON, r: null };
let db, base, server, ipn = 0;

test.before(async () => {
  if (skip) return;
  db = createDb(URL_, { max: 20 });
  server = http.createServer(createApp({
    db, campaigns: loadCampaigns().campaigns, adminToken: 'test-admin-token', allowedOrigins: ['https://khaledelshimy.github.io'], now: () => clock.t, rand: () => (clock.r == null ? Math.random() : clock.r),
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
  const h = Object.assign({ 'Content-Type': 'application/json', 'X-Forwarded-For': `10.4.${ipn >> 8 & 255}.${ipn & 255}` }, headers);
  if (token) h.Authorization = 'Bearer ' + token;
  const r = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, body: json };
}
const admin = (id, body) => call('POST', `/admin/client-campaigns/${id}/review`, body, { headers: ADMIN_H });
const clone = (o) => JSON.parse(JSON.stringify(o));

const SETUP = {
  brand: { name: 'Café Nile', color: '#0B5D63', accent: '#F5B841' },
  game: 'scratch-card', locales: ['en', 'ar'],
  intro: { title: { en: 'Win with Café Nile', ar: 'اكسب مع كافيه النيل' }, text: { en: '', ar: '' } },
  prizes: [{ name: { en: 'Free karak', ar: 'كرك مجاني' }, chance: 30, dailyCap: 100 }],
  startDate: '2026-12-20', endDate: '2026-12-31',
};

async function client(tag = 'mona') {
  const su = await call('POST', '/auth/signup', {
    name: 'Mona Client', email: `${tag}${ipn}@brand.example`, company: 'Brand Co', password: 'correct horse battery', consent: true, termsVersion: TERMS_VERSION,
  });
  return su.body.token;
}
async function launched(setup = SETUP) {
  const token = await client();
  const id = (await call('POST', '/client/campaigns', { setup }, { token })).body.id;
  const r = await call('POST', `/client/campaigns/${id}/launch`, {}, { token });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { token, id, campaign: r.body };
}
const ev = (id, type, sessionId, extra = {}) => Object.assign({ type, schema_version: '1', gameId: 'scratch-card', campaignId: id, sessionId, ts: clock.t, locale: 'en' }, extra);
async function play(id, sessionId, phone) {
  const st = await call('POST', '/events', ev(id, 'start', sessionId));
  if (st.status !== 200) return st;
  await call('POST', '/leads', { schema_version: '1', campaignId: id, gameId: 'scratch-card', sessionId, ts: clock.t, name: 'Omar Test', phone, consent: true, termsVersion: 'terms_2026_12', marketing: false });
  return call('POST', '/events', ev(id, 'score', sessionId, { value: 1 }));
}

test('the client launches a complete setup and it plays at once, with no review', { skip }, async () => {
  const token = await client();
  const id = (await call('POST', '/client/campaigns', { setup: { brand: { name: 'Café Nile' } } }, { token })).body.id;
  const early = await call('POST', `/client/campaigns/${id}/launch`, {}, { token });
  assert.deepEqual([early.status, early.body.error], [400, 'brand color is required']);
  const noAr = clone(SETUP); noAr.prizes[0].name.ar = '';
  assert.equal((await call('PUT', `/client/campaigns/${id}`, { setup: noAr }, { token })).status, 200, 'a draft may be unfinished');
  assert.equal((await call('POST', `/client/campaigns/${id}/launch`, {}, { token })).body.error, 'prize 1 needs a name in Arabic');
  assert.equal((await call('GET', `/campaign/${id}`)).status, 409, 'not playable before launch');

  await call('PUT', `/client/campaigns/${id}`, { setup: SETUP }, { token });
  const other = await client('omar');
  assert.equal((await call('POST', `/client/campaigns/${id}/launch`, {}, { token: other })).status, 404);
  const r = await call('POST', `/client/campaigns/${id}/launch`, {}, { token });
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'live');
  assert.equal(r.body.launchedAt, new Date(NOON).toISOString());
  assert.deepEqual([r.body.pending, r.body.pausedBy], [null, null]);
  assert.equal((await call('POST', `/client/campaigns/${id}/launch`, {}, { token })).status, 409, 'once');
  assert.equal((await call('GET', `/campaign/${id}`)).status, 200);
  clock.r = 0.9;
  const won = await play(id, 's1', '01012345678');
  assert.equal(won.status, 200, JSON.stringify(won.body));
  assert.equal(won.body.prizeId, 'p1');
});

test('on a live game, brand and texts change at once; prize and date changes wait for the team', { skip }, async () => {
  const { token, id } = await launched();
  const look = clone(SETUP);
  look.brand = { name: 'Café Nile Zamalek', color: '#123456', accent: '#ABCDEF' };
  look.intro.title.ar = 'العب واكسب';
  const a = await call('PUT', `/client/campaigns/${id}`, { setup: look }, { token });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(a.body.pending, null, 'nothing to review');
  const live1 = (await call('GET', `/campaign/${id}`)).body;
  assert.deepEqual([live1.brand.name, live1.brand.color, live1.intro.title.ar], ['Café Nile Zamalek', '#123456', 'العب واكسب']);

  // A bigger chance, a second prize and a later end date: held for the team.
  const more = clone(look);
  more.prizes = [{ name: { en: 'Free karak', ar: 'كرك مجاني' }, chance: 50, dailyCap: 100 }, { name: { en: 'Free cake', ar: 'كيكة مجانية' }, chance: 10, dailyCap: 5 }];
  more.endDate = '2027-01-15';
  more.intro.text.en = 'One try each.';
  const b = await call('PUT', `/client/campaigns/${id}`, { setup: more }, { token });
  assert.equal(b.status, 200);
  assert.deepEqual(b.body.pending, { game: 'scratch-card', locales: ['en', 'ar'], prizes: more.prizes, startDate: '2026-12-20', endDate: '2027-01-15' });
  assert.equal(b.body.pendingAt, new Date(NOON).toISOString());
  assert.deepEqual(b.body.setup.prizes, SETUP.prizes, 'players keep the current prizes');
  assert.equal(b.body.setup.endDate, '2026-12-31');
  assert.equal(b.body.setup.intro.text.en, 'One try each.', 'the text changed at once all the same');
  const live2 = (await call('GET', `/campaign/${id}`)).body;
  assert.deepEqual(live2.prizes.map((p) => p.name.en), ['Free karak']);
  assert.equal(live2.endDate, '2026-12-31');
  assert.deepEqual((await call('GET', `/preview/${id}`)).body.prizes.map((p) => [p.name.en, p.chance]), [['Free karak', 50], ['Free cake', 10]], 'the preview shows the changes');
  clock.r = 0.5; // "no prize" comes first: 0.5 loses with 70% no prize, wins p1 once it is 40%
  assert.equal((await play(id, 's1', '01012345678')).body.prizeId, null, 'the draw uses the current chances');

  // Saving again with the same changes keeps their time; a look change alone does not drop them.
  clock.t += 60e3;
  more.brand.name = 'Café Nile';
  const c = await call('PUT', `/client/campaigns/${id}`, { setup: more }, { token });
  assert.equal(c.body.pendingAt, new Date(NOON).toISOString());
  assert.equal(c.body.setup.brand.name, 'Café Nile');

  // The team sees it, and approves: the new prizes and dates reach players.
  const list = await call('GET', '/admin/client-campaigns?pending=1', undefined, { headers: ADMIN_H });
  assert.deepEqual(list.body.campaigns.map((x) => x.id), [id]);
  assert.equal(list.body.campaigns[0].client.company, 'Brand Co');
  assert.equal((await call('GET', '/admin/client-campaigns?pending=1')).status, 401);
  const ok = await admin(id, { decision: 'approve_changes' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.pending, null);
  assert.deepEqual(ok.body.setup.prizes, more.prizes);
  assert.equal(ok.body.setup.endDate, '2027-01-15');
  assert.equal(ok.body.setup.intro.text.en, 'One try each.');
  assert.deepEqual((await call('GET', `/campaign/${id}`)).body.prizes.map((p) => p.name.en), ['Free karak', 'Free cake']);
  clock.r = 0.5;
  assert.equal((await play(id, 's2', '01112345678')).body.prizeId, 'p1', 'now drawn with 50%');
  assert.equal((await admin(id, { decision: 'approve_changes' })).body.error, 'no changes are waiting for review');
});

test('the team can turn changes down with a note; the client can withdraw them', { skip }, async () => {
  const { token, id } = await launched();
  const more = clone(SETUP); more.prizes[0].chance = 90;
  await call('PUT', `/client/campaigns/${id}`, { setup: more }, { token });
  assert.equal((await admin(id, { decision: 'reject_changes' })).body.error, 'say what to change in the note');
  const no = await admin(id, { decision: 'reject_changes', note: '90% is too high for a free drink; please keep it under 40%.' });
  assert.equal(no.status, 200);
  const seen = (await call('GET', `/client/campaigns/${id}`, undefined, { token })).body;
  assert.deepEqual([seen.pending, seen.pendingNote, seen.setup.prizes[0].chance], [null, '90% is too high for a free drink; please keep it under 40%.', 30]);

  // A new change clears the note; withdrawing it (or sending the current values) leaves nothing waiting.
  more.prizes[0].chance = 35;
  const again = await call('PUT', `/client/campaigns/${id}`, { setup: more }, { token });
  assert.deepEqual([again.body.pending.prizes[0].chance, again.body.pendingNote], [35, null]);
  const back = await call('PUT', `/client/campaigns/${id}`, { setup: SETUP }, { token });
  assert.equal(back.body.pending, null, 'the current values withdraw the change');
  await call('PUT', `/client/campaigns/${id}`, { setup: more }, { token });
  const w = await call('DELETE', `/client/campaigns/${id}/pending`, undefined, { token });
  assert.deepEqual([w.status, w.body.pending], [200, null]);
  assert.equal((await call('DELETE', `/client/campaigns/${id}/pending`, undefined, { token: await client('omar') })).status, 404);
});

test('a live game must stay complete; new dates must not be over already', { skip }, async () => {
  const { token, id } = await launched();
  const none = clone(SETUP); none.prizes = [];
  assert.equal((await call('PUT', `/client/campaigns/${id}`, { setup: none }, { token })).body.error, 'add at least one prize');
  const noName = clone(SETUP); noName.brand.name = '';
  assert.equal((await call('PUT', `/client/campaigns/${id}`, { setup: noName }, { token })).body.error, 'brand name is required');
  const past = clone(SETUP); past.startDate = '2026-12-01'; past.endDate = '2026-12-10';
  assert.equal((await call('PUT', `/client/campaigns/${id}`, { setup: past }, { token })).body.error, 'the end date has already passed');
  // Adding Arabic to an English-only game needs Arabic prize names, and waits for review with them.
  const { token: t2, id: id2 } = await launched(Object.assign(clone(SETUP), { locales: ['en'], prizes: [{ name: { en: 'Free karak', ar: '' }, chance: 30, dailyCap: 100 }] }));
  const ar = Object.assign(clone(SETUP), { locales: ['en', 'ar'], prizes: [{ name: { en: 'Free karak', ar: '' }, chance: 30, dailyCap: 100 }] });
  assert.equal((await call('PUT', `/client/campaigns/${id2}`, { setup: ar }, { token: t2 })).body.error, 'prize 1 needs a name in Arabic');
  ar.prizes[0].name.ar = 'كرك مجاني';
  const r = await call('PUT', `/client/campaigns/${id2}`, { setup: ar }, { token: t2 });
  assert.deepEqual([r.status, r.body.pending.locales, r.body.setup.locales], [200, ['en', 'ar'], ['en']]);
  assert.deepEqual((await call('GET', `/campaign/${id2}`)).body.locales, ['en']);
});

test('the client pauses and resumes their game; a game the team paused only the team resumes', { skip }, async () => {
  const { token, id } = await launched();
  assert.equal((await call('POST', `/client/campaigns/${id}/resume`, {}, { token })).body.error, 'this game is not paused');
  const p = await call('POST', `/client/campaigns/${id}/pause`, {}, { token });
  assert.deepEqual([p.status, p.body.status, p.body.pausedBy], [200, 'paused', 'client']);
  assert.equal((await call('GET', `/campaign/${id}`)).status, 409, 'players see "not available"');
  assert.equal((await play(id, 's1', '01012345678')).body.error, 'unknown campaign');
  const look = clone(SETUP); look.brand.name = 'Café Nile 2';
  assert.equal((await call('PUT', `/client/campaigns/${id}`, { setup: look }, { token })).body.setup.brand.name, 'Café Nile 2', 'editable while paused');
  assert.equal((await call('POST', `/client/campaigns/${id}/resume`, {}, { token })).body.status, 'live');
  assert.equal((await call('GET', `/campaign/${id}`)).status, 200);

  const tp = await admin(id, { decision: 'pause', note: 'Paused while we check the prize terms.' });
  assert.deepEqual([tp.status, tp.body.status, tp.body.pausedBy, tp.body.reviewNote], [200, 'paused', 'team', 'Paused while we check the prize terms.']);
  assert.equal((await call('POST', `/client/campaigns/${id}/resume`, {}, { token })).body.error, 'our team paused this game; please contact us to restart it');
  assert.equal((await admin(id, { decision: 'pause' })).status, 409);
  const tr = await admin(id, { decision: 'resume' });
  assert.deepEqual([tr.body.status, tr.body.pausedBy, tr.body.reviewNote], ['live', null, null]);
  assert.equal((await call('POST', `/client/campaigns/${id}/pause`, {}, { token: await client('omar') })).status, 404);
  assert.match((await admin(id, { decision: 'nope' })).body.error, /^decision must be one of approve_changes, reject_changes, pause, resume/);
});

test('older campaigns sent for review: the client can launch them, or the team can still decide', { skip }, async () => {
  const token = await client();
  const ids = [];
  for (let i = 0; i < 2; i += 1) ids.push((await call('POST', '/client/campaigns', { setup: SETUP }, { token })).body.id);
  await db.query("UPDATE client_campaigns SET status = 'submitted', submitted_at = now() WHERE id = ANY($1)", [ids]);
  assert.equal((await call('PUT', `/client/campaigns/${ids[0]}`, { setup: SETUP }, { token })).status, 200, 'editable');
  assert.equal((await call('POST', `/client/campaigns/${ids[0]}/launch`, {}, { token })).body.status, 'live');
  const old = await admin(ids[1], { decision: 'live' });
  assert.deepEqual([old.status, old.body.status], [200, 'live']);
  assert.ok(old.body.launchedAt);
  assert.equal((await admin(ids[1], { decision: 'live' })).body.error, 'campaign is live, not submitted');
});

test('game texts, a terms link and a light background: checked, and on a live game at once', { skip }, async () => {
  const { token, id } = await launched();
  const put = (patch) => call('PUT', `/client/campaigns/${id}`, { setup: Object.assign(clone(SETUP), patch) }, { token });
  for (const [patch, error] of [
    [{ texts: { en: { start: 'x'.repeat(25) } } }, 'the start text must be up to 24 characters'],
    [{ texts: { ar: { thanksWon: '<b>' } } }, 'the thanksWon text cannot contain < or >'],
    [{ termsUrl: { en: 'http://brand.example/terms' } }, 'the terms link must be a full https:// address'],
    [{ termsUrl: { ar: 'javascript:alert(1)' } }, 'the terms link must be a full https:// address'],
    [{ brand: Object.assign({}, SETUP.brand, { background: '#222222' }) }, 'choose a lighter background color, so text stays readable'],
    [{ brand: Object.assign({}, SETUP.brand, { background: 'cream' }) }, 'background color must look like #FFF8F3'],
  ]) {
    const r = await put(patch);
    assert.deepEqual([r.status, r.body.error], [400, error], JSON.stringify(patch));
  }
  const texts = {
    en: { start: 'Play now', won: 'Mabrouk!', thanksWon: 'Show this code at any Café Nile branch.', unknown: 'dropped', terms: 'cannot change the consent line' },
    ar: { start: 'العب الآن', thanksWon: 'اعرض هذا الرمز في أي فرع لكافيه النيل.' },
  };
  const r = await put({ texts, termsUrl: { en: 'https://brand.example/terms', ar: 'https://brand.example/ar/terms' }, brand: Object.assign({}, SETUP.brand, { background: '#fff3e0' }) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.pending, null, 'texts, links and colours are not held for review');
  const live = (await call('GET', `/campaign/${id}`)).body;
  assert.deepEqual(live.texts, { en: { start: 'Play now', won: 'Mabrouk!', thanksWon: 'Show this code at any Café Nile branch.' }, ar: { start: 'العب الآن', thanksWon: 'اعرض هذا الرمز في أي فرع لكافيه النيل.' } });
  assert.deepEqual(live.termsUrl, { en: 'https://brand.example/terms', ar: 'https://brand.example/ar/terms' });
  assert.equal(live.brand.background, '#FFF3E0');
});

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4f70000000049454e44ae426082', 'hex');
const JPEG = Buffer.from('ffd8ffe000104a46494600010100000100010000ffd9', 'hex');
const dataUrl = (type, bytes) => `data:${type};base64,${bytes.toString('base64')}`;

test('images: a background, a scratch cover and a gift box picture; checked, public, on a live game at once', { skip }, async () => {
  const { token, id } = await launched();
  const put = (kind, body, t = token) => call('PUT', `/client/campaigns/${id}/image/${kind}`, body, { token: t });
  const cover = await put('cover', { dataUrl: dataUrl('image/png', PNG) });
  assert.equal(cover.status, 200, JSON.stringify(cover.body));
  assert.match(cover.body.images.cover, new RegExp(`^/image/${id}/cover\\?v=\\d+$`));
  assert.equal(cover.body.pending, null, 'not held for review');
  clock.t += 1000;
  const bg = await put('background', { dataUrl: dataUrl('image/jpeg', JPEG) });
  assert.deepEqual(Object.keys(bg.body.images).sort(), ['background', 'cover']);
  assert.equal((await call('GET', `/campaign/${id}`)).body.images.background, bg.body.images.background, 'the live game has it at once');
  assert.equal((await call('GET', `/preview/${id}`)).body.images.cover, cover.body.images.cover);

  const img = await fetch(base + `/image/${id}/background`, { headers: { Origin: 'https://khaledelshimy.github.io' } });
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/jpeg');
  assert.equal(img.headers.get('content-security-policy'), "default-src 'none'");
  assert.equal(img.headers.get('access-control-allow-origin'), 'https://khaledelshimy.github.io', 'readable by the scratch canvas');
  assert.ok(Buffer.from(await img.arrayBuffer()).equals(JPEG));
  const plain = await fetch(base + `/image/${id}/background`); // as a plain <img> on the account page
  assert.equal(plain.headers.get('access-control-allow-origin'), null);
  assert.equal(plain.headers.get('vary'), 'Origin', 'so the browser does not reuse this copy for the CORS request');
  assert.equal((await fetch(base + `/image/${id}/gift`)).status, 404);
  assert.equal((await fetch(base + `/image/${id}/logo`)).status, 404, 'only the three kinds');

  for (const [kind, body, status, error] of [
    ['gift', { dataUrl: 'data:image/svg+xml;base64,' + Buffer.from('<svg onload="alert(1)"/>').toString('base64') }, 400, 'the gift box picture must be a PNG, JPEG or WebP image'],
    ['gift', { dataUrl: dataUrl('image/png', Buffer.from('<html>not an image</html>')) }, 400, 'the gift box picture must be a PNG, JPEG or WebP image'],
    ['cover', { dataUrl: dataUrl('image/png', Buffer.concat([PNG, Buffer.alloc(300 * 1024)])) }, 413, 'the scratch cover must be 300 KB or smaller'],
    ['background', { dataUrl: dataUrl('image/png', Buffer.concat([PNG, Buffer.alloc(600 * 1024)])) }, 413, 'the background image must be 600 KB or smaller'],
  ]) {
    const r = await put(kind, body);
    assert.deepEqual([r.status, r.body.error], [status, error], kind);
  }
  assert.equal((await put('background', { dataUrl: dataUrl('image/png', Buffer.concat([PNG, Buffer.alloc(400 * 1024)])) })).status, 200, 'a background may be bigger than a cover');

  const other = await client('omar');
  assert.equal((await put('cover', { dataUrl: dataUrl('image/png', PNG) }, other)).status, 404, 'only the owner');
  assert.equal((await call('PUT', `/client/campaigns/${id}/image/cover`, { dataUrl: null })).status, 401);

  const gone = await put('cover', { dataUrl: null });
  assert.equal(gone.status, 200);
  assert.deepEqual(Object.keys(gone.body.images), ['background']);
  assert.equal((await fetch(base + `/image/${id}/cover`)).status, 404);
  assert.equal((await call('GET', '/me', undefined, { token })).body.campaigns[0].images.cover, undefined);
});

test('prize pictures: one per prize by its key, on a live game at once; a key alone is not a change to review', { skip }, async () => {
  const { token, id } = await launched();
  const get = async () => (await call('GET', `/client/campaigns/${id}`, undefined, { token })).body;
  const save = (setup) => call('PUT', `/client/campaigns/${id}`, { setup }, { token });
  const put = (kind, body) => call('PUT', `/client/campaigns/${id}/image/${kind}`, body, { token });

  // Before its prize is saved with that key, a picture is refused.
  assert.deepEqual([(await put('prize-abc123', { dataUrl: dataUrl('image/png', PNG) })).status], [409]);

  // Adding keys to the live prizes changes nothing players get, so nothing waits for the team.
  const cur = (await get()).setup;
  const keyed = Object.assign(clone(cur), { prizes: cur.prizes.map((p, i) => Object.assign({}, p, { key: 'abc12' + i })) });
  const r1 = await save(keyed);
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  assert.equal(r1.body.pending, null);
  assert.deepEqual(r1.body.setup.prizes.map((p) => p.key), keyed.prizes.map((p) => p.key));

  const up = await put('prize-abc120', { dataUrl: dataUrl('image/png', PNG) });
  assert.equal(up.status, 200, JSON.stringify(up.body));
  const live = (await call('GET', `/campaign/${id}`)).body;
  assert.match(live.prizes[0].image, new RegExp(`^/image/${id}/prize-abc120\\?v=\\d+$`));
  assert.equal(live.images['prize-abc120'], undefined, 'prize pictures go with their prize');
  assert.equal((await fetch(base + `/image/${id}/prize-abc120`)).status, 200);
  assert.equal((await put('prize-abc120', { dataUrl: dataUrl('image/png', Buffer.concat([PNG, Buffer.alloc(200 * 1024)])) })).body.error, 'the prize picture must be 200 KB or smaller');

  // Bad or repeated keys are refused.
  const bad = clone(keyed); bad.prizes[0].key = 'NOPE!';
  assert.equal((await save(bad)).status, 400);
  if (keyed.prizes.length > 1) { const twice = clone(keyed); twice.prizes[1].key = twice.prizes[0].key; assert.equal((await save(twice)).body.error, 'two prizes have the same key'); }

  // A removed prize's picture goes at the next picture upload.
  const fewer = clone(keyed); fewer.prizes = fewer.prizes.slice(1).concat({ name: { en: 'Free cake', ar: 'كيكة مجانية' }, chance: 5, dailyCap: 10, key: 'cake01' });
  assert.ok((await save(fewer)).body.pending, 'a different prize list waits for the team');
  const cake = await put('prize-cake01', { dataUrl: dataUrl('image/png', PNG) });
  assert.equal(cake.status, 200, 'a prize waiting for review may have its picture');
  assert.ok(cake.body.images['prize-abc120'], 'still a live prize until the team approves');
});

test('game settings: each game keeps its own look, checked, and a live game shows them at once', { skip }, async () => {
  const { token, id } = await launched();
  const cur = (await call('GET', `/client/campaigns/${id}`, undefined, { token })).body.setup;
  const save = (gameSettings) => call('PUT', `/client/campaigns/${id}`, { setup: Object.assign(clone(cur), { gameSettings }) }, { token });
  const good = {
    'scratch-card': { cover: '#112233', coverText: { en: 'Scratch here', ar: 'خربش هنا' }, reveal: 40, coin: 'large', card: '#ffeedd' },
    'spin-the-wheel': { colors: ['#FF0000', '', '#00FF00'], noneColor: '#CCCCCC', spin: 'long', logoCenter: true, rim: '#222222' },
    'card-flip': { cards: 9, back: '#000000', front: '#FFFFFF', speed: 'slow' },
    'pick-a-gift-box': { boxes: 5, colors: ['#AA0000'], effect: 'shake', size: 'small' },
  };
  const r = await save(good);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.pending, null, 'look only: not held for review');
  assert.equal(r.body.setup.gameSettings['scratch-card'].card, '#FFEEDD');
  assert.deepEqual(r.body.setup.gameSettings['spin-the-wheel'].colors, ['#FF0000', '', '#00FF00']);
  const live = (await call('GET', `/campaign/${id}`)).body;
  assert.deepEqual(live.settings, { cover: '#112233', coverText: { en: 'Scratch here', ar: 'خربش هنا' }, reveal: 40, coin: 'large', card: '#FFEEDD' }, 'only this game\'s settings');

  for (const [gs, error] of [
    [{ 'scratch-card': { reveal: 90 } }, 'reveal must be a whole number from 30 to 80'],
    [{ 'scratch-card': { coin: 'huge' } }, 'the coin setting is not valid'],
    [{ 'card-flip': { cards: 4 } }, 'the cards setting is not valid'],
    [{ 'pick-a-gift-box': { boxes: 7 } }, 'boxes must be a whole number from 2 to 6'],
    [{ 'spin-the-wheel': { colors: Array(9).fill('#FFFFFF') } }, 'up to 8 colors in colors'],
    [{ 'spin-the-wheel': { rim: 'red' } }, 'the rim setting must be a color like #FF7A6B'],
    [{ 'spin-the-wheel': { logoCenter: 'yes' } }, 'the logoCenter setting is not valid'],
    [{ 'card-flip': { glow: true } }, 'unknown game setting: glow'],
    [{ tetris: {} }, 'unknown game in the game settings'],
    [{ 'scratch-card': { coverText: { en: '<b>' } } }, 'the cover text cannot contain < or >'],
  ]) assert.deepEqual([(await save(gs)).body.error], [error], JSON.stringify(gs));

  // The wheel has one slice per prize: at least 2.
  const one = Object.assign(clone(cur), { game: 'spin-the-wheel', prizes: cur.prizes.slice(0, 1) });
  const c2 = (await call('POST', '/client/campaigns', { setup: one }, { token })).body.id;
  assert.equal((await call('POST', `/client/campaigns/${c2}/launch`, {}, { token })).body.error, 'the wheel needs at least 2 prizes, one per slice');
});

test('one game link per client and game: ?client=<client id>&game=<game id> opens their campaign of that game', { skip }, async () => {
  const { token, id } = await launched();
  const pub = (await call('GET', '/me', undefined, { token })).body.client.publicId;
  assert.match(pub, /^cl_[a-z0-9]{10}$/);
  const link = (g, c = pub) => call('GET', `/link/${c}/${g}`);
  assert.deepEqual((await link('scratch-card')).body, { campaignId: id, gameId: 'scratch-card' });

  // The same link with another game id: 404 until the client launches that game, then that campaign.
  assert.equal((await link('spin-the-wheel')).status, 404);
  const spin = (await call('POST', '/client/campaigns', { setup: Object.assign(clone(SETUP), { game: 'spin-the-wheel', prizes: SETUP.prizes.concat({ name: { en: 'Free cake', ar: 'كيكة مجانية' }, chance: 10, dailyCap: 50 }) }) }, { token })).body.id;
  assert.equal((await link('spin-the-wheel')).status, 404, 'a draft is not on the link');
  await call('POST', `/client/campaigns/${spin}/launch`, {}, { token });
  assert.deepEqual((await link('spin-the-wheel')).body, { campaignId: spin, gameId: 'spin-the-wheel' });
  assert.equal((await link('scratch-card')).body.campaignId, id, 'the other game is unchanged');

  // A second scratch card starting next month does not take the link from the one running today;
  // once that one is paused or over, the link moves on.
  clock.t = NOON + 60e3;
  const next = (await call('POST', '/client/campaigns', { setup: Object.assign(clone(SETUP), { startDate: '2027-01-05', endDate: '2027-01-20' }) }, { token })).body.id;
  assert.equal((await call('POST', `/client/campaigns/${next}/launch`, {}, { token })).status, 200);
  assert.equal((await link('scratch-card')).body.campaignId, id);
  await call('POST', `/client/campaigns/${id}/pause`, {}, { token });
  assert.equal((await link('scratch-card')).body.campaignId, next);
  await call('POST', `/client/campaigns/${next}/pause`, {}, { token });
  assert.deepEqual([(await link('scratch-card')).status, (await link('scratch-card')).body.error], [409, 'not live']);
  await call('POST', `/client/campaigns/${id}/resume`, {}, { token });
  await call('POST', `/client/campaigns/${next}/resume`, {}, { token });
  clock.t = Date.parse('2027-01-06T10:00:00Z');
  assert.equal((await link('scratch-card')).body.campaignId, next, 'the December one has ended');

  // Another client's id, a made-up id or game: nothing.
  const other = (await call('GET', '/me', undefined, { token: await client('omar') })).body.client.publicId;
  assert.notEqual(other, pub);
  assert.equal((await link('scratch-card', other)).status, 404);
  assert.equal((await link('scratch-card', 'cl_aaaaaaaaaa')).status, 404);
  assert.equal((await link('snake', pub)).status, 404);
  assert.equal((await call('GET', `/link/${pub}`)).status, 404);
});

test('accounts made before game links get a client id when the server starts', { skip }, async () => {
  const token = await client();
  await db.query('UPDATE clients SET public_id = NULL');
  await db.migrate();
  const pub = (await call('GET', '/me', undefined, { token })).body.client.publicId;
  assert.match(pub, /^cl_[a-z0-9]{10}$/);
});
