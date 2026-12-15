// Fix 1: the daily cap resets at 00:00 Africa/Cairo, not at UTC midnight or on page time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { skip, openPage, setRand, setNow, apiPlay, RAND, P4_DAILY_CAP } from './helpers.mjs';

const BEFORE_CAIRO_MIDNIGHT = Date.UTC(2026, 11, 14, 21, 59, 59); // 23:59:59 Cairo (UTC+2)
const CAIRO_MIDNIGHT = Date.UTC(2026, 11, 14, 22, 0, 0);          // 00:00 Cairo, 15 Dec
const UTC_MIDNIGHT = Date.UTC(2026, 11, 15, 0, 0, 0);              // 02:00 Cairo, still 15 Dec

async function exhaustP4(page) {
  await setRand(page, RAND.p4);
  for (let i = 0; i < P4_DAILY_CAP; i++) assert.equal((await apiPlay(page)).prizeId, 'p4', 'win ' + (i + 1));
  const capped = await apiPlay(page);
  assert.equal(capped.prizeId, null);
  assert.equal(capped.capped, true);
}

test('wheel page: EGP 100 cap (5) resets at 00:00 Cairo', { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await setNow(page, BEFORE_CAIRO_MIDNIGHT);
  await exhaustP4(page);
  await setNow(page, CAIRO_MIDNIGHT);
  const r = await apiPlay(page);
  assert.equal(r.prizeId, 'p4', 'new Cairo day: prize available again');
  assert.equal(r.capped, false);
  assert.match(r.voucherCode, /^SPN-[A-Z0-9]{8}$/);
  assert.deepEqual(errors, []);
});

test('wheel page: cap does not reset at UTC midnight inside the same Cairo day', { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await setNow(page, CAIRO_MIDNIGHT);
  await exhaustP4(page);
  await setNow(page, UTC_MIDNIGHT);
  const r = await apiPlay(page);
  assert.equal(r.capped, true, 'still capped at 02:00 Cairo');
  assert.deepEqual(errors, []);
});
