'use strict';
// Sabeel Cafe (a made-up test brand): the brand's own website with its Promoable game embedded, and the
// brand's server that receives Promoable's postbacks. No packages needed: node server.js
//
// Settings (environment):
//   GAME_LINK         the game link from the Promoable account page, e.g. https://…/play/embed/?c=cc_…
//   POSTBACK_SECRET   the signing secret from the same page (Your players → postback settings)
//   RESULTS_KEY       a password for /results, which lists players' names and phones
//   PORT              default 3000
//
// Pages: /  (English)  /ar  (Arabic)  /terms  /ar/terms  /results?key=…  /health
// Postback: POST /promoable/postback  (Promoable-Signature checked; each delivery kept once)
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const GAME_LINK = process.env.GAME_LINK || '';
const SECRET = process.env.POSTBACK_SECRET || '';
const RESULTS_KEY = process.env.RESULTS_KEY || '';
const BRAND = path.join(__dirname, '..', 'brand');
const plays = []; // newest first, at most 500; kept in memory (the free host has no lasting disk)

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// The check from Promoable's account page: HMAC-SHA256(secret, "<t>.<raw body>"), at most 5 minutes old.
function isFromPromoable(rawBody, signatureHeader, secret) {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(signatureHeader || '');
  if (!m || Math.abs(Date.now() / 1000 - Number(m[1])) > 300) return false;
  const want = crypto.createHmac('sha256', secret).update(m[1] + '.' + rawBody).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(want), Buffer.from(m[2]));
}

const T = {
  en: {
    dir: 'ltr', other: ['/ar', 'العربية'], terms: '/terms',
    title: 'Sabeel Cafe · Scratch and win', tag: 'Test brand: not a real cafe',
    h1: 'Scratch a card, win a treat', lead: 'Coffee, karak and fresh pastries, all day. This month, every guest gets one scratch card.',
    noGame: 'The game link is not set yet (GAME_LINK).', foot: 'Sabeel Cafe is a made-up brand for testing Promoable.',
    menu: [['Karak tea', 'Spiced, sweet, slow-brewed'], ['Flat white', 'Double shot, silky milk'], ['Zaatar croissant', 'Baked every morning']],
  },
  ar: {
    dir: 'rtl', other: ['/', 'English'], terms: '/ar/terms',
    title: 'مقهى سبيل · خربش واكسب', tag: 'علامة تجريبية: ليس مقهى حقيقيًا',
    h1: 'خربش البطاقة واكسب', lead: 'قهوة وكرك ومعجنات طازجة طوال اليوم. هذا الشهر، لكل ضيف بطاقة خربشة واحدة.',
    noGame: 'لم يُضبط رابط اللعبة بعد (GAME_LINK).', foot: 'مقهى سبيل علامة وهمية لتجربة Promoable.',
    menu: [['شاي كرك', 'بالبهارات، يُحضّر على مهل'], ['فلات وايت', 'شوت مزدوج وحليب ناعم'], ['كرواسون زعتر', 'يُخبز كل صباح']],
  },
};

