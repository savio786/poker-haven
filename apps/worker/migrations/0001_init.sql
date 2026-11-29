-- Poker Haven schema (step 1). Ids are TEXT (UUID/ULID), times are Unix ms, chips are INTEGER.
-- ============ Accounts & auth ============
CREATE TABLE users (
  id              TEXT PRIMARY KEY,
  email           TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email_verified  INTEGER NOT NULL DEFAULT 0,
  password_hash   TEXT,
  display_name    TEXT NOT NULL UNIQUE COLLATE NOCASE,
  avatar_id       TEXT REFERENCES cosmetics(id),
  role            TEXT NOT NULL DEFAULT 'player' CHECK (role IN ('player','admin')),
  confirmed_18    INTEGER NOT NULL DEFAULT 0,
  chip_balance    INTEGER NOT NULL DEFAULT 20000 CHECK (chip_balance >= 0),
  last_refill_at  INTEGER,
  banned_at       INTEGER,
  created_at      INTEGER NOT NULL
);

CREATE TABLE oauth_accounts (
  provider          TEXT NOT NULL CHECK (provider IN ('google')),
  provider_user_id  TEXT NOT NULL,
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (provider, provider_user_id)
);

CREATE TABLE refresh_tokens (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  INTEGER NOT NULL,
  revoked_at  INTEGER,
  ip_hash     TEXT,
  user_agent  TEXT,
  created_at  INTEGER NOT NULL
);

CREATE TABLE user_ips (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ip_hash     TEXT NOT NULL,
  first_seen  INTEGER NOT NULL,
  last_seen   INTEGER NOT NULL,
  PRIMARY KEY (user_id, ip_hash)
);
CREATE INDEX idx_user_ips_ip ON user_ips(ip_hash);

-- ============ Play chips & tickets ============
CREATE TABLE chip_ledger (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id),
  delta       INTEGER NOT NULL,
  reason      TEXT NOT NULL CHECK (reason IN ('signup','daily_refill','ring_buyin','ring_cashout','sng_buyin','sng_prize','admin_adjust')),
  ref_id      TEXT,
  created_at  INTEGER NOT NULL
);
CREATE INDEX idx_ledger_user ON chip_ledger(user_id, created_at);

CREATE TABLE tickets (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users(id),
  source         TEXT NOT NULL CHECK (source IN ('sng_finish','admin_grant','season_reward')),
  status         TEXT NOT NULL DEFAULT 'unused' CHECK (status IN ('unused','used','expired')),
  tournament_id  TEXT REFERENCES tournaments(id),
  expires_at     INTEGER,
  created_at     INTEGER NOT NULL
);
CREATE INDEX idx_tickets_user ON tickets(user_id, status);

-- ============ Seasons, structures, tournaments ============
CREATE TABLE seasons (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  starts_at  INTEGER NOT NULL,
  ends_at    INTEGER NOT NULL
);

CREATE TABLE blind_structures (
  id    TEXT PRIMARY KEY,
  name  TEXT NOT NULL
);

CREATE TABLE blind_levels (
  structure_id  TEXT NOT NULL REFERENCES blind_structures(id) ON DELETE CASCADE,
  level         INTEGER NOT NULL,
  small_blind   INTEGER NOT NULL,
  big_blind     INTEGER NOT NULL,
  ante          INTEGER NOT NULL DEFAULT 0,
  duration_sec  INTEGER NOT NULL DEFAULT 600,
  is_break      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (structure_id, level)
);

