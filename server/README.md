# Promoable API (Render)

The server behind the games. It speaks the same contract as the staging mock built into each game page (`mock-api/README.md`), so a page only needs the API's address. Behind it:

- **Leads** with terms consent (required) and marketing consent (separate, optional), in Postgres.
- **One play per phone number per campaign.** Phone numbers are stored as `+201XXXXXXXXX`; Arabic-Indic digits are accepted. A returning player, on any device, gets their first result and voucher code back, never a second draw.
- **Prize draws on the server**, by the shared engine `web/play/shared-engine/prize-engine.js` (the same file the pages use). The browser cannot choose its prize. Note: each page still carries its mock's copy of the campaign (weights and caps) in its source, even when it uses this API.
- **Daily caps** counted per prize per Cairo calendar day; they reset at 00:00 Africa/Cairo (22:00 UTC in winter, 21:00 UTC in summer time).
- **Voucher pools**: unique codes, each given out once. An empty pool gives "no prize" (capped), as config v1 says.
- **Events** (event schema version 1: `schema_version` "1", `gameId`, integer `ts`) stored for reporting.

Campaigns come from `config/*.json` (config format v1). Changing a campaign is a pull request; Render redeploys when `develop` changes.

## Endpoints

| Method and path | What |
|---|---|
| `POST /leads` | `{ schema_version: "1", campaignId, gameId, sessionId, ts, name, phone, consent: true, termsVersion, marketing }` |
| `POST /events` | `{ type, schema_version: "1", gameId, campaignId, sessionId, ts, ... }` with type `start`, `score` (draws; answers `{ ok, prizeId or null, voucherCode or null, capped }`), `prize`, `finish` |
| `GET /health` | `{ ok: true, campaigns: [...] }` (also checks the database) |
| `GET /admin/leads.csv?campaignId=...` | All leads of a campaign with their prize and code. UTF-8 with BOM, so Excel shows Arabic names. Header `Authorization: Bearer <ADMIN_TOKEN>` |
| `POST /admin/vouchers` | `{ poolId, codes: [...] }` adds codes to a pool (duplicates are skipped). Same header |
| `GET /demo/slots` | Open demo times: `{ timeZone, meetingMinutes, days: [{ date, slots: [ISO times] }] }` |
| `POST /demo/bookings` | `{ slot, name, email, company, phone?, brief?, consent: true, marketing? }` answers 201 `{ ref, slot, meetingMinutes }`; 409 if the time is taken or the email already has an upcoming demo; 429 after 5 tries an hour from one address |
| `GET /admin/demo-bookings.csv` | Every demo booking, times in Cairo time. Same header as the other admin routes |
| `POST /auth/signup` | `{ name, email, company, phone?, password, consent: true, termsVersion, marketing? }` answers 201 `{ token, client }`; 409 if the email has an account |
| `POST /auth/login` | `{ email, password }` answers `{ token, client }`; 401 `wrong email or password`; 429 after 10 failed tries for one email in 15 minutes |
| `POST /auth/logout` | Ends the sign-in of the token sent |
| `GET /me` | `{ client, campaigns: [...] }`. Header `Authorization: Bearer <token from signup or login>` |
| `POST /client/campaigns` | New draft `{ setup? }`. Same header |
| `GET`, `PUT /client/campaigns/:id` | Read, or save `{ setup }`. Before launch: any draft. Once launched: the setup must be complete; brand, logo, intro and notes change at once, and changes to `game`, `locales`, `prizes`, `startDate` or `endDate` go to `pending` for the team (sending the current values withdraws them) |
| `PUT /client/campaigns/:id/logo` | `{ dataUrl: "data:image/png;base64,..." }` (PNG, JPEG or WebP, up to 300 KB; the bytes are checked, SVG is refused), or `{ dataUrl: null }` to remove it. Same rules as saving. The campaign then has `logo: "/logo/:id?v=..."` |
| `GET /campaign/:id` | Public: what a live game loads (the embed link). Like the preview but prize names only, plus `termsVersion`, `startDate`, `endDate` and `state` (`upcoming`, `active` or `ended`, by Cairo days). 409 `not live` until the team puts it live |
| `GET /link/:clientId/:gameId` | Public: which campaign a client's game link opens, `{ campaignId, gameId }`. One link per client and game (`<play>/embed/?client=cl_…&game=scratch-card`), so another game id opens the client's other game. With several launched campaigns of that game: a live one running today first, then one starting later, then one that has ended, the most recently launched first. 409 `not live` when the only one is paused; 404 when the client has not launched that game. The client id is in `GET /me` as `client.publicId` |
| `GET /logo/:id` | Public: the logo image, with its real type, cached 5 minutes, never run as a page |
| `PUT /client/campaigns/:id/image/:kind` | `kind` is `background` (up to 600 KB), `cover` (the scratch card's cover, up to 300 KB), `gift` (the gift box picture, up to 300 KB), `back` (the card flip's card back, up to 300 KB), `card` (the scratch card's background under the cover, up to 300 KB) or `prize-<key>` (one prize's picture, up to 200 KB; 409 until a prize with that `key` is saved, and pictures of removed prizes are deleted at the next prize picture upload). Same body and checks as the logo; shows on a live game at once. The campaign then has `images: { background: "/image/:id/background?v=...", ... }` |
| `GET /image/:id/:kind` | Public: that image, like the logo, with CORS for the game pages so the scratch card can still measure what is scratched |
| `GET /client/campaigns/:id/leads.csv` | The client's own leads, any time and any status: the same columns as the admin CSV. Sign-in header; 404 for someone else's campaign |
| `GET`, `PUT /client/campaigns/:id/postback` | The postback address, secret and last 20 deliveries; or save `{ url: "https://..." }` (`""` turns it off). Any status, so it can be ready before launch |
| `POST /client/campaigns/:id/postback/secret` | A new signing secret; the old one stops working |
| `POST /client/campaigns/:id/postback/test` | Sends a signed test postback now: `{ test: { ok, code, error }, ... }`. At most 10 in 10 minutes |
| `POST /client/campaigns/:id/launch` | Puts it live at once, no review (status `live`); 400 with what is missing |
| `POST /client/campaigns/:id/pause`, `/resume` | The client stops and restarts their game. A game the team paused only the team can resume |
| `DELETE /client/campaigns/:id/pending` | Withdraws the changes waiting for the team |
| `GET /preview/:id` | Public, no sign-in: `{ id, gameId, locales, brand: { name, color, accent }, prizes: [{ id, name: { en, ar }, chance, dailyCap }], intro: { title: { en, ar }, text: { en, ar } }, logo }` for the preview link; 409 until the setup has a game and a prize with a name and a chance. Never the client's details or notes |
| `GET /admin/client-campaigns?pending=1` | Campaigns with changes waiting for the team (also `?status=live`, `paused`, `draft`), with the client's details. Admin header |
| `POST /admin/client-campaigns/:id/review` | `{ decision: "approve_changes" }`, `{ decision: "reject_changes", note }`, `{ decision: "pause", note? }` or `{ decision: "resume" }`; for older `submitted` campaigns also `live` (with an optional `link`) and `changes_requested`. Admin header |

