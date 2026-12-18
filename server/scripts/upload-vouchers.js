#!/usr/bin/env node
'use strict';
// Uploads voucher codes to a pool through the API.
//
//   From a file (one code per line, e.g. the brand's codes):
//     API=https://<service>.onrender.com ADMIN_TOKEN=... node server/scripts/upload-vouchers.js --pool pool_spn --file codes.txt
//   Generated codes (demo or test pools only):
//     API=... ADMIN_TOKEN=... node server/scripts/upload-vouchers.js --pool pool_spn --generate 500 --prefix SPN
const fs = require('node:fs');
const crypto = require('node:crypto');

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? acc.concat([[a.slice(2), all[i + 1]]]) : acc), []));
const { API, ADMIN_TOKEN } = process.env;
if (!API || !ADMIN_TOKEN || !args.pool || (!args.file && !args.generate)) {
  console.error('Usage: API=... ADMIN_TOKEN=... node upload-vouchers.js --pool <poolId> (--file codes.txt | --generate N --prefix ABC)');
  process.exit(2);
}

let codes;
if (args.file) {
  codes = fs.readFileSync(args.file, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
} else {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const prefix = (args.prefix || 'PRM').toUpperCase();
  codes = Array.from({ length: parseInt(args.generate, 10) }, () => prefix + '-' + Array.from(crypto.randomBytes(8), (b) => A[b % 32]).join(''));
}

(async () => {
  let added = 0, duplicates = 0, free = 0;
  for (let i = 0; i < codes.length; i += 5000) {
    const r = await fetch(API.replace(/\/$/, '') + '/admin/vouchers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ADMIN_TOKEN },
      body: JSON.stringify({ poolId: args.pool, codes: codes.slice(i, i + 5000) }),
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) { console.error('Upload failed: HTTP ' + r.status + ' ' + (body.error || '')); process.exit(1); }
    added += body.added; duplicates += body.duplicates; free = body.free;
  }
  console.log(`Pool ${args.pool}: ${added} added, ${duplicates} already there, ${free} unused codes now.`);
})();
