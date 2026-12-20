'use strict';
// Promoable API: the same /leads and /events contract as the staging mock in each game page
// (see mock-api/README.md and config/CONFIG_FORMAT_V1.md), with Postgres behind it.
//
//   POST /leads            lead with terms consent (one lead per phone number per campaign)
//   POST /events           start, score (draws the prize), prize, finish
//   GET  /health           for Render's health check
//   GET  /admin/leads.csv  ?campaignId=...   (Authorization: Bearer ADMIN_TOKEN)
//   POST /admin/vouchers   { poolId, codes: [...] }   (Authorization: Bearer ADMIN_TOKEN)
//   GET  /demo/slots, POST /demo/bookings, GET /admin/demo-bookings.csv   (book a demo, see demo.js; no longer on the website)
//   /auth/*, /me, /client/*, /admin/client-campaigns   (client accounts and campaign setup, see accounts.js)
//   GET  /preview/:id, /campaign/:id, /logo/:id         (public: preview, live embed link, logo; see accounts.js)
//   GET  /link/:clientId/:gameId                       (public: the campaign a client's game link opens)
//   GET  /client/campaigns/:id/leads.csv                (the signed-in client's own leads, any time)
//   /client/campaigns/:id/postback*                     (server-to-server postback settings, see postback.js)

const crypto = require('node:crypto');
const PE = require('../../web/play/shared-engine/prize-engine.js');
const { normalizeEgyptMobile } = require('./phone');
const { createDemo } = require('./demo');
const { createAccounts } = require('./accounts');
const { createPostbacks } = require('./postback');

const SCHEMA_VERSION = '1';
const EVENT_TYPES = ['start', 'score', 'prize', 'finish'];
const PERSONAL = ['name', 'phone', 'email'];
const MAX_BODY = 16 * 1024;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (m) => new HttpError(400, m);

// Bookings per client address per hour, so one script cannot fill every demo slot.
const BOOKINGS_PER_HOUR = 5;