function page(l, body, title) {
  const t = T[l];
  return `<!DOCTYPE html><html lang="${l}" dir="${t.dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title || t.title)}</title><style>
body{margin:0;font:16px/1.55 ${l === 'ar' ? "'Geeza Pro','Noto Naskh Arabic',Tahoma" : 'Georgia,serif'};color:#3a2416;background:#FFF6EA url(/brand/background.jpg) center/600px repeat}
header{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 18px;background:#fff;box-shadow:0 2px 12px rgba(58,36,22,.08)}
header img{height:44px;display:block}header a{color:#8A4B2A;font-weight:700;text-decoration:none;border:1px solid #E9D8C4;border-radius:999px;padding:6px 14px}
main{max-width:760px;margin:0 auto;padding:22px 16px 40px}h1{font-size:30px;margin:6px 0 8px;color:#8A4B2A}.tag{display:inline-block;background:#2F7A68;color:#fff;border-radius:999px;padding:2px 12px;font-size:13px}
.game{background:#fff;border-radius:18px;padding:8px;box-shadow:0 6px 24px rgba(58,36,22,.12);margin:18px 0}.game iframe{display:block;width:100%;border:0;border-radius:12px}
.menu{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px}.menu div{background:#fff;border-radius:12px;padding:12px}.menu b{display:block;color:#8A4B2A}
footer{text-align:center;font-size:13px;color:#7a5a44;padding:20px}footer a{color:#8A4B2A}.note{background:#fff3cd;border-radius:10px;padding:12px}
table{border-collapse:collapse;width:100%;background:#fff;font:14px/1.4 system-ui,sans-serif}td,th{border-bottom:1px solid #eee;padding:8px;text-align:start;vertical-align:top}.ok{color:#2F7A68;font-weight:700}.bad{color:#b3261e;font-weight:700}
</style></head><body><header><a href="${l === 'ar' ? '/ar' : '/'}" style="border:0;padding:0"><img src="/brand/logo.png" alt="Sabeel Cafe"></a><a href="${t.other[0]}" lang="${l === 'ar' ? 'en' : 'ar'}">${t.other[1]}</a></header>
<main>${body}</main><footer>${esc(t.foot)} · <a href="${t.terms}">${l === 'ar' ? 'الشروط' : 'Terms'}</a></footer></body></html>`;
}

