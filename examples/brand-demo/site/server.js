'use strict';
// Sabeel Cafe (a made-up test brand): the brand's own website with its Promoable game embedded, and the
// brand's server that receives Promoable's postbacks. No packages needed: node server.js
//
// Settings (environment):
//   GAME_LINK         optional: one game link from the Promoable account page, e.g. https://…/play/embed/?client=cl_…&game=scratch-card
//                     Used only when ../brand/games.json (written by run/add-games.js) has no links.
//   POSTBACK_SECRET   the signing secret from the same page; each campaign has its own, so with several
//                     games put all of them here, separated by commas
//   RESULTS_KEY       a password for /results, which lists players' names and phones
//   PORT              default 3000
//
// Pages: /  (English)  /ar  (Arabic)  /terms  /ar/terms  /results?key=…  /health
// Postback: POST /promoable/postback  (Promoable-Signature checked; each delivery kept once)
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const BRAND_DIR = path.join(__dirname, '..', 'brand');
const CAMPAIGN = JSON.parse(fs.readFileSync(path.join(BRAND_DIR, 'campaign.json'), 'utf8'));
const LINKS = (() => { try { return JSON.parse(fs.readFileSync(path.join(BRAND_DIR, 'games.json'), 'utf8')).links || {}; } catch { return {}; } })();
// The games behind the buttons: each with its own Promoable campaign and link (games.json). GAME_LINK is used
// only when that file has no links.
const FROM_FILE = Object.keys(CAMPAIGN.games || {}).filter((g) => LINKS[g]).map((g) => ({ id: g, link: LINKS[g] }));
const GAMES = FROM_FILE.length || !process.env.GAME_LINK ? FROM_FILE : [{ id: CAMPAIGN.game, link: process.env.GAME_LINK }];
const SECRETS = String(process.env.POSTBACK_SECRET || '').split(',').map((x) => x.trim()).filter(Boolean);
const SECRET = SECRETS.length > 0;
const RESULTS_KEY = process.env.RESULTS_KEY || '';
const BRAND = BRAND_DIR;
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
    title: 'Sabeel Cafe · Play and win', tag: 'Test brand: not a real cafe',
    h1: 'Play a game, win a treat', lead: 'Coffee, karak and fresh pastries, all day. This month, pick a game: you get one try at each.',
    noGame: 'No game links yet (brand/games.json or GAME_LINK).', close: 'Close', played: 'Played', pick: 'Pick a game', foot: 'Sabeel Cafe is a made-up brand for testing Promoable.',
    menu: [['Karak tea', 'Spiced, sweet, slow-brewed'], ['Flat white', 'Double shot, silky milk'], ['Zaatar croissant', 'Baked every morning']],
  },
  ar: {
    dir: 'rtl', other: ['/', 'English'], terms: '/ar/terms',
    title: 'مقهى سبيل · العب واكسب', tag: 'علامة تجريبية: ليس مقهى حقيقيًا',
    h1: 'العب واكسب مكافأة', lead: 'قهوة وكرك ومعجنات طازجة طوال اليوم. هذا الشهر اختر لعبة، ولك محاولة واحدة في كل لعبة.',
    noGame: 'لا توجد روابط ألعاب بعد (brand/games.json أو GAME_LINK).', close: 'إغلاق', played: 'لعبتها', pick: 'اختر لعبة', foot: 'مقهى سبيل علامة وهمية لتجربة Promoable.',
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
.games{display:grid;grid-template-columns:repeat(2,1fr);gap:12px;margin:18px 0}
.games button{font:700 17px/1.3 inherit;font-family:inherit;color:#fff;background:#8A4B2A;border:0;border-radius:16px;padding:18px 12px;cursor:pointer;box-shadow:0 6px 18px rgba(58,36,22,.18);display:flex;flex-direction:column;align-items:center;gap:6px}
.games button .e{font-size:34px;line-height:1}.games button .p{font:600 13px/1 system-ui,sans-serif;background:#E9B44C;color:#3a2416;border-radius:999px;padding:4px 10px}
.games button.done{background:#6f4a36}.games button:focus-visible{outline:3px solid #E9B44C;outline-offset:3px}
dialog.pop{border:0;padding:0;border-radius:18px;width:min(480px,calc(100vw - 20px));max-height:calc(100dvh - 20px);background:#fff;box-shadow:0 10px 40px rgba(0,0,0,.3);overflow:hidden}
dialog.pop::backdrop{background:rgba(30,18,10,.55)}dialog.pop .bar{display:flex;justify-content:space-between;align-items:center;padding:8px 10px 8px 16px;border-bottom:1px solid #f0e4d6;font-weight:700;color:#8A4B2A}
dialog.pop .x{font:600 15px/1 system-ui,sans-serif;background:#fff;border:1px solid #E9D8C4;color:#8A4B2A;border-radius:999px;padding:8px 14px;cursor:pointer}
dialog.pop .body{overflow:auto;max-height:calc(100dvh - 80px)}dialog.pop iframe{display:block;width:100%;height:640px;border:0}
.menu{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px}.menu div{background:#fff;border-radius:12px;padding:12px}.menu b{display:block;color:#8A4B2A}
footer{text-align:center;font-size:13px;color:#7a5a44;padding:20px}footer a{color:#8A4B2A}.note{background:#fff3cd;border-radius:10px;padding:12px}
table{border-collapse:collapse;width:100%;background:#fff;font:14px/1.4 system-ui,sans-serif}td,th{border-bottom:1px solid #eee;padding:8px;text-align:start;vertical-align:top}.ok{color:#2F7A68;font-weight:700}.bad{color:#b3261e;font-weight:700}
</style></head><body><header><a href="${l === 'ar' ? '/ar' : '/'}" style="border:0;padding:0"><img src="/brand/logo.png" alt="Sabeel Cafe"></a><a href="${t.other[0]}" lang="${l === 'ar' ? 'en' : 'ar'}">${t.other[1]}</a></header>
<main>${body}</main><footer>${esc(t.foot)} · <a href="${t.terms}">${l === 'ar' ? 'الشروط' : 'Terms'}</a></footer></body></html>`;
}

function home(l) {
  const t = T[l];
  const games = GAMES.map((g) => {
    const info = (CAMPAIGN.games || {})[g.id] || { button: { en: g.id, ar: g.id }, emoji: '🎮' };
    return { id: g.id, label: info.button[l], emoji: info.emoji, src: g.link + (l === 'ar' ? (g.link.includes('?') ? '&' : '?') + 'locale=ar' : '') };
  }).filter((g) => /^https:\/\/[^\s"<>]+$/.test(g.src));
  if (!games.length) return page(l, `<span class="tag">${esc(t.tag)}</span><h1>${esc(t.h1)}</h1><p class="note">${esc(t.noGame)}</p>`);
  const origins = [...new Set(games.map((g) => new URL(g.src).origin))];
  // One pop-up, one iframe: each button loads its game's link into it. The game says which step the
  // player is on (promoable:step); on the thank-you screen it is done and the pop-up closes by itself.
  // A returning player ("already played") is also done, but the pop-up stays so they can see their prize.
  const script = `(function(){
var O=${JSON.stringify(origins)},L=${JSON.stringify({ close: t.close, played: t.played })},d=document.getElementById("pop"),f=d.querySelector("iframe"),title=d.querySelector(".t"),timer=null,open=null;
var played=JSON.parse(localStorage.getItem("sabeel.played")||"{}");
function mark(){document.querySelectorAll(".games button").forEach(function(b){var p=played[b.dataset.game];b.classList.toggle("done",!!p);b.querySelector(".p").hidden=!p})}
function close(){clearTimeout(timer);if(d.open)d.close()}
d.addEventListener("close",function(){f.src="about:blank";f.style.height="640px";if(open)open.focus();open=null});
d.querySelector(".x").onclick=close;
d.addEventListener("click",function(e){if(e.target===d)close()});
document.querySelectorAll(".games button").forEach(function(b){b.onclick=function(){clearTimeout(timer);open=b;title.textContent=b.dataset.label;f.title=b.dataset.label;f.src=b.dataset.src;d.showModal()}});
addEventListener("message",function(e){
if(O.indexOf(e.origin)<0||!e.data||e.source!==f.contentWindow)return;
if(e.data.type==="promoable:height")f.style.height=e.data.height+"px";
if(e.data.type==="promoable:step"){
if(e.data.done&&open){played[open.dataset.game]=1;localStorage.setItem("sabeel.played",JSON.stringify(played));mark()}
clearTimeout(timer);if(e.data.step==="thanks")timer=setTimeout(close,3500)}});
mark()})();`;
  return page(l, `<span class="tag">${esc(t.tag)}</span><h1>${esc(t.h1)}</h1><p>${esc(t.lead)}</p>
<h2 style="font-size:18px;margin:18px 0 0">${esc(t.pick)}</h2>
<div class="games">${games.map((g) => `<button type="button" data-game="${esc(g.id)}" data-label="${esc(g.label)}" data-src="${esc(g.src)}"><span class="e" aria-hidden="true">${g.emoji}</span>${esc(g.label)}<span class="p" hidden>✓ ${esc(t.played)}</span></button>`).join('')}</div>
<div class="menu">${t.menu.map(([a, b]) => `<div><b>${esc(a)}</b>${esc(b)}</div>`).join('')}</div>
<dialog class="pop" id="pop" aria-labelledby="pop-t"><div class="bar"><span class="t" id="pop-t"></span><button type="button" class="x">✕ ${esc(t.close)}</button></div><div class="body"><iframe allow="clipboard-write"></iframe></div></dialog>
<script>${script}</script>`);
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
<td>${esc(b.gameId)}<br>${prize}</td><td><code>${esc(b.voucherCode || '')}</code></td><td>${esc(b.locale)}</td><td class="${p.signed ? 'ok' : 'bad'}">${p.signed ? 'Signed OK' : esc(p.why)}</td><td>${p.tries}</td><td><code>${esc(p.id)}</code></td></tr>`;
  }).join('');
  return page('en', `<h1>Postbacks received</h1><p>Each play Promoable sends to <code>/promoable/postback</code>, newest first. This page refreshes every 5 seconds.</p>
<table><thead><tr><th>Received (Cairo)</th><th>Type</th><th>Player</th><th>Game and prize</th><th>Code</th><th>Lang</th><th>Signature</th><th>Times sent</th><th>Delivery</th></tr></thead><tbody>${rows || '<tr><td colspan="9">Nothing yet.</td></tr>'}</tbody></table>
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
      const signed = SECRETS.some((k) => isFromPromoable(raw, req.headers['promoable-signature'], k));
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
  if (p === '/health') return send(res, 200, JSON.stringify({ ok: true, games: GAMES.length, secrets: SECRETS.length, secret: SECRET, plays: plays.length }), 'application/json');
  if (p === '/results') {
    if (!RESULTS_KEY || url.searchParams.get('key') !== RESULTS_KEY) return send(res, 401, 'add ?key=<RESULTS_KEY> to see the results', 'text/plain');
    return send(res, 200, results(), 'text/html; charset=utf-8', { 'Cache-Control': 'no-store' });
  }
  return send(res, 404, 'not found', 'text/plain');
});

if (require.main === module) server.listen(Number(process.env.PORT) || 3000, () => console.log('Sabeel Cafe test site on port ' + (Number(process.env.PORT) || 3000)));
module.exports = { server, isFromPromoable, plays };
