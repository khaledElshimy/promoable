// Optional headless-browser check: serves out/ and opens every page at phone and desktop sizes.
// Needs Playwright with Chromium installed (not a project dependency). Usage: node tests/browser-check.mjs
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'out');
let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { console.log('SKIP: playwright not installed'); process.exit(0); }

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.txt': 'text/plain', '.json': 'application/json', '.ico': 'image/x-icon', '.svg': 'image/svg+xml' };
const server = http.createServer(async (req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  try { const b = await readFile(join(OUT, p)); res.writeHead(200, { 'content-type': MIME[extname(p)] || 'application/octet-stream' }); res.end(b); }
  catch { res.writeHead(404); res.end('not found'); }
}).listen(0);
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch();
let fail = 0;
for (const vp of [{ name: 'phone 390', width: 390, height: 844 }, { name: 'desktop 1280', width: 1280, height: 900 }]) {
  for (const path of ['/', '/how-it-works/', '/demo-games/']) {
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
    const pg = await ctx.newPage();
    const errors = [];
    pg.on('pageerror', (e) => errors.push(e.message));
    // Resource failures are checked by URL below, so the blocked font requests do not count.
    pg.on('console', (m) => { if (m.type() === 'error' && !/^Failed to load resource/.test(m.text())) errors.push(m.text()); });
    pg.on('requestfailed', (r) => { if (!/fonts\.(googleapis|gstatic)\.com/.test(r.url())) errors.push('request failed: ' + r.url()); });
    pg.on('response', (r) => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()); });
    await pg.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort()); // sandbox has no internet; fonts fall back
    const resp = await pg.goto(base + path, { waitUntil: 'load' });
    const info = await pg.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      h1: document.querySelector('h1')?.textContent,
      rtl: [...document.querySelectorAll('[dir=rtl]')].map((e) => getComputedStyle(e).direction),
    }));
    const ok = resp.status() === 200 && errors.length === 0 && info.overflow <= 0 && info.rtl.every((d) => d === 'rtl');
    if (!ok) fail++;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${vp.name} ${path} status=${resp.status()} h1="${info.h1}" overflowPx=${info.overflow} rtlBlocks=${info.rtl.length} errors=${JSON.stringify(errors)}`);
    await ctx.close();
  }
}
await browser.close();
server.close();
process.exit(fail ? 1 : 0);