function createApp({ db, campaigns, adminToken = '', allowedOrigins = [], ignoreDates = false, now = Date.now, rand = Math.random, log = () => {}, notifyDemo, postbackTransport }) {
  const origins = new Set(allowedOrigins);
  const demo = createDemo({ db, now, notify: notifyDemo, log });
  const accounts = createAccounts({ db, now, log, ignoreDates });
  const postbacks = createPostbacks({ db, now, log, ownCampaign: accounts.ownCampaign, transport: postbackTransport });
  const recent = new Map(); // client address -> booking attempt times (ms)
  // Render's proxy appends the real client address last; earlier entries can be faked by the client.
  const clientIp = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',').pop().trim();
  function limitBookings(req) {
    const ip = clientIp(req);
    const t = now();
    const list = (recent.get(ip) || []).filter((x) => t - x < 3600e3);
    if (list.length >= BOOKINGS_PER_HOUR) throw new HttpError(429, 'too many bookings, try again later');
    list.push(t);
    recent.set(ip, list);
    if (recent.size > 10000) recent.clear();
  }

  // A campaign from config/*.json, or a live client campaign built from its setup (accounts.js).
  async function findCampaign(id) {
    return campaigns.get(id) || (typeof id === 'string' && id.startsWith('cc_') ? accounts.liveConfig(id) : null);
  }

  async function campaignOf(body) {
    const c = await findCampaign(body.campaignId);
    if (!c) throw bad('unknown campaign');
    if (body.gameId !== c.gameId) throw bad('gameId is required');
    return c;
  }

  // Plays only between the campaign's startDate and endDate. ignoreDates is for staging only.
  function assertActive(c) {
    if (ignoreDates) return;
    const t = now();
    if (c.startDate && t < Date.parse(c.startDate)) throw new HttpError(403, 'campaign not active');
    if (c.endDate && t > Date.parse(c.endDate)) throw new HttpError(403, 'campaign not active');
    // Client campaigns run from the first to the last whole day, Cairo time.
    const day = PE.cairoDayKey(t);
    if ((c.startDay && day < c.startDay) || (c.endDay && day > c.endDay)) throw new HttpError(403, 'campaign not active');
  }

  function checkSessionId(id) {
    if (typeof id !== 'string' || !id || id.length > 100) throw bad('invalid envelope');
  }

  // A session belongs to one campaign. Created by the first start event or lead that names it.
  async function session(q, c, id) {
    await q.query('INSERT INTO sessions (id, campaign_id, game_id) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING', [id, c.campaignId, c.gameId]);
    const s = (await q.query('SELECT * FROM sessions WHERE id = $1', [id])).rows[0];
    if (s.campaign_id !== c.campaignId) throw bad('unknown campaign');
    return s;
  }

  async function postLead(body) {
    if (body.schema_version !== SCHEMA_VERSION) throw bad('schema_version must be "1"');
    const c = await campaignOf(body);
    checkSessionId(body.sessionId);
    if (body.consent !== true || body.termsVersion !== c.termsVersion) throw bad('consent version');
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (name.length < 2 || name.length > 100) throw bad('name is required');
    const phone = normalizeEgyptMobile(body.phone);
    if (!phone) throw bad('phone must be an Egyptian mobile number');
    if (body.marketing != null && typeof body.marketing !== 'boolean') throw bad('marketing must be true or false');
    assertActive(c);
    await session(db, c, body.sessionId);
    // The first lead for a phone number is kept. A returning player is linked to it, so the
    // draw below gives them their first result back instead of a new one.
    await db.query(
      `INSERT INTO leads (campaign_id, game_id, session_id, name, phone, consent, terms_version, marketing)
       VALUES ($1, $2, $3, $4, $5, true, $6, $7) ON CONFLICT (campaign_id, phone) DO NOTHING`,
      [c.campaignId, c.gameId, body.sessionId, name, phone, c.termsVersion, body.marketing === true]);
    const lead = (await db.query('SELECT id FROM leads WHERE campaign_id = $1 AND phone = $2', [c.campaignId, phone])).rows[0];
    await db.query('UPDATE sessions SET lead_id = $2, phone = $3 WHERE id = $1', [body.sessionId, lead.id, phone]);
    return { ok: true };
  }

  // One draw per phone number per campaign, decided by the shared prize engine inside one
  // transaction. Draws for a campaign are serialised with an advisory lock, so daily caps and
  // voucher pools hold under parallel plays.
  async function draw(c, sessionId, locale) {
    let queued = false;
    const out = await db.tx(async (q) => {
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', [c.campaignId]);
      const s = (await q.query('SELECT result, phone FROM sessions WHERE id = $1', [sessionId])).rows[0];
      if (s.result) return s.result;
      let result;
      const prev = (await q.query('SELECT prize_id, voucher_code, capped FROM draws WHERE campaign_id = $1 AND phone = $2', [c.campaignId, s.phone])).rows[0];
      if (prev) {
        result = { prizeId: prev.prize_id, voucherCode: prev.voucher_code, capped: prev.capped };
      } else {
        const t = now();
        const day = PE.cairoDayKey(t);
        const counts = {};
        for (const r of (await q.query('SELECT prize_id, n FROM daily_counts WHERE campaign_id = $1 AND cairo_day = $2', [c.campaignId, day])).rows) counts[r.prize_id] = r.n;
        const free = {};
        // Live client campaigns get a new unique code for each win; others take codes loaded in advance.
        const genPool = 'gen:' + c.campaignId;
        if (c.codePrefix) {
          let code;
          for (let i = 0; i < 5 && !code; i += 1) {
            const x = accounts.newCode(c.codePrefix);
            if (!(await q.query('SELECT 1 FROM vouchers WHERE pool_id = $1 AND code = $2', [genPool, x])).rows[0]) code = x;
          }
          free.gen = code || null;
        }
        for (const pool of new Set(c.prizes.map((p) => p.voucherPool).filter((p) => p && !(c.codePrefix && p === 'gen')))) {
          const r = (await q.query(
            'SELECT code FROM vouchers WHERE pool_id = $1 AND used_at IS NULL ORDER BY created_at, code LIMIT 1 FOR UPDATE SKIP LOCKED', [pool])).rows[0];
          free[pool] = r ? r.code : null;
        }
        const engine = PE.createPrizeEngine(c, { rand, now: () => t, store: { day, counts }, takeVoucher: (pool) => free[pool] });
        const r = engine.draw();
        if (r.prize) {
          await q.query(
            `INSERT INTO daily_counts (campaign_id, cairo_day, prize_id, n) VALUES ($1, $2, $3, 1)
             ON CONFLICT (campaign_id, cairo_day, prize_id) DO UPDATE SET n = daily_counts.n + 1`, [c.campaignId, day, r.prizeId]);
          if (r.voucherCode && c.codePrefix) {
            await q.query('INSERT INTO vouchers (pool_id, code, campaign_id, session_id, used_at) VALUES ($1, $2, $3, $4, now())',
              [genPool, r.voucherCode, c.campaignId, sessionId]);
          } else if (r.voucherCode) {
            await q.query('UPDATE vouchers SET used_at = now(), campaign_id = $3, session_id = $4 WHERE pool_id = $1 AND code = $2',
              [r.prize.voucherPool, r.voucherCode, c.campaignId, sessionId]);
          }
        }
        result = { prizeId: r.prize ? r.prizeId : null, voucherCode: r.voucherCode || null, capped: !!r.capped };
        await q.query(
          `INSERT INTO draws (campaign_id, phone, session_id, prize_id, voucher_code, capped, cairo_day)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`, [c.campaignId, s.phone, sessionId, result.prizeId, result.voucherCode, result.capped, day]);
        // One postback per play: only for a new draw, never for a returning player's old result.
        queued = await postbacks.enqueuePlay(q, c, { sessionId, phone: s.phone, result, locale });
      }
      await q.query('UPDATE sessions SET result = $2 WHERE id = $1', [sessionId, JSON.stringify(result)]);
      return result;
    });
    if (queued) postbacks.kick(); // sent after the commit; the player does not wait for it
    return out;
  }

  async function postEvent(body) {
    if (body.schema_version !== SCHEMA_VERSION) throw bad('schema_version must be "1"');
    const c = await campaignOf(body);
    if (!EVENT_TYPES.includes(body.type)) throw bad('unknown event type');
    checkSessionId(body.sessionId);
    if (!Number.isSafeInteger(body.ts)) throw bad('invalid envelope');
    for (const k of PERSONAL) if (k in body) throw bad('personal data is not allowed in events');
    if ('locale' in body && body.locale !== 'en' && body.locale !== 'ar') throw bad('locale must be en or ar');
    let reply = { ok: true };
    if (body.type === 'start') {
      assertActive(c);
      await session(db, c, body.sessionId);
    } else {
      const s = await session(db, c, body.sessionId);
      if (body.type === 'score') {
        if (!Number.isInteger(body.value)) throw bad('score needs an integer value');
        if (!s.lead_id) throw bad('lead required before play');
        assertActive(c);
        reply = Object.assign({ ok: true }, await draw(c, body.sessionId, body.locale));
      } else if (body.type === 'prize') {
        const r = s.result;
        if (!r || (r.prizeId || 'none') !== body.prizeId || r.capped !== body.capped) throw bad('prize mismatch');
      }
    }
    await db.query('INSERT INTO events (campaign_id, game_id, session_id, type, ts, body) VALUES ($1, $2, $3, $4, $5, $6)',
      [c.campaignId, c.gameId, body.sessionId, body.type, body.ts, JSON.stringify(body)]);
    return reply;
  }

  function isAdmin(req) {
    const h = req.headers.authorization || '';
    if (!adminToken || !h.startsWith('Bearer ')) return false;
    const a = Buffer.from(h.slice(7)), b = Buffer.from(adminToken);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  // CSV cell, quoted. Free text (guard = true) cannot start a spreadsheet formula with = + - @.
  const cell = (v, guard = false) => {
    let s = v == null ? '' : String(v);
    if (guard && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  };

  // check = false for a client's own campaign, which may not be live (yet or any more).
  async function leadsCsv(campaignId, check = true) {
    if (check && !(await findCampaign(campaignId))) throw bad('unknown campaign');
    const rows = (await db.query(
      `SELECT l.created_at, l.name, l.phone, l.consent, l.terms_version, l.marketing, d.prize_id, d.voucher_code
       FROM leads l LEFT JOIN draws d ON d.campaign_id = l.campaign_id AND d.phone = l.phone
       WHERE l.campaign_id = $1 ORDER BY l.created_at, l.id`, [campaignId])).rows;
    const head = ['created_at_cairo', 'name', 'phone', 'terms_consent', 'terms_version', 'marketing_consent', 'prize_id', 'voucher_code'];
    const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'medium' });
    const lines = [head.map((h) => cell(h)).join(',')].concat(rows.map((r) =>
      [cell(fmt.format(r.created_at)), cell(r.name, true), cell(r.phone), cell(r.consent), cell(r.terms_version), cell(r.marketing), cell(r.prize_id || 'none'), cell(r.voucher_code)].join(',')));
    // UTF-8 byte order mark so Excel shows Arabic names correctly.
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }

  async function addVouchers(body) {
    const poolId = body && body.poolId;
    if (typeof poolId !== 'string' || !/^[A-Za-z0-9_\-]{1,64}$/.test(poolId)) throw bad('poolId is required');
    const codes = Array.isArray(body.codes) ? body.codes : null;
    if (!codes || !codes.length || codes.length > 10000) throw bad('codes must be a list of 1 to 10000 codes');
    if (!codes.every((x) => typeof x === 'string' && /^[A-Za-z0-9\-]{4,40}$/.test(x))) throw bad('each code must be 4 to 40 letters, digits or dashes');
    const r = await db.query(
      'INSERT INTO vouchers (pool_id, code) SELECT $1, unnest($2::text[]) ON CONFLICT (pool_id, code) DO NOTHING', [poolId, codes]);
    const free = (await db.query('SELECT count(*)::int AS n FROM vouchers WHERE pool_id = $1 AND used_at IS NULL', [poolId])).rows[0].n;
    return { ok: true, added: r.rowCount, duplicates: codes.length - r.rowCount, free };
  }

  function readBody(req, max = MAX_BODY) {
    return new Promise((resolve, reject) => {
      let size = 0; const parts = [];
      req.on('data', (d) => { size += d.length; if (size > max) { reject(new HttpError(413, 'body too large')); req.destroy(); } else parts.push(d); });
      req.on('end', () => {
        try {
          const v = JSON.parse(Buffer.concat(parts).toString('utf8') || 'null');
          if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error();
          resolve(v);
        } catch { reject(bad('body must be a JSON object')); }
      });
      req.on('error', reject);
    });
  }

  const handle = async function handle(req, res) {
    const t0 = Date.now();
    const url = new URL(req.url, 'http://localhost');
    const origin = req.headers.origin;
    const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
    if (origin && origins.has(origin)) Object.assign(headers, { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' });
    const send = (status, body, type = 'application/json; charset=utf-8') => {
      res.writeHead(status, Object.assign({ 'Content-Type': type }, headers));
      res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
      log(`${req.method} ${url.pathname} ${status} ${Date.now() - t0}ms`);
    };
    try {
      if (req.method === 'OPTIONS') {
        Object.assign(headers, { 'Access-Control-Allow-Methods': 'POST, GET, PUT, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Max-Age': '600' });
        res.writeHead(204, headers); res.end(); return;
      }
      if (req.method === 'GET' && url.pathname === '/health') {
        await db.query('SELECT 1');
        return send(200, { ok: true, campaigns: [...campaigns.keys()] });
      }
      if (req.method === 'POST' && url.pathname === '/leads') return send(200, await postLead(await readBody(req)));
      if (req.method === 'POST' && url.pathname === '/events') return send(200, await postEvent(await readBody(req)));
      if (req.method === 'GET' && url.pathname === '/demo/slots') return send(200, await demo.slots());
      if (req.method === 'POST' && url.pathname === '/demo/bookings') {
        const body = await readBody(req);
        limitBookings(req);
        return send(201, await demo.book(body));
      }
      const lc = url.pathname.match(/^\/client\/campaigns\/(cc_[a-z0-9]{12})\/leads\.csv$/);
      if (lc && req.method === 'GET') {
        await accounts.ownCampaign(req, lc[1]); // 401 or 404 unless it is theirs
        headers['Content-Disposition'] = `attachment; filename="leads-${lc[1]}.csv"`;
        return send(200, await leadsCsv(lc[1], false), 'text/csv; charset=utf-8');
      }
      const pb = await postbacks.route(req, url, () => readBody(req));
      if (pb) return send(pb[0], pb[1]);
      const mine = await accounts.route(req, url, (max) => readBody(req, max), clientIp(req));
      if (mine && mine[2]) {
        // A logo or image: public, cached for 5 minutes (the URL changes when the image does), never run as a page.
        // Vary: Origin always, so a copy cached from a plain <img> (no CORS header) is never reused for the
        // scratch card's canvas, which loads the same URL with CORS and would fall back to the default cover.
        Object.assign(headers, { 'Cache-Control': 'public, max-age=300', 'Content-Security-Policy': "default-src 'none'", 'Cross-Origin-Resource-Policy': 'cross-origin', Vary: 'Origin' });
        return send(mine[0], mine[1], mine[2]);
      }
      if (mine) return send(mine[0], mine[1]);
      if (url.pathname.startsWith('/admin/')) {
        if (!isAdmin(req)) throw new HttpError(401, 'admin token required');
        const review = await accounts.adminRoute(req, url, () => readBody(req));
        if (review) return send(review[0], review[1]);
        if (req.method === 'GET' && url.pathname === '/admin/leads.csv') {
          const id = url.searchParams.get('campaignId');
          headers['Content-Disposition'] = `attachment; filename="leads-${String(id).replace(/[^A-Za-z0-9_\-]/g, '')}.csv"`;
          return send(200, await leadsCsv(id), 'text/csv; charset=utf-8');
        }
        if (req.method === 'POST' && url.pathname === '/admin/vouchers') return send(200, await addVouchers(await readBody(req)));
        if (req.method === 'GET' && url.pathname === '/admin/demo-bookings.csv') {
          headers['Content-Disposition'] = 'attachment; filename="demo-bookings.csv"';
          return send(200, await demo.csv(cell), 'text/csv; charset=utf-8');
        }
      }
      throw new HttpError(404, 'not found');
    } catch (e) {
      if (e instanceof HttpError) return send(e.status, { error: e.message });
      if (e && Number.isInteger(e.status) && e.status >= 400 && e.status < 500) return send(e.status, Object.assign({ error: e.message }, e.extra));
      log('error ' + req.method + ' ' + url.pathname + ': ' + (e && e.stack || e));
      return send(500, { error: 'server error' });
    }
  };
  handle.postbacks = postbacks; // index.js starts its timer; tests wait on it
  return handle;
}

module.exports = { createApp, SCHEMA_VERSION };
