'use strict';
// Book a demo: open time slots and bookings, for the marketing website.
//
//   GET  /demo/slots                  free slots for the next two weeks
//   POST /demo/bookings               book one slot
//   GET  /admin/demo-bookings.csv     every booking (Authorization: Bearer ADMIN_TOKEN)
//
// One demo team: each slot can be booked once. One upcoming booking per email address.
// Slots are in Cairo time. Public holidays are not blocked yet.

const crypto = require('node:crypto');

// Working hours for demos. Change them here (assumption until the founder sets them).
const HOURS = {
  timeZone: 'Africa/Cairo',
  days: [0, 1, 2, 3, 4],   // Sunday to Thursday
  firstSlot: '11:00',      // first meeting starts
  lastSlot: '16:30',       // last meeting starts
  slotMinutes: 30,
  meetingMinutes: 20,
  horizonDays: 14,         // how far ahead a client can book
  minNoticeHours: 12,      // no booking closer than this to the start
};
const TERMS_VERSION = 'site_terms_2026_12';
const LOCK = 'demo-bookings';
const DIGITS = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9' };

// Offset of a time zone from UTC, in ms, at instant t.
function zoneOffset(t, timeZone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(t / 1000) * 1000;
}

// The UTC instant of a wall-clock time in the zone (Egypt has summer time, so the offset changes).
function zonedTime(y, m, d, hh, mm, timeZone) {
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  let t = guess - zoneOffset(guess, timeZone);
  t = guess - zoneOffset(t, timeZone);
  return t;
}

function zonedDate(t, timeZone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day };
}

// Every slot in the booking window, as UTC ms, before taking out booked ones.
function allSlots(now, hours = HOURS) {
  const [fh, fm] = hours.firstSlot.split(':').map(Number);
  const [lh, lm] = hours.lastSlot.split(':').map(Number);
  const today = zonedDate(now, hours.timeZone);
  const earliest = now + hours.minNoticeHours * 3600e3;
  const out = [];
  for (let i = 0; i <= hours.horizonDays; i++) {
    const day = new Date(Date.UTC(today.y, today.m - 1, today.d + i));
    if (!hours.days.includes(day.getUTCDay())) continue;
    const y = day.getUTCFullYear(), m = day.getUTCMonth() + 1, d = day.getUTCDate();
    for (let mins = fh * 60 + fm; mins <= lh * 60 + lm; mins += hours.slotMinutes) {
      const t = zonedTime(y, m, d, Math.floor(mins / 60), mins % 60, hours.timeZone);
      if (t >= earliest) out.push(t);
    }
  }
  return out;
}

const dayKey = (t, timeZone) => new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short' }).format(new Date(t));

