/* BEGIN shared-engine/prize-engine.js (config format v1) */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PrizeEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var TERMS_VERSION = 'terms_2026_12';
  var TIMEZONE = 'Africa/Cairo';
  var NONE = 'none';
  var SCHEMA_VERSION = '1'; /* event schema version, sent as schema_version on every event */
  var HEX = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
  var DAY_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

  function isWhole(n) { return Number.isInteger(n) && n >= 0; }
  function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  function isText(s) { return typeof s === 'string' && s.trim() !== ''; }

  /* Calendar day in Cairo, "YYYY-MM-DD". Daily caps reset when this changes (00:00 Africa/Cairo). */
  function cairoDayKey(ms) { return DAY_FMT.format(new Date(ms == null ? Date.now() : ms)); }

  function validateBrand(b, e) {
    if (!isObj(b)) { e.push('brand is required'); return; }
    if (!isText(b.name)) e.push('brand.name is required');
    if (typeof b.primaryColor !== 'string' || !HEX.test(b.primaryColor)) e.push('brand.primaryColor must be a hex colour like #6C5CE7');
    if (b.secondaryColor != null && (typeof b.secondaryColor !== 'string' || !HEX.test(b.secondaryColor))) e.push('brand.secondaryColor must be a hex colour or null');
    if (b.logoUrl != null && b.logoUrl !== '' && (typeof b.logoUrl !== 'string' || !/^(https:\/\/|\.{0,2}\/|assets\/)/.test(b.logoUrl))) e.push('brand.logoUrl must be an https or relative URL');
  }

  /* Returns a list of problems in plain English. Empty list = valid config v1. */
  function validateConfig(c) {
    var e = [];
    if (!isObj(c)) return ['config must be an object'];
    if (c.configVersion !== '1') e.push('configVersion must be "1"');
    if (!isText(c.campaignId)) e.push('campaignId is required');
    if (!isText(c.gameId)) e.push('gameId is required');
    if (c.locale != null && c.locale !== 'en' && c.locale !== 'ar') e.push('locale must be "en" or "ar"');
    if (c.termsVersion !== TERMS_VERSION) e.push('termsVersion must be ' + TERMS_VERSION);
    validateBrand(c.brand, e);
    if (c.startDate && c.endDate && Date.parse(c.startDate) > Date.parse(c.endDate)) e.push('startDate is after endDate');
    var npw = c.noPrizeWeight == null ? 0 : c.noPrizeWeight;
    if (!isWhole(npw)) e.push('noPrizeWeight must be a whole number, 0 or more');
    if (!Array.isArray(c.prizes) || !c.prizes.length) { e.push('prizes must be a non-empty list'); return e; }
    var ids = {}, total = isWhole(npw) ? npw : 0, hasNone = false;
    c.prizes.forEach(function (p, i) {
      var at = 'prizes[' + i + '] ';
      if (!isObj(p)) { e.push(at + 'is empty (null or not an object)'); return; }
      if (!isText(p.id)) e.push(at + 'id is required');
      else if (ids[p.id]) e.push(at + 'id "' + p.id + '" is repeated');
      else ids[p.id] = true;
      if ('odds' in p || 'probability' in p || 'chance' in p) e.push(at + 'use weight, not odds or percentages');
      if (!isWhole(p.weight)) e.push(at + 'weight must be a whole number, 0 or more');
      else total += p.weight;
      if (!isWhole(p.dailyCap)) e.push(at + 'dailyCap must be a whole number (0 means unlimited)');
      if (!isObj(p.label) || !isText(p.label.en) || !isText(p.label.ar)) e.push(at + 'label needs en and ar text');
      if (p.voucherPool !== undefined && p.voucherPool !== null && !isText(p.voucherPool)) e.push(at + 'voucherPool must be a pool id or null');
      if (p.id === NONE) {
        hasNone = true;
        if (p.voucherPool) e.push(at + 'the "none" entry cannot have a voucherPool');
        if (p.dailyCap) e.push(at + 'the "none" entry cannot have a dailyCap');
      }
    });
    if (hasNone && npw > 0) e.push('use noPrizeWeight or a prize with id "none", not both');
    if (total <= 0) e.push('the sum of all weights must be more than 0');
    return e;
  }

  /*
   * Draw rule (config v1): pick one entry by weight. If that prize reached its
   * dailyCap or its voucher pool is empty, the result is "no prize". No redraw.
   * opts.rand: () => [0,1)   opts.now: () => epoch ms
   * opts.store: object kept between plays, { day: "YYYY-MM-DD", counts: { prizeId: n } }
   * opts.takeVoucher: (poolId, prize) => code or null when the pool is empty
   */
  function createPrizeEngine(cfg, opts) {
    var problems = validateConfig(cfg);
    if (problems.length) throw new Error('Invalid config v1: ' + problems.join('; '));
    opts = opts || {};
    var rand = opts.rand || Math.random;
    var now = opts.now || Date.now;
    var store = opts.store || {};
    var npw = cfg.noPrizeWeight || 0;

    function today() {
      var k = cairoDayKey(now());
      if (store.day !== k) { store.day = k; store.counts = {}; }
      return store.counts;
    }
    function wonToday(id) { return today()[id] || 0; }
    function noPrize(extra) {
      var r = { prize: null, prizeId: NONE, capped: false, voucherCode: null };
      for (var k in extra) r[k] = extra[k];
      return r;
    }
    function draw() {
      var counts = today();
      var total = npw;
      cfg.prizes.forEach(function (p) { total += p.weight; });
      var x = rand();
      if (!(x >= 0 && x < 1)) x = 0;
      var r = Math.floor(x * total);
      if (r < npw) return noPrize();
      r -= npw;
      for (var i = 0; i < cfg.prizes.length; i++) {
        var p = cfg.prizes[i];
        if (r < p.weight) {
          if (p.id === NONE) return noPrize();
          if (p.dailyCap > 0 && (counts[p.id] || 0) >= p.dailyCap) return noPrize({ capped: true, drawnId: p.id, reason: 'dailyCap' });
          var code = null;
          if (p.voucherPool && opts.takeVoucher) {
            code = opts.takeVoucher(p.voucherPool, p);
            if (code == null) return noPrize({ capped: true, drawnId: p.id, reason: 'poolEmpty' });
          }
          counts[p.id] = (counts[p.id] || 0) + 1;
          return { prize: p, prizeId: p.id, capped: false, voucherCode: code };
        }
        r -= p.weight;
      }
      return noPrize();
    }
    return { draw: draw, wonToday: wonToday, dayKey: function () { return cairoDayKey(now()); } };
  }

  /* The "prize" event payload from config v1. */
  function prizeEvent(base, result) {
    return { type: 'prize', schema_version: SCHEMA_VERSION, gameId: base.gameId, campaignId: base.campaignId, sessionId: base.sessionId,
      ts: Math.trunc(base.ts != null ? base.ts : Date.now()), prizeId: result.prizeId || NONE, capped: !!result.capped };
  }

  return { TERMS_VERSION: TERMS_VERSION, TIMEZONE: TIMEZONE, NONE: NONE, SCHEMA_VERSION: SCHEMA_VERSION, cairoDayKey: cairoDayKey,
    validateConfig: validateConfig, createPrizeEngine: createPrizeEngine, prizeEvent: prizeEvent };
});
/* END shared-engine/prize-engine.js */
