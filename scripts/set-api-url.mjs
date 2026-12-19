#!/usr/bin/env node
// Points the config v1 game pages at a real Promoable API (server/), instead of the in-page mock.
//
//   node scripts/set-api-url.mjs <api-url> [site-dir]
//
// Writes <api-url> into CONFIG.api of each page under <site-dir>/play/<page>/index.html
// (the four games and embed/)
// (default site-dir: web). A page whose CONFIG.api is set does not install its mock API.
// The staging deploy (.github/workflows/pages.yml) runs this on its copy of web/ when the
// repository variable STAGING_API_URL is set. The files in git keep api "" (mock), which the
// game tests rely on.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const GAMES = ['spin-the-wheel', 'scratch-card', 'card-flip', 'pick-a-gift-box'];
// Every page that talks to the API: the four games and the embed link (play/embed/).
export const PAGES = GAMES.concat('embed');

// https only, except http on this machine for tests. No path, query or trailing slash:
// the pages add "/leads" and "/events" themselves.
export function checkApiUrl(url) {
  let u;
  try { u = new URL(url); } catch { throw new Error(`not a URL: ${url}`); }
  const local = u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname);
  if (u.protocol !== 'https:' && !local) throw new Error(`the API URL must start with https:// (got ${url})`);
  if (u.username || u.password || u.search || u.hash || u.pathname !== '/' || url.endsWith('/')) {
    throw new Error(`the API URL must be the bare address, like https://promoable-api-staging.onrender.com (got ${url})`);
  }
  return u.origin;
}

// Sets CONFIG.api in one page's HTML. The page must have exactly one empty api setting in its
// CONFIG line, written either api:"" or "api":"".
export function setApi(html, url) {
  const origin = checkApiUrl(url);
  const lines = html.split('\n');
  const i = lines.findIndex((l) => l.startsWith('const CONFIG='));
  if (i < 0) throw new Error('no "const CONFIG=" line');
  const found = lines[i].match(/(^|[{,])("api"|api):""/g) || [];
  if (found.length !== 1) throw new Error(`expected one empty api setting in CONFIG, found ${found.length}`);
  lines[i] = lines[i].replace(/([{,])("api"|api):""/, (_, sep, key) => `${sep}${key}:${JSON.stringify(origin)}`);
  return lines.join('\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [url, dir = 'web'] = process.argv.slice(2);
  if (!url) {
    console.error('usage: node scripts/set-api-url.mjs <api-url> [site-dir]');
    process.exit(2);
  }
  try {
    for (const game of PAGES) {
      const file = join(dir, 'play', game, 'index.html');
      writeFileSync(file, setApi(readFileSync(file, 'utf8'), url));
      console.log(`${file}: api = ${checkApiUrl(url)}`);
    }
  } catch (e) {
    console.error(`set-api-url: ${e.message}`);
    process.exit(1);
  }
}
