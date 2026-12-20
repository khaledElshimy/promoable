'use strict';
// Server-to-server postback for live client campaigns. When a player's result is decided (the
// draw), one POST goes to the URL the client set in their account: the player's name and phone,
// their consents, the prize and its code, the language and the time. It is signed with the
// campaign's secret, so the client can check it came from Promoable, and retried if their server
// is down or answers with an error.
//
//   Promoable-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>
//   Promoable-Delivery:  pb_...   (the same on every retry, so the client can ignore repeats)
//
// Deliveries are rows in "postbacks", queued in the draw's own transaction, so none is lost when
// the server restarts. A 2xx answer is delivered; anything else is tried again after 1, 5, 30
// minutes, 2, 6 and 12 hours (7 tries, about 21 hours), then marked failed. Redirects are not
// followed. Only https addresses on public networks are called (no internal or private ones).
//
// Client routes (signed in, own campaigns only):
//   GET  /client/campaigns/:id/postback          the URL, the secret and the last 20 deliveries
//   PUT  /client/campaigns/:id/postback          { url }  ("" turns it off)
//   POST /client/campaigns/:id/postback/secret   a new secret (the old one stops working)
//   POST /client/campaigns/:id/postback/test     sends a test postback now and says what happened
const crypto = require('node:crypto');
const https = require('node:https');
const dns = require('node:dns');
const net = require('node:net');

const BACKOFF_MIN = [1, 5, 30, 120, 360, 720];
const MAX_TRIES = BACKOFF_MIN.length + 1;
const TIMEOUT_MS = 8000;
const LEASE_MIN = 2; // a delivery being sent is not picked up again for this long
const TESTS_PER_10_MIN = 10;

function fail(status, message) { const e = new Error(message); e.status = status; return e; }

// Addresses a postback must never reach: this machine, private and shared networks, link-local
// (cloud metadata), multicast and reserved ranges, IPv4 in IPv6.
// Node checks IPv4 addresses against IPv6 rules too (as ::ffff:a.b.c.d), so each family has its
// own list. IPv4 written inside IPv6 (::ffff:..., 64:ff9b::...) is refused outright.
const V4 = new net.BlockList(), V6 = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) V4.addSubnet(a, n, 'ipv4');
for (const [a, n] of [['::', 127], ['::ffff:0:0', 96], ['64:ff9b::', 96], ['100::', 64], ['2001:db8::', 32], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) V6.addSubnet(a, n, 'ipv6');
const blocked = (ip) => (net.isIPv6(ip) ? V6.check(ip, 'ipv6') : !net.isIPv4(ip) || V4.check(ip, 'ipv4'));

// The URL as a client may set it: https, a domain name (not an address), port 443 or 8443,
// no user name or password, at most 500 characters. Returns the cleaned URL or throws a 400.
function checkUrl(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (s.length > 500) throw fail(400, 'postback URL is too long');
  let u;
  try { u = new URL(s); } catch { throw fail(400, 'postback URL must be a full https:// address'); }
  if (u.protocol !== 'https:') throw fail(400, 'postback URL must start with https://');
  if (u.username || u.password) throw fail(400, 'postback URL cannot contain a user name or password');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) throw fail(400, 'postback URL must use a domain name, not an IP address');
  if (!host.includes('.') || /\.(localhost|local|internal|lan|home|corp)$/i.test(host) || /^localhost$/i.test(host)) throw fail(400, 'postback URL must be on the public internet');
  if (u.port && u.port !== '443' && u.port !== '8443') throw fail(400, 'postback URL must use port 443 or 8443');
  u.hash = '';
  return u.href;
}

// DNS lookup that refuses names pointing at blocked addresses, checked at connect time so a
// name cannot be switched to an internal address after the URL was saved.
function safeLookup(host, opts, cb) {
  if (typeof opts === 'function') { cb = opts; opts = {}; }
  dns.lookup(host, { all: true, verbatim: true }, (err, list) => {
    if (err) return cb(err);
    if (!list.length || list.some((a) => blocked(a.address))) return cb(Object.assign(new Error('address not allowed'), { code: 'EBLOCKED' }));
    if (opts && opts.all) return cb(null, list);
    return cb(null, list[0].address, list[0].family);
  });
}

// Sends one POST. Resolves { code } with the HTTP status, rejects on a network error or timeout.
function httpsTransport(url, body, headers) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method: 'POST', headers, lookup: safeLookup, agent: false, timeout: TIMEOUT_MS }, (res) => {
      res.on('data', () => {}); // read and drop the answer
      res.on('end', () => resolve({ code: res.statusCode }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('no answer within 8 seconds')));
    req.on('error', reject);
    req.end(body);
  });
}

const newSecret = () => 'pbs_' + crypto.randomBytes(24).toString('base64url');
const newDeliveryId = () => 'pb_' + crypto.randomBytes(12).toString('base64url');

