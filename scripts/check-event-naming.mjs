// Event naming check for config v1 / event schema version 1.
// Usage: node scripts/check-event-naming.mjs [repo root]
// 1. Self-test of validateEvent against good and bad sample events.
// 2. Every config/*.json with configVersion "1" has campaignId and gameId (the names events copy).
// 3. Source scan of web/play pages: lists pages that still emit old names (event, game, ISO ts, data/payload)
//    or that post /events or /leads without schema_version "1".
//    Pages on the LEGACY list only warn; any other page with old names fails.
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const EVENT_TYPES = ['start', 'score', 'finish', 'prize'];
export const SCHEMA_VERSION = '1';
const REQUIRED = ['type', 'schema_version', 'gameId', 'campaignId', 'sessionId', 'ts'];
const OLD_NAMES = ['event', 'game', 'campaign', 'session', 'data', 'payload'];

export function validateEvent(ev) {
  const errors = [];
  if (!ev || typeof ev !== 'object' || Array.isArray(ev)) return ['not an object'];
  for (const k of REQUIRED) if (!(k in ev)) errors.push('missing ' + k);
  for (const k of OLD_NAMES) if (k in ev) errors.push('old field name ' + k);
  if ('schema_version' in ev && ev.schema_version !== SCHEMA_VERSION) errors.push('schema_version must be the string "1"');
  if ('type' in ev && !EVENT_TYPES.includes(ev.type)) errors.push('unknown type ' + ev.type);
  for (const k of ['gameId', 'campaignId', 'sessionId']) {
    if (k in ev && (typeof ev[k] !== 'string' || ev[k] === '')) errors.push(k + ' must be a non-empty string');
  }
  if ('ts' in ev && !Number.isInteger(ev.ts)) errors.push('ts must be integer epoch milliseconds');
  if ('locale' in ev && !['en', 'ar'].includes(ev.locale)) errors.push('locale must be en or ar');
  if (ev.type === 'score' && !Number.isInteger(ev.value)) errors.push('score needs integer value');
  if (ev.type === 'prize') {
    if (typeof ev.prizeId !== 'string' || ev.prizeId === '') errors.push('prize needs prizeId (or "none")');
    if (typeof ev.capped !== 'boolean') errors.push('prize needs capped true or false');
  }
  for (const k of ['name', 'phone', 'email']) if (k in ev) errors.push('personal data field ' + k + ' not allowed in events');
  return errors;
}

// Pages known to be on old names (see config/CONFIG_FORMAT_V1.md). They warn, they do not fail.
export const LEGACY = new Set([
  'web/play/instant-win/index.html',
  'web/play/puzzle-and-word-games/index.html',
  'web/play/soft-studio-arcade/index.html',
  'web/play/spin-the-wheel/modules-5-6/index.html',
  'web/play/spin-the-wheel/modules-3-4/index.html',
  // From main (PRs #17 and #18, merged into develop by #36). Logs events on the page only.
  'web/play/soft-studio-four-games/index.html',
]);
const LEGACY_CONFIGS = new Set(['config/campaign-demo-instant.json']);

