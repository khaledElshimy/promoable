# Mock API (staging only)

GitHub Pages is static, so there is no server on staging. Each config v1 game page carries its own mock API in the page itself, as `MODULE 2 mock-api/events.js`:

- `web/play/spin-the-wheel/index.html` (campaign `demo-spin`)
- `web/play/scratch-card/index.html` (campaign `demo-scratch`)
- `web/play/card-flip/index.html` (campaign `demo-card-flip`)
- `web/play/pick-a-gift-box/index.html` (campaign `demo-gift-box`)

The mock replaces `window.fetch` for any URL ending in `/events` or `/leads`, waits 200 ms, and answers like a server would. It runs the real prize engine (`web/play/shared-engine/prize-engine.js`, embedded in each page).

There is no real API yet. Nothing a player sends on staging leaves the browser.

## What the mock does not do

- **It keeps nothing.** Leads, events, daily cap counts and issued voucher codes are held in memory and are lost when the page reloads. Daily caps therefore restart on every reload, not only at 00:00 Cairo time.
- **It is not secret.** Prize weights, daily caps and the draw run in the page, so anyone can read them. Fine for staging; never for a live campaign.
- **There are no real voucher pools.** A code is made up on each win: a game prefix (`SPN-`, `SCR-`, `FLP-`, `GFT-`) and 8 characters, unique within one page load. A pool never runs out.
- **One play per person is per device only.** The page sets `played:<campaignId>` in localStorage. The "Reset demo" button in the QA panel clears it (open the game with `?qa=1`).
- **It does not load campaign files.** Each page has its config written into its source. `mock-api/campaign-demo-spin.json` is served on Pages and linked from the staging home page for reference; the shared-engine tests check that it is valid config v1 and matches `config/campaign-demo-spin.json`. No game fetches it.

## POST /leads

Sent once, after the player fills in the form and accepts the terms.

```json
{ "schema_version": "1", "campaignId": "demo-spin", "gameId": "spin-the-wheel", "sessionId": "…", "ts": 1765800000000,
  "name": "…", "phone": "01012345678", "consent": true, "termsVersion": "terms_2026_12", "marketing": false }
```

The mock answers 400 if `campaignId` is not the page's campaign, `sessionId` is missing, `schema_version` is not `"1"`, `consent` is not `true`, or `termsVersion` is not `terms_2026_12`. Otherwise it answers 200 `{ "ok": true }` and marks the session as having a lead. `marketing` is the optional marketing consent and is stored apart from `consent`.

## POST /events

The envelope is the one in `config/CONFIG_FORMAT_V1.md` (event schema version 1):

```json
{ "type": "start", "schema_version": "1", "gameId": "spin-the-wheel", "campaignId": "demo-spin", "sessionId": "…", "ts": 1765800000000, "locale": "en" }
```

A play sends, in order: `start`, then the lead (above), then `score`, `prize` and `finish`.

| type | extra fields | what the mock does |
|---|---|---|
| `start` | none | Accepts it. |
| `score` | `value` (integer) | Needs a lead first. Draws the prize once per session and answers `{ "ok": true, "prizeId": "p1" or null, "voucherCode": "SPN-…" or null, "capped": false }`. Sending it again returns the same draw. |
| `prize` | `prizeId` (`"none"` for no prize), `capped` | Must match the draw for that session, or 400 `prize mismatch`. |
| `finish` | `durationMs` | Accepts it. |

Every event answers 400 if `campaignId` or `gameId` is not the page's, `type` is not one of the four above, `schema_version` is not `"1"`, `sessionId` is missing or `ts` is not an integer.

## Looking at what was sent (QA)

- Open the game with `?qa=1` (for example `play/spin-the-wheel/?locale=ar&qa=1`), then **QA event log** under the game: every post is listed there, with the phone number masked.
- In the browser console: `MockAPI.store` (accepted events) and `MockAPI.leads` (accepted leads).

## Moving to a real API

Each page sends to `CONFIG.api + "/events"` and `CONFIG.api + "/leads"`. In git, `CONFIG.api` is `""`, so the page installs this mock. When `CONFIG.api` is set, the page does not install the mock and talks to that address.

The real API is in `server/` (see `server/README.md`). It keeps the same rules as above, on the server, with leads, daily caps per Cairo calendar day, voucher pools and one play per phone number stored in Postgres.

To point staging at it, set the repository variable `STAGING_API_URL` (Settings, Secrets and variables, Actions, Variables) to the API address, for example `https://promoable-api-staging.onrender.com`, with no slash at the end. The next staging deploy writes it into the four config v1 games with `scripts/set-api-url.mjs`. Remove the variable to go back to the mock. The files in git keep `api: ""`, so the game tests keep using the mock.

## Not covered here

The legacy pages (`instant-win`, `puzzle-and-word-games`, `soft-studio-arcade`, and `spin-the-wheel/modules-3-4` and `modules-5-6`) have older mocks with other event names. See "Pages not yet on event schema version 1" in `config/CONFIG_FORMAT_V1.md`.