function sign(secret, t, body) {
  return 't=' + t + ',v1=' + crypto.createHmac('sha256', secret).update(t + '.' + body).digest('hex');
}

function createPostbacks({ db, now = Date.now, log = () => {}, transport = httpsTransport, ownCampaign }) {
  let running = null, again = false, timer = null;
  const tests = new Map(); // campaign id -> test send times (ms)

  // Queues the postback for a new draw, inside the draw's transaction (q). Nothing is queued
  // unless the campaign has a postback URL.
  async function enqueuePlay(q, c, { sessionId, phone, result, locale }) {
    if (!c.clientId) return false;
    const cc = (await q.query('SELECT postback_url FROM client_campaigns WHERE id = $1', [c.campaignId])).rows[0];
    if (!cc || !cc.postback_url) return false;
    const lead = (await q.query('SELECT name, phone, terms_version, marketing FROM leads WHERE campaign_id = $1 AND phone = $2', [c.campaignId, phone])).rows[0];
    if (!lead) return false;
    const prize = result.prizeId ? c.prizes.find((p) => p.id === result.prizeId) : null;
    const id = newDeliveryId();
    const payload = {
      id, type: 'play.completed', campaignId: c.campaignId, gameId: c.gameId, sessionId,
      playedAt: new Date(now()).toISOString(),
      player: { name: lead.name, phone: lead.phone },
      consent: { terms: true, termsVersion: lead.terms_version, marketing: lead.marketing },
      prize: { won: !!prize, id: prize ? prize.id : null, name: prize ? { en: prize.label.en, ar: prize.label.ar } : null, dailyLimitReached: !!result.capped },
      voucherCode: result.voucherCode || null,
      locale: locale === 'ar' || locale === 'en' ? locale : null,
    };
    await q.query('INSERT INTO postbacks (id, campaign_id, kind, payload, next_at, created_at) VALUES ($1, $2, $3, $4, $5, $5)',
      [id, c.campaignId, 'play', JSON.stringify(payload), new Date(now())]);
    return true;
  }

  // One try for one delivery row. Returns { ok, code, error }.
  async function attempt(row, url, secret) {
    const body = JSON.stringify(row.payload);
    const headers = {
      'Content-Type': 'application/json; charset=utf-8', 'User-Agent': 'Promoable-Postback/1',
      'Promoable-Delivery': row.id, 'Promoable-Signature': sign(secret, Math.floor(now() / 1000), body),
    };
    try {
      const r = await transport(url, body, headers);
      const ok = r.code >= 200 && r.code < 300;
      return { ok, code: r.code, error: ok ? null : 'answered ' + r.code };
    } catch (e) {
      return { ok: false, code: null, error: String((e && (e.code === 'EBLOCKED' ? 'address not allowed' : e.message)) || e).slice(0, 200) };
    }
  }

  // Sends every delivery that is due. Safe to call often: one run at a time, and rows are leased
  // so a second server would not send the same one at the same moment.
  async function runOnce() {
    for (;;) {
      const t = new Date(now());
      const rows = (await db.query(
        `UPDATE postbacks SET next_at = $1::timestamptz + interval '${LEASE_MIN} minutes', attempts = attempts + 1
         WHERE id IN (SELECT id FROM postbacks WHERE status = 'pending' AND next_at <= $1 ORDER BY next_at LIMIT 20 FOR UPDATE SKIP LOCKED)
         RETURNING *`, [t])).rows;
      if (!rows.length) return;
      await Promise.all(rows.map(async (row) => {
        const cc = (await db.query('SELECT postback_url, postback_secret FROM client_campaigns WHERE id = $1', [row.campaign_id])).rows[0];
        const r = cc && cc.postback_url && cc.postback_secret
          ? await attempt(row, cc.postback_url, cc.postback_secret)
          : { ok: false, code: null, error: 'no postback URL', final: true };
        const done = new Date(now());
        if (r.ok) {
          await db.query("UPDATE postbacks SET status = 'delivered', last_code = $2, last_error = NULL, delivered_at = $3 WHERE id = $1", [row.id, r.code, done]);
        } else if (r.final || row.attempts >= MAX_TRIES) {
          await db.query("UPDATE postbacks SET status = 'failed', last_code = $2, last_error = $3 WHERE id = $1", [row.id, r.code, r.error]);
          log(`postback ${row.id} for ${row.campaign_id} failed after ${row.attempts} tries: ${r.error}`);
        } else {
          const next = new Date(done.getTime() + BACKOFF_MIN[row.attempts - 1] * 60e3);
          await db.query('UPDATE postbacks SET next_at = $2, last_code = $3, last_error = $4 WHERE id = $1', [row.id, next, r.code, r.error]);
        }
      }));
    }
  }

  // Runs the queue now (after a draw). Resolves when the queue is empty.
  function kick() {
    if (running) { again = true; return running; }
    running = (async () => {
      try {
        do { again = false; await runOnce(); } while (again);
      } catch (e) { log('postback queue: ' + (e && e.stack || e)); } finally { running = null; }
    })();
    return running;
  }

  function start(everyMs = 30e3) { if (!timer) { timer = setInterval(kick, everyMs); timer.unref(); } kick(); }
  function stop() { if (timer) clearInterval(timer); timer = null; return running || Promise.resolve(); }

  async function settings(id) {
    const cc = (await db.query('SELECT postback_url, postback_secret FROM client_campaigns WHERE id = $1', [id])).rows[0];
    const rows = (await db.query(
      `SELECT id, kind, status, attempts, last_code, last_error, created_at, delivered_at, next_at, payload
       FROM postbacks WHERE campaign_id = $1 ORDER BY created_at DESC, id LIMIT 20`, [id])).rows;
    return {
      url: cc.postback_url || '', secret: cc.postback_secret || null,
      deliveries: rows.map((r) => ({
        id: r.id, kind: r.kind, status: r.status, attempts: r.attempts, lastCode: r.last_code, lastError: r.last_error,
        createdAt: r.created_at, deliveredAt: r.delivered_at, nextAt: r.status === 'pending' ? r.next_at : null,
        prize: r.payload && r.payload.prize && r.payload.prize.id, voucherCode: (r.payload && r.payload.voucherCode) || null,
      })),
    };
  }

  async function save(id, body) {
    const url = body && body.url === '' ? null : checkUrl(body && body.url);
    // A secret is made the first time a URL is set and kept after that, so changing the address
    // does not break the client's check.
    await db.query('UPDATE client_campaigns SET postback_url = $2, postback_secret = COALESCE(postback_secret, $3) WHERE id = $1', [id, url, newSecret()]);
    return settings(id);
  }

  async function rotate(id) {
    await db.query('UPDATE client_campaigns SET postback_secret = $2 WHERE id = $1', [id, newSecret()]);
    return settings(id);
  }

  async function test(id, gameId) {
    const t = now();
    const list = (tests.get(id) || []).filter((x) => t - x < 600e3);
    if (list.length >= TESTS_PER_10_MIN) throw fail(429, 'too many test postbacks, try again in a few minutes');
    list.push(t); tests.set(id, list);
    if (tests.size > 5000) tests.clear();
    const cc = (await db.query('SELECT postback_url, postback_secret FROM client_campaigns WHERE id = $1', [id])).rows[0];
    if (!cc.postback_url || !cc.postback_secret) throw fail(409, 'set a postback URL first');
    const did = newDeliveryId();
    const payload = {
      id: did, type: 'test', campaignId: id, gameId: gameId || null, sessionId: 'test',
      playedAt: new Date(t).toISOString(),
      player: { name: 'Test Player', phone: '+201000000000' },
      consent: { terms: true, termsVersion: 'terms_2026_12', marketing: false },
      prize: { won: true, id: 'p1', name: { en: 'Test prize', ar: 'جائزة تجريبية' }, dailyLimitReached: false },
      voucherCode: 'TEST-0000000', locale: 'en',
    };
    const row = { id: did, payload };
    const r = await attempt(row, cc.postback_url, cc.postback_secret);
    const at = new Date(now());
    await db.query(
      `INSERT INTO postbacks (id, campaign_id, kind, payload, status, attempts, next_at, last_code, last_error, created_at, delivered_at)
       VALUES ($1, $2, 'test', $3, $4, 1, $5, $6, $7, $5, $8)`,
      [did, id, JSON.stringify(payload), r.ok ? 'delivered' : 'failed', at, r.code, r.error, r.ok ? at : null]);
    return Object.assign({ test: { ok: r.ok, code: r.code, error: r.error } }, await settings(id));
  }

  // Routes for /client/campaigns/:id/postback*. Returns null when the path is not one of them.
  async function route(req, url, readBody) {
    const m = url.pathname.match(/^\/client\/campaigns\/(cc_[a-z0-9]{12})\/postback(\/secret|\/test)?$/);
    if (!m) return null;
    const cc = await ownCampaign(req, m[1]); // 401 or 404 unless it is theirs
    if (!m[2] && req.method === 'GET') return [200, await settings(cc.id)];
    if (!m[2] && req.method === 'PUT') return [200, await save(cc.id, await readBody())];
    if (m[2] === '/secret' && req.method === 'POST') return [200, await rotate(cc.id)];
    if (m[2] === '/test' && req.method === 'POST') return [200, await test(cc.id, cc.setup && cc.setup.game)];
    return null;
  }

  return { enqueuePlay, kick, start, stop, route, runOnce };
}

module.exports = { createPostbacks, checkUrl, sign, httpsTransport, safeLookup, blocked, BACKOFF_MIN, MAX_TRIES };
