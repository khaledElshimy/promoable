// Fix 2: noPrizeWeight gives a real "no prize" share, shown on the "Better luck next time" segment.
import test from 'node:test';
import assert from 'node:assert/strict';
import { skip, openPage, setRand, apiPlay, uiPlay, assertEnvelope, RAND } from './helpers.mjs';

test('wheel page: draws inside noPrizeWeight are no prize and not capped', { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await setRand(page, RAND.noPrize);
  const r = await apiPlay(page);
  assert.equal(r.prizeId, null);
  assert.equal(r.capped, false, 'a no-prize share is not a cap');
  assert.equal(r.voucherCode, null);
  await setRand(page, 0.199); // r = 199, last no-prize slot
  assert.equal((await apiPlay(page)).prizeId, null);
  await setRand(page, RAND.p1); // r = 200, first slot of p1
  assert.equal((await apiPlay(page)).prizeId, 'p1');
  assert.deepEqual(errors, []);
});

for (const [locale, lost, dir] of [['en', 'Not this time', 'ltr'], ['ar', 'ليس هذه المرة', 'rtl']]) {
  test(`wheel page (${locale}): a noPrizeWeight draw lands on "none" and sends prize event none, capped false`, { skip }, async (t) => {
    const { page, errors } = await openPage(t, { locale });
    await setRand(page, RAND.noPrize);
    const { heading, prizeEvent, dir: d } = await uiPlay(page);
    assert.equal(d, dir);
    assert.equal(heading, lost);
    assertEnvelope(assert, prizeEvent);
    assert.equal(prizeEvent.prizeId, 'none');
    assert.equal(prizeEvent.capped, false);
    assert.deepEqual(errors, []);
  });
}
