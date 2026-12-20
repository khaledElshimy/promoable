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

-- Demo bookings from the marketing website. One booking per slot (one demo team).
CREATE TABLE IF NOT EXISTS demo_bookings (
  id            bigserial PRIMARY KEY,
  ref           text NOT NULL UNIQUE,
  slot_start    timestamptz NOT NULL,
  name          text NOT NULL,
  email         text NOT NULL,
  company       text NOT NULL,
  phone         text,
  brief         text,
  locale        text NOT NULL,
  terms_version text NOT NULL,
  marketing     boolean NOT NULL,
  status        text NOT NULL DEFAULT 'booked',   -- booked or cancelled
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS demo_bookings_slot ON demo_bookings (slot_start) WHERE status = 'booked';

-- Client accounts from "Get started" on the website (server/src/accounts.js).
CREATE TABLE IF NOT EXISTS clients (
  id            bigserial PRIMARY KEY,
  email         text NOT NULL UNIQUE,          -- lower case
  name          text NOT NULL,
  company       text NOT NULL,
  phone         text,
  password_hash text NOT NULL,                 -- scrypt
  terms_version text NOT NULL,
  marketing     boolean NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Sign-in tokens: only their SHA-256 is stored.
CREATE TABLE IF NOT EXISTS client_tokens (
  token_hash text PRIMARY KEY,
  client_id  bigint NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS client_tokens_client ON client_tokens (client_id);

-- A client's campaign setup. Status: draft, submitted, changes_requested, live.
CREATE TABLE IF NOT EXISTS client_campaigns (
  id           text PRIMARY KEY,
  client_id    bigint NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  status       text NOT NULL DEFAULT 'draft',
  setup        jsonb NOT NULL DEFAULT '{}',
  review_note  text,
  live_url     text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  reviewed_at  timestamptz
);
CREATE INDEX IF NOT EXISTS client_campaigns_client ON client_campaigns (client_id);
-- Client logo (PNG, JPEG or WebP, at most 300 KB), served by GET /logo/:id.
ALTER TABLE client_campaigns ADD COLUMN IF NOT EXISTS logo bytea;
ALTER TABLE client_campaigns ADD COLUMN IF NOT EXISTS logo_type text;
ALTER TABLE client_campaigns ADD COLUMN IF NOT EXISTS logo_at timestamptz;

-- Campaign images (PNG, JPEG or WebP): a page background, the scratch card's cover and the gift box
-- picture, served by GET /image/:id/:kind. client_campaigns.images keeps each one's type and time
-- ({"cover": {"type": "image/png", "at": "..."}}) so links can be built without reading the bytes.
ALTER TABLE client_campaigns ADD COLUMN IF NOT EXISTS images jsonb NOT NULL DEFAULT '{}';
CREATE TABLE IF NOT EXISTS campaign_images (
  campaign_id text NOT NULL REFERENCES client_campaigns (id) ON DELETE CASCADE,
  kind        text NOT NULL,
  bytes       bytea NOT NULL,
  type        text NOT NULL,
  at          timestamptz NOT NULL,
  PRIMARY KEY (campaign_id, kind)
);

-- Server-to-server postback (server/src/postback.js): the client's URL and signing secret, and one
-- row per delivery (a play, or a test the client sent from their account).
ALTER TABLE client_campaigns ADD COLUMN IF NOT EXISTS postback_url text;
ALTER TABLE client_campaigns ADD COLUMN IF NOT EXISTS postback_secret text;
CREATE TABLE IF NOT EXISTS postbacks (
  id           text PRIMARY KEY,                 -- pb_..., sent as Promoable-Delivery
  campaign_id  text NOT NULL,
  kind         text NOT NULL DEFAULT 'play',     -- play or test
  payload      jsonb NOT NULL,
  status       text NOT NULL DEFAULT 'pending',  -- pending, delivered, failed
  attempts     int NOT NULL DEFAULT 0,
  next_at      timestamptz NOT NULL DEFAULT now(),
  last_code    int,
  last_error   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz
);
CREATE INDEX IF NOT EXISTS postbacks_due ON postbacks (next_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS postbacks_campaign ON postbacks (campaign_id, created_at);

-- Self-serve launch (20 Dec 2026): the client launches without a review. On a live campaign,
-- changes to the game, prizes, chances, limits, dates or languages wait in "pending" for the team,
-- while the game keeps playing with "setup". Status: draft, live, paused (submitted and
-- changes_requested are older rows, which the client can launch).
ALTER TABLE client_campaigns ADD COLUMN IF NOT EXISTS pending jsonb;
ALTER TABLE client_campaigns ADD COLUMN IF NOT EXISTS pending_at timestamptz;
ALTER TABLE client_campaigns ADD COLUMN IF NOT EXISTS pending_note text;   -- the team's reason when it turned a change down
ALTER TABLE client_campaigns ADD COLUMN IF NOT EXISTS launched_at timestamptz;
ALTER TABLE client_campaigns ADD COLUMN IF NOT EXISTS paused_by text;      -- client or team, while paused

-- A client's public id, for their game links: <play>/embed/?client=<public_id>&game=<game id>
-- (20 Dec 2026). Existing accounts get one here; new ones at sign-up (accounts.js newClientId).
ALTER TABLE clients ADD COLUMN IF NOT EXISTS public_id text;
UPDATE clients SET public_id = 'cl_' || substr(md5(random()::text || id::text), 1, 10) WHERE public_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS clients_public_id ON clients (public_id);
