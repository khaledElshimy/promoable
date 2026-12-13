// CI checks for Promoable. Run with: node scripts/ci-check.mjs
// 1. Static: no merge conflict markers, HTML ends with </html>, JSON parses, no file over 2 MB.
// 2. Browser: every HTML page under web/ is opened in headless Chromium at phone size.
//    Any uncaught script error fails the run.
// This does NOT press buttons. A green run means the page is whole and loads without
// script errors. It does not prove a game flow (for example Continue) works.
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, extname, resolve, sep } from 'node:path';
import { chromium } from 'playwright';

const WEB = resolve('web');
const ROOTS = ['web', 'mock-api'].map((d) => resolve(d)).filter((d) => existsSync(d));
const MAX_BYTES = 2 * 1024 * 1024;
const TEXT = ['.html', '.js', '.mjs', '.css', '.json'];
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2',
};

const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.name === 'node_modules' ? [] : e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]);

const fails = [];
const rel = (f) => f.slice(process.cwd().length + 1);
const fail = (f, msg) => { fails.push(rel(f) + ': ' + msg); console.log('FAIL ' + rel(f) + ': ' + msg); };

// ---- 1. Static checks ----
const files = ROOTS.flatMap(walk);
for (const f of files) {
  const ext = extname(f).toLowerCase();
  if (statSync(f).size > MAX_BYTES) fail(f, 'file is over 2 MB');
  if (!TEXT.includes(ext)) continue;
  const text = readFileSync(f, 'utf8');
  if (/^(<{7}|={7}|>{7})( |\r?$)/m.test(text)) fail(f, 'merge conflict markers found');
  if (ext === '.html' && !/<\/html>\s*$/i.test(text)) fail(f, 'does not end with </html> (cut off?)');
  if (ext === '.json') { try { JSON.parse(text); } catch { fail(f, 'invalid JSON'); } }
}
console.log('Static checks done: ' + files.length + ' files.');

// ---- 2. Browser load checks ----
const pages = existsSync(WEB) ? walk(WEB).filter((f) => extname(f).toLowerCase() === '.html') : [];
if (pages.length) {
  const server = createServer((req, res) => {
    let file = resolve(join(WEB, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
    if (file !== WEB && !file.startsWith(WEB + sep)) { res.writeHead(403); return res.end(); }
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[extname(file).toLowerCase()] || 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port + '/';
  const browser = await chromium.launch();
  for (const f of pages) {
    const page = await browser.newPage({ viewport: { width: 360, height: 740 } });
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    const url = base + f.slice(WEB.length + 1).split(sep).map(encodeURIComponent).join('/');
    try {
      await page.goto(url, { waitUntil: 'load', timeout: 30000 });
      await page.waitForTimeout(1000);
    } catch (e) {
      errs.push('did not load: ' + e.message);
    }
    if (errs.length) fail(f, 'script error in browser: ' + errs.join(' | '));
    else console.log('ok   ' + rel(f));
    await page.close();
  }
  await browser.close();
  server.close();
}
console.log('Browser checks done: ' + pages.length + ' pages.');

if (fails.length) {
  console.log('\n' + fails.length + ' check(s) failed.');
  process.exit(1);
}
console.log('\nAll checks passed.');
