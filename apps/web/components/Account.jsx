'use client';
// The client's account: their campaigns, and the campaign setup in five steps
// (brand and logo, game and intro text, prizes, dates, review). Every step saves a draft; "Launch game" puts it live
// at once. After launch the client can still edit it: brand, logo and texts change at once, while changes to the
// game, languages, prizes, chances, limits or dates wait for the team (server/src/accounts.js).
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api, setToken, getToken, API, download } from '../lib/api';
import { GAMES, PLAY_BASE } from '../lib/content';

const BASE = process.env.NEXT_PUBLIC_BASE_PATH || '';
const STEPS = ['Brand', 'Game', 'Texts', 'Prizes', 'Dates', 'Review'];
const REVIEW = STEPS.length - 1;
// Game texts a client may replace (server/src/accounts.js TEXT_LIMITS), with the games' own text as the hint.
const TEXT_FIELDS = [
  ['start', 'Start button', 24, 'Start', 'ابدأ'],
  ['formTitle', 'Form title', 40, 'Your details', 'بياناتك'],
  ['formSub', 'Line under the form title', 120, 'We need these to send you your prize.', 'نحتاجها لنرسل لك جائزتك.'],
  ['marketing', 'Offers checkbox (optional consent)', 120, 'Send me offers and news (optional).', 'أرسلوا لي العروض والأخبار (اختياري).'],
  ['next', 'Form button', 24, 'Continue', 'متابعة'],
  ['won', 'Title when they win', 40, 'You won!', 'مبروك! لقد ربحت'],
  ['lost', 'Title when they do not win', 40, 'Not this time', 'ليس هذه المرة'],
  ['lostSub', 'Line when they do not win', 120, 'Thanks for playing. Better luck next time.', 'شكرًا للعب. حظًا أوفر المرة القادمة.'],
  ['thanks', 'Thank-you title', 40, 'Thank you!', 'شكرًا لك!'],
  ['thanksWon', 'Thank-you line for winners', 160, 'Your prize is saved. Show your voucher code at checkout.', 'تم حفظ جائزتك. اعرض رمز القسيمة عند الدفع.'],
  ['thanksLost', 'Thank-you line for everyone else', 160, 'Thanks for taking part.', 'شكرًا لمشاركتك.'],
];
const HEX = /^#[0-9A-Fa-f]{6}$/;
const STATUS = {
  draft: { label: 'Draft', text: 'Finish the setup and launch your game. It plays for real as soon as you launch it.' },
  submitted: { label: 'Ready to launch', text: 'Check your campaign and launch it when you are ready.' },
  changes_requested: { label: 'Draft', text: 'Edit your campaign and launch it when you are ready.' },
  live: { label: 'Live', text: 'Your game is live. Open its link in your website or app, or share it.' },
  paused: { label: 'Paused', text: 'Your game is paused. Players see a "not available yet" message.' },
};
// What changes at once on a live game, and what waits for the team (server/src/accounts.js, PLAY_KEYS).
const CHANGE_RULE = 'Brand, logo, texts, pictures and each game\'s look change on your live game at once. Changes to the game, languages, prizes, chances, prizes per day or dates go to our team first; players keep the current ones until we approve them, usually within one working day.';
const EMPTY = { brand: { name: '', color: '#FF7A6B', accent: '#2B2340', background: '' }, game: '', locales: ['en', 'ar'], prizes: [], startDate: '', endDate: '', notes: '', intro: { title: { en: '', ar: '' }, text: { en: '', ar: '' } }, texts: { en: {}, ar: {} }, termsUrl: { en: '', ar: '' } };
const LOGO_MAX = 300 * 1024; // the API's limit (server/src/accounts.js)
// Campaign images (server/src/accounts.js IMAGE_MAX): what each is called, its limit and a hint.
const IMAGES = {
  background: { name: 'background image', max: 600 * 1024, note: 'Shown behind the game on every screen, cropped to fit. A calm, light photo or pattern works best, at least 1200 pixels wide.' },
  cover: { name: 'scratch cover', max: 300 * 1024, note: 'What players scratch off to see their prize, cropped to a wide card (about 3 by 2). Use a picture without see-through parts.' },
  gift: { name: 'gift box picture', max: 300 * 1024, note: 'Shown on each box, cropped to a square. Your product, packaging or a pattern in your colors.' },
  back: { name: 'card back picture', max: 300 * 1024, note: 'Shown on the back of every card, cropped to a tall card (about 5 by 7). Your logo or a pattern works best.' },
  card: { name: 'scratch card background', max: 300 * 1024, note: 'Under the cover, behind the prize, cropped to a wide card (about 3 by 2). The prize name shows on a white label over it.' },
};
const PRIZE_PIC_MAX = 200 * 1024; // a prize's picture (server/src/accounts.js IMAGE_MAX.prize)
// A prize's key names its picture (server/src/accounts.js PRIZE_KEY), so it stays with the prize when others are removed.
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
// Each game's own look (server/src/accounts.js GAME_SETTINGS): the choices and what they are called.
const SPIN = [['short', 'Short (3 seconds)'], ['', 'Normal (4.5 seconds)'], ['long', 'Long (7 seconds)']];
const SIZE = [['small', 'Small'], ['', 'Medium'], ['large', 'Large']];
const SPEED = [['quick', 'Quick'], ['', 'Normal'], ['slow', 'Slow']];
const EFFECT = [['', 'The lid lifts'], ['shake', 'Shakes, then opens'], ['pop', 'Pops open']];
// A short description of the look a client chose, for the Review step.
function lookSummary(game, st) {
  st = st || {};
  const named = (list, v) => (list.find((x) => x[0] === v) || [])[1];
  const out = [];
  if (game === 'spin-the-wheel') {
    if (st.spin) out.push('spin ' + named(SPIN, st.spin).toLowerCase());
    if ((st.colors || []).some(Boolean) || st.noneColor) out.push('your own slice colors');
    if (st.rim) out.push('your rim color');
    if (st.logoCenter) out.push('logo in the middle');
  } else if (game === 'scratch-card') {
    if (st.cover) out.push('cover ' + st.cover);
    if (st.coverText && (st.coverText.en || st.coverText.ar)) out.push('text on the cover');
    if (st.reveal) out.push(`prize shows at ${st.reveal}% scratched`);
    if (st.coin) out.push(st.coin + ' coin');
    if (st.card) out.push('card ' + st.card);
  } else if (game === 'card-flip') {
    if (st.cards) out.push(st.cards + ' cards');
    if (st.back) out.push('back ' + st.back);
    if (st.front) out.push('front ' + st.front);
    if (st.speed) out.push(st.speed + ' flip');
  } else if (game === 'pick-a-gift-box') {
    if (st.boxes) out.push(st.boxes + ' boxes');
    if ((st.colors || []).some(Boolean)) out.push('your own box colors');
    if (st.effect) out.push(named(EFFECT, st.effect).toLowerCase());
    if (st.size) out.push(st.size + ' boxes');
  }
  if (!out.length) return 'The game\'s own';
  const text = out.join(', ');
  return text[0].toUpperCase() + text.slice(1);
}

