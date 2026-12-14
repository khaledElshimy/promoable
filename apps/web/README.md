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

## Run

```bash
cd apps/web
npm install
npm run dev        # http://localhost:3000
npm test           # next build (static export to out/) + node tests on the exported pages
node tests/browser-check.mjs   # optional: opens every page in headless Chromium (needs Playwright)
```

## Build for a static host

`next build` writes a static site to `out/` (`output: 'export'`).

- `NEXT_BASE_PATH` serves the site under a sub-path, for example `/promoable/site`.
- `NEXT_PUBLIC_PLAY_BASE` is where the demo games live (default `/play`).

## Staging

The staging Pages workflow (`.github/workflows/pages.yml`) publishes `web/` only. Until it also
builds this app, `web/site/index.html` is a standalone preview of the same three pages
(hash routes `#/`, `#/how-it-works`, `#/demo-games`), published at `<staging>/site/` once merged into develop.

## Not done yet

- Book-a-demo form and WhatsApp button are not connected (no endpoint or business number yet).
- Terms and Privacy pages are linked but not built.
- Colors are Laila's proposed values; check against `soft-studio.tokens.json` when found.