Errors are `{ "error": "..." }` with 400 (bad request, the same messages as the mock), 401 (admin token or sign-in), 403 (`campaign not active`: outside `startDate`/`endDate`), 404 or 500.

Browsers may call the API only from the origins in `ALLOWED_ORIGINS`.

## Deploy on Render (first time)

1. Merge this into `develop`.
2. In Render: **New > Blueprint**, connect the GitHub repo `khaledElshimy/promoable`, branch `develop`. Render reads `render.yaml` and proposes:
   - `promoable-api-staging`: web service, Node, Frankfurt, plan Starter.
   - `promoable-db-staging`: Postgres 16, Frankfurt, plan Basic 256 MB, no outside access.
   Check the plans and their prices on the screen before you apply; they are billed to your Render account.
3. Apply. When the deploy is green, open `https://<service>.onrender.com/health`.
4. Copy `ADMIN_TOKEN` from the service's **Environment** tab. Keep it private.
5. Point the staging games at the API: in GitHub, **Settings > Secrets and variables > Actions > Variables**, add `STAGING_API_URL` with the service address, for example `https://promoable-api-staging.onrender.com` (no slash at the end). Then run the `staging-pages` workflow (Actions tab, Run workflow) or merge anything into `develop`. The deploy writes the address into the four config v1 games with `scripts/set-api-url.mjs`; without the variable they keep their mock.

