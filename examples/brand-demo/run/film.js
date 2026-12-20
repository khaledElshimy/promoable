// Joins the recorded parts into one film with title cards: OUT/Promoable whole system - Sabeel test.mp4
// Needs ffmpeg. The player and Sabeel's server clips of each "live" run are put side by side.
//   OUT=<recordings folder> [IOS_SKIP=<seconds of home screen to cut>] [IOS_LEN=<seconds to keep>] [ANDROID_SKIP=<seconds>] node film.js
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');

const OUT = process.env.OUT || path.join(process.cwd(), 'recordings');
const TMP = path.join(OUT, '.film');
fs.mkdirSync(TMP, { recursive: true });
const f = (n) => path.join(OUT, n);
const ff = (...a) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a], { stdio: 'inherit' });
const FIT = 'scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=0x1d1410,fps=30,format=yuv420p,setsar=1';
const ENC = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-c:a', 'aac', '-ar', '44100', '-ac', '2'];
const SILENCE = ['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo'];

const CARDS = [
  ['Promoable: the whole system', 'A full test run with Sabeel Cafe, a made-up brand, on staging', [
    ['Marketer', '#E85D4A', 'sets up and runs the campaigns in Promoable'], ['Player', '#2F7A68', 'plays on Sabeel\'s website or app and gets a code'],
    ['Sabeel\'s server', '#8A4B2A', 'receives each result as a signed postback'], ['Marketer · CSV', '#3B5BA9', 'downloads the players any time']]],
  ['1 · The marketer sets up a campaign', 'Sign-up, six steps with a live preview: the scratch card\'s own look, prize pictures, launch, the postback address'],
  ['2 · The account after launch', 'Four live games, each in its own look; one link per game; where the results go'],
  ['3 · A test postback', 'Promoable signs a test play; Sabeel\'s server checks the signature'],
  ['4 · A player on Sabeel\'s website, and Sabeel\'s server', 'Left: the player. Right: the postback arriving, with the same code'],
  ['5 · The same in Arabic', 'Right-to-left page and games'],
  ['6 · Sabeel\'s Android app', 'The same page inside the app'],
  ['7 · Sabeel\'s iPhone app', 'The same page inside the app'],
  ['8 · Results', 'What Sabeel\'s server received, the deliveries in Promoable, the CSV'],
  ['9 · The CSV as a sheet', 'Every column of the players file'],
  ['10 · Running the campaign', 'A live text change, a prize change for review, pause and restart'],
  ['Not shown', 'Promoable team\'s admin review and pause (needs the admin token).\nRedeeming a code at the counter: not built yet; staff check the code against the postback or the CSV.'],
];

async function cards() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  for (const [i, [title, sub, roles]] of CARDS.entries()) {
    const esc = (x) => String(x).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
    await page.setContent(`<body style="margin:0;width:1280px;height:720px;background:#1d1410;color:#FFF6EA;font-family:-apple-system,system-ui,sans-serif;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;border-top:10px solid #E9B44C;box-sizing:border-box">
<h1 style="font-size:52px;margin:0 60px 18px">${esc(title)}</h1><p style="font-size:26px;color:#E6D6C4;margin:0 80px;line-height:1.5">${esc(sub).replace(/\n/g, '<br>')}</p>
${roles ? `<div style="display:grid;grid-template-columns:1fr 1fr;gap:14px 40px;margin-top:40px;text-align:left">${roles.map(([r, c, d]) => `<div style="font-size:20px"><span style="background:${c};color:#fff;font-weight:700;border-radius:999px;padding:5px 12px;margin-right:10px">${esc(r)}</span>${esc(d)}</div>`).join('')}</div>` : ''}</body>`);
    await page.screenshot({ path: path.join(TMP, `card${i}.png`) });
  }
  await browser.close();
}

function card(i, secs = 4) {
  const o = path.join(TMP, `c${i}.mp4`);
  ff('-loop', '1', '-t', String(secs), '-i', path.join(TMP, `card${i}.png`), ...SILENCE, '-t', String(secs), '-vf', FIT, ...ENC, '-shortest', o);
  return o;
}
function clip(name, out, extra = []) {
  if (!fs.existsSync(f(name))) { console.log('missing, left out:', name); return null; }
  const o = path.join(TMP, out + '.mp4');
  ff(...extra, '-i', f(name), ...SILENCE, '-map', '0:v', '-map', '1:a', '-vf', FIT, ...ENC, '-shortest', o);
  return o;
}
// Player (390 wide) and Sabeel's server (890 wide), same height, recorded at the same time.
function sideBySide(player, brand, out) {
  if (!fs.existsSync(f(player)) || !fs.existsSync(f(brand))) { console.log('missing, left out:', player); return null; }
  const o = path.join(TMP, out + '.mp4');
  ff('-i', f(player), '-i', f(brand), ...SILENCE, '-filter_complex', `[0:v][1:v]hstack=inputs=2:shortest=1,${FIT}[v]`, '-map', '[v]', '-map', '2:a', ...ENC, '-shortest', o);
  return o;
}

(async () => {
  await cards();
  const parts = [
    card(0, 7),
    card(1), clip('1-client-setup.webm', 's1'),
    card(2), clip('1c-game-looks.webm', 's2a'), clip('1b-account-tour.webm', 's2'),
    card(3), clip('2-test-postback.webm', 's3'),
    card(4), sideBySide('3-live-player-en.webm', '3-live-brand-en.webm', 's4'),
    card(5), sideBySide('3-live-player-ar.webm', '3-live-brand-ar.webm', 's5'),
    card(6), clip('4-android.mp4', 's6', process.env.ANDROID_SKIP ? ['-ss', process.env.ANDROID_SKIP] : []),
    card(7), clip('5-ios.mp4', 's7', ['-ss', process.env.IOS_SKIP || '8', ...(process.env.IOS_LEN ? ['-t', process.env.IOS_LEN] : [])]),
    card(8), clip('6-server-summary.webm', 's8a'), clip('6-results.webm', 's8b'),
    card(9), clip('6a-csv-sheet.webm', 's9'),
    card(10), clip('7-changes.webm', 's10'),
    card(11, 8),
  ].filter(Boolean);
  fs.writeFileSync(path.join(TMP, 'list.txt'), parts.map((p) => `file '${p}'`).join('\n') + '\n');
  const final = f('Promoable whole system - Sabeel test.mp4');
  ff('-f', 'concat', '-safe', '0', '-i', path.join(TMP, 'list.txt'), ...ENC, '-movflags', '+faststart', final);
  console.log('saved', final);
})().catch((e) => { console.error(e); process.exit(1); });
