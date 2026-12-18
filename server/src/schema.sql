-- Promoable API schema. Runs at every start; every statement is safe to run again.

-- One row per play session (the sessionId the game makes).
CREATE TABLE IF NOT EXISTS sessions (
  id          text PRIMARY KEY,
  campaign_id text NOT NULL,
  game_id     text NOT NULL,
  lead_id     bigint,
  phone       text,                 -- copied from the lead, E.164 (+20...)
  result      jsonb,                -- the draw shown to this session
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- One lead per phone number per campaign. Terms consent is required; marketing consent is separate.
CREATE TABLE IF NOT EXISTS leads (
  id            bigserial PRIMARY KEY,
  campaign_id   text NOT NULL,
  game_id       text NOT NULL,
  session_id    text NOT NULL,
  name          text NOT NULL,
  phone         text NOT NULL,
  consent       boolean NOT NULL,
  terms_version text NOT NULL,
  marketing     boolean NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (campaign_id, phone)
);

-- One draw per phone number per campaign. A returning player gets this same result back.
CREATE TABLE IF NOT EXISTS draws (
  campaign_id  text NOT NULL,
  phone        text NOT NULL,
  session_id   text NOT NULL,
  prize_id     text,                -- null means no prize
  voucher_code text,
  capped       boolean NOT NULL,
  cairo_day    text NOT NULL,       -- YYYY-MM-DD in Africa/Cairo
  drawn_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (campaign_id, phone)
);

-- Wins per prize per Cairo calendar day, for dailyCap.
CREATE TABLE IF NOT EXISTS daily_counts (
  campaign_id text NOT NULL,
  cairo_day   text NOT NULL,
  prize_id    text NOT NULL,
  n           integer NOT NULL,
  PRIMARY KEY (campaign_id, cairo_day, prize_id)
);

-- Voucher pools: unique codes, each given out once.
CREATE TABLE IF NOT EXISTS vouchers (
  pool_id     text NOT NULL,
  code        text NOT NULL,
  campaign_id text,
  session_id  text,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (pool_id, code)
);
CREATE INDEX IF NOT EXISTS vouchers_free ON vouchers (pool_id, created_at) WHERE used_at IS NULL;

-- Every accepted event (event schema version 1). Events carry no personal data.
CREATE TABLE IF NOT EXISTS events (
  id          bigserial PRIMARY KEY,
  campaign_id text NOT NULL,
  game_id     text NOT NULL,
  session_id  text NOT NULL,
  type        text NOT NULL,
  ts          bigint NOT NULL,
  body        jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS events_campaign_type ON events (campaign_id, type);
