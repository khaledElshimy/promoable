# Promoable marketing website (apps/web)

Next.js (App Router) marketing site, Soft Studio skin, from Laila's handover in
`design/soft-studio-website/index.html`. English only at launch; the Arabic right-to-left
player preview block is shown as a sample of what players see.

Pages (skeletons):

| Route | File |
| --- | --- |
| `/` home: hero, demo games, how it works, pricing (placeholder prices), Arabic preview, book a demo | `app/page.jsx` |
| `/how-it-works/` | `app/how-it-works/page.jsx` |
| `/demo-games/` | `app/demo-games/page.jsx` |

Copy lives in `lib/content.js`. Prices are placeholders and "Promoable" is the working name.

## Book a demo

The home page's Book a demo section (`components/BookDemo.jsx`) works end to end with the API (`server/src/demo.js`):
pick a day, pick a time (Cairo time, plus the client's own time when they are elsewhere), leave name, work email,
company, optional phone and campaign note, accept the terms, then see the confirmation with a booking reference and
"Add to Google Calendar" / "Add to Apple or Outlook". If someone takes the time first, the client is told and picks
another. If the API cannot be reached, the client sees a message and a Try again button.

Build settings (set in `render.yaml` for staging):

- `NEXT_PUBLIC_API_URL`: the API address. Without it the section says booking is not available.
- `NEXT_PUBLIC_PLAY_BASE`: where the demo games live (staging: GitHub Pages).
- `NEXT_PUBLIC_WHATSAPP`: optional business number (international digits); shows a WhatsApp button.

## Run

```bash
cd apps/web
npm install
npm run dev        # http://localhost:3000
npm test           # next build (static export to out/) + page checks + the Book a demo journey in a browser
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
`web/site/index.html` is an older standalone preview of the same pages, without booking; the real site is the Render one.

## Not done yet

- WhatsApp button: hidden until `NEXT_PUBLIC_WHATSAPP` is set.
- English only; the Arabic version of the website is not built.
- Terms and Privacy pages are linked but not built.
- Colors are Laila's proposed values; check against `soft-studio.tokens.json` when found.