Staging settings in `render.yaml`:
- `STAGING_IGNORE_DATES=1`: plays are allowed outside campaign dates, so staging can be tested before 20 Dec. **Never set it on production.**
- `SEED_DEMO_VOUCHERS=500`: at start, each empty voucher pool of a `demo-` campaign gets 500 made-up codes.

## Client accounts and campaign setup (the website's Get started)

`server/src/accounts.js`. A client creates an account on the website (`/start/`), sets up a campaign (brand, logo, game, languages, intro text, prizes with chance and prizes per day, dates, notes) and **launches it themselves** (since 20 Dec 2026, no review first):

`draft` → `live` ⇄ `paused`. After launch the client can still change it. Brand, logo, intro text and notes change on the live game at once. Changes to the game, languages, prizes, chances, prizes per day or dates are kept in `pending` until the team approves them; players keep the current ones meanwhile, and the preview link shows the pending ones. The team can also pause any campaign (`paused_by = 'team'`), which only the team can resume. Older rows may still be `submitted` or `changes_requested`; the client can launch those.

**Look.** Besides the brand name, two colours and the logo, a setup can carry (all optional, and all changed on a live game at once): `brand.background`, a light page colour (luminance at least 0.5, so dark text stays readable); `texts.en` / `texts.ar`, the client's own wording for the start button, form title and line, offers checkbox, form button, win and no-win titles and lines, and the thank-you title and lines (keys and limits in `TEXT_LIMITS`; the legal consent line cannot be changed); and `termsUrl.en` / `termsUrl.ar`, an https link to the client's own terms, shown under the lead form. The games build the rest from the two colours: button text turns dark or white to stay readable, text in the main colour is darkened when it is too light, and the wheel's slices, scratch cover and gift boxes use the brand colours. A campaign can also have images (stored in `campaign_images`, listed in `client_campaigns.images`): a background behind every game (the top bar then gets a white card), a scratch cover (drawn over the cover colour, so a see-through picture still hides the prize) and a gift box picture (in place of the drawn lid and ribbon). The preview and live links carry their paths in `images`.

**Prize pictures.** Each prize may have a `key` (6 lowercase letters and digits, unique in the setup; the website makes one for each prize). Its picture is the image `prize-<key>`, so it stays with its prize when others are removed. The preview and live links give each prize its `image` path (empty when none), shown next to the prize name in each game and on the winner's screen. A key alone is not a change for the team: adding keys to a live campaign's prizes changes them at once.

**Each game's own look.** `setup.gameSettings` holds settings per game id, all optional, kept for every game so switching back keeps them, and changed on a live game at once (`GAME_SETTINGS` in `accounts.js`; each game page has the same in `applySettings`). The preview and live links carry the chosen game's as `settings`, and `noPrize` (whether the chances add up to less than 100%):
- `spin-the-wheel`: `colors` (up to 8, one per prize slice), `noneColor` (the "try again" slice), `spin` (`short` 3 s, `normal` 4.5 s, `long` 7 s), `logoCenter` (true: the logo in the middle, standing still), `rim` (rim and pointer). The wheel has one slice per prize, 2 to 8 (checked at launch), plus a "try again" slice only when `noPrize`; a no-prize result without that slice (a daily limit reached) stops on the line between two slices.
- `scratch-card`: `cover` (colour), `coverText` (`en`/`ar`, up to 30 characters, written on the cover), `reveal` (30 to 80: % scratched before the prize shows by itself; default 60), `coin` (`small`, `medium`, `large`), `card` (the colour under the cover).
- `card-flip`: `cards` (3, 6 or 9; default 6), `back` and `front` (colours), `speed` (`quick`, `normal`, `slow`).
- `pick-a-gift-box`: `boxes` (2 to 6; default 3), `colors` (up to 6, one per box), `effect` (`lid`, `shake`, `pop`), `size` (`small`, `medium`, `large`).

