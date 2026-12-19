// Static checks on the exported site (run after `next build`, which writes out/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'out');
const page = (p) => readFile(join(OUT, p, 'index.html'), 'utf8');

const PAGES = [
  { path: '', title: 'Promoable | Branded mini-games for Egyptian brands', must: ['branded mini-game', 'Demo games', 'How it works', 'Clear pricing in EGP', 'Get started', 'Start your first campaign', 'PLACEHOLDER PRICES'] },
  { path: 'how-it-works', title: 'How it works | Promoable', must: ['How it works', 'Get started', 'We check and launch', 'Track results', 'Leads with consent'] },
  { path: 'demo-games', title: 'Demo games | Promoable', must: ['Spin the Wheel', 'Scratch Card', 'Pick a Gift Box', 'Card Flip', 'Play the demo'] },
  { path: 'start', title: 'Get started | Promoable', must: ['Get started', 'Create account', 'Sign in', 'Our team checks every campaign before it goes live'] },
  { path: 'account', title: 'Your campaigns | Promoable', must: ['Loading your account'] },
];

for (const p of PAGES) {
  test(`/${p.path} is exported with its title and content`, async () => {
    const html = await page(p.path);
    assert.match(html, /<html lang="en" dir="ltr"/);
    assert.ok(html.includes(`<title>${p.title}</title>`), `title should be "${p.title}"`);
    for (const s of p.must) assert.ok(html.includes(s), `missing text: ${s}`);
    assert.ok(html.trimEnd().endsWith('</html>'));
  });

  test(`/${p.path} loads no external images or scripts`, async () => {
    const html = await page(p.path);
    const srcs = [...html.matchAll(/\b(?:src|href)="(https?:[^"]+)"/g)].map((m) => m[1]);
    for (const u of srcs) assert.ok(/^https:\/\/fonts\.(googleapis|gstatic)\.com/.test(u), `unexpected external URL: ${u}`);
  });
}

test('every page links to the three skeleton pages', async () => {
  for (const p of PAGES) {
    const html = await page(p.path);
    for (const href of ['href="/"', 'href="/how-it-works/"', 'href="/demo-games/"']) assert.ok(html.includes(href), `/${p.path} missing ${href}`);
  }
});

test('Arabic player preview is right-to-left', async () => {
  for (const p of ['', 'how-it-works']) {
    const html = await page(p);
    assert.match(html, /<div class="rtl" dir="rtl" lang="ar">/);
    assert.ok(html.includes('اكشف جائزتي'));
  }
});

test('demo game links point at the staging play pages', async () => {
  const html = await page('demo-games');
  for (const g of ['/play/spin-the-wheel/', '/play/scratch-card/', '/play/pick-a-gift-box/', '/play/card-flip/']) assert.ok(html.includes(`href="${g}"`), `missing link ${g}`);
  for (const g of ['spin-the-wheel', 'scratch-card', 'pick-a-gift-box', 'card-flip']) {
    assert.ok(html.includes(`href="/play/${g}/?locale=ar"`), `missing Arabic link for ${g}`);
  }
});

test('404 page is exported', async () => {
  await access(join(OUT, '404.html'));
});

test('no calendar booking is left on the site; every call to action leads to Get started', async () => {
  for (const p of PAGES) {
    const html = await page(p.path);
    assert.ok(!/Book a demo|Book my demo|href="\/#book"/.test(html), `/${p.path} still offers a demo booking`);
    assert.ok(html.includes('href="/start/"'), `/${p.path} links to /start/`);
  }
});

test('the account page is not indexed by search engines', async () => {
  assert.match(await page('account'), /<meta name="robots" content="noindex"/);
});
