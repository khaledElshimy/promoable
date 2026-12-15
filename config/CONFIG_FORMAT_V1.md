# Promoable campaign config format v1

One JSON file per campaign. Every game reads this format. Any change needs a new version.

## Top level
- configVersion: "1"
- campaignId: string
- gameId: string, for example "spin-the-wheel"
- locale: "en" or "ar" (ar renders right-to-left)
- brand: { name, logoUrl, primaryColor, secondaryColor }
- content: { title, intro, thankYou } per locale
- startDate, endDate: ISO 8601 with timezone, Africa/Cairo
- termsVersion: "terms_2026_12"
- leadForm: { fields: [name, phone, email], consentText, consentRequired: true }

## Prizes
Each prize:
- id: string
- label: string per locale
- weight: whole number, 0 or more. No decimals, no percentages. Chance = weight / sum of all weights.
- dailyCap: whole number, 0 means unlimited. Resets 00:00 Africa/Cairo.
- voucherPool: id of a list of unique codes, or null

A "no prize" entry is a normal prize with a weight.
Optional at top level: noPrizeWeight, whole number, 0 or more (added in Sprint 78 by Youssef, PR #19). It adds a no-prize share to the draw. Use either noPrizeWeight or a prize with id "none", never both.

## Draw rule
1. Pick one prize by weight.
2. If that prize reached its dailyCap or its voucher pool is empty, the result is "no prize".
3. No redraw. The engine never picks again after a capped prize.

## Events (event schema version 1)
Confirmed in Sprint 79 (Omar): the one event naming for every game is gameId and ts, event schema version 1.
Re-confirmed in Sprint 80 (Omar, 15 Dec 2026) on develop 2748262: spin-the-wheel/index.html and shared-engine/prize-engine.js send gameId and ts (integer Date.now()); scripts/check-event-naming.mjs passes and runs as a CI step on every pull request into develop or main.
Event schema version 1 belongs to configVersion "1". It is not sent as a separate field: a game that reads a configVersion "1" file sends version 1 events. A new event field or a renamed field needs event schema version 2 and a new config version.

Every event carries exactly these names: type, gameId, campaignId, sessionId, ts.
- type: start, score, finish, prize. The field is "type", not "event".
- gameId: the config's gameId, for example "spin-the-wheel". Not "game".
- campaignId: the config's campaignId. Not "campaign".
- sessionId: string made by the game for one play. Not "session".
- ts: milliseconds since epoch, UTC, integer (Date.now()). Not an ISO string.
- score adds: value (integer).
- prize adds: prizeId (or "none"), capped (true or false).
- Optional: locale ("en" or "ar").
- Event-specific fields sit at the top level. No "data" or "payload" wrapper.
No event is valid without gameId and an integer ts. No personal data in events: name, phone and email go only to the lead endpoint.

Example: { "type": "prize", "gameId": "spin-the-wheel", "campaignId": "demo-spin", "sessionId": "s_8f2k", "ts": 1765800000000, "locale": "ar", "prizeId": "none", "capped": true }

The checker scripts/check-event-naming.mjs tests these rules.

## Pages not yet on event schema version 1 (checked 14 Dec 2026 on develop ef5a49d)
On version 1 already: spin-the-wheel/index.html, scratch-card, pick-a-gift-box, card-flip, shared-engine prize-engine.js.
Still on old names, must move to version 1 before they count as games:
- web/play/instant-win/index.html: event instead of type, ISO ts, payload wrapper.
- web/play/puzzle-and-word-games/index.html: event, game, campaign, session, ISO ts, data wrapper.
- web/play/soft-studio-arcade/index.html: event, game, campaign, ISO ts, data wrapper, no sessionId.
- web/play/spin-the-wheel/modules-5-6/index.html: event, no gameId, ISO ts, data wrapper (older wheel modules).
- web/play/spin-the-wheel/modules-3-4/index.html: queues type and data only.
- config/campaign-demo-instant.json: uses schema_version and game; config v1 uses configVersion and gameId.

## Example prize
{ "id": "voucher50", "label": { "en": "50 EGP voucher", "ar": "قسيمة 50 جنيه" }, "weight": 5, "dailyCap": 100, "voucherPool": "pool_v50" }