**Preview link.** At any status the client can open their game with their brand, colours and prizes: `<play page>/<game>/?preview=<campaign id>` (add `&locale=ar` for Arabic). The game page reads `GET /preview/:id`, plays with its built-in mock and sends nothing else: no lead, no event, no real voucher. Anyone with the link can open it, so the client can share it with their team; campaign ids are random. Brand names, prize names and the intro text (`setup.intro`: a title of up to 40 characters and a line of up to 160, per language, both optional) cannot contain `<` or `>`. The preview shows the intro text instead of the game's own, and the logo in place of the brand name in the top bar (the name becomes its alt text, and comes back if the logo cannot load).

The team's side, with the admin token, until there is an admin screen:

```sh
# Changes waiting for a check (prizes, chances, limits, dates, game, languages of live games)
curl -H "Authorization: Bearer $ADMIN_TOKEN" "https://<service>.onrender.com/admin/client-campaigns?pending=1"
# Approve them: players get the new prizes and dates now
curl -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" -d '{"decision":"approve_changes"}' "https://<service>.onrender.com/admin/client-campaigns/<id>/review"
# Turn them down (the client sees the note; the game keeps its current prizes)
curl -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" -d '{"decision":"reject_changes","note":"Please keep the free drink under 40%."}' "https://<service>.onrender.com/admin/client-campaigns/<id>/review"
# Pause a game now (players see "not available"), and restart it
curl -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" -d '{"decision":"pause","note":"Checking your prize terms."}' "https://<service>.onrender.com/admin/client-campaigns/<id>/review"
curl -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" -d '{"decision":"resume"}' "https://<service>.onrender.com/admin/client-campaigns/<id>/review"
# Every live game
curl -H "Authorization: Bearer $ADMIN_TOKEN" "https://<service>.onrender.com/admin/client-campaigns?status=live"
```

A live campaign plays straight away, with nothing to copy by hand. The API builds its config v1 from the client's setup each time a player plays (`liveConfig` in `accounts.js`): each chance becomes a weight out of 10000, the rest is "no prize", daily caps as set, and dates are whole Cairo days. Each win gets a new unique code such as `CAFE-7KQ2M9XP` (up to 4 letters of the brand name, then 8 characters without look-alikes), kept in `vouchers` under pool `gen:<campaign id>`. The client's website account shows the embed link `<play page>/embed/?c=<campaign id>` and an iframe code. `GET /admin/leads.csv?campaignId=<campaign id>` works for live client campaigns.

## Client results: CSV and postback

A client downloads their players from their account (`Download players (CSV)`) whenever they like. They can also set an https address for a server-to-server postback (`postback.js`): as soon as a player's result is decided, one signed POST goes there.

```json
{ "id": "pb_…", "type": "play.completed", "campaignId": "cc_…", "gameId": "scratch-card", "sessionId": "…",
  "playedAt": "2026-12-30T10:15:00.000Z", "player": { "name": "هناء", "phone": "+201012345678" },
  "consent": { "terms": true, "termsVersion": "terms_2026_12", "marketing": true },
  "prize": { "won": true, "id": "p1", "name": { "en": "Free karak", "ar": "كرك مجاني" }, "dailyLimitReached": false },
  "voucherCode": "CAFE-7KQ2M9XP", "locale": "ar" }
```

