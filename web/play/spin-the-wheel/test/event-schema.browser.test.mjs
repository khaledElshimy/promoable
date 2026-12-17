// Every event and the lead the wheel sends carry schema_version "1" (event schema version 1),
// and the mock API refuses an event or a lead without it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { skip, openPage, setRand, uiPlay, RAND, GAME_ID, CAMPAIGN_ID } from './helpers.mjs';

for (const locale of ['en', 'ar']) {
  test(`wheel page (${locale}): the lead and start, score, prize and finish all carry schema_version "1", gameId and integer ts`, { skip }, async (t) => {
    const { page, errors } = await openPage(t, { locale });
    await setRand(page, RAND.p1);
    const { events } = await uiPlay(page);
    await page.waitForFunction(() => MockAPI.store.some((e) => e.type === 'finish'));
    const all = await page.evaluate(() => MockAPI.store.map((e) => ({ ...e })));
    assert.deepEqual(all.map((e) => e.type), ['start', 'score', 'prize', 'finish']);
    for (const e of all) {
      assert.equal(e.schema_version, '1', e.type + ' has schema_version "1"');
      assert.equal(e.gameId, GAME_ID, e.type + ' has gameId');
      assert.ok(Number.isInteger(e.ts), e.type + ' has integer ts');
    }
    assert.ok(events.length >= 3);
    const leads = await page.evaluate(() => MockAPI.leads.map((l) => ({ ...l })));
    assert.equal(leads.length, 1, 'one lead');
    assert.equal(leads[0].schema_version, '1', 'lead has schema_version "1"');
    assert.equal(leads[0].gameId, GAME_ID, 'lead has gameId');
    assert.ok(Number.isInteger(leads[0].ts), 'lead has integer ts');
    assert.deepEqual(errors, []);
  });
}

test('wheel mock API: an event without schema_version "1" is refused', { skip }, async (t) => {
  const { page } = await openPage(t);
  const statuses = await page.evaluate(async ({ GAME_ID, CAMPAIGN_ID }) => {
    const post = (body) => fetch('/events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.status);
    const base = { type: 'start', gameId: GAME_ID, campaignId: CAMPAIGN_ID, sessionId: 's1', ts: Date.now() };
    return { missing: await post(base), wrong: await post({ ...base, schema_version: '2' }), ok: await post({ ...base, schema_version: '1' }) };
  }, { GAME_ID, CAMPAIGN_ID });
  assert.deepEqual(statuses, { missing: 400, wrong: 400, ok: 200 });
});

test('wheel mock API: a lead without schema_version "1" is refused', { skip }, async (t) => {
  const { page } = await openPage(t);
  const statuses = await page.evaluate(async ({ GAME_ID, CAMPAIGN_ID }) => {
    const post = (body) => fetch('/leads', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.status);
    const base = { campaignId: CAMPAIGN_ID, gameId: GAME_ID, sessionId: 's1', ts: Date.now(), name: 'Test', phone: '01012345678', consent: true, termsVersion: 'terms_2026_12', marketing: false };
    return { missing: await post(base), wrong: await post({ ...base, schema_version: 1 }), ok: await post({ ...base, schema_version: '1' }) };
  }, { GAME_ID, CAMPAIGN_ID });
  assert.deepEqual(statuses, { missing: 400, wrong: 400, ok: 200 });
});
