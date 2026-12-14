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

## Draw rule
1. Pick one prize by weight.
2. If that prize reached its dailyCap or its voucher pool is empty, the result is "no prize".
3. No redraw. The engine never picks again after a capped prize.

## Events
Every event carries: type, gameId, campaignId, sessionId, ts.
- ts: milliseconds since epoch, UTC, integer.
- type: start, score, finish, prize.
- score adds: value (integer).
- prize adds: prizeId (or "none"), capped (true or false).
No event is valid without gameId.

## Example prize
{ "id": "voucher50", "label": { "en": "50 EGP voucher", "ar": "قسيمة 50 جنيه" }, "weight": 5, "dailyCap": 100, "voucherPool": "pool_v50" }
