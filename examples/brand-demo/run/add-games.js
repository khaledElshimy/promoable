// Adds Sabeel's other three games as their own live campaigns, copied from the scratch-card one the
// `client` part of record.js made: same brand, logo, images, prizes, dates and postback address, with
// each game's own intro and start button (brand/campaign.json "games"). Writes the four game links to
// brand/games.json, which the site reads. Safe to run again: games that already have a campaign are kept.
//   OUT=<recordings folder> node add-games.js
const fs = require('node:fs');
const path = require('node:path');

const API = process.env.PROMOABLE_API || 'https://promoable-api-staging.onrender.com';
const PLAY = process.env.PROMOABLE_PLAY || 'https://khaledelshimy.github.io/promoable/play/';
const SITE = process.env.BRAND_SITE || 'https://sabeel-cafe-test.onrender.com';
const STATE = process.env.STATE || path.join(process.env.OUT || 'recordings', '.state.json');
const BRAND = path.join(__dirname, '..', 'brand');
const C = JSON.parse(fs.readFileSync(path.join(BRAND, 'campaign.json'), 'utf8'));
const OUTFILE = path.join(BRAND, 'games.json');

const s = JSON.parse(fs.readFileSync(STATE, 'utf8'));
async function api(method, p, body) {
  const r = await fetch(API + p, { method, headers: { Authorization: 'Bearer ' + s.token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${p}: ${r.status} ${j.error || ''}`);
  return j;
}
// The website shows the same link as the account page: the client's id, then the game id.
let publicId = null;
const linkOf = (cc) => cc.link || `${PLAY}embed/?client=${publicId}&game=${cc.setup.game}`;
const dataUrl = (file, type) => `data:${type};base64,` + fs.readFileSync(path.join(BRAND, file)).toString('base64');

(async () => {
  const base = await api('GET', '/client/campaigns/' + s.id);
  const me = await api('GET', '/me');
  const mine = me.campaigns;
  publicId = me.client.publicId;
  if (!publicId) throw new Error('the API has no client id yet: deploy the client game links first');
  const links = fs.existsSync(OUTFILE) ? JSON.parse(fs.readFileSync(OUTFILE, 'utf8')).links : {};
  links[base.setup.game] = linkOf(base);
  for (const [game, g] of Object.entries(C.games)) {
    if (game === base.setup.game) continue;
    let cc = mine.find((x) => x.setup && x.setup.game === game && x.status === 'live');
    if (!cc) {
      const setup = JSON.parse(JSON.stringify(base.setup));
      setup.game = game;
      if (g.intro) setup.intro = g.intro;
      for (const l of ['en', 'ar']) if (g.start) setup.texts[l] = Object.assign({}, setup.texts[l], { start: g.start[l] });
      cc = await api('POST', '/client/campaigns', { setup });
      await api('PUT', `/client/campaigns/${cc.id}/logo`, { dataUrl: dataUrl('logo.png', 'image/png') });
      await api('PUT', `/client/campaigns/${cc.id}/image/background`, { dataUrl: dataUrl('background.jpg', 'image/jpeg') });
      if (game === 'pick-a-gift-box') await api('PUT', `/client/campaigns/${cc.id}/image/gift`, { dataUrl: dataUrl('gift.png', 'image/png') });
      await api('PUT', `/client/campaigns/${cc.id}/postback`, { url: SITE + '/promoable/postback' });
      cc = await api('POST', `/client/campaigns/${cc.id}/launch`);
      console.log('launched', game, cc.id);
    } else console.log('kept', game, cc.id);
    links[game] = linkOf(cc);
  }
  const order = Object.keys(C.games);
  fs.writeFileSync(OUTFILE, JSON.stringify({ _about: 'The live game link of each Sabeel test campaign (written by run/add-games.js). Links are public.', links: Object.fromEntries(order.map((k) => [k, links[k]])) }, null, 2) + '\n');
  console.log('wrote', path.relative(process.cwd(), OUTFILE));
})().catch((e) => { console.error(e.message); process.exit(1); });