// A color that may be left to the game: a picker, its code, and "Use default" once set.
function ColorPick({ label, value, fallback, onChange }) {
  return (
    <label className="f"><span>{label}</span>
      <span className="color">
        <input type="color" aria-label={label + ' picker'} value={HEX.test(value || '') ? value : fallback} onChange={(e) => onChange(e.target.value.toUpperCase())} />
        <input value={value || ''} placeholder="Default" onChange={(e) => onChange(e.target.value)} maxLength={7} aria-label={label + ' code'} />
        {value && <button type="button" className="link" onClick={() => onChange('')}>Use default</button>}
      </span>
    </label>
  );
}
function Choice({ label, value, options, onChange }) {
  // The default option has the value ''. A value not in the list (the default saved as itself, e.g. 6 cards
  // through the API) shows as the default, not as the first option.
  const v = value == null ? '' : String(value);
  return (
    <label className="f"><span>{label}</span>
      <select value={options.some(([o]) => o === v) ? v : ''} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
      </select>
    </label>
  );
}
const gameName = (slug) => (GAMES.find((g) => g.slug === slug) || { name: slug || '—' }).name;
const launched = (c) => !!c && (c.status === 'live' || c.status === 'paused');
// What the editor shows: the setup, with any changes still waiting for the team.
function pendingList(c) {
  const p = c.pending, s = c.setup, out = [];
  if (p.game !== s.game) out.push('the game');
  if (JSON.stringify(p.locales) !== JSON.stringify(s.locales)) out.push('the languages');
  if (JSON.stringify(p.prizes) !== JSON.stringify(s.prizes)) out.push('the prizes');
  if (p.startDate !== s.startDate || p.endDate !== s.endDate) out.push('the dates');
  if (!out.length) return 'your game settings';
  return out.length === 1 ? out[0] : out.slice(0, -1).join(', ') + ' and ' + out[out.length - 1];
}
const formOf = (c) => withDefaults(c.pending ? Object.assign({}, c.setup, c.pending) : c.setup);
// The preview needs a game and at least one prize with a name and a chance (server/src/accounts.js, GET /preview/:id).
const canPreview = (v) => !!v.game && v.prizes.some((p) => (p.name.en.trim() || p.name.ar.trim()) && Number(p.chance) > 0);
function previewUrl(id, v, locale) {
  const g = GAMES.find((x) => x.slug === v.game);
  return `${PLAY_BASE}${g ? g.path : '/' + v.game + '/'}?preview=${id}${locale === 'ar' ? '&locale=ar' : ''}`;
}

function withDefaults(s) {
  const v = Object.assign({}, EMPTY, s || {});
  v.brand = Object.assign({}, EMPTY.brand, (s && s.brand) || {});
  if (!v.brand.color) v.brand.color = EMPTY.brand.color;
  if (!v.brand.accent) v.brand.accent = EMPTY.brand.accent;
  if (!s || !Array.isArray(s.locales) || !s.locales.length) v.locales = EMPTY.locales;
  const it = (s && s.intro) || {};
  const two = (o) => ({ en: (o && o.en) || '', ar: (o && o.ar) || '' });
  v.intro = { title: two(it.title), text: two(it.text) };
  const tx = (s && s.texts) || {};
  v.texts = { en: Object.assign({}, tx.en), ar: Object.assign({}, tx.ar) };
  v.termsUrl = two(s && s.termsUrl);
  if (!v.brand.background) v.brand.background = '';
  v.prizes = (v.prizes || []).map((p) => ({ key: (p.key && /^[a-z0-9]{6}$/.test(p.key)) ? p.key : newKey(), name: { en: (p.name && p.name.en) || '', ar: (p.name && p.name.ar) || '' }, chance: p.chance == null ? '' : String(p.chance), dailyCap: p.dailyCap == null ? '' : String(p.dailyCap) }));
  v.gameSettings = JSON.parse(JSON.stringify((s && s.gameSettings) || {}));
  return v;
}

// The setup as the API takes it: numbers as numbers, empty values left empty.
function toApi(v) {
  return {
    brand: v.brand, game: v.game, locales: v.locales, startDate: v.startDate, endDate: v.endDate, notes: v.notes, intro: v.intro,
    texts: { en: Object.fromEntries(Object.entries(v.texts.en).filter(([, x]) => x.trim())), ar: Object.fromEntries(Object.entries(v.texts.ar).filter(([, x]) => x.trim())) },
    termsUrl: { en: v.termsUrl.en.trim(), ar: v.termsUrl.ar.trim() },
    prizes: v.prizes.map((p) => ({ key: p.key, name: p.name, chance: p.chance === '' ? null : Number(p.chance), dailyCap: p.dailyCap === '' ? null : Number(p.dailyCap) })),
    gameSettings: v.gameSettings,
  };
}

// The link players use, once the campaign is live: one link per client and game,
// <play>/embed/?client=<client id>&game=<game id>, so the same link with another game id opens the
// client's other game (the API picks the campaign: server/src/accounts.js clientGame). The client
// opens it in their own iframe or app WebView; there is no code to paste.
function liveLinks(c, publicId) {
  const base = new URL(PLAY_BASE.replace(/\/?$/, '/'), window.location.href).href;
  const game = c.setup && c.setup.game;
  const link = c.link || (publicId && game ? `${base}embed/?client=${publicId}&game=${game}` : `${base}embed/?c=${c.id}`);
  return { link, linkAr: c.link ? null : link + '&locale=ar' };
}

function LiveBox({ c, publicId, twins, onPause, busy }) {
  const [copied, setCopied] = useState('');
  const { link, linkAr } = liveLinks(c, publicId);
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); setCopied('link'); } catch {
      const el = document.getElementById('live-link'); if (el) { el.focus(); el.select(); }
      setCopied('select');
    }
  }
  return (
    <div className="card live-box">
      <h3>Your game is live</h3>
      <p>Open this link in an iframe on your website or in a WebView in your app, or share it as it is. Each player can play once with their phone number; you get each winner&apos;s code.</p>
      <label className="f"><span>Game link</span><input id="live-link" readOnly value={link} onFocus={(e) => e.target.select()} dir="ltr" /></label>
      <div className="row">
        <a className="btn pri" href={link} target="_blank" rel="noopener noreferrer">Open your game</a>
        {linkAr && <a className="btn sec" href={linkAr} target="_blank" rel="noopener noreferrer">Open in Arabic</a>}
        <button type="button" className="btn sec" onClick={() => copy(link)}>Copy link</button>
      </div>
      {!c.link && publicId && (
        <p className="note">The link has your client id, <code>{publicId}</code>, then the game id, <code>{c.setup.game}</code>. Put another game id at the end (spin-the-wheel, scratch-card, card-flip or pick-a-gift-box) to open your game of that kind. Add <code>&amp;locale=ar</code> for Arabic.</p>
      )}
      {twins > 0 && (
        <p className="note">You have more than one live {gameName(c.setup.game)}. The link opens the one running today; if several are, the one launched last.</p>
      )}
      <details className="note">
        <summary>Opening the game in a pop-up? When to close it</summary>
        <p>The game tells your page each step with a <code>promoable:step</code> message: <code>step</code> is intro, lead, play, reveal, thanks or played, and <code>done</code> is true on the thank-you screen and for a player who has already played. Close it then. A player who closes earlier loses nothing: a prize they won shows again when they come back. The message has no name, phone number or voucher code; those come in the postback below.</p>
      </details>
      <details className="note">
        <summary>Fitting the frame to the game</summary>
        <p>Give the iframe or WebView a height of about 640 pixels, or let the game set it: it sends a <code>promoable:height</code> message with its <code>height</code> in pixels whenever that changes.</p>
      </details>
      <p className="note" role="status">{copied === 'link' ? 'Link copied.' : copied === 'select' ? 'Selected: press Ctrl+C or ⌘C to copy.' : ''}</p>
      <div className="row"><button type="button" className="btn sec" onClick={onPause} disabled={busy}>Pause game</button></div>
      <p className="note">Pausing stops new plays at once (players see &quot;not available yet&quot;). You can restart it any time.</p>
    </div>
  );
}

