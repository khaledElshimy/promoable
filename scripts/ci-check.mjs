// CI checks for Promoable. Usage: node ci-check.mjs <repo root>
// Static: no conflict markers, HTML closes, JSON parses, no file over 2 MB.
// Browser: every HTML page under web/ opens on a phone-size screen with no script errors.
// A green run is NOT a QA pass: nothing is clicked and no game is played.
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, extname, resolve, sep } from 'node:path';
import http from 'node:http';

const ROOT = resolve(process.argv[2] || process.cwd());
const SKIP = new Set(['.git', 'node_modules', '.next', 'dist', '.turbo']);
const TEXT = new Set(['.html', '.htm', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.css', '.md', '.yml', '.yaml', '.txt', '.svg']);
const MAX_BYTES = 2 * 1024 * 1024;
const MIME = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg' };

const problems = [];
const rel = (p) => relative(ROOT, p).split(sep).join('/');

async function walk(dir, out = []) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) await walk(p, out);
    else if (e.isFile()) out.push(p);
  }
  return out;
}

const files = await walk(ROOT);
const pages = [];

for (const f of files) {
  const name = rel(f);
  const ext = extname(f).toLowerCase();
  const size = (await stat(f)).size;
  if (size > MAX_BYTES) problems.push(name + ': ' + size + ' bytes, over the 2 MB limit');
  if (!TEXT.has(ext)) continue;
  const text = await readFile(f, 'utf8');
  if (/^(<{7}|>{7}) /m.test(text)) problems.push(name + ': contains merge conflict markers');
  if (ext === '.html' || ext === '.htm') {
    if (!/<\/html>\s*$/i.test(text)) problems.push(name + ': does not end with </html> (file may be cut off)');
    if (name.startsWith('web/')) pages.push(name);
  }
  if (ext === '.json') {
    try { JSON.parse(text); } catch (e) { problems.push(name + ': invalid JSON (' + e.message + ')'); }
  }
}

console.log('Static checks: ' + files.length + ' files scanned, ' + pages.length + ' pages under web/.');

if (pages.length) {
  const server = http.createServer(async (req, res) => {
    try {
      const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      let target = resolve(join(ROOT, path));
      if (target !== ROOT && !target.startsWith(ROOT + sep)) { res.writeHead(403); res.end(); return; }
      if ((await stat(target)).isDirectory()) target = join(target, 'index.html');
      const body = await readFile(target);
      res.writeHead(200, { 'content-type': MIME[extname(target).toLowerCase()] || 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404); res.end();
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port + '/';

  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });

  for (const name of pages) {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    try {
      await page.goto(base + encodeURI(name), { waitUntil: 'domcontentloaded', timeout: 20000 });
      await page.waitForTimeout(1000);
    } catch (e) {
      errs.push('did not load: ' + e.message);
    }
    await page.close();
    if (errs.length) problems.push(name + ': ' + errs.length + ' script error(s), first: ' + errs[0]);
    else console.log('opened ok: ' + name);
  }

  await browser.close();
  server.close();
}

if (problems.length) {
  console.error('\nCI FAILED: ' + problems.length + ' problem(s)');
  for (const p of problems) console.error(' - ' + p);
  process.exit(1);
}
console.log('\nCI passed. This is a load check only, not a QA pass.');
