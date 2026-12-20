'use strict';
// Client accounts and campaign setup, for "Get started" on the website.
//
//   POST /auth/signup                          create an account, returns a sign-in token
//   POST /auth/login                           email + password, returns a sign-in token
//   POST /auth/logout                          ends this sign-in
//   GET  /me                                   the client and their campaigns
//   POST /client/campaigns                     new draft campaign
//   GET  /client/campaigns/:id                 one campaign
//   PUT  /client/campaigns/:id                 save the setup (once launched: brand, logo, texts at once; the rest waits for the team)
//   POST /client/campaigns/:id/launch          the game plays for real at its link straight away (the setup must be complete)
//   POST /client/campaigns/:id/pause, /resume  the client stops and restarts their game
//   DELETE /client/campaigns/:id/pending       withdraw changes waiting for the team
//   GET  /preview/:id                          public: brand, game and prizes for the preview link (no sign-in)
//   GET  /link/:clientId/:gameId               public: which campaign the client's game link opens (see clientGame)
//   GET  /admin/client-campaigns               ?status=live, ?pending=1   (Authorization: Bearer ADMIN_TOKEN)
//   POST /admin/client-campaigns/:id/review    { decision: approve_changes | reject_changes | pause | resume, note }
//
// Status: draft -> live <-> paused. Self-serve since 20 Dec 2026: the client launches without a
// review. On a live campaign, changes to the game, languages, prizes, chances, limits or dates wait
// for the team (players keep the current ones meanwhile); the team can also pause any campaign.
//
// Sign-in for the beta: email and password, stored as scrypt hashes. The website sends the token
// it gets back as "Authorization: Bearer <token>" (not a cookie: the website and the API are on
// different onrender.com sites). Keycloak is planned for January 2027: it would replace signup,
// login and tokens, and only clientOf() below would change (check a Keycloak access token).

const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { TERMS_VERSION } = require('./demo');
const PE = require('../../web/play/shared-engine/prize-engine.js');

const scrypt = promisify(crypto.scrypt);
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
const TOKEN_DAYS = 30;
const MAX_CAMPAIGNS = 20;
const GAMES = ['spin-the-wheel', 'scratch-card', 'card-flip', 'pick-a-gift-box'];
const LOCALES = ['en', 'ar'];
// On a live campaign these wait for the team; everything else (brand, logo, texts) changes at once.
const PLAY_KEYS = ['game', 'locales', 'prizes', 'startDate', 'endDate'];
// Game texts a client may replace, per language, with their longest length. The same keys and
// limits are in each game page (TEXT_LIMITS). The legal consent line itself cannot be changed.
const TEXT_LIMITS = { start: 24, formTitle: 40, formSub: 120, next: 24, won: 40, lost: 40, lostSub: 120, thanks: 40, thanksWon: 160, thanksLost: 160, marketing: 120 };
// Relative luminance of #RRGGBB (WCAG), to keep page backgrounds light enough for dark text.
const luminance = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
  .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
const NOT_LAUNCHED = ['draft', 'submitted', 'changes_requested'];
// Each game's own look, set per game in setup.gameSettings (all optional; empty means the game's default).
// Like the brand, these change a live game at once. The same names and values are in each game page (applySettings).
const SIZES = ['small', 'medium', 'large'];
const GAME_SETTINGS = {
  'spin-the-wheel': { colors: 8, noneColor: 'color', spin: ['short', 'normal', 'long'], logoCenter: 'bool', rim: 'color' },
  'scratch-card': { cover: 'color', coverText: 30, reveal: [30, 80], coin: SIZES, card: 'color' },
  'card-flip': { cards: [3, 6, 9], back: 'color', front: 'color', speed: ['quick', 'normal', 'slow'] },
  'pick-a-gift-box': { boxes: [2, 6], colors: 6, effect: ['lid', 'shake', 'pop'], size: SIZES },
};
// A prize's own key (6 letters and digits) names its picture, so the picture stays with the prize when others are removed.
const PRIZE_KEY = /^[a-z0-9]{6}$/;
// Prizes compared without their keys: a key alone is not a change for the team to review.
const playOf = (setup) => {
  const p = pick(setup, PLAY_KEYS);
  if (Array.isArray(p.prizes)) p.prizes = p.prizes.map((x) => { const { key, ...rest } = x || {}; return rest; });
  return p;
};
const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));
// Equal values, whatever the key order (Postgres jsonb stores keys in its own order).
const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
const DIGITS = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9' };
const ID_CHARS = 'abcdefghijkmnpqrstuvwxyz23456789';

function fail(status, message) { const e = new Error(message); e.status = status; return e; }
const bad = (m) => fail(400, m);

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), hash.toString('base64')].join('$');
}

async function verifyPassword(password, stored) {
  const [kind, N, r, p, salt, hash] = String(stored).split('$');
  if (kind !== 'scrypt') return false;
  const want = Buffer.from(hash, 'base64');
  const got = await scrypt(password, Buffer.from(salt, 'base64'), want.length, { N: +N, r: +r, p: +p });
  return crypto.timingSafeEqual(got, want);
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const newId = () => 'cc_' + Array.from(crypto.randomBytes(12), (b) => ID_CHARS[b % 32]).join('');
// A client's public id, in their game links: <play>/embed/?client=cl_...&game=scratch-card (50 bits).
const newClientId = () => 'cl_' + Array.from(crypto.randomBytes(10), (b) => ID_CHARS[b % 32]).join('');

function text(v, min, max, message) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (s.length < min || s.length > max) throw bad(message);
  return s;
}

function email(v) {
  const e = text(v, 3, 200, 'a valid work email is required').toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) throw bad('a valid work email is required');
  return e;
}

// Today's date in Cairo, as YYYY-MM-DD.
const cairoDate = (t) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date(t));