// The client's results: the leads CSV, any time, and the server-to-server postback, one signed POST
// per play to their own server (server/src/postback.js). Both work before the campaign is live, so
// the client can be ready on launch day.
const VERIFY = `// Node.js: check a Promoable postback before using it.
const crypto = require('crypto');
function isFromPromoable(rawBody, signatureHeader, secret) {
  const m = /^t=(\\d+),v1=([0-9a-f]{64})$/.exec(signatureHeader || '');
  if (!m || Math.abs(Date.now() / 1000 - Number(m[1])) > 300) return false;
  const want = crypto.createHmac('sha256', secret).update(m[1] + '.' + rawBody).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(want), Buffer.from(m[2]));
}`;
const SAMPLE = `{
  "id": "pb_…", "type": "play.completed",
  "campaignId": "cc_…", "gameId": "scratch-card", "sessionId": "…",
  "playedAt": "2026-12-30T10:15:00.000Z",
  "player": { "name": "هناء", "phone": "+201012345678" },
  "consent": { "terms": true, "termsVersion": "terms_2026_12", "marketing": true },
  "prize": { "won": true, "id": "p1", "name": { "en": "Free karak", "ar": "كرك مجاني" }, "dailyLimitReached": false },
  "voucherCode": "CAFE-7KQ2M9XP", "locale": "ar"
}`;
const DELIVERY = { delivered: 'Delivered', pending: 'Retrying', failed: 'Failed' };
const when = (t) => (t ? new Date(t).toLocaleString('en-GB', { timeZone: 'Africa/Cairo', dateStyle: 'medium', timeStyle: 'short' }) : '');

