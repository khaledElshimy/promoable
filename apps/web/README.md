# Promoable marketing website (apps/web)

Next.js (App Router) marketing site, Soft Studio skin, from Laila's handover in
`design/soft-studio-website/index.html`. English only at launch; the Arabic right-to-left
player preview block is shown as a sample of what players see.

Pages (skeletons):

| Route | File |
| --- | --- |
| `/` home: hero, demo games, how it works, pricing (placeholder prices), Arabic preview, Get started | `app/page.jsx` |
| `/how-it-works/` | `app/how-it-works/page.jsx` |
| `/demo-games/` | `app/demo-games/page.jsx` |
| `/start/` create an account or sign in | `app/start/page.jsx`, `components/StartForm.jsx` |
| `/account/` the client's campaigns and the five-step setup | `app/account/page.jsx`, `components/Account.jsx` |

Copy lives in `lib/content.js`. Prices are placeholders and "Promoable" is the working name.

## Get started

Every call to action leads to `/start/`. A client creates an account (name, company, work email, optional phone,
password, terms consent, optional news consent) or signs in, then lands on `/account/`:

1. **Brand**: name, two colors, an optional light page background and an optional logo (PNG, JPEG or WebP, up to 300 KB, saved as soon as it is chosen).
2. **Game**: one of the four games, and English and/or Arabic.
3. **Texts** (all optional), one language at a time, grouped by screen (start, form, result, thank you): intro title and line, the game's buttons and messages (the game's own text is the hint), and a link to the client's own terms.

Beside the steps (below them on a phone), a **live preview** frames the game's preview link (`?preview=<id>`). When the game says it is ready (`promoable:preview-ready`), the editor sends it the setup being edited, saved or not (`promoable:preview`, same shape as `GET /preview/:id`), and again after each change; the game starts again at its first screen. Its language switch also picks the language of the Texts step.
4. **Prizes**: up to 8, each with its name per language, chance to win (%) and prizes per day.
5. **Dates**: start and end, and notes for the team.
6. **Review**: check and **Launch game**.

Each step saves a draft. **Preview in English / Preview in Arabic** (shown once there is a game and a prize with a
name and a chance) saves, then opens the game page with `?preview=<campaign id>`: the client's brand, colours and
prizes, intro text and logo, played with the page's mock, nothing saved. **Launch game** puts it live at once (no
review since 20 Dec 2026): the account then shows the game link, an Arabic link, and **Pause game** / **Restart
game**. There is no embed code: the client opens the link in their own iframe or app WebView. The link is one per
client and game, `<play>/embed/?client=<client id>&game=<game id>`, so the same link with another game id opens the
client's other game (`GET /link/:clientId/:gameId` picks the campaign). The older `<play>/embed/?c=<campaign id>` links
still work. The game sends its height (`promoable:height`) and each step (`promoable:step`) to the page around it.

A live campaign stays editable. Brand, logo and texts change on the live game at once. Changes to the game,
languages, prizes, chances, prizes per day or dates show as **Waiting for our team** (with **Withdraw these
changes**) until the team approves them; players keep the current ones meanwhile. If the team turns them down, or
pauses the game, the client sees the team's note. The API side is `server/src/accounts.js`. The sign-in token is kept
in the browser's localStorage. The calendar booking was removed on 19 Dec 2026.

Every campaign also has **Your players**: **Download players (CSV)** (any time, the same columns as the team's
export) and **Send each result to your server**: an https address for a signed postback per play, with its signing
secret, a **Send a test** button, the last 20 deliveries, and notes for the client's developer
(`server/src/postback.js`, described in `server/README.md`).

Build settings (set in `render.yaml` for staging):

- `NEXT_PUBLIC_API_URL`: the API address. Without it, sign-up says it is not connected.
- `NEXT_PUBLIC_PLAY_BASE`: where the demo games live (staging: GitHub Pages).
- `NEXT_PUBLIC_WHATSAPP`: not used since the booking section was removed.

## Run

```bash
cd apps/web
npm install
npm run dev        # http://localhost:3000
npm test           # next build (static export to out/) + page checks + the Get started journey in a browser
                   # (the journey test needs TEST_DATABASE_URL, Playwright and `cd ../../server && npm ci`; it skips otherwise)
node tests/browser-check.mjs   # optional: opens every page in headless Chromium (needs Playwright)
```

## Build for a static host

`next build` writes a static site to `out/` (`output: 'export'`).

- `NEXT_BASE_PATH` serves the site under a sub-path, for example `/promoable/site`.
- `NEXT_PUBLIC_PLAY_BASE` is where the demo games live (default `/play`).

## Staging

Render builds this app from `develop` as the static site `promoable-web-staging`
(https://promoable-web-staging.onrender.com), set up in `render.yaml`. The demo games stay on GitHub Pages.
`web/site/index.html` is an older standalone preview of the same pages, without sign-up; the real site is the Render one.

## Not done yet

- Password reset and an admin screen for the team's review.
- In the preview, the wheel's slice colours are still the demo's.
- A results dashboard for clients (charts of plays and prizes); today it is the CSV and the postback.
- English only; the Arabic version of the website is not built.
- Terms and Privacy pages are linked but not built.
- Colors are Laila's proposed values; check against `soft-studio.tokens.json` when found.
