'use strict';
// Starts the Promoable API. Environment:
//   DATABASE_URL          Postgres connection string (required)
//   DATABASE_SSL          "1" to use SSL (needed for Render's external URL, not the internal one)
//   ADMIN_TOKEN           bearer token for /admin/* (admin routes are off when empty)
//   ALLOWED_ORIGINS       comma-separated origins allowed to call the API from a browser
//   STAGING_IGNORE_DATES  "1" lets plays happen outside campaign dates (staging only, never production)
//   SEED_DEMO_VOUCHERS    if set to N, each empty voucher pool of a "demo-" campaign gets N codes at start
//   RESEND_API_KEY        optional: email the team about each demo booking (https://resend.com)
//   NOTIFY_EMAIL          where those emails go (with RESEND_API_KEY)
//   MAIL_FROM             sender; keep Resend's test sender until a domain is verified in Resend
//   PORT                  set by Render
const http = require('node:http');
const crypto = require('node:crypto');
const { createDb } = require('./db');
const { createApp } = require('./app');
const { loadCampaigns } = require('./campaigns');
const { resendNotifier } = require('./demo');

const log = (m) => console.log(new Date().toISOString() + ' ' + m);

async function seedDemoVouchers(db, campaigns, n) {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (const c of campaigns.values()) {
    if (!c.campaignId.startsWith('demo-')) continue;
    for (const pool of new Set(c.prizes.map((p) => p.voucherPool).filter(Boolean))) {
      const have = (await db.query('SELECT count(*)::int AS n FROM vouchers WHERE pool_id = $1', [pool])).rows[0].n;
      if (have) continue;
      const prefix = pool.replace(/^pool_/, '').toUpperCase().slice(0, 3);
      const codes = Array.from({ length: n }, () => prefix + '-' + Array.from(crypto.randomBytes(8), (b) => A[b % 32]).join(''));
      const r = await db.query('INSERT INTO vouchers (pool_id, code) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING', [pool, codes]);
      log(`seeded ${r.rowCount} demo codes into ${pool}`);
    }
  }
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
  const db = createDb(process.env.DATABASE_URL, { ssl: process.env.DATABASE_SSL === '1' });
  await db.migrate();
  const { campaigns, skipped } = loadCampaigns();
  for (const s of skipped) log('campaign skipped: ' + s);
  log('campaigns: ' + [...campaigns.keys()].join(', '));
  const seed = parseInt(process.env.SEED_DEMO_VOUCHERS || '0', 10);
  if (seed > 0) await seedDemoVouchers(db, campaigns, Math.min(seed, 10000));
  if (!process.env.ADMIN_TOKEN) log('ADMIN_TOKEN is not set: admin routes are off');
  const ignoreDates = process.env.STAGING_IGNORE_DATES === '1';
  if (ignoreDates) log('WARNING: STAGING_IGNORE_DATES=1, campaign dates are not enforced. Staging only.');
  const notifyDemo = resendNotifier({ apiKey: process.env.RESEND_API_KEY, to: process.env.NOTIFY_EMAIL, from: process.env.MAIL_FROM || undefined });
  log(notifyDemo ? 'demo bookings: email notifications on' : 'demo bookings: email notifications off (download /admin/demo-bookings.csv)');
  const handler = createApp({
    db, campaigns, log, ignoreDates, notifyDemo: notifyDemo || undefined,
    adminToken: process.env.ADMIN_TOKEN || '',
    allowedOrigins: (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
  });
  handler.postbacks.start(); // sends due postbacks every 30 seconds, and right after each play
  const server = http.createServer(handler);
  server.listen(parseInt(process.env.PORT || '3000', 10), () => log('listening on ' + server.address().port));
  const stop = () => { log('shutting down'); server.close(() => handler.postbacks.stop().then(() => db.end()).then(() => process.exit(0))); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });

module.exports = { seedDemoVouchers };