CREATE TABLE tournaments (
  id                 TEXT PRIMARY KEY,
  name               TEXT NOT NULL,
  season_id          TEXT REFERENCES seasons(id),
  structure_id       TEXT NOT NULL REFERENCES blind_structures(id),
  status             TEXT NOT NULL DEFAULT 'scheduled'
                     CHECK (status IN ('scheduled','registering','late_reg','running','paused','finished','cancelled')),
  entry_type         TEXT NOT NULL DEFAULT 'free' CHECK (entry_type IN ('free','ticket')),
  starting_stack     INTEGER NOT NULL DEFAULT 10000,
  table_size         INTEGER NOT NULL DEFAULT 9,
  max_players        INTEGER NOT NULL DEFAULT 500,
  min_players        INTEGER NOT NULL DEFAULT 2,
  late_reg_levels    INTEGER NOT NULL DEFAULT 6,
  reg_opens_at       INTEGER NOT NULL,
  starts_at          INTEGER NOT NULL,
  started_at         INTEGER,
  finished_at        INTEGER,
  current_level      INTEGER,
  recurrence_rule    TEXT,
  created_by         TEXT REFERENCES users(id),
  created_at         INTEGER NOT NULL
);
CREATE INDEX idx_tournaments_status ON tournaments(status, starts_at);

CREATE TABLE tournament_entries (
  tournament_id          TEXT NOT NULL REFERENCES tournaments(id),
  user_id                TEXT NOT NULL REFERENCES users(id),
  status                 TEXT NOT NULL DEFAULT 'registered'
                         CHECK (status IN ('registered','unregistered','playing','eliminated','winner')),
  ticket_id              TEXT REFERENCES tickets(id),
  table_id               TEXT REFERENCES tables(id),
  seat                   INTEGER,
  finish_position        INTEGER,
  eliminated_at          INTEGER,
  eliminated_by_user_id  TEXT REFERENCES users(id),
  eliminated_in_hand_id  TEXT REFERENCES hands(id),
  points_awarded         INTEGER NOT NULL DEFAULT 0,
  registered_at          INTEGER NOT NULL,
  PRIMARY KEY (tournament_id, user_id)
);
CREATE INDEX idx_entries_finish ON tournament_entries(tournament_id, finish_position);

CREATE TABLE prize_rules (
  tournament_id  TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  place_from     INTEGER NOT NULL,
  place_to       INTEGER NOT NULL,
  points         INTEGER NOT NULL DEFAULT 0,
  badge_id       TEXT REFERENCES badges(id),
  cosmetic_id    TEXT REFERENCES cosmetics(id),
  PRIMARY KEY (tournament_id, place_from)
);

-- ============ Tables & hands (audit trail) ============
CREATE TABLE tables (
  id             TEXT PRIMARY KEY,
  kind           TEXT NOT NULL CHECK (kind IN ('tournament','ring','sng')),
  tournament_id  TEXT REFERENCES tournaments(id),
  table_no       INTEGER,
  seats          INTEGER NOT NULL DEFAULT 9,
  small_blind    INTEGER,
  big_blind      INTEGER,
  status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','running','broken','closed')),
  created_at     INTEGER NOT NULL,
  closed_at      INTEGER
);

CREATE TABLE hands (
  id               TEXT PRIMARY KEY,
  table_id         TEXT NOT NULL REFERENCES tables(id),
  tournament_id    TEXT REFERENCES tournaments(id),
  hand_no          INTEGER NOT NULL,
  level            INTEGER,
  button_seat      INTEGER NOT NULL,
  small_blind      INTEGER NOT NULL,
  big_blind        INTEGER NOT NULL,
  ante             INTEGER NOT NULL DEFAULT 0,
  deck_commitment  TEXT NOT NULL,
  deck_reveal      TEXT,
  board            TEXT,
  pots_json        TEXT,
  started_at       INTEGER NOT NULL,
  ended_at         INTEGER,
  UNIQUE (table_id, hand_no)
);
CREATE INDEX idx_hands_tournament ON hands(tournament_id, started_at);