// Old-style emitter patterns: {event:..., ...} envelopes and ISO-string timestamps.
const OLD_PATTERNS = [
  [/\{\s*event\s*:\s*(name|ev|event)\b/, 'envelope uses "event" instead of "type"'],
  [/\bts\s*:\s*new Date\(\)\.toISOString\(\)/, 'ts is an ISO string, not epoch milliseconds'],
  [/\bgame\s*:\s*(gid|SLUG|S\.game)/, 'envelope uses "game" instead of "gameId"'],
];

function selfTest() {
  const good = [
    { type: 'start', schema_version: '1', gameId: 'spin-the-wheel', campaignId: 'demo-spin', sessionId: 's1', ts: 1765800000000 },
    { type: 'score', schema_version: '1', gameId: 'g', campaignId: 'c', sessionId: 's', ts: 1, value: 3, locale: 'ar' },
    { type: 'prize', schema_version: '1', gameId: 'g', campaignId: 'c', sessionId: 's', ts: 1, prizeId: 'none', capped: true },
    { type: 'finish', schema_version: '1', gameId: 'g', campaignId: 'c', sessionId: 's', ts: 1 },
  ];
  const bad = [
    { schema_version: '1', event: 'start', gameId: 'g', campaignId: 'c', sessionId: 's', ts: 1 },
    { schema_version: '1', type: 'start', game: 'g', campaignId: 'c', sessionId: 's', ts: 1 },
    { schema_version: '1', type: 'start', gameId: 'g', campaignId: 'c', sessionId: 's', ts: '2026-12-14T10:00:00.000Z' },
    { schema_version: '1', type: 'start', gameId: 'g', campaignId: 'c', sessionId: 's', ts: 1.5 },
    { schema_version: '1', type: 'start', campaignId: 'c', sessionId: 's', ts: 1 },
    { schema_version: '1', type: 'prize', gameId: 'g', campaignId: 'c', sessionId: 's', ts: 1, prizeId: null, capped: false },
    { schema_version: '1', type: 'score', gameId: 'g', campaignId: 'c', sessionId: 's', ts: 1, data: { score: 1 } },
    { schema_version: '1', type: 'start', gameId: 'g', campaignId: 'c', sessionId: 's', ts: 1, phone: '010' },
    { type: 'start', gameId: 'g', campaignId: 'c', sessionId: 's', ts: 1 },
    { type: 'start', schema_version: 1, gameId: 'g', campaignId: 'c', sessionId: 's', ts: 1 },
    { type: 'start', schema_version: '2', gameId: 'g', campaignId: 'c', sessionId: 's', ts: 1 },
  ];
  const fails = [];
  good.forEach((e, i) => { const r = validateEvent(e); if (r.length) fails.push('good sample ' + i + ' rejected: ' + r.join(', ')); });
  bad.forEach((e, i) => { if (!validateEvent(e).length) fails.push('bad sample ' + i + ' accepted'); });
  return fails;
}

async function walk(dir, out = []) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) await walk(p, out); else out.push(p);
  }
  return out;
}

async function main(root) {
  const rel = (p) => relative(root, p).split(sep).join('/');
  const failures = selfTest();
  const warnings = [];

  for (const f of await readdir(join(root, 'config'))) {
    if (!f.endsWith('.json')) continue;
    const name = 'config/' + f;
    const cfg = JSON.parse(await readFile(join(root, 'config', f), 'utf8'));
    if (cfg.configVersion === '1') {
      for (const k of ['campaignId', 'gameId']) if (typeof cfg[k] !== 'string' || !cfg[k]) failures.push(name + ': configVersion 1 needs ' + k);
    } else if (LEGACY_CONFIGS.has(name)) warnings.push(name + ': not on configVersion "1" yet (legacy, see CONFIG_FORMAT_V1.md)');
    else failures.push(name + ': missing configVersion "1"');
  }

  const pages = (await walk(join(root, 'web', 'play'))).filter((p) => p.endsWith('.html') || p.endsWith('.js'));
  for (const p of pages) {
    const name = rel(p);
    if (name.includes('/test/')) continue;
    const text = await readFile(p, 'utf8');
    const hits = OLD_PATTERNS.filter(([re]) => re.test(text)).map(([, why]) => why);
    // A page that posts events or leads must stamp each post with schema_version "1".
    for (const ep of ['events', 'leads']) {
      const m = text.match(new RegExp('post\\("/' + ep + '",\\s*([^\\n]{0,120})'));
      if (m && !/schema_version\s*:\s*["']1["']/.test(m[1])) hits.push('posts /' + ep + ' without schema_version "1"');
    }
    if (!hits.length) continue;
    const line = name + ': ' + hits.join('; ');
    if (LEGACY.has(name)) warnings.push(line + ' (legacy)'); else failures.push(line);
  }

  for (const w of warnings) console.log('WARN ' + w);
  for (const f of failures) console.log('FAIL ' + f);
  console.log(failures.length ? 'Event naming check FAILED: ' + failures.length + ' problem(s).' : 'Event naming check passed (' + warnings.length + ' legacy warning(s)).');
  return failures.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(resolve(process.argv[2] || process.cwd()));
}