- Headers: `Promoable-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>` and `Promoable-Delivery: pb_…` (the same on retries).
- One per play: a returning phone number gets its first result back and no second postback. The test button sends `"type": "test"`.
- Delivery: queued in the draw's transaction (table `postbacks`), sent straight after it and by a 30-second timer. A 2xx within 8 seconds counts; anything else is retried after 1, 5, 30 minutes, 2, 6 and 12 hours, then marked `failed`. The client's account lists the last 20 with what their server answered.
- Safety: https only, a domain name (no IP address), port 443 or 8443, no redirects followed, and the name must not point at a private, local or cloud-metadata address (checked at each connection).

Sign-in for the beta: passwords are stored as scrypt hashes; the website keeps a token (valid 30 days, only its SHA-256 is stored) and sends it as `Authorization: Bearer`. There is no password reset yet: the team sets a new password in the database. Keycloak is planned for January 2027 and would replace sign-up, sign-in and tokens; only `clientOf()` in `accounts.js` would change.

## Demo bookings (no longer on the website)

The calendar booking was taken off the website on 19 Dec 2026 (replaced by Get started). The routes below still work and keep the bookings made so far. The website used to show open times from `GET /demo/slots` and books with `POST /demo/bookings`. The rules live at the top of `server/src/demo.js` (`HOURS`); they are a first guess, so change them there:

- Sunday to Thursday, first meeting 11:00, last 16:30, Cairo time (Egypt's summer time is handled), every 30 minutes, 20-minute demos.
- Bookable from 12 hours ahead up to 14 days ahead. Public holidays are not blocked yet.
- One demo team: each time can be booked once. One upcoming demo per email address.

Every booking is saved in Postgres first. To see them:

```sh
curl -H "Authorization: Bearer $ADMIN_TOKEN" "https://<service>.onrender.com/admin/demo-bookings.csv" -o demo-bookings.csv
```

To also get an email for each booking, create a free [Resend](https://resend.com) account and set on the API service (Render, Environment): `RESEND_API_KEY` and `NOTIFY_EMAIL` (your address). Until you verify a domain in Resend, keep the default sender: Resend then only delivers to the email of the Resend account, so use that address as `NOTIFY_EMAIL`. A failed email never loses a booking. The client is not emailed by the system yet: you send them the video call link yourself.

## Real voucher codes (a brand's campaign)

Put the brand's codes in a text file, one per line, then:

```sh
API=https://<service>.onrender.com ADMIN_TOKEN=... node server/scripts/upload-vouchers.js --pool <voucherPool id from the config> --file codes.txt
```

It prints how many codes were added and how many are unused. Upload enough codes for the campaign: when a pool runs out, winners of that prize get "no prize".

## Export leads

```sh
curl -H "Authorization: Bearer $ADMIN_TOKEN" "https://<service>.onrender.com/admin/leads.csv?campaignId=demo-spin" -o leads.csv
```

Columns: `created_at_cairo, name, phone, terms_consent, terms_version, marketing_consent, prize_id, voucher_code`. Only send the brand leads whose `marketing_consent` is `true` for marketing use.

## Run locally

```sh
cd server && npm install
DATABASE_URL=postgres://localhost:5432/promoable STAGING_IGNORE_DATES=1 SEED_DEMO_VOUCHERS=100 ADMIN_TOKEN=dev node src/index.js
```

Tests need a Postgres database they can wipe:

```sh
TEST_DATABASE_URL=postgres://localhost:5432/promoable_test npm test
```

CI runs them on every pull request with a Postgres 16 container.

## Not done yet

- The page still decides "already played" per device first (its own check, before the API). A player on a second device plays through to the draw, and the API gives them their first result back.
- Each page still carries its mock and the mock's copy of the campaign in its source. Taking it out of production pages needs a build step.
- No rate limiting per IP for plays. One play per phone number is the main guard; a phone number is not verified (no SMS code). Demo bookings are limited to 5 tries an hour per address.
- Demo bookings cannot be cancelled or moved from the website yet; change `status` to `cancelled` in the database to free a time.
- No dashboard: leads come out as CSV (the team's, or the client's own download) and by postback; plays, prizes and events are in the database.
- Postbacks with `failed` status are not sent again by themselves; there is no "resend" button yet.
- No production service yet: when needed, a second service and database without the staging settings.
