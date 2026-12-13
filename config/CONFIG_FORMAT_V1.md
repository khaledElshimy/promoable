# Config format v1 (Sprint 73, Omar)

One campaign = one JSON file. Two views generated from it:
- server view (full file): read only by the API. Holds weights and daily caps.
- public view (sent to the browser): the server strips `weight`, `dailyCap`, `timezone`. Games never see odds.

## Top-level fields
| field | type | rule |
|---|---|---|
| schema_version | "1" | required, string |
| campaignId | string | required, kebab-case, unique |
| game | string | required, one of the game ids (spin-the-wheel, scratch-card, gift-box, card-flip) |
| skin | string | required, e.g. soft-studio |
| locales | ["en","ar"] | both required for player-facing text |
| brand | {name, logoUrl, primary} | primary overrides skin --primary |
| consentTerms | string | required, currently terms_2026_12 |
| startsAt / endsAt | ISO 8601 with +02:00 | API rejects plays outside |
| timezone | "Africa/Cairo" | server only; daily caps reset at Cairo midnight |
| prizes | array | see below; must include exactly one prizeId "none" |

## Prize
`{prizeId, label{en,ar}, weight, dailyCap, voucherPrefix}`
- weight: whole number. Probability = weight / sum of weights of prizes still under cap today. No decimals.
- dailyCap: whole number or null (null only for "none").
- voucherPrefix: 3 capital letters; codes are PREFIX-XXXXXXXX from alphabet without 0/O/1/I, unique per campaign.

## Event envelope (all games, all five events)
`{event, campaignId, sessionId, locale, ts, data}`
- event: start | score | finish | prize | lead (no other names; not game_start etc.)
- no `game` field and no `payload` field: the server knows the game from campaignId.
- score returns `{prizeId|null, voucherCode|null}`; the prize is drawn server-side on score.
- prize must echo the drawn prizeId and voucherCode or the API returns 400.
- lead.data: `{name, phone, consentTerms, marketing: "yes"|"no"}`; marketing unticked by default.