function home(l) {
  const t = T[l];
  let game = `<p class="note">${esc(t.noGame)}</p>`;
  if (/^https:\/\/[^\s"<>]+$/.test(GAME_LINK)) {
    const src = GAME_LINK + (l === 'ar' ? (GAME_LINK.includes('?') ? '&' : '?') + 'locale=ar' : '');
    const origin = new URL(GAME_LINK).origin;
    // The embed code from the Promoable account page: the iframe, and a small script that lets the game set its height.
    game = `<iframe src="${esc(src)}" title="Sabeel Cafe game" style="width:100%;max-width:480px;height:640px;border:0;margin:0 auto" allow="clipboard-write"></iframe>
<script>addEventListener("message",function(e){if(e.origin!==${JSON.stringify(origin)}||!e.data||e.data.type!=="promoable:height")return;document.querySelectorAll("iframe").forEach(function(f){if(f.contentWindow===e.source)f.style.height=e.data.height+"px"})});</script>`;
  }
  return page(l, `<span class="tag">${esc(t.tag)}</span><h1>${esc(t.h1)}</h1><p>${esc(t.lead)}</p><div class="game">${game}</div>
<div class="menu">${t.menu.map(([a, b]) => `<div><b>${esc(a)}</b>${esc(b)}</div>`).join('')}</div>`);
}

function terms(l) {
  const en = ['These are test terms for Sabeel Cafe, a made-up brand used to try Promoable.', 'One scratch card per phone number. Prizes are vouchers for Sabeel Cafe and have no cash value.', 'Show your code at the counter before 15 January 2027.'];
  const ar = ['هذه شروط تجريبية لمقهى سبيل، وهو علامة وهمية لتجربة Promoable.', 'بطاقة خربشة واحدة لكل رقم هاتف. الجوائز قسائم لمقهى سبيل وليس لها قيمة نقدية.', 'اعرض الرمز عند الكاشير قبل ١٥ يناير ٢٠٢٧.'];
  return page(l, `<h1>${l === 'ar' ? 'الشروط والأحكام' : 'Terms and conditions'}</h1>${(l === 'ar' ? ar : en).map((p) => `<p>${esc(p)}</p>`).join('')}`, l === 'ar' ? 'الشروط · مقهى سبيل' : 'Terms · Sabeel Cafe');
}

function results() {
  const maskPhone = (p) => String(p || '').replace(/^(\+?\d{5})\d+(\d{3})$/, '$1•••$2');
  const rows = plays.map((p) => {
    const b = p.body || {};
    const prize = b.prize && b.prize.won ? `${esc(b.prize.name && b.prize.name.en)} <span lang="ar" dir="rtl">${esc(b.prize.name && b.prize.name.ar)}</span>` : 'No prize';
    return `<tr><td>${esc(new Date(p.at).toLocaleString('en-GB', { timeZone: 'Africa/Cairo' }))}</td><td>${esc(b.type)}</td><td><bdi>${esc(b.player && b.player.name)}</bdi><br>${esc(maskPhone(b.player && b.player.phone))}</td>
<td>${prize}</td><td><code>${esc(b.voucherCode || '')}</code></td><td>${esc(b.locale)}</td><td class="${p.signed ? 'ok' : 'bad'}">${p.signed ? 'Signed OK' : esc(p.why)}</td><td>${p.tries}</td><td><code>${esc(p.id)}</code></td></tr>`;
  }).join('');
  return page('en', `<h1>Postbacks received</h1><p>Each play Promoable sends to <code>/promoable/postback</code>, newest first. This page refreshes every 5 seconds.</p>
<table><thead><tr><th>Received (Cairo)</th><th>Type</th><th>Player</th><th>Prize</th><th>Code</th><th>Lang</th><th>Signature</th><th>Times sent</th><th>Delivery</th></tr></thead><tbody>${rows || '<tr><td colspan="9">Nothing yet.</td></tr>'}</tbody></table>
<script>setTimeout(function(){location.reload()},5000)</script>`, 'Postbacks · Sabeel Cafe');
}

function send(res, code, body, type = 'text/html; charset=utf-8', extra = {}) {
  res.writeHead(code, Object.assign({ 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }, extra));
  res.end(body);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname.replace(/\/+$/, '') || '/';
  if (req.method === 'POST' && p === '/promoable/postback') {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (c) => { raw += c; if (raw.length > 64 * 1024) req.destroy(); });
    req.on('end', () => {
      const signed = !!SECRET && isFromPromoable(raw, req.headers['promoable-signature'], SECRET);
      let body = null; try { body = JSON.parse(raw); } catch { /* kept as null */ }
      const id = String(req.headers['promoable-delivery'] || (body && body.id) || '');
      const seen = plays.find((x) => x.id === id);
      if (seen) { seen.tries += 1; return send(res, 200, '{"ok":true,"duplicate":true}', 'application/json'); } // a retry: keep it once
      const why = !SECRET ? 'not checked: POSTBACK_SECRET not set' : 'bad signature';
      plays.unshift({ id, at: Date.now(), body, signed, why, tries: 1 });
      plays.length = Math.min(plays.length, 500);
      console.log(`postback ${id} ${signed ? 'signed OK' : why} ${body && body.type}`);
      // A real brand would refuse unsigned posts (401). Here they are shown, marked, so the test can see them.
      return send(res, signed || !SECRET ? 200 : 401, JSON.stringify({ ok: signed }), 'application/json');
    });
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed', 'text/plain');
  const asset = p.match(/^\/brand\/(logo\.png|background\.jpg|cover\.png|gift\.png)$/);
  if (asset) return send(res, 200, fs.readFileSync(path.join(BRAND, asset[1])), asset[1].endsWith('.jpg') ? 'image/jpeg' : 'image/png', { 'Cache-Control': 'public, max-age=3600' });
  if (p === '/') return send(res, 200, home('en'));
  if (p === '/ar') return send(res, 200, home('ar'));
  if (p === '/terms') return send(res, 200, terms('en'));
  if (p === '/ar/terms') return send(res, 200, terms('ar'));
  if (p === '/health') return send(res, 200, JSON.stringify({ ok: true, gameLink: !!GAME_LINK, secret: !!SECRET, plays: plays.length }), 'application/json');
  if (p === '/results') {
    if (!RESULTS_KEY || url.searchParams.get('key') !== RESULTS_KEY) return send(res, 401, 'add ?key=<RESULTS_KEY> to see the results', 'text/plain');
    return send(res, 200, results(), 'text/html; charset=utf-8', { 'Cache-Control': 'no-store' });
  }
  return send(res, 404, 'not found', 'text/plain');
});

if (require.main === module) server.listen(Number(process.env.PORT) || 3000, () => console.log('Sabeel Cafe test site on port ' + (Number(process.env.PORT) || 3000)));
module.exports = { server, isFromPromoable, plays };
