// Fix 3: when the drawn prize hit its daily cap, the play is "no prize" (capped). No redraw.
import test from 'node:test';
import assert from 'node:assert/strict';
import { skip, openPage, setRand, apiPlay, uiPlay, assertEnvelope, RAND, P4_DAILY_CAP } from './helpers.mjs';

test('wheel page: a capped prize is not redrawn (one random draw, no fall-through)', { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await setRand(page, RAND.p4);
  for (let i = 0; i < P4_DAILY_CAP; i++) assert.equal((await apiPlay(page)).prizeId, 'p4');
  const r = await apiPlay(page);
  assert.equal(r.randCalls, 1, 'the engine drew exactly once for the capped play');
  assert.equal(r.prizeId, null, 'no fall-through to another prize');
  assert.equal(r.capped, true);
  assert.equal(r.voucherCode, null);
  const wins = await page.evaluate(() => ['p1', 'p2', 'p3', 'p4'].map((id) => MockAPI.engine.wonToday(id)));
  assert.deepEqual(wins, [0, 0, 0, P4_DAILY_CAP], 'only the 5 real p4 wins were counted');
  assert.deepEqual(errors, []);
});

for (const [locale, lost, dir] of [['en', 'Not this time', 'ltr'], ['ar', 'ليس هذه المرة', 'rtl']]) {
  test(`wheel page (${locale}): a capped draw shows "no prize" and sends prize event none, capped true`, { skip }, async (t) => {
    const { page, errors } = await openPage(t, { locale });
    await setRand(page, RAND.p4);
    for (let i = 0; i < P4_DAILY_CAP; i++) await apiPlay(page);
    const { heading, prizeEvent, dir: d } = await uiPlay(page);
    assert.equal(d, dir);
    assert.equal(heading, lost);
    assertEnvelope(assert, prizeEvent);
    assert.equal(prizeEvent.prizeId, 'none');
    assert.equal(prizeEvent.capped, true);
    assert.deepEqual(errors, []);
  });
}