CREATE TABLE hand_players (
  hand_id      TEXT NOT NULL REFERENCES hands(id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES users(id),
  seat         INTEGER NOT NULL,
  start_stack  INTEGER NOT NULL,
  end_stack    INTEGER NOT NULL,
  hole_cards   TEXT NOT NULL,
  showed       INTEGER NOT NULL DEFAULT 0,
  net          INTEGER NOT NULL,
  PRIMARY KEY (hand_id, user_id)
);
CREATE INDEX idx_hand_players_user ON hand_players(user_id);

CREATE TABLE hand_actions (
  hand_id    TEXT NOT NULL REFERENCES hands(id) ON DELETE CASCADE,
  seq        INTEGER NOT NULL,
  street     TEXT NOT NULL CHECK (street IN ('preflop','flop','turn','river')),
  user_id    TEXT REFERENCES users(id),
  action     TEXT NOT NULL CHECK (action IN ('post_sb','post_bb','post_ante','post_bomb','fold','check','call','bet','raise','all_in','timeout_fold','timeout_check')),
  amount     INTEGER NOT NULL DEFAULT 0,
  to_amount  INTEGER,
  ms_to_act  INTEGER,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (hand_id, seq)
);

-- ============ Rewards & leaderboards ============
CREATE TABLE badges (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT,
  icon_key    TEXT NOT NULL
);

CREATE TABLE cosmetics (
  id        TEXT PRIMARY KEY,
  kind      TEXT NOT NULL CHECK (kind IN ('avatar','card_back','table_felt','chip_set')),
  name      TEXT NOT NULL,
  asset_key TEXT NOT NULL
);

CREATE TABLE user_badges (
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  badge_id       TEXT NOT NULL REFERENCES badges(id),
  tournament_id  TEXT REFERENCES tournaments(id),
  awarded_at     INTEGER NOT NULL,
  PRIMARY KEY (user_id, badge_id, tournament_id)
);

CREATE TABLE user_cosmetics (
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cosmetic_id  TEXT NOT NULL REFERENCES cosmetics(id),
  equipped     INTEGER NOT NULL DEFAULT 0,
  awarded_at   INTEGER NOT NULL,
  PRIMARY KEY (user_id, cosmetic_id)
);

CREATE TABLE season_standings (
  season_id      TEXT NOT NULL REFERENCES seasons(id),
  user_id        TEXT NOT NULL REFERENCES users(id),
  points         INTEGER NOT NULL DEFAULT 0,
  events_played  INTEGER NOT NULL DEFAULT 0,
  wins           INTEGER NOT NULL DEFAULT 0,
  best_finish    INTEGER,
  updated_at     INTEGER NOT NULL,
  PRIMARY KEY (season_id, user_id)
);
CREATE INDEX idx_standings_rank ON season_standings(season_id, points DESC);

-- ============ Fairness, audit, notifications ============
CREATE TABLE risk_flags (
  id             TEXT PRIMARY KEY,
  kind           TEXT NOT NULL CHECK (kind IN ('same_ip','chip_dump','soft_play','timing_bot','multi_account')),
  user_ids_json  TEXT NOT NULL,
  tournament_id  TEXT REFERENCES tournaments(id),
  hand_id        TEXT REFERENCES hands(id),
  score          REAL NOT NULL,
  evidence_json  TEXT,
  status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','dismissed','actioned')),
  reviewed_by    TEXT REFERENCES users(id),
  created_at     INTEGER NOT NULL
);
CREATE INDEX idx_flags_open ON risk_flags(status, created_at);

CREATE TABLE audit_log (
  id             TEXT PRIMARY KEY,
  actor_user_id  TEXT REFERENCES users(id),
  action         TEXT NOT NULL,
  target_type    TEXT NOT NULL,
  target_id      TEXT,
  details_json   TEXT,
  ip_hash        TEXT,
  created_at     INTEGER NOT NULL
);
CREATE INDEX idx_audit_target ON audit_log(target_type, target_id);

CREATE TABLE notifications (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('reg_open','starts_soon','started','eliminated','result','badge','system')),
  payload_json TEXT,
  channel      TEXT NOT NULL CHECK (channel IN ('in_app','email','push')),
  sent_at      INTEGER,
  read_at      INTEGER,
  created_at   INTEGER NOT NULL
);
CREATE INDEX idx_notifications_user ON notifications(user_id, read_at);

CREATE TABLE notification_prefs (
  user_id       TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  email_enabled INTEGER NOT NULL DEFAULT 1,
  push_enabled  INTEGER NOT NULL DEFAULT 0,
  push_sub_json TEXT
);
