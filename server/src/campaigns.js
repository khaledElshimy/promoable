'use strict';
// Loads the campaign configs (config/*.json, config format v1) that the API serves.
const fs = require('node:fs');
const path = require('node:path');
const PE = require('../../web/play/shared-engine/prize-engine.js');

const CONFIG_DIR = path.resolve(__dirname, '../../config');

// Returns { campaigns: Map(campaignId -> config), skipped: [reason] }.
function loadCampaigns(dir = CONFIG_DIR) {
  const campaigns = new Map();
  const skipped = [];
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
    let cfg;
    try { cfg = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { skipped.push(f + ': not valid JSON'); continue; }
    if (cfg.configVersion !== '1') { skipped.push(f + ': not config v1'); continue; }
    const problems = PE.validateConfig(cfg);
    if (problems.length) { skipped.push(f + ': ' + problems.join('; ')); continue; }
    if (campaigns.has(cfg.campaignId)) { skipped.push(f + ': campaignId ' + cfg.campaignId + ' is used twice'); continue; }
    campaigns.set(cfg.campaignId, cfg);
  }
  return { campaigns, skipped };
}

module.exports = { loadCampaigns, CONFIG_DIR };