function createDemo({ db, now, notify = async () => {}, log = () => {}, hours = HOURS }) {
  const bad = (m, status = 400) => Object.assign(new Error(m), { status });

  async function bookedSet(q) {
    const rows = (await q.query("SELECT slot_start FROM demo_bookings WHERE status = 'booked' AND slot_start >= $1", [new Date(now())])).rows;
    return new Set(rows.map((r) => r.slot_start.getTime()));
  }

  async function slots() {
    const taken = await bookedSet(db);
    const days = [];
    for (const t of allSlots(now(), hours)) {
      if (taken.has(t)) continue;
      const date = dayKey(t, hours.timeZone);
      if (!days.length || days[days.length - 1].date !== date) days.push({ date, slots: [] });
      days[days.length - 1].slots.push(new Date(t).toISOString());
    }
    return { timeZone: hours.timeZone, meetingMinutes: hours.meetingMinutes, days };
  }

  const text = (v, min, max, what) => {
    const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
    if (s.length < min || s.length > max) throw bad(what);
    return s;
  };

  function check(body) {
    if (body.consent !== true) throw bad('terms consent is required');
    const name = text(body.name, 2, 100, 'name is required');
    const email = text(body.email, 3, 200, 'a valid work email is required').toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw bad('a valid work email is required');
    const company = text(body.company, 2, 120, 'company is required');
    let phone = null;
    if (body.phone != null && String(body.phone).trim() !== '') {
      phone = String(body.phone).replace(/[٠-٩]/g, (c) => DIGITS[c]).replace(/[\s\-()]/g, '');
      if (!/^\+?[0-9]{7,15}$/.test(phone)) throw bad('phone must be 7 to 15 digits');
    }
    const brief = body.brief == null || body.brief === '' ? null : text(body.brief, 1, 1000, 'brief is too long');
    if (body.marketing != null && typeof body.marketing !== 'boolean') throw bad('marketing must be true or false');
    const locale = body.locale === 'ar' ? 'ar' : 'en';
    const t = Date.parse(body.slot);
    if (typeof body.slot !== 'string' || !Number.isFinite(t)) throw bad('slot is required');
    return { name, email, company, phone, brief, marketing: body.marketing === true, locale, t };
  }

  async function book(body) {
    const b = check(body);
    const booking = await db.tx(async (q) => {
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', [LOCK]);
      if (!allSlots(now(), hours).includes(b.t)) throw bad('that time is not open for booking', 409);
      const taken = await bookedSet(q);
      if (taken.has(b.t)) throw bad('that time was just booked by someone else', 409);
      const mine = (await q.query(
        "SELECT ref, slot_start FROM demo_bookings WHERE status = 'booked' AND lower(email) = $1 AND slot_start >= $2", [b.email, new Date(now())])).rows[0];
      if (mine) throw Object.assign(bad('you already have a demo booked', 409), { extra: { slot: mine.slot_start.toISOString(), ref: mine.ref } });
      const ref = 'D-' + crypto.randomBytes(4).toString('hex').toUpperCase();
      await q.query(
        `INSERT INTO demo_bookings (ref, slot_start, name, email, company, phone, brief, locale, terms_version, marketing)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [ref, new Date(b.t), b.name, b.email, b.company, b.phone, b.brief, b.locale, TERMS_VERSION, b.marketing]);
      return { ref, slot: new Date(b.t).toISOString(), name: b.name, email: b.email, company: b.company, phone: b.phone, brief: b.brief };
    });
    // The booking is saved; a failed notification must not lose it or fail the client's request.
    Promise.resolve().then(() => notify(booking)).catch((e) => log('demo notification failed: ' + (e && e.message || e)));
    return { ok: true, ref: booking.ref, slot: booking.slot, meetingMinutes: hours.meetingMinutes, timeZone: hours.timeZone };
  }

  async function csv(cell) {
    const rows = (await db.query('SELECT * FROM demo_bookings ORDER BY slot_start, id')).rows;
    const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone: hours.timeZone, dateStyle: 'short', timeStyle: 'short' });
    const head = ['slot_cairo', 'name', 'email', 'company', 'phone', 'brief', 'locale', 'marketing_consent', 'ref', 'status', 'booked_at_cairo'];
    const lines = [head.map((h) => cell(h)).join(',')].concat(rows.map((r) => [
      cell(fmt.format(r.slot_start)), cell(r.name, true), cell(r.email, true), cell(r.company, true), cell(r.phone, true), cell(r.brief, true),
      cell(r.locale), cell(r.marketing), cell(r.ref), cell(r.status), cell(fmt.format(r.created_at)),
    ].join(',')));
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }

  return { slots, book, csv };
}

// Email to the team for each booking, through Resend (https://resend.com). Off unless
// RESEND_API_KEY and NOTIFY_EMAIL are set. Until a domain is verified in Resend, keep
// MAIL_FROM at Resend's test sender, which only delivers to the Resend account's own email.
function resendNotifier({ apiKey, to, from = 'Promoable <onboarding@resend.dev>', fetchImpl = fetch, timeZone = HOURS.timeZone }) {
  if (!apiKey || !to) return null;
  const when = (iso) => new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  return async (b) => {
    const lines = [
      `New demo booked: ${when(b.slot)} (Cairo time)`, '',
      `Name: ${b.name}`, `Email: ${b.email}`, `Company: ${b.company}`, `Phone: ${b.phone || '-'}`, `Campaign: ${b.brief || '-'}`, `Reference: ${b.ref}`,
    ];
    const r = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], reply_to: b.email, subject: `Demo booked: ${b.company}, ${when(b.slot)}`, text: lines.join('\n') }),
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) throw new Error('Resend answered ' + r.status);
  };
}

module.exports = { createDemo, resendNotifier, allSlots, zonedTime, HOURS, TERMS_VERSION };