// The campaign setup the client fills in. Drafts may be partial; complete = true is the check
// before review. Returns a clean copy with only the known fields.
function cleanSetup(s, { complete = false, today = null } = {}) {
  if (s == null) s = {};
  if (typeof s !== 'object' || Array.isArray(s)) throw bad('setup must be an object');
  const out = {};
  const need = (cond, m) => { if (complete && !cond) throw bad(m); };
  const opt = (v, max, m) => {
    if (v == null || v === '') return '';
    if (typeof v !== 'string' || v.trim().length > max) throw bad(m);
    return v.trim();
  };
  const color = (v, m) => {
    if (v == null || v === '') return '';
    if (typeof v !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(v)) throw bad(m);
    return v.toUpperCase();
  };

  const b = s.brand && typeof s.brand === 'object' ? s.brand : {};
  out.brand = {
    name: opt(b.name, 60, 'brand name must be up to 60 characters'),
    color: color(b.color, 'brand color must look like #FF7A6B'),
    accent: color(b.accent, 'accent color must look like #FF7A6B'),
  };
  if (/[<>]/.test(out.brand.name)) throw bad('brand name cannot contain < or >');
  // Optional page background: light, so the game's dark text stays readable on it.
  out.brand.background = color(b.background, 'background color must look like #FFF8F3');
  if (out.brand.background && luminance(out.brand.background) < 0.5) throw bad('choose a lighter background color, so text stays readable');
  need(out.brand.name.length >= 2, 'brand name is required');
  need(out.brand.color, 'brand color is required');

  // Optional intro screen text, per language. Empty means the game's own title and line.
  const it = s.intro && typeof s.intro === 'object' ? s.intro : {};
  const per = (v, max, what) => {
    const o = v && typeof v === 'object' ? v : {};
    const r = { en: opt(o.en, max, `${what} must be up to ${max} characters`), ar: opt(o.ar, max, `${what} must be up to ${max} characters`) };
    if (/[<>]/.test(r.en + r.ar)) throw bad(`${what} cannot contain < or >`);
    return r;
  };
  out.intro = { title: per(it.title, 40, 'intro title'), text: per(it.text, 160, 'intro text') };

  // Optional game texts per language (buttons, form, result and thank-you); empty means the game's own.
  const tx = s.texts && typeof s.texts === 'object' && !Array.isArray(s.texts) ? s.texts : {};
  out.texts = {};
  for (const l of LOCALES) {
    const o = tx[l] && typeof tx[l] === 'object' ? tx[l] : {};
    const r = {};
    for (const [k, max] of Object.entries(TEXT_LIMITS)) {
      const v = opt(o[k], max, `the ${k} text must be up to ${max} characters`);
      if (/[<>]/.test(v)) throw bad(`the ${k} text cannot contain < or >`);
      if (v) r[k] = v;
    }
    out.texts[l] = r;
  }

  // Optional link to the client's own terms, per language: shown under the lead form.
  const tu = s.termsUrl && typeof s.termsUrl === 'object' ? s.termsUrl : {};
  out.termsUrl = {};
  for (const l of LOCALES) {
    const u = opt(tu[l], 300, 'the terms link must be up to 300 characters');
    if (u && !/^https:\/\/[^\s<>"]{4,292}$/.test(u)) throw bad('the terms link must be a full https:// address');
    out.termsUrl[l] = u;
  }

  if (s.game != null && s.game !== '' && !GAMES.includes(s.game)) throw bad('unknown game');
  out.game = s.game || '';
  need(out.game, 'choose a game');

  const locales = Array.isArray(s.locales) ? s.locales : [];
  if (!locales.every((l) => LOCALES.includes(l))) throw bad('languages must be en and/or ar');
  out.locales = LOCALES.filter((l) => locales.includes(l));
  need(out.locales.length, 'choose at least one language');

  const prizes = s.prizes == null ? [] : s.prizes;
  if (!Array.isArray(prizes) || prizes.length > 8) throw bad('up to 8 prizes');
  out.prizes = prizes.map((p, i) => {
    if (!p || typeof p !== 'object') throw bad(`prize ${i + 1} is not valid`);
    const n = p.name && typeof p.name === 'object' ? p.name : {};
    const name = { en: opt(n.en, 60, `prize ${i + 1} name must be up to 60 characters`), ar: opt(n.ar, 60, `prize ${i + 1} name must be up to 60 characters`) };
    if (/[<>]/.test(name.en + name.ar)) throw bad(`prize ${i + 1} name cannot contain < or >`);
    const chance = p.chance === '' || p.chance == null ? null : Number(p.chance);
    if (chance != null && !(Number.isFinite(chance) && chance > 0 && chance <= 100)) throw bad(`prize ${i + 1}: chance must be more than 0 and at most 100`);
    const dailyCap = p.dailyCap === '' || p.dailyCap == null ? null : Number(p.dailyCap);
    if (dailyCap != null && !(Number.isInteger(dailyCap) && dailyCap >= 1 && dailyCap <= 100000)) throw bad(`prize ${i + 1}: prizes per day must be a whole number from 1 to 100000`);
    for (const l of out.locales) need(name[l].length >= 2, `prize ${i + 1} needs a name in ${l === 'ar' ? 'Arabic' : 'English'}`);
    need(chance != null, `prize ${i + 1} needs a chance`);
    need(dailyCap != null, `prize ${i + 1} needs prizes per day`);
    const out1 = { name, chance, dailyCap };
    if (p.key != null && p.key !== '') {
      if (typeof p.key !== 'string' || !PRIZE_KEY.test(p.key)) throw bad(`prize ${i + 1} is not valid`);
      out1.key = p.key;
    }
    return out1;
  });
  const keys = out.prizes.map((p) => p.key).filter(Boolean);
  if (new Set(keys).size !== keys.length) throw bad('two prizes have the same key');
  if (out.game === 'spin-the-wheel' && out.prizes.length) need(out.prizes.length >= 2, 'the wheel needs at least 2 prizes, one per slice');
  need(out.prizes.length, 'add at least one prize');
  const total = out.prizes.reduce((a, p) => a + (p.chance || 0), 0);
  if (total > 100 + 1e-9) throw bad('the chances add up to more than 100%');

  const date = (v, m) => {
    if (v == null || v === '') return '';
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v + 'T00:00:00Z'))) throw bad(m);
    return v;
  };
  out.startDate = date(s.startDate, 'start date must be YYYY-MM-DD');
  out.endDate = date(s.endDate, 'end date must be YYYY-MM-DD');
  need(out.startDate && out.endDate, 'choose the start and end dates');
  if (out.startDate && out.endDate && out.endDate < out.startDate) throw bad('the end date is before the start date');
  if (complete && today && out.endDate < today) throw bad('the end date has already passed');

  out.notes = opt(s.notes, 1000, 'notes must be up to 1000 characters');

  // Each game's look (GAME_SETTINGS), kept for every game so switching back keeps it.
  const gs = s.gameSettings;
  if (gs != null) {
    if (typeof gs !== 'object' || Array.isArray(gs)) throw bad('game settings must be an object');
    const all = {};
    for (const [game, v] of Object.entries(gs)) {
      const spec = GAME_SETTINGS[game];
      if (!spec) throw bad('unknown game in the game settings');
      if (!v || typeof v !== 'object' || Array.isArray(v)) throw bad('game settings must be an object');
      const o = {};
      for (const [k, x] of Object.entries(v)) {
        const rule = spec[k];
        if (rule === undefined) throw bad(`unknown game setting: ${k}`);
        if (x == null || x === '') continue;
        const m = `the ${k} setting is not valid`;
        if (rule === 'color') o[k] = color(x, `the ${k} setting must be a color like #FF7A6B`);
        else if (rule === 'bool') { if (typeof x !== 'boolean') throw bad(m); o[k] = x; }
        else if (typeof rule === 'number' && k === 'coverText') { o[k] = per(x, rule, 'the cover text'); if (!o[k].en && !o[k].ar) delete o[k]; }
        else if (typeof rule === 'number') {
          if (!Array.isArray(x) || x.length > rule) throw bad(`up to ${rule} colors in ${k}`);
          o[k] = x.map((c) => color(c, `the ${k} colors must look like #FF7A6B`));
          if (!o[k].some(Boolean)) delete o[k];
        } else if (rule.length === 2 && typeof rule[0] === 'number') {
          if (!Number.isInteger(x) || x < rule[0] || x > rule[1]) throw bad(`${k} must be a whole number from ${rule[0]} to ${rule[1]}`);
          o[k] = x;
        } else if (!rule.includes(x)) throw bad(m);
        else o[k] = x;
      }
      if (Object.keys(o).length) all[game] = o;
    }
    out.gameSettings = all;
  }
  return out;
}