function ResultsBox({ c }) {
  const [pb, setPb] = useState(null);
  const [url, setUrl] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const path = `/client/campaigns/${c.id}/postback`;

  useEffect(() => {
    let live = true;
    setPb(null); setMsg(''); setErr('');
    api('GET', path).then((r) => { if (live) { setPb(r); setUrl(r.url); } }).catch((e) => live && setErr(e.message));
    return () => { live = false; };
  }, [c.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(what, fn, done) {
    setBusy(what); setMsg(''); setErr('');
    try {
      const r = await fn();
      if (r && r.deliveries) { setPb(r); setUrl(r.url); }
      const m = done(r);
      if (r && r.test && !r.test.ok) setErr(m); else setMsg(m);
    } catch (e) { setErr(e.message); } finally { setBusy(''); }
  }
  const csv = () => run('csv', () => download(`/client/campaigns/${c.id}/leads.csv`, `promoable-leads-${c.id}.csv`), () => 'Your CSV is downloading.');
  const save = (e) => { e.preventDefault(); run('save', () => api('PUT', path, { url: url.trim() }), (r) => (r.url ? 'Saved. Each new play is sent to this address.' : 'Turned off. Plays are no longer sent.')); };
  const test = () => run('test', () => api('POST', path + '/test'), (r) => (r.test.ok ? `Test sent: your server answered ${r.test.code}.` : `Test failed: ${r.test.error}. Check the address and that your server answers with a 2xx status.`));
  const rotate = () => run('rotate', () => api('POST', path + '/secret'), () => 'New secret made. Update it on your server: the old one no longer works.');
  async function copySecret() {
    try { await navigator.clipboard.writeText(pb.secret); setMsg('Secret copied.'); } catch { const el = document.getElementById('pb-secret'); if (el) { el.focus(); el.select(); } setMsg('Selected: press Ctrl+C or ⌘C to copy.'); }
  }

  return (
    <div className="card results-box">
      <h3>Your players</h3>
      <p>Download everyone who played, with their consents, prize and code. The file opens in Excel with Arabic names intact.</p>
      <div className="row"><button type="button" className="btn sec" onClick={csv} disabled={!!busy}>{busy === 'csv' ? 'Preparing…' : 'Download players (CSV)'}</button></div>

      <h3>Send each result to your server</h3>
      <p>We send one signed POST to your address as soon as a player&apos;s result is decided: name, phone, consents, prize, code, language and time. If your server is down we try again for about a day.</p>
      {!pb && !err && <p className="note">Loading…</p>}
      {pb && (
        <form onSubmit={save}>
          <label className="f"><span>Your server address (https)</span>
            <input type="url" inputMode="url" dir="ltr" placeholder="https://api.yourbrand.com/promoable" value={url} onChange={(e) => setUrl(e.target.value)} maxLength={500} />
          </label>
          <div className="row">
            <button type="submit" className="btn pri" disabled={!!busy || url.trim() === pb.url}>{busy === 'save' ? 'Saving…' : url.trim() || !pb.url ? 'Save address' : 'Turn off'}</button>
            {pb.url && <button type="button" className="btn sec" onClick={test} disabled={!!busy || url.trim() !== pb.url}>{busy === 'test' ? 'Sending…' : 'Send a test'}</button>}
          </div>
          {pb.secret && pb.url && (
            <>
              <label className="f"><span>Signing secret: keep it on your server only</span><input id="pb-secret" readOnly dir="ltr" value={pb.secret} onFocus={(e) => e.target.select()} /></label>
              <div className="row">
                <button type="button" className="btn sec" onClick={copySecret}>Copy secret</button>
                <button type="button" className="btn sec" onClick={rotate} disabled={!!busy}>Make a new secret</button>
              </div>
            </>
          )}
        </form>
      )}
      {err && <p className="msg" role="alert">{err}</p>}
      {msg && <p className="msg ok" role="status">{msg}</p>}

      {pb && pb.deliveries.length > 0 && (
        <table className="deliveries">
          <caption>Last {pb.deliveries.length} sent</caption>
          <thead><tr><th>Time (Cairo)</th><th>What</th><th>Result</th></tr></thead>
          <tbody>
            {pb.deliveries.map((d) => (
              <tr key={d.id}>
                <td>{when(d.deliveredAt || d.createdAt)}</td>
                <td>{d.kind === 'test' ? 'Test' : d.voucherCode ? `Win · ${d.voucherCode}` : 'Play, no prize'}</td>
                <td>
                  <span className={'d-' + d.status}>{DELIVERY[d.status] || d.status}</span>
                  {(d.lastCode || d.lastError) && <span className="d-answer"> · {d.lastCode ? `answered ${d.lastCode}` : d.lastError}</span>}
                  {d.status !== 'delivered' && d.attempts > 1 && <span className="d-answer"> · {d.attempts} tries</span>}
                  {d.nextAt && <span className="d-answer"> · next {when(d.nextAt)}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <details className="dev">
        <summary>For your developer: what we send and how to check it</summary>
        <p>A JSON POST with the headers <code>Promoable-Signature: t=…,v1=…</code> and <code>Promoable-Delivery: pb_…</code>. The delivery id stays the same on retries, so you can ignore repeats. Answer with any 2xx status within 8 seconds. We don&apos;t follow redirects.</p>
        <pre dir="ltr">{SAMPLE}</pre>
        <pre dir="ltr">{VERIFY}</pre>
      </details>
    </div>
  );
}

// The setup as the game's preview takes it (the same shape as GET /preview/:id), built from the form
// as it is now, saved or not: prizes without a name or a chance are left out, as the API does.
function shapeOf(c, v) {
  const keep = (o) => Object.fromEntries(Object.entries(o).filter(([, x]) => x && x.trim()));
  const prizes = v.prizes.filter((p) => (p.name.en.trim() || p.name.ar.trim()) && Number(p.chance) > 0);
  return {
    id: c.id, gameId: v.game, locales: v.locales.length ? v.locales : ['en'],
    brand: { name: v.brand.name || 'Your brand', color: v.brand.color, accent: v.brand.accent, background: v.brand.background },
    prizes: prizes.map((p, i) => ({ id: 'p' + (i + 1), name: { en: p.name.en.trim(), ar: p.name.ar.trim() }, chance: Number(p.chance), dailyCap: Number(p.dailyCap) > 0 ? Math.round(Number(p.dailyCap)) : 1000, image: (c.images && c.images['prize-' + p.key]) || '' })),
    noPrize: prizes.reduce((a, p) => a + Number(p.chance), 0) < 100 - 1e-9,
    settings: (v.gameSettings && v.gameSettings[v.game]) || {},
    intro: v.intro, texts: { en: keep(v.texts.en), ar: keep(v.texts.ar) }, termsUrl: v.termsUrl,
    logo: c.logo || null, images: c.images || {},
  };
}

// English / Arabic switch, for the preview and the Texts step (one shared choice).
function LangSwitch({ label, locales, value, onChange }) {
  if (locales.length < 2) return null;
  return (
    <div className="lang-switch" role="radiogroup" aria-label={label}>
      {locales.map((l) => (
        <button key={l} type="button" role="radio" aria-checked={value === l} className={value === l ? 'sel' : ''} onClick={() => onChange(l)} lang={l} dir={l === 'ar' ? 'rtl' : 'ltr'}>
          {l === 'ar' ? 'العربية' : 'English'}
        </button>
      ))}
    </div>
  );
}

// The game itself, beside the settings (below them on a phone). It loads the preview link, then gets each
// change the client makes from here, before it is saved, and starts again at its first screen.
function LivePreview({ c, form, locale, onLocale, screen }) {
  const frame = useRef(null);
  const [ready, setReady] = useState(0); // counts the frame's "ready" messages: each new load gets the setup again
  const game = GAMES.find((g) => g.slug === form.game);
  const src = game ? previewUrl(c.id, { game: form.game }, 'en') : '';
  const target = typeof window === 'undefined' ? '*' : new URL(PLAY_BASE.replace(/\/?$/, '/'), window.location.href).origin;
  useEffect(() => { setReady(0); }, [src]);
  useEffect(() => {
    const onMessage = (e) => {
      if (frame.current && e.source === frame.current.contentWindow && e.data && e.data.type === 'promoable:preview-ready' && e.data.id === c.id) setReady((n) => n + 1);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [c.id]);
  const setup = JSON.stringify(shapeOf(c, form));
  useEffect(() => {
    if (!ready || !frame.current) return undefined;
    const t = setTimeout(() => frame.current && frame.current.contentWindow.postMessage({ type: 'promoable:preview', setup: JSON.parse(setup), locale, screen }, target), 250);
    return () => clearTimeout(t);
  }, [ready, setup, locale, target, screen]);
  return (
    <aside className="card live-preview" aria-label="Live preview">
      <div className="lp-head">
        <h3>Live preview</h3>
        <LangSwitch label="Preview language" locales={form.locales} value={locale} onChange={onLocale} />
      </div>
      {game ? (
        <>
          <iframe ref={frame} key={src} src={src} title={'Preview of your ' + game.name} loading="lazy" />
          <p className="note">Updates as you type, before you save. Prizes and codes are samples and nothing is saved. {screen === 'play'
            ? 'On this step it opens on the game itself, so you see each change to its look.'
            : 'Play it through to see the form, the result and the thank-you screen.'}</p>
          {!canPreview(form) && <p className="note lp-sample">Showing sample prizes until you add your own (with a name and a chance) in the Prizes step.</p>}
        </>
      ) : <p className="note lp-empty">Choose a game to see it here.</p>}
    </aside>
  );
}

function Badge({ status }) {
  return <span className={'status s-' + status}>{(STATUS[status] || { label: status }).label}</span>;
}

export default function Account() {
  const [state, setState] = useState('loading'); // loading | out | ready | error
  const [client, setClient] = useState(null);
  const [campaigns, setCampaigns] = useState([]);
  const [open, setOpen] = useState(null); // campaign being edited or viewed
  const [step, setStep] = useState(0);
  const [form, setForm] = useState(withDefaults(null));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [notice, setNotice] = useState(''); // what a save did, on a launched game
  const [lang, setLang] = useState('en'); // the language shown in the preview and the Texts step

  async function load(selectId) {
    try {
      const r = await api('GET', '/me');
      setClient(r.client);
      setCampaigns(r.campaigns);
      const id = selectId || window.location.hash.slice(1);
      const c = r.campaigns.find((x) => x.id === id);
      if (c) select(c, false);
      setState('ready');
    } catch (e) {
      setState(e.status === 401 ? 'out' : 'error');
      setMessage(e.message);
    }
  }

  useEffect(() => { if (!getToken()) setState('out'); else load(); }, []);

  function select(c, top = true) {
    setOpen(c);
    setForm(formOf(c));
    setStep(launched(c) ? REVIEW : 0);
    setMessage(''); setNotice('');
    history.replaceState(null, '', '#' + c.id);
    if (top) window.scrollTo(0, 0);
  }

  function closeEditor() {
    setOpen(null);
    setMessage('');
    history.replaceState(null, '', window.location.pathname);
  }

  async function signOut() {
    try { await api('POST', '/auth/logout'); } catch { /* signed out anyway */ }
    setToken('');
    window.location.assign(BASE + '/start/#signin');
  }

  async function newCampaign() {
    setBusy(true); setMessage('');
    try {
      const c = await api('POST', '/client/campaigns', { setup: { brand: { name: client.company } } });
      setCampaigns((list) => [c].concat(list));
      select(c);
    } catch (e) { setMessage(e.message); }
    setBusy(false);
  }

  const update = (c) => { setOpen(c); setCampaigns((list) => list.map((x) => (x.id === c.id ? c : x))); };

  // Says what a save did to a launched game: changed at once, or waiting for the team.
  function saved(before, c) {
    if (!launched(c)) return;
    if (c.pending && JSON.stringify(c.pending) !== JSON.stringify(before.pending)) setNotice('Saved. Your brand and texts are live now. Your other changes are waiting for our team.');
    else if (!c.pending && before.pending) setNotice('Saved. No changes are waiting for our team any more.');
    else setNotice('Saved. Your live game shows the changes now.');
  }

  async function save(next) {
    setBusy(true); setMessage(''); setNotice('');
    try {
      const c = await api('PUT', `/client/campaigns/${open.id}`, { setup: toApi(form) });
      saved(open, c);
      update(c);
      if (next != null) { setStep(next); window.scrollTo(0, 0); }
    } catch (e) { setMessage(e.message); }
    setBusy(false);
  }

  async function act(path, method = 'POST', done = '') {
    setBusy(true); setMessage(''); setNotice('');
    try {
      const c = await api(method, `/client/campaigns/${open.id}${path}`);
      update(c);
      setForm(formOf(c));
      if (done) setNotice(done);
      window.scrollTo(0, 0);
    } catch (e) { setMessage(e.message); }
    setBusy(false);
  }
  const pause = () => act('/pause', 'POST', 'Your game is paused.');
  const resume = () => act('/resume', 'POST', 'Your game is live again.');
  const withdraw = () => act('/pending', 'DELETE', 'Your changes were withdrawn. Players keep the current prizes and dates.');

  // Saves first (when the campaign can still change), so the preview shows what is on screen.
  // The tab opens straight away, before the save, so the browser does not block it as a pop-up.
  async function openPreview(locale) {
    const url = previewUrl(open.id, form, locale);
    const w = window.open('', '_blank');
    setBusy(true); setMessage('');
    try {
      const c = await api('PUT', `/client/campaigns/${open.id}`, { setup: toApi(form) });
      saved(open, c);
      update(c);
      if (w) { w.opener = null; w.location.href = url; } else window.location.assign(url);
    } catch (e) {
      if (w) w.close();
      setMessage(e.message);
    }
    setBusy(false);
  }

  // The logo is saved on its own as soon as it is chosen (PNG, JPEG or WebP, up to 300 KB).
  async function chooseLogo(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setMessage('');
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) { setMessage('Please choose a PNG, JPEG or WebP image. SVG files are not accepted.'); return; }
    if (file.size > LOGO_MAX) { setMessage('Your logo is ' + Math.ceil(file.size / 1024) + ' KB. Please choose one of 300 KB or smaller.'); return; }
    setBusy(true);
    try {
      const dataUrl = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); });
      update(await api('PUT', `/client/campaigns/${open.id}/logo`, { dataUrl }));
    } catch (err) { setMessage(err.message || 'We could not read that file.'); }
    setBusy(false);
  }

  async function removeLogo() {
    setBusy(true); setMessage('');
    try { update(await api('PUT', `/client/campaigns/${open.id}/logo`, { dataUrl: null })); } catch (err) { setMessage(err.message); }
    setBusy(false);
  }

  // Background, scratch cover or gift box picture: saved on its own as soon as it is chosen, like the logo.
  async function chooseImage(kind, e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setMessage('');
    const { name, max } = IMAGES[kind];
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) { setMessage('Please choose a PNG, JPEG or WebP image for the ' + name + '. SVG files are not accepted.'); return; }
    if (file.size > max) { setMessage('Your ' + name + ' is ' + Math.ceil(file.size / 1024) + ' KB. Please choose one of ' + max / 1024 + ' KB or smaller.'); return; }
    setBusy(true);
    try {
      const dataUrl = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); });
      update(await api('PUT', `/client/campaigns/${open.id}/image/${kind}`, { dataUrl }));
    } catch (err) { setMessage(err.message || 'We could not read that file.'); }
    setBusy(false);
  }

  async function removeImage(kind) {
    setBusy(true); setMessage('');
    try { update(await api('PUT', `/client/campaigns/${open.id}/image/${kind}`, { dataUrl: null })); } catch (err) { setMessage(err.message); }
    setBusy(false);
  }

  // A prize's picture: the prize is saved first (so its key is on the server), then its picture.
  async function choosePrizePic(i, e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setMessage('');
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) { setMessage('Please choose a PNG, JPEG or WebP image for the prize picture. SVG files are not accepted.'); return; }
    if (file.size > PRIZE_PIC_MAX) { setMessage('Your prize picture is ' + Math.ceil(file.size / 1024) + ' KB. Please choose one of 200 KB or smaller.'); return; }
    setBusy(true);
    try {
      const dataUrl = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); });
      const c = await api('PUT', `/client/campaigns/${open.id}`, { setup: toApi(form) });
      saved(open, c);
      update(c);
      update(await api('PUT', `/client/campaigns/${open.id}/image/prize-${form.prizes[i].key}`, { dataUrl }));
    } catch (err) { setMessage(err.message || 'We could not read that file.'); }
    setBusy(false);
  }

  const imageBox = (kind) => {
    const { name, max, note } = IMAGES[kind];
    const src = open.images && open.images[kind];
    const Name = name[0].toUpperCase() + name.slice(1);
    return (
      <>
        <h3>{Name} (optional)</h3>
        <div className="logo-row">
          {src ? <img className={'logo-img img-' + kind} src={API + src} alt={'Your ' + name} /> : <span className="logo-none">No {name} yet</span>}
          <label className="btn sec file">
            {src ? 'Change ' + name : 'Upload ' + name}
            <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => chooseImage(kind, e)} disabled={busy} aria-label={'Choose a ' + name} />
          </label>
          {src && <button type="button" className="link" onClick={() => removeImage(kind)} disabled={busy}>Remove {name}</button>}
        </div>
        <p className="note">PNG, JPEG or WebP, up to {max / 1024} KB. {note} It shows on your live game at once.</p>
      </>
    );
  };

  async function launch() {
    setBusy(true); setMessage(''); setNotice('');
    try {
      await api('PUT', `/client/campaigns/${open.id}`, { setup: toApi(form) });
      update(await api('POST', `/client/campaigns/${open.id}/launch`));
      setNotice('Your game is live. Open the link below in your website or app, or share it.');
      window.scrollTo(0, 0);
    } catch (e) { setMessage(e.message); }
    setBusy(false);
  }

  const set = (patch) => setForm((f) => Object.assign({}, f, patch));
  const setBrand = (patch) => setForm((f) => Object.assign({}, f, { brand: Object.assign({}, f.brand, patch) }));
  const setPrize = (i, patch) => setForm((f) => Object.assign({}, f, { prizes: f.prizes.map((p, j) => (j === i ? Object.assign({}, p, patch) : p)) }));
  const setPrizeName = (i, l, v) => setForm((f) => Object.assign({}, f, { prizes: f.prizes.map((p, j) => (j === i ? Object.assign({}, p, { name: Object.assign({}, p.name, { [l]: v }) }) : p)) }));
  const setIntro = (part, l, v) => setForm((f) => Object.assign({}, f, { intro: Object.assign({}, f.intro, { [part]: Object.assign({}, f.intro[part], { [l]: v }) }) }));
  const setText = (l, k, v) => setForm((f) => Object.assign({}, f, { texts: Object.assign({}, f.texts, { [l]: Object.assign({}, f.texts[l], { [k]: v }) }) }));
  const setTerms = (l, v) => setForm((f) => Object.assign({}, f, { termsUrl: Object.assign({}, f.termsUrl, { [l]: v }) }));
  const look = (form.gameSettings && form.gameSettings[form.game]) || {};
  const setLook = (patch) => setForm((f) => {
    const cur = Object.assign({}, (f.gameSettings || {})[f.game], patch);
    for (const k of Object.keys(cur)) if (cur[k] === '' || cur[k] == null) delete cur[k];
    return Object.assign({}, f, { gameSettings: Object.assign({}, f.gameSettings, { [f.game]: cur }) });
  });
  const setLookList = (k, i, v) => { const list = (look[k] || []).slice(); while (list.length <= i) list.push(''); list[i] = v; while (list.length && !list[list.length - 1]) list.pop(); setLook({ [k]: list.length ? list : '' }); };
  const toggleLocale = (l) => set({ locales: form.locales.includes(l) ? form.locales.filter((x) => x !== l) : form.locales.concat(l) });

  if (state === 'loading') return <p className="note" role="status">Loading your account…</p>;
  if (state === 'out') {
    return (
      <div className="card start">
        <h2>Please sign in</h2>
        <p>Sign in or create an account to set up your campaign.</p>
        <div className="row"><Link className="btn pri" href="/start/">Get started</Link><Link className="btn sec" href="/start/#signin">Sign in</Link></div>
      </div>
    );
  }
  if (state === 'error') return <p className="msg" role="alert">{message} <button type="button" className="link" onClick={() => { setState('loading'); load(); }}>Try again</button></p>;

  const total = form.prizes.reduce((a, p) => a + (Number(p.chance) || 0), 0);
  const isLive = launched(open);

  return (
    <div className="account">
      <div className="acct-head">
        <div>
          <h1>{open ? (form.brand.name || 'Your campaign') : 'Your campaigns'}</h1>
          <p className="note">Signed in as {client.name}, {client.company} ({client.email})</p>
        </div>
        <div className="row">
          {open && <button type="button" className="btn sec" onClick={closeEditor}>All campaigns</button>}
          <button type="button" className="btn sec" onClick={signOut}>Sign out</button>
        </div>
      </div>

      {!open && (
        <>
          {message && <p className="msg" role="alert">{message}</p>}
          {campaigns.length === 0 && (
            <div className="card">
              <h3>Set up your first campaign</h3>
              <p>Six short steps: your brand, a game, its texts, your prizes, the dates, then launch it. Your progress is saved after each step, and your game plays for real as soon as you launch it.</p>
            </div>
          )}
          <ul className="camps">
            {campaigns.map((c) => (
              <li className="card" key={c.id}>
                <div>
                  <h3>{(c.setup.brand && c.setup.brand.name) || 'Untitled campaign'}</h3>
                  <p>{gameName(c.setup.game)}{c.setup.startDate ? `, ${c.setup.startDate} to ${c.setup.endDate || '…'}` : ''}</p>
                </div>
                <Badge status={c.status} />
                <button type="button" className="btn sec" onClick={() => select(c)}>{launched(c) ? 'Manage' : 'Continue setup'}</button>
              </li>
            ))}
          </ul>
          <button type="button" className="btn pri" onClick={newCampaign} disabled={busy}>New campaign</button>
        </>
      )}

      {open && (
        <div className="editor">
          <div className={'card banner s-' + open.status} role="status">
            <Badge status={open.status} />
            <p>{STATUS[open.status].text}</p>
            {open.status === 'changes_requested' && open.reviewNote && <p className="review-note"><strong>From our team:</strong> {open.reviewNote}</p>}
            {open.status === 'paused' && open.pausedBy === 'team' && <p className="review-note"><strong>Paused by our team{open.reviewNote ? ':' : '.'}</strong> {open.reviewNote || ''} Please contact us to restart it.</p>}
            {open.status === 'paused' && open.pausedBy !== 'team' && <div className="row"><button type="button" className="btn pri" onClick={resume} disabled={busy}>Restart game</button></div>}
          </div>
          {notice && <p className="msg ok" role="status">{notice}</p>}

          {open.pending && (
            <div className="card banner pending" role="status">
              <h3>Waiting for our team</h3>
              <p>You changed {pendingList(open)}. Players keep the current ones until we approve, usually within one working day. The steps below show your changes.</p>
              <div className="row"><button type="button" className="btn sec" onClick={withdraw} disabled={busy}>Withdraw these changes</button></div>
            </div>
          )}
          {!open.pending && open.pendingNote && (
            <div className="card banner s-changes_requested" role="status">
              <p className="review-note"><strong>Our team did not accept your last change:</strong> {open.pendingNote}</p>
            </div>
          )}

          {open.status === 'live' && (
            <LiveBox c={open} publicId={client && client.publicId} onPause={pause} busy={busy}
              twins={campaigns.filter((x) => x.id !== open.id && x.status === 'live' && x.setup && x.setup.game === open.setup.game).length} />
          )}
          <ResultsBox c={open} />

          {(
            <ol className="wizard" aria-label="Setup steps">
              {STEPS.map((s, i) => (
                <li key={s}>
                  <button type="button" className={i === step ? 'sel' : ''} aria-current={i === step ? 'step' : undefined} onClick={() => save(i)} disabled={busy}>
                    <span>{i + 1}</span> {s}
                  </button>
                </li>
              ))}
            </ol>
          )}

          <div className="card preview-box">
            <div>
              <h3>Preview your game</h3>
              <p>{canPreview(form)
                ? 'Open your game in its own tab, to try it on your phone or share the link with your team. It shows what you last saved. Prizes and codes are samples and nothing is saved.'
                : 'Choose a game and add a prize with a name and a chance, then preview it here.'}</p>
            </div>
            <div className="row">
              {(form.locales.length ? form.locales : ['en']).map((l) => (
                <button type="button" key={l} className="btn sec" disabled={busy || !canPreview(form)} onClick={() => openPreview(l)}>
                  {l === 'ar' ? 'Preview in Arabic' : 'Preview in English'}
                </button>
              ))}
            </div>
          </div>

          <div className="edit-grid">
          <div className="card edit-main">
            {step === 0 && (
              <fieldset>
                <legend><h2>Your brand</h2></legend>
                <label className="f"><span>Brand name, as players will see it</span><input value={form.brand.name} onChange={(e) => setBrand({ name: e.target.value })} maxLength={60} /></label>
                <div className="g2">
                  <label className="f"><span>Main color</span><span className="color"><input type="color" aria-label="Main color picker" value={form.brand.color} onChange={(e) => setBrand({ color: e.target.value.toUpperCase() })} /><input value={form.brand.color} onChange={(e) => setBrand({ color: e.target.value })} maxLength={7} aria-label="Main color code" /></span></label>
                  <label className="f"><span>Second color</span><span className="color"><input type="color" aria-label="Second color picker" value={form.brand.accent} onChange={(e) => setBrand({ accent: e.target.value.toUpperCase() })} /><input value={form.brand.accent} onChange={(e) => setBrand({ accent: e.target.value })} maxLength={7} aria-label="Second color code" /></span></label>
                </div>
                <label className="f"><span>Page background (optional, a light color)</span><span className="color"><input type="color" aria-label="Background color picker" value={HEX.test(form.brand.background) ? form.brand.background : '#FFF8F3'} onChange={(e) => setBrand({ background: e.target.value.toUpperCase() })} /><input value={form.brand.background} onChange={(e) => setBrand({ background: e.target.value })} maxLength={7} placeholder="#FFF8F3" aria-label="Background color code" /></span></label>
                <p className="note">Your two colors are used across the game: buttons, the wheel&apos;s slices, the scratch card and the gift boxes. Text on them turns dark or white so it stays readable.</p>
                <div className="swatch" style={{ background: /^#[0-9A-Fa-f]{6}$/.test(form.brand.color) ? form.brand.color : undefined }}>
                  <span style={{ color: /^#[0-9A-Fa-f]{6}$/.test(form.brand.accent) ? form.brand.accent : undefined }}>{form.brand.name || 'Your brand'}</span>
                </div>
                <h3>Logo (optional)</h3>
                <div className="logo-row">
                  {open.logo ? <img className="logo-img" src={API + open.logo} alt={'Logo of ' + (form.brand.name || 'your brand')} /> : <span className="logo-none">No logo yet</span>}
                  <label className="btn sec file">
                    {open.logo ? 'Change logo' : 'Upload logo'}
                    <input type="file" accept="image/png,image/jpeg,image/webp" onChange={chooseLogo} disabled={busy} />
                  </label>
                  {open.logo && <button type="button" className="link" onClick={removeLogo} disabled={busy}>Remove logo</button>}
                </div>
                <p className="note">PNG, JPEG or WebP, up to 300 KB. A wide logo on a transparent background works best; it shows at the top of the game in place of your brand name.</p>
                {imageBox('background')}
              </fieldset>
            )}

            {step === 1 && (
              <fieldset>
                <legend><h2>Choose a game</h2></legend>
                <div className="pick" role="radiogroup" aria-label="Game">
                  {GAMES.map((g) => (
                    <label key={g.slug} className={'pick-item' + (form.game === g.slug ? ' sel' : '')} style={{ background: g.tint }}>
                      <input type="radio" name="game" value={g.slug} checked={form.game === g.slug} onChange={() => set({ game: g.slug })} />
                      <strong>{g.name}</strong>
                      <span>{g.blurb}</span>
                    </label>
                  ))}
                </div>
                {form.game && <h3 className="look-title">Customize your {gameName(form.game)}</h3>}
                {form.game && <p className="note">All optional: leave anything as it is to use the game&apos;s own look in your brand colors. The preview shows each change as you make it, and a live game changes at once.</p>}
                {form.game === 'spin-the-wheel' && (
                  <div className="look">
                    <p className="note">The wheel has one slice per prize: add 2 to 8 prizes in the Prizes step. When the chances add up to less than 100%, it also has a &quot;try again&quot; slice.</p>
                    <Choice label="Spin length" value={look.spin} options={SPIN} onChange={(v) => setLook({ spin: v })} />
                    <h4>Slice colors</h4>
                    <div className="g2">
                      {form.prizes.map((p, i) => (
                        <ColorPick key={p.key} label={'Slice for ' + (p.name.en || p.name.ar || 'prize ' + (i + 1))} value={(look.colors || [])[i]} fallback={i % 2 ? form.brand.accent : form.brand.color} onChange={(v) => setLookList('colors', i, v)} />
                      ))}
                      {total < 100 && <ColorPick label='"Try again" slice' value={look.noneColor} fallback="#EEEEEE" onChange={(v) => setLook({ noneColor: v })} />}
                    </div>
                    {form.prizes.length === 0 && <p className="note">Add your prizes first, then choose a color for each slice.</p>}
                    <ColorPick label="Rim and pointer color" value={look.rim} fallback="#2D2A32" onChange={(v) => setLook({ rim: v })} />
                    <label className="ck"><input type="checkbox" checked={!!look.logoCenter} onChange={(e) => setLook({ logoCenter: e.target.checked || '' })} /><span>Show my logo in the middle of the wheel{open.logo ? '' : ' (upload your logo in the Brand step)'}</span></label>
                  </div>
                )}
                {form.game === 'scratch-card' && (
                  <div className="look">
                    <h4>The cover</h4>
                    <ColorPick label="Cover color" value={look.cover} fallback={form.brand.color} onChange={(v) => setLook({ cover: v })} />
                    {imageBox('cover')}
                    <div className="g2">
                      {form.locales.includes('en') && <label className="f"><span>Text on the cover in English</span><input value={(look.coverText || {}).en || ''} maxLength={30} placeholder="Scratch here" onChange={(e) => setLook({ coverText: Object.assign({}, look.coverText, { en: e.target.value }) })} /></label>}
                      {form.locales.includes('ar') && <label className="f"><span>Text on the cover in Arabic</span><input dir="rtl" lang="ar" value={(look.coverText || {}).ar || ''} maxLength={30} placeholder="خربش هنا" onChange={(e) => setLook({ coverText: Object.assign({}, look.coverText, { ar: e.target.value }) })} /></label>}
                    </div>
                    <h4>Scratching</h4>
                    <label className="f"><span>How much to scratch before the prize shows by itself: {look.reveal || 60}%</span><input type="range" min="30" max="80" step="5" value={look.reveal || 60} onChange={(e) => setLook({ reveal: Number(e.target.value) === 60 ? '' : Number(e.target.value) })} /></label>
                    <Choice label="Coin size" value={look.coin} options={SIZE} onChange={(v) => setLook({ coin: v })} />
                    <h4>Under the cover</h4>
                    <ColorPick label="Card background color" value={look.card} fallback="#FFFFFF" onChange={(v) => setLook({ card: v })} />
                    {imageBox('card')}
                  </div>
                )}
                {form.game === 'card-flip' && (
                  <div className="look">
                    <Choice label="Number of cards" value={look.cards} options={[['3', '3 cards'], ['', '6 cards'], ['9', '9 cards']]} onChange={(v) => setLook({ cards: v ? Number(v) : '' })} />
                    <Choice label="Flip speed" value={look.speed} options={SPEED} onChange={(v) => setLook({ speed: v })} />
                    <div className="g2">
                      <ColorPick label="Card back color" value={look.back} fallback={form.brand.color} onChange={(v) => setLook({ back: v })} />
                      <ColorPick label="Card front color" value={look.front} fallback="#FFFFFF" onChange={(v) => setLook({ front: v })} />
                    </div>
                    {imageBox('back')}
                  </div>
                )}
                {form.game === 'pick-a-gift-box' && (
                  <div className="look">
                    <Choice label="Number of boxes" value={look.boxes} options={[['2', '2 boxes'], ['', '3 boxes'], ['4', '4 boxes'], ['5', '5 boxes'], ['6', '6 boxes']]} onChange={(v) => setLook({ boxes: v ? Number(v) : '' })} />
                    <Choice label="Opening effect" value={look.effect} options={EFFECT} onChange={(v) => setLook({ effect: v })} />
                    <Choice label="Box size" value={look.size} options={SIZE} onChange={(v) => setLook({ size: v })} />
                    <h4>Box colors</h4>
                    <div className="g2">
                      {Array.from({ length: look.boxes || 3 }, (_, i) => (
                        <ColorPick key={i} label={'Box ' + (i + 1)} value={(look.colors || [])[i]} fallback={[form.brand.accent, form.brand.color][i % 2]} onChange={(v) => setLookList('colors', i, v)} />
                      ))}
                    </div>
                    {imageBox('gift')}
                  </div>
                )}
                <h3>Languages</h3>
                <label className="ck"><input type="checkbox" checked={form.locales.includes('en')} onChange={() => toggleLocale('en')} /><span>English</span></label>
                <label className="ck"><input type="checkbox" checked={form.locales.includes('ar')} onChange={() => toggleLocale('ar')} /><span>Arabic (right to left)</span></label>
                <p className="note"><Link href="/demo-games/">Try the demo games</Link> to see how each one plays.</p>
              </fieldset>
            )}

            {step === 2 && (() => {
              const l = form.locales.includes(lang) ? lang : (form.locales[0] || 'en');
              const L = l === 'ar' ? 'Arabic' : 'English';
              const rtl = l === 'ar' ? { dir: 'rtl', lang: 'ar' } : {};
              const field = (k) => {
                const [, label, max, en, ar] = TEXT_FIELDS.find((x) => x[0] === k);
                return <label className="f" key={k}><span>{label} in {L}</span><input {...rtl} value={form.texts[l][k] || ''} onChange={(e) => setText(l, k, e.target.value)} maxLength={max} placeholder={l === 'ar' ? ar : en} /></label>;
              };
              return (
                <fieldset>
                  <legend><h2>Texts</h2></legend>
                  <p className="note">All optional. Leave a box empty to keep the game&apos;s own text, shown in grey. Changes show on your live game at once.</p>
                  <LangSwitch label="Text language" locales={form.locales} value={l} onChange={setLang} />
                  <h3>Start screen</h3>
                  <label className="f"><span>Title in {L}</span><input {...rtl} value={form.intro.title[l]} onChange={(e) => setIntro('title', l, e.target.value)} maxLength={40} placeholder={l === 'ar' ? 'العب واكسب معنا' : 'Spin and win with us'} /></label>
                  <label className="f"><span>Line under the title in {L}</span><textarea {...rtl} rows={2} value={form.intro.text[l]} onChange={(e) => setIntro('text', l, e.target.value)} maxLength={160} placeholder={l === 'ar' ? 'محاولة واحدة لفرصة الفوز بقسيمة.' : 'One try for a chance to win a voucher.'} /></label>
                  {field('start')}
                  <h3>Form</h3>
                  {field('formTitle')}{field('formSub')}{field('marketing')}{field('next')}
                  <h3>Result</h3>
                  {field('won')}{field('lost')}{field('lostSub')}
                  <h3>Thank you</h3>
                  {field('thanks')}{field('thanksWon')}{field('thanksLost')}
                  <h3>Your terms</h3>
                  <p className="note">A link to your own terms and conditions, shown under the form. Players still agree to Promoable&apos;s terms and privacy policy.</p>
                  <label className="f"><span>Terms link in {L}</span><input type="url" inputMode="url" dir="ltr" value={form.termsUrl[l]} onChange={(e) => setTerms(l, e.target.value)} maxLength={300} placeholder={l === 'ar' ? 'https://yourbrand.com/ar/terms' : 'https://yourbrand.com/terms'} /></label>
                  {form.locales.length > 1 && <p className="note">Switch to {l === 'ar' ? 'English' : 'Arabic'} above to write the {l === 'ar' ? 'English' : 'Arabic'} texts.</p>}
                </fieldset>
              );
            })()}

            {step === 3 && (
              <fieldset>
                <legend><h2>Your prizes</h2></legend>
                <p className="note">Vouchers or discounts. The chance is per play; prizes per day is the most given out each day (days start at midnight Cairo time).{form.game === 'spin-the-wheel' ? ' The wheel needs 2 to 8 prizes, one per slice.' : ''}</p>
                {form.prizes.map((p, i) => (
                  <div className="prize" key={i}>
                    <h3>Prize {i + 1}</h3>
                    <div className="g2">
                      {form.locales.includes('en') && <label className="f"><span>Name in English</span><input value={p.name.en} onChange={(e) => setPrizeName(i, 'en', e.target.value)} maxLength={60} placeholder="Free coffee" /></label>}
                      {form.locales.includes('ar') && <label className="f"><span>Name in Arabic</span><input dir="rtl" lang="ar" value={p.name.ar} onChange={(e) => setPrizeName(i, 'ar', e.target.value)} maxLength={60} placeholder="قهوة مجانية" /></label>}
                      <label className="f"><span>Chance to win (%)</span><input type="number" inputMode="decimal" min="0.1" max="100" step="0.1" value={p.chance} onChange={(e) => setPrize(i, { chance: e.target.value })} /></label>
                      <label className="f"><span>Prizes per day</span><input type="number" inputMode="numeric" min="1" max="100000" step="1" value={p.dailyCap} onChange={(e) => setPrize(i, { dailyCap: e.target.value })} /></label>
                    </div>
                    <div className="logo-row">
                      {open.images && open.images['prize-' + p.key] ? <img className="logo-img prize-img" src={API + open.images['prize-' + p.key]} alt={'Picture of prize ' + (i + 1)} /> : <span className="logo-none">No picture</span>}
                      <label className="btn sec file">
                        {open.images && open.images['prize-' + p.key] ? 'Change picture' : 'Add a picture'}
                        <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => choosePrizePic(i, e)} disabled={busy} aria-label={'Choose a picture for prize ' + (i + 1)} />
                      </label>
                      {open.images && open.images['prize-' + p.key] && <button type="button" className="link" onClick={() => removeImage('prize-' + p.key)} disabled={busy}>Remove picture</button>}
                    </div>
                    <p className="note">Optional: shown next to the prize name in the game and on the winner&apos;s screen. PNG, JPEG or WebP, up to 200 KB, square works best.</p>
                    <button type="button" className="link" onClick={() => set({ prizes: form.prizes.filter((_, j) => j !== i) })}>Remove prize {i + 1}</button>
                  </div>
                ))}
                {form.prizes.length < 8 && (
                  <button type="button" className="btn sec" onClick={() => set({ prizes: form.prizes.concat({ key: newKey(), name: { en: '', ar: '' }, chance: '', dailyCap: '' }) })}>Add a prize</button>
                )}
                <p className={'total' + (total > 100 ? ' over' : '')}>
                  Chance of any prize: <strong>{Math.round(total * 10) / 10}%</strong>. No prize: <strong>{Math.max(0, Math.round((100 - total) * 10) / 10)}%</strong>.
                </p>
              </fieldset>
            )}

            {step === 4 && (
              <fieldset>
                <legend><h2>Dates</h2></legend>
                <div className="g2">
                  <label className="f"><span>Start date</span><input type="date" value={form.startDate} onChange={(e) => set({ startDate: e.target.value })} /></label>
                  <label className="f"><span>End date</span><input type="date" value={form.endDate} min={form.startDate || undefined} onChange={(e) => set({ endDate: e.target.value })} /></label>
                </div>
                <label className="f"><span>Anything else our team should know? (optional)</span><textarea rows={4} maxLength={1000} value={form.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
              </fieldset>
            )}

            {step === REVIEW && (
              <div className="review">
                <h2>{isLive ? 'Your campaign' : 'Check and launch'}</h2>
                <dl>
                  <dt>Brand</dt><dd><span className="dotc" style={{ background: form.brand.color }} /> <span className="dotc" style={{ background: form.brand.accent }} /> {form.brand.name || '—'}</dd>
                  <dt>Logo</dt><dd>{open.logo ? <img className="logo-img sm" src={API + open.logo} alt={'Logo of ' + (form.brand.name || 'your brand')} /> : 'None'}</dd>
                  <dt>Game</dt><dd>{gameName(form.game)}</dd>
                  {form.game && (<><dt>Look</dt><dd>{lookSummary(form.game, look)}</dd></>)}
                  {(() => {
                    const shown = ['background', form.game === 'scratch-card' && 'cover', form.game === 'scratch-card' && 'card', form.game === 'pick-a-gift-box' && 'gift', form.game === 'card-flip' && 'back'].filter((k) => k && open.images && open.images[k]);
                    return shown.length ? <><dt>Images</dt><dd className="imgs">{shown.map((k) => <img key={k} className={'logo-img sm img-' + k} src={API + open.images[k]} alt={'Your ' + IMAGES[k].name} />)}</dd></> : null;
                  })()}
                  {(form.intro.title.en || form.intro.title.ar || form.intro.text.en || form.intro.text.ar) && (
                    <><dt>Intro</dt><dd>
                      {form.locales.includes('en') && (form.intro.title.en || form.intro.text.en) && <p><strong>{form.intro.title.en}</strong> {form.intro.text.en}</p>}
                      {form.locales.includes('ar') && (form.intro.title.ar || form.intro.text.ar) && <p dir="rtl" lang="ar"><strong>{form.intro.title.ar}</strong> {form.intro.text.ar}</p>}
                    </dd></>
                  )}
                  {(() => {
                    const n = (l) => Object.values(form.texts[l]).filter((x) => x && x.trim()).length;
                    const parts = form.locales.filter((l) => n(l)).map((l) => `${n(l)} in ${l === 'ar' ? 'Arabic' : 'English'}`);
                    const terms = form.locales.map((l) => form.termsUrl[l]).filter(Boolean);
                    return (<>
                      <dt>Texts</dt><dd>{parts.length ? `Your own: ${parts.join(', ')}` : 'The game\'s own'}</dd>
                      {terms.length > 0 && (<><dt>Terms</dt><dd dir="ltr">{terms.join(' · ')}</dd></>)}
                      {form.brand.background && (<><dt>Background</dt><dd><span className="dotc" style={{ background: form.brand.background }} /> {form.brand.background}</dd></>)}
                    </>);
                  })()}
                  <dt>Languages</dt><dd>{form.locales.map((l) => (l === 'ar' ? 'Arabic' : 'English')).join(', ') || '—'}</dd>
                  <dt>Prizes</dt>
                  <dd>
                    {form.prizes.length === 0 ? '—' : (
                      <ul>
                        {form.prizes.map((p, i) => (
                          <li key={i}>
                            {open.images && open.images['prize-' + p.key] && <img className="logo-img xs" src={API + open.images['prize-' + p.key]} alt="" />}
                            {p.name.en}{p.name.en && p.name.ar ? ' / ' : ''}<span dir="rtl" lang="ar">{p.name.ar}</span>: {p.chance || '?'}% chance, up to {p.dailyCap || '?'} a day
                          </li>
                        ))}
                      </ul>
                    )}
                  </dd>
                  <dt>Dates</dt><dd>{form.startDate || '—'} to {form.endDate || '—'}</dd>
                  {form.notes && (<><dt>Notes</dt><dd>{form.notes}</dd></>)}
                </dl>
                {!isLive && <p className="note">When you launch, your game plays for real at its link straight away: each player can play once with their phone number, and each winner gets a unique code. You can still change it afterwards. {CHANGE_RULE}</p>}
                {isLive && <p className="note">{CHANGE_RULE}</p>}
              </div>
            )}

            {message && <p className="msg" role="alert">{message}</p>}

            <div className="row nav-steps">
              {step > 0 && <button type="button" className="btn sec" onClick={() => save(step - 1)} disabled={busy}>Back</button>}
              {step < REVIEW && <button type="button" className="btn pri" onClick={() => save(step + 1)} disabled={busy}>{busy ? 'Saving…' : 'Save and continue'}</button>}
              {step === REVIEW && !isLive && <button type="button" className="btn pri" onClick={launch} disabled={busy}>{busy ? 'Launching…' : 'Launch game'}</button>}
              {step === REVIEW && isLive && <button type="button" className="btn pri" onClick={() => save()} disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>}
            </div>
          </div>
          <LivePreview c={open} form={form} locale={form.locales.includes(lang) ? lang : (form.locales[0] || 'en')} onLocale={setLang} screen={step === 1 ? 'play' : 'intro'} />
          </div>
        </div>
      )}
    </div>
  );
}
