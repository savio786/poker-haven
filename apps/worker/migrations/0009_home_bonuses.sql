-- Spade Haven-style start page: free coin bonuses, invites, avatars, player-made tables, lobby presence.

-- Free bonuses (one row per player, created on first use).
CREATE TABLE user_bonus (
  user_id        TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  last_spin      INTEGER NOT NULL DEFAULT 0,   -- ms; the wheel can be spun every 4 hours
  last_hourly    INTEGER NOT NULL DEFAULT 0,   -- ms; +100 coins every hour
  daily_day      TEXT,                         -- UTC date of the last daily claim (YYYY-MM-DD)
  daily_streak   INTEGER NOT NULL DEFAULT 0    -- days in a row, 1..7
);

-- Every coin grant, so admins can see where coins came from.
CREATE TABLE coin_grants (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,                    -- spin | hourly | daily | invite | invited
  amount     INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX coin_grants_user ON coin_grants (user_id, created_at);

-- Invites: each player gets a short code; a new player who signs up with it is linked to the inviter.
ALTER TABLE users ADD COLUMN invite_code TEXT;
CREATE UNIQUE INDEX users_invite_code ON users (invite_code) WHERE invite_code IS NOT NULL;
ALTER TABLE users ADD COLUMN referred_by TEXT;

-- The player's chosen picture (a key like 'c07' for /avatars/c07.webp); NULL = initials.
ALTER TABLE users ADD COLUMN avatar TEXT;

-- Tables players create from the lobby, each named after a city.
CREATE TABLE custom_tables (
  id          TEXT PRIMARY KEY,                -- c-<city>-<code>
  name        TEXT NOT NULL,
  city        TEXT NOT NULL,
  small_blind INTEGER NOT NULL,
  big_blind   INTEGER NOT NULL,
  max_seats   INTEGER NOT NULL,
  min_buy_in  INTEGER NOT NULL,
  max_buy_in  INTEGER NOT NULL,
  created_by  TEXT NOT NULL REFERENCES users(id),
  created_at  INTEGER NOT NULL
);
CREATE INDEX custom_tables_created ON custom_tables (created_at);

-- Who is sitting where, written by each table as people sit and leave, so the lobby can draw it.
CREATE TABLE table_presence (
  table_id   TEXT PRIMARY KEY,
  seats_json TEXT NOT NULL,                    -- [{seat, userId, name, bot, avatar, stack}]
  hand_no    INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