const LOGO_MAX = 300 * 1024;
const LOGO_BODY = 420 * 1024; // the base64 of 300 KB plus room for the JSON around it
// Other campaign images, by kind: the most bytes each may have.
// prize-<key> is one prize's picture, shown next to its name.
const IMAGE_MAX = { background: 600 * 1024, cover: 300 * 1024, gift: 300 * 1024, back: 300 * 1024, card: 300 * 1024, prize: 200 * 1024 };
const IMAGE_NAME = { background: 'background image', cover: 'scratch cover', gift: 'gift box picture', back: 'card back picture', card: 'scratch card background', prize: 'prize picture' };
const IMAGE_KIND = /^(background|cover|gift|back|card|prize-[a-z0-9]{6})$/;
const kindOf = (kind) => (kind.startsWith('prize-') ? 'prize' : kind);
const IMAGE_BODY = 840 * 1024; // the base64 of 600 KB plus room for the JSON around it

// The image type from its first bytes, so a file is never served as something it is not.
function sniffImage(b) {
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

// Winning codes for live client campaigns: up to 4 letters from the brand name, a dash and 8
// characters without look-alikes (no 0/O, 1/I/L), e.g. NILE-7KQ2M9XP.
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function codePrefix(name) {
  const p = String(name || '').normalize('NFKD').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
  return p.length >= 2 ? p : 'WIN';
}
const newCode = (prefix) => prefix + '-' + Array.from({ length: 8 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join('');

function createAccounts({ db, now = Date.now, log = () => {}, ignoreDates = false }) {
  let dummyHash = null; // checked for unknown emails too, so a wrong email takes as long as a wrong password
  const attempts = new Map(); // key -> times (ms)

  // At most max entries per key in windowMs. record = false only checks, for counting failures alone.
  function limit(key, max, windowMs, record = true) {
    const t = now();
    const list = (attempts.get(key) || []).filter((x) => t - x < windowMs);
    if (list.length >= max) throw fail(429, 'too many attempts, try again later');
    if (record) list.push(t);
    attempts.set(key, list);
    if (attempts.size > 20000) attempts.clear();
  }

  // Every campaign column but the logo bytes, which only GET /logo/:id reads.
  const COLS = 'id, client_id, status, setup, review_note, live_url, created_at, updated_at, submitted_at, reviewed_at, logo_type, logo_at, images, pending, pending_at, pending_note, launched_at, paused_by';
  const CC = COLS.split(', ').map((c) => 'cc.' + c).join(', ');
  const logoPath = (c) => (c.logo_type ? `/logo/${c.id}?v=${new Date(c.logo_at).getTime()}` : null);
  // Each saved image's public path, with its time so a new image gets a new link: { cover: '/image/…?v=…' }.
  const imagePaths = (c) => {
    const out = {};
    for (const [k, i] of Object.entries(c.images || {})) {
      if (IMAGE_KIND.test(k) && i && i.at) out[k] = `/image/${c.id}/${k}?v=${new Date(i.at).getTime()}`;
    }
    return out;
  };
  const publicClient = (c) => ({ email: c.email, name: c.name, company: c.company, publicId: c.public_id });
  const publicCampaign = (c) => ({
    id: c.id, status: c.status, setup: c.setup, reviewNote: c.review_note || null, link: c.live_url || null, logo: logoPath(c), images: imagePaths(c),
    createdAt: c.created_at, updatedAt: c.updated_at, submittedAt: c.submitted_at, reviewedAt: c.reviewed_at, launchedAt: c.launched_at,
    // Changes waiting for the team (game, languages, prizes, dates), the team's note when it
    // turned the last ones down, and who paused the campaign.
    pending: c.pending || null, pendingAt: c.pending_at, pendingNote: c.pending_note || null, pausedBy: c.status === 'paused' ? c.paused_by : null,
  });

  async function issueToken(clientId) {
    const token = crypto.randomBytes(32).toString('base64url');
    await db.query('INSERT INTO client_tokens (token_hash, client_id, expires_at) VALUES ($1, $2, $3)',
      [sha256(token), clientId, new Date(now() + TOKEN_DAYS * 864e5)]);
    return token;
  }

  // The signed-in client, from "Authorization: Bearer <token>". This is the one place Keycloak changes.
  async function clientOf(req) {
    const h = String(req.headers.authorization || '');
    if (!h.startsWith('Bearer ') || h.length > 200) throw fail(401, 'sign in required');
    const r = await db.query(
      `SELECT c.* FROM client_tokens t JOIN clients c ON c.id = t.client_id WHERE t.token_hash = $1 AND t.expires_at > $2`,
      [sha256(h.slice(7)), new Date(now())]);
    if (!r.rows[0]) throw fail(401, 'sign in required');
    return r.rows[0];
  }

  async function signup(body, ip) {
    limit('ip:' + ip, 20, 3600e3);
    if (body.consent !== true || body.termsVersion !== TERMS_VERSION) throw bad('terms consent is required');
    const name = text(body.name, 2, 100, 'name is required');
    const mail = email(body.email);
    const company = text(body.company, 2, 120, 'company is required');
    let phone = null;
    if (body.phone != null && String(body.phone).trim() !== '') {
      phone = String(body.phone).replace(/[٠-٩]/g, (c) => DIGITS[c]).replace(/[\s\-()]/g, '');
      if (!/^\+?[0-9]{7,15}$/.test(phone)) throw bad('phone must be 7 to 15 digits');
    }
    const password = typeof body.password === 'string' ? body.password : '';
    if (password.length < 10 || password.length > 200) throw bad('password must be at least 10 characters');
    const hash = await hashPassword(password);
    const r = await db.query(
      `INSERT INTO clients (email, name, company, phone, password_hash, terms_version, marketing, public_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (email) DO NOTHING RETURNING *`,
      [mail, name, company, phone, hash, TERMS_VERSION, body.marketing === true, newClientId()]);
    if (!r.rows[0]) throw fail(409, 'an account with this email already exists');
    log(`signup ${r.rows[0].id}`);
    return { token: await issueToken(r.rows[0].id), client: publicClient(r.rows[0]) };
  }

  async function login(body, ip) {
    limit('ip:' + ip, 30, 3600e3);
    const mail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (mail) limit('email:' + mail, 10, 900e3, false); // 10 failed tries per email in 15 minutes
    const c = mail ? (await db.query('SELECT * FROM clients WHERE email = $1', [mail])).rows[0] : null;
    if (!dummyHash) dummyHash = await hashPassword(crypto.randomBytes(16).toString('hex'));
    const ok = await verifyPassword(password.slice(0, 200), c ? c.password_hash : dummyHash);
    if (!c || !ok) {
      if (mail) limit('email:' + mail, Infinity, 900e3);
      throw fail(401, 'wrong email or password');
    }
    return { token: await issueToken(c.id), client: publicClient(c) };
  }

  async function logout(req) {
    const h = String(req.headers.authorization || '');
    if (h.startsWith('Bearer ')) await db.query('DELETE FROM client_tokens WHERE token_hash = $1', [sha256(h.slice(7))]);
    return { ok: true };
  }

  async function me(req) {
    const c = await clientOf(req);
    const rows = (await db.query(`SELECT ${COLS} FROM client_campaigns WHERE client_id = $1 ORDER BY created_at DESC, id`, [c.id])).rows;
    return { client: publicClient(c), campaigns: rows.map(publicCampaign) };
  }

  async function own(c, id) {
    const r = (await db.query(`SELECT ${COLS} FROM client_campaigns WHERE id = $1 AND client_id = $2`, [id, c.id])).rows[0];
    if (!r) throw fail(404, 'campaign not found');
    return r;
  }

  async function newCampaign(req, body) {
    const c = await clientOf(req);
    const n = (await db.query('SELECT count(*)::int AS n FROM client_campaigns WHERE client_id = $1', [c.id])).rows[0].n;
    if (n >= MAX_CAMPAIGNS) throw fail(409, `up to ${MAX_CAMPAIGNS} campaigns per account`);
    const setup = cleanSetup(body.setup);
    const t = new Date(now());
    const r = await db.query(
      'INSERT INTO client_campaigns (id, client_id, setup, created_at, updated_at) VALUES ($1, $2, $3, $4, $4) RETURNING ' + COLS,
      [newId(), c.id, setup, t]);
    return publicCampaign(r.rows[0]);
  }

  // The signed-in client's own campaign, any status (401 or 404 otherwise). Used by the CSV
  // download and the postback settings.
  async function ownCampaign(req, id) {
    return own(await clientOf(req), id);
  }

  async function getCampaign(req, id) {
    return publicCampaign(await own(await clientOf(req), id));
  }

  // Before launch: saves the draft as it is. Once launched (live or paused): the setup must be
  // complete; brand, logo and texts change at once, and changes to the game, languages, prizes,
  // chances, limits or dates wait in "pending" for the team, while players keep the current ones.
  // Sending the current values again withdraws the pending ones.
  async function saveCampaign(req, id, body) {
    const c = await clientOf(req);
    const cur = await own(c, id);
    const t = new Date(now());
    if (NOT_LAUNCHED.includes(cur.status)) {
      const setup = cleanSetup(body.setup);
      const r = await db.query(
        `UPDATE client_campaigns SET setup = $3, updated_at = $4
         WHERE id = $1 AND client_id = $2 AND status IN ('draft', 'submitted', 'changes_requested') RETURNING ${COLS}`,
        [id, c.id, setup, t]);
      if (!r.rows[0]) throw fail(409, 'this campaign changed meanwhile, please reload');
      return publicCampaign(r.rows[0]);
    }
    const next = cleanSetup(body.setup, { complete: true });
    const play = pick(next, PLAY_KEYS), curPlay = pick(cur.setup, PLAY_KEYS);
    const pending = same(playOf(next), playOf(cur.setup)) ? null : play;
    if (pending) cleanSetup(next, { complete: true, today: cairoDate(now()) }); // new dates must not be over already
    // Unchanged play settings keep any new prize keys (a key is only the name of the prize's picture).
    const setup = Object.assign({}, next, pending ? curPlay : play);
    const pendingAt = !pending ? null : same(pending, cur.pending) ? cur.pending_at : t;
    const r = await db.query(
      `UPDATE client_campaigns SET setup = $3, pending = $4, pending_at = $5,
         pending_note = CASE WHEN $4::jsonb IS NULL OR $4::jsonb = pending THEN pending_note ELSE NULL END, updated_at = $6
       WHERE id = $1 AND client_id = $2 AND status IN ('live', 'paused') RETURNING ${COLS}`,
      [id, c.id, setup, pending, pendingAt, t]);
    if (!r.rows[0]) throw fail(409, 'this campaign changed meanwhile, please reload');
    if (pending && !same(pending, cur.pending)) log(`campaign ${id}: changes waiting for review`);
    return publicCampaign(r.rows[0]);
  }

  async function withdrawPending(req, id) {
    const c = await clientOf(req);
    await own(c, id);
    const r = await db.query(
      `UPDATE client_campaigns SET pending = NULL, pending_at = NULL, updated_at = $3 WHERE id = $1 AND client_id = $2 RETURNING ${COLS}`,
      [id, c.id, new Date(now())]);
    return publicCampaign(r.rows[0]);
  }

  // The client launches: the game plays for real at its link straight away (no review).
  async function launchCampaign(req, id) {
    const c = await clientOf(req);
    const cur = await own(c, id);
    if (!NOT_LAUNCHED.includes(cur.status)) throw fail(409, 'this campaign is already launched');
    cleanSetup(cur.setup, { complete: true, today: cairoDate(now()) });
    const t = new Date(now());
    const r = await db.query(
      `UPDATE client_campaigns SET status = 'live', launched_at = $3, updated_at = $3, review_note = NULL
       WHERE id = $1 AND client_id = $2 AND status IN ('draft', 'submitted', 'changes_requested') RETURNING ${COLS}`, [id, c.id, t]);
    if (!r.rows[0]) throw fail(409, 'this campaign is already launched');
    log(`campaign launched ${id}`);
    return publicCampaign(r.rows[0]);
  }

  // The client pauses their live game (players see "not available") and resumes it. A campaign
  // the team paused can only be resumed by the team.
  async function pauseCampaign(req, id, pause) {
    const c = await clientOf(req);
    const cur = await own(c, id);
    if (pause && cur.status !== 'live') throw fail(409, 'only a live game can be paused');
    if (!pause && cur.status !== 'paused') throw fail(409, 'this game is not paused');
    if (!pause && cur.paused_by === 'team') throw fail(409, 'our team paused this game; please contact us to restart it');
    const r = await db.query(
      `UPDATE client_campaigns SET status = $3, paused_by = $4, updated_at = $5 WHERE id = $1 AND client_id = $2 AND status = $6 RETURNING ${COLS}`,
      [id, c.id, pause ? 'paused' : 'live', pause ? 'client' : null, new Date(now()), cur.status]);
    if (!r.rows[0]) throw fail(409, 'this campaign changed meanwhile, please reload');
    log(`campaign ${pause ? 'paused' : 'resumed'} by client ${id}`);
    return publicCampaign(r.rows[0]);
  }

  // Logo: PNG, JPEG or WebP up to 300 KB, sent as a data: URL; null removes it. Kept in the database
  // (Render's free plan has no file storage). SVG is refused because it can carry scripts.
  async function saveLogo(req, id, body) {
    const c = await clientOf(req);
    let bytes = null, type = null;
    if (body.dataUrl != null) {
      const m = typeof body.dataUrl === 'string' && body.dataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
      if (!m) throw bad('the logo must be a PNG, JPEG or WebP image');
      bytes = Buffer.from(m[2], 'base64');
      if (bytes.length > LOGO_MAX) throw fail(413, 'the logo must be 300 KB or smaller');
      type = sniffImage(bytes);
      if (!type) throw bad('the logo must be a PNG, JPEG or WebP image');
    }
    const r = await db.query(
      `UPDATE client_campaigns SET logo = $3, logo_type = $4, logo_at = $5, updated_at = $5
       WHERE id = $1 AND client_id = $2 RETURNING ${COLS}`,
      [id, c.id, bytes, type, new Date(now())]);
    if (r.rows[0]) return publicCampaign(r.rows[0]); // a live game shows the new logo at once
    throw fail(404, 'campaign not found');
  }

  // Background, scratch cover or gift box picture: same rules as the logo, with its own size limit.
  // Like the logo, it shows on a live game at once. null removes it.
  async function saveImage(req, id, kind, body) {
    const c = await clientOf(req);
    const name = IMAGE_NAME[kindOf(kind)], max = IMAGE_MAX[kindOf(kind)];
    let bytes = null, type = null;
    if (body.dataUrl != null) {
      const m = typeof body.dataUrl === 'string' && body.dataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
      if (!m) throw bad(`the ${name} must be a PNG, JPEG or WebP image`);
      bytes = Buffer.from(m[2], 'base64');
      if (bytes.length > max) throw fail(413, `the ${name} must be ${max / 1024} KB or smaller`);
      type = sniffImage(bytes);
      if (!type) throw bad(`the ${name} must be a PNG, JPEG or WebP image`);
    }
    const at = new Date(now());
    return db.tx(async (t) => {
      const q = (text, params) => t.query(text, params);
      const own = (await q(`SELECT id, setup, pending, images FROM client_campaigns WHERE id = $1 AND client_id = $2 FOR UPDATE`, [id, c.id])).rows[0];
      if (!own) throw fail(404, 'campaign not found');
      if (kind.startsWith('prize-')) {
        // Only for a saved prize; pictures of prizes no longer in the setup (or waiting for review) go.
        const keys = new Set([].concat((own.setup && own.setup.prizes) || [], (own.pending && own.pending.prizes) || []).map((p) => p && p.key).filter(Boolean));
        if (bytes && !keys.has(kind.slice(6))) throw fail(409, 'save the prize first, then add its picture');
        const stale = Object.keys(own.images || {}).filter((k) => k.startsWith('prize-') && !keys.has(k.slice(6)));
        if (stale.length) {
          await q('DELETE FROM campaign_images WHERE campaign_id = $1 AND kind = ANY($2)', [id, stale]);
          await q('UPDATE client_campaigns SET images = images - $2::text[] WHERE id = $1', [id, stale]);
        }
      }
      if (bytes) {
        await q(`INSERT INTO campaign_images (campaign_id, kind, bytes, type, at) VALUES ($1, $2, $3, $4, $5)
                 ON CONFLICT (campaign_id, kind) DO UPDATE SET bytes = EXCLUDED.bytes, type = EXCLUDED.type, at = EXCLUDED.at`, [id, kind, bytes, type, at]);
      } else {
        await q('DELETE FROM campaign_images WHERE campaign_id = $1 AND kind = $2', [id, kind]);
      }
      const r = await q(
        `UPDATE client_campaigns SET images = CASE WHEN $3::jsonb IS NULL THEN images - $2 ELSE jsonb_set(images, ARRAY[$2], $3::jsonb) END, updated_at = $4
         WHERE id = $1 RETURNING ${COLS}`,
        [id, kind, bytes ? JSON.stringify({ type, at: at.toISOString() }) : null, at]);
      return publicCampaign(r.rows[0]);
    });
  }

  async function image(id, kind) {
    const r = (await db.query('SELECT bytes, type FROM campaign_images WHERE campaign_id = $1 AND kind = $2', [id, kind])).rows[0];
    if (!r) throw fail(404, 'no image');
    return { bytes: r.bytes, type: r.type };
  }

  async function logo(id) {
    const r = (await db.query('SELECT logo, logo_type FROM client_campaigns WHERE id = $1', [id])).rows[0];
    if (!r || !r.logo_type) throw fail(404, 'no logo');
    return { bytes: r.logo, type: r.logo_type };
  }

  // The public part of a setup, as the preview and live links show it: never the client's details
  // or notes. Prizes without a name or a chance are left out. null when there is no game or prize.
  function shape(r) {
    const s = r.setup || {};
    const b = s.brand || {};
    const locales = Array.isArray(s.locales) && s.locales.length ? s.locales : ['en'];
    const paths = imagePaths(r);
    const prizes = (Array.isArray(s.prizes) ? s.prizes : [])
      .filter((p) => p && p.name && (p.name.en || p.name.ar) && p.chance > 0)
      .map((p, i) => ({ id: 'p' + (i + 1), name: { en: p.name.en || '', ar: p.name.ar || '' }, chance: p.chance, dailyCap: p.dailyCap || 1000, image: (p.key && paths['prize-' + p.key]) || '' }));
    if (!GAMES.includes(s.game) || !prizes.length) return null;
    return {
      id: r.id, gameId: s.game, locales,
      brand: { name: b.name || r.company.slice(0, 60).replace(/[<>]/g, ''), color: b.color || '#FF7A6B', accent: b.accent || '#2B2340', background: b.background || '' },
      prizes,
      // Whether a play can end with no prize (chances under 100%): the wheel then has a "try again" slice.
      noPrize: prizes.reduce((a, p) => a + p.chance, 0) < 100 - 1e-9,
      intro: s.intro || { title: { en: '', ar: '' }, text: { en: '', ar: '' } },
      texts: s.texts || { en: {}, ar: {} },
      termsUrl: s.termsUrl || { en: '', ar: '' },
      logo: logoPath(r),
      images: Object.fromEntries(Object.entries(paths).filter(([k]) => !k.startsWith('prize-'))),
      settings: (s.gameSettings && s.gameSettings[s.game]) || {},
    };
  }

  // upcoming, active or ended, by the campaign's Cairo dates.
  function stateOf(setup) {
    if (ignoreDates) return 'active';
    const day = cairoDate(now());
    if (setup.startDate && day < setup.startDate) return 'upcoming';
    if (setup.endDate && day > setup.endDate) return 'ended';
    return 'active';
  }

  async function liveRow(id) {
    if (!/^cc_[a-z0-9]{12}$/.test(String(id))) return null;
    return (await db.query(
      `SELECT ${CC}, c.company FROM client_campaigns cc JOIN clients c ON c.id = cc.client_id WHERE cc.id = $1`, [id])).rows[0] || null;
  }

  // GET /campaign/:id, what a live game page loads (the embed link). 404 for an unknown id;
  // 409 "not live" until the team puts it live. Prize names only: the server draws.
  async function campaignInfo(id) {
    const r = await liveRow(id);
    if (!r) throw fail(404, 'campaign not found');
    if (r.status !== 'live') throw fail(409, 'not live');
    const p = shape(r);
    if (!p) throw fail(409, 'not live');
    return Object.assign(p, {
      prizes: p.prizes.map((x) => ({ id: x.id, name: x.name, image: x.image })),
      termsVersion: PE.TERMS_VERSION, startDate: r.setup.startDate, endDate: r.setup.endDate, state: stateOf(r.setup),
    });
  }

  // The config v1 the API plays a live client campaign with, built from its setup each time, so
  // nothing is copied by hand. Chances are percentages: 1% = weight 100 out of 10000. Codes are
  // generated (pool "gen"). null unless the campaign is live.
  async function liveConfig(id) {
    const r = await liveRow(id);
    if (!r || r.status !== 'live') return null;
    const p = shape(r);
    if (!p) return null;
    const prizes = p.prizes.map((x) => ({
      id: x.id, label: { en: x.name.en || x.name.ar, ar: x.name.ar || x.name.en }, weight: Math.round(x.chance * 100), dailyCap: x.dailyCap, voucherPool: 'gen',
    }));
    const cfg = {
      configVersion: '1', campaignId: id, gameId: p.gameId, termsVersion: PE.TERMS_VERSION,
      brand: { name: p.brand.name, logoUrl: '', primaryColor: p.brand.color, secondaryColor: p.brand.accent },
      noPrizeWeight: Math.max(0, 10000 - prizes.reduce((a, x) => a + x.weight, 0)), prizes,
      startDay: r.setup.startDate, endDay: r.setup.endDate, codePrefix: codePrefix(p.brand.name), clientId: r.client_id,
    };
    const problems = PE.validateConfig(cfg);
    if (problems.length) { log(`live campaign ${id} has a config problem: ${problems.join('; ')}`); return null; }
    return cfg;
  }

  // GET /link/:clientId/:gameId: the campaign a client's game link opens. One link per client and
  // game, so the same link with another game id opens their other game. When a client has several
  // launched campaigns of the same game, the link opens a live one running today first, then one
  // starting later, then one that has ended, the most recently launched first; a paused one only
  // when none is live (players then see "not available"). 404 when the client has not launched
  // that game.
  async function clientGame(pub, game) {
    if (!/^cl_[a-z0-9]{10}$/.test(String(pub)) || !GAMES.includes(game)) throw fail(404, 'game not found');
    const rows = (await db.query(
      `SELECT cc.id, cc.status, cc.setup, cc.launched_at FROM client_campaigns cc JOIN clients c ON c.id = cc.client_id
       WHERE c.public_id = $1 AND cc.setup->>'game' = $2 AND cc.status IN ('live', 'paused')`, [pub, game])).rows;
    const rank = (r) => (r.status !== 'live' ? 3 : { active: 0, upcoming: 1, ended: 2 }[stateOf(r.setup)]);
    rows.sort((a, b) => rank(a) - rank(b) || (b.launched_at || 0) - (a.launched_at || 0) || (a.id < b.id ? -1 : 1));
    if (!rows[0]) throw fail(404, 'game not found');
    if (rows[0].status !== 'live') throw fail(409, 'not live');
    return { campaignId: rows[0].id, gameId: game };
  }

  // What the preview link shows: the setup as it is now (draft or not), never the client's details
  // or notes. Anyone with the link can open it; campaign ids are random (60 bits).
  // Prizes without a name or a chance are left out; at least one prize and a game are needed.
  // A live campaign's preview shows its changes waiting for review, so the client sees them first.
  async function preview(id) {
    const r = await liveRow(id);
    if (!r) throw fail(404, 'campaign not found');
    const p = shape(r.pending ? Object.assign({}, r, { setup: Object.assign({}, r.setup, r.pending) }) : r);
    if (!p) throw fail(409, 'choose a game and add a prize with a name and a chance to preview it');
    return p;
  }

  // ?status=draft|live|paused|... and/or ?pending=1 for campaigns with changes waiting for review.
  async function adminList(status, pending) {
    if (status && !['draft', 'submitted', 'changes_requested', 'live', 'paused'].includes(status)) throw bad('unknown status');
    const rows = (await db.query(
      `SELECT ${CC}, c.email, c.name, c.company, c.phone FROM client_campaigns cc JOIN clients c ON c.id = cc.client_id
       WHERE ($1::text IS NULL OR cc.status = $1) AND (NOT $2 OR cc.pending IS NOT NULL)
       ORDER BY cc.pending_at NULLS LAST, cc.launched_at NULLS LAST, cc.created_at`, [status || null, !!pending])).rows;
    return { campaigns: rows.map((r) => Object.assign(publicCampaign(r), { client: { email: r.email, name: r.name, company: r.company, phone: r.phone } })) };
  }

  // The team's actions on a client campaign:
  //   approve_changes            the changes waiting for review reach players now
  //   reject_changes  { note }   they are dropped; the client sees the note
  //   pause           { note? }  players see "not available"; only the team can resume it
  //   resume                     plays again
  //   live, changes_requested    for older campaigns still "submitted" (before self-serve launch)
  async function adminReview(id, body) {
    const decision = body.decision;
    const DECISIONS = ['approve_changes', 'reject_changes', 'pause', 'resume', 'live', 'changes_requested'];
    if (!DECISIONS.includes(decision)) throw bad('decision must be one of ' + DECISIONS.join(', '));
    const note = body.note == null || body.note === '' ? null : text(body.note, 1, 1000, 'note must be up to 1000 characters');
    if ((decision === 'reject_changes' || decision === 'changes_requested') && !note) throw bad('say what to change in the note');
    const cur = (await db.query(`SELECT ${COLS} FROM client_campaigns WHERE id = $1`, [id])).rows[0];
    if (!cur) throw fail(404, 'campaign not found');
    const t = new Date(now());
    const go = async (sql, params, ok) => {
      const r = await db.query(`UPDATE client_campaigns SET ${sql}, reviewed_at = $2, updated_at = $2 WHERE id = $1 AND ${ok} RETURNING ${COLS}`, [id, t].concat(params));
      if (!r.rows[0]) throw fail(409, 'campaign changed meanwhile, please reload');
      log(`campaign ${id}: ${decision} by the team`);
      return publicCampaign(r.rows[0]);
    };
    if (decision === 'approve_changes' || decision === 'reject_changes') {
      if (!cur.pending) throw fail(409, 'no changes are waiting for review');
      if (decision === 'reject_changes') return go('pending = NULL, pending_at = NULL, pending_note = $3', [note, cur.pending], 'pending = $4');
    }
    if (decision === 'approve_changes') {
      const setup = Object.assign({}, cur.setup, cur.pending);
      return go('setup = $3, pending = NULL, pending_at = NULL, pending_note = NULL', [setup, cur.pending], 'pending = $4');
    }
    if (decision === 'pause') {
      if (cur.status !== 'live') throw fail(409, `campaign is ${cur.status}, not live`);
      return go("status = 'paused', paused_by = 'team', review_note = $3", [note], "status = 'live'");
    }
    if (decision === 'resume') {
      if (cur.status !== 'paused') throw fail(409, `campaign is ${cur.status}, not paused`);
      return go("status = 'live', paused_by = NULL, review_note = NULL", [], "status = 'paused'");
    }
    // Older flow, for a campaign sent for review before self-serve launch.
    if (cur.status !== 'submitted') throw fail(409, `campaign is ${cur.status}, not submitted`);
    let link = null;
    if (decision === 'live' && body.link != null && body.link !== '') {
      link = typeof body.link === 'string' ? body.link.trim() : '';
      if (!/^https:\/\/\S{4,500}$/.test(link)) throw bad('link must be the https address of the live game');
    }
    return go(`status = $3, review_note = $4, live_url = COALESCE($5, live_url), launched_at = CASE WHEN $3 = 'live' THEN $2 ELSE launched_at END`,
      [decision, note, link], "status = 'submitted'");
  }

  // Routes for /auth/*, /me and /client/*. Returns null when the path is not one of them.
  async function route(req, url, readBody, ip) {
    const p = url.pathname, m = req.method;
    if (m === 'POST' && p === '/auth/signup') return [201, await signup(await readBody(), ip)];
    if (m === 'POST' && p === '/auth/login') return [200, await login(await readBody(), ip)];
    if (m === 'POST' && p === '/auth/logout') return [200, await logout(req)];
    if (m === 'GET' && p === '/me') return [200, await me(req)];
    const pv = p.match(/^\/preview\/(cc_[a-z0-9]{12})$/);
    if (pv && m === 'GET') return [200, await preview(pv[1])];
    const cp = p.match(/^\/campaign\/(cc_[a-z0-9]{12})$/);
    if (cp && m === 'GET') return [200, await campaignInfo(cp[1])];
    const gl = p.match(/^\/link\/(cl_[a-z0-9]{10})\/([a-z-]{3,40})$/);
    if (gl && m === 'GET') return [200, await clientGame(gl[1], gl[2])];
    const lg = p.match(/^\/logo\/(cc_[a-z0-9]{12})$/);
    if (lg && m === 'GET') { const l = await logo(lg[1]); return [200, l.bytes, l.type]; }
    if (m === 'POST' && p === '/client/campaigns') return [201, await newCampaign(req, await readBody())];
    const one = p.match(/^\/client\/campaigns\/(cc_[a-z0-9]{12})(\/launch|\/pause|\/resume|\/pending)?$/);
    if (one && !one[2] && m === 'GET') return [200, await getCampaign(req, one[1])];
    if (one && !one[2] && m === 'PUT') return [200, await saveCampaign(req, one[1], await readBody())];
    if (one && one[2] === '/launch' && m === 'POST') return [200, await launchCampaign(req, one[1])];
    if (one && one[2] === '/pause' && m === 'POST') return [200, await pauseCampaign(req, one[1], true)];
    if (one && one[2] === '/resume' && m === 'POST') return [200, await pauseCampaign(req, one[1], false)];
    if (one && one[2] === '/pending' && m === 'DELETE') return [200, await withdrawPending(req, one[1])];
    const im = p.match(/^\/image\/(cc_[a-z0-9]{12})\/(background|cover|gift|back|card|prize-[a-z0-9]{6})$/);
    if (im && m === 'GET') { const i = await image(im[1], im[2]); return [200, i.bytes, i.type]; }
    const iu = p.match(/^\/client\/campaigns\/(cc_[a-z0-9]{12})\/image\/(background|cover|gift|back|card|prize-[a-z0-9]{6})$/);
    if (iu && m === 'PUT') return [200, await saveImage(req, iu[1], iu[2], await readBody(IMAGE_BODY))];
    const lu = p.match(/^\/client\/campaigns\/(cc_[a-z0-9]{12})\/logo$/);
    if (lu && m === 'PUT') return [200, await saveLogo(req, lu[1], await readBody(LOGO_BODY))];
    return null;
  }

  async function adminRoute(req, url, readBody) {
    const p = url.pathname, m = req.method;
    if (m === 'GET' && p === '/admin/client-campaigns') return [200, await adminList(url.searchParams.get('status'), url.searchParams.get('pending') === '1')];
    const one = p.match(/^\/admin\/client-campaigns\/(cc_[a-z0-9]{12})\/review$/);
    if (one && m === 'POST') return [200, await adminReview(one[1], await readBody())];
    return null;
  }

  return { route, adminRoute, clientOf, ownCampaign, liveConfig, newCode };
}

module.exports = { createAccounts, cleanSetup, hashPassword, verifyPassword, GAMES, TERMS_VERSION };
