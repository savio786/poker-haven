-- Step 6: real accounts, rewards, notifications, admin settings.

-- Accounts
ALTER TABLE users ADD COLUMN is_guest INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN failed_logins INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN locked_until INTEGER;
ALTER TABLE users ADD COLUMN ban_reason TEXT;
UPDATE users SET is_guest = 1 WHERE email LIKE '%@guest.invalid';

-- One-time links for email verification and password reset (only the SHA-256 of the token is stored).
CREATE TABLE email_tokens (
  token_hash  TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('verify', 'reset')),
  expires_at  INTEGER NOT NULL,
  used_at     INTEGER,
  created_at  INTEGER NOT NULL
);
CREATE INDEX idx_email_tokens_user ON email_tokens(user_id, kind);

-- Notifications: ref_id makes each reminder go out once per user and tournament.
ALTER TABLE notifications ADD COLUMN ref_id TEXT;
CREATE UNIQUE INDEX idx_notifications_once ON notifications(user_id, kind, channel, ref_id);
ALTER TABLE notification_prefs ADD COLUMN weekly_enabled INTEGER NOT NULL DEFAULT 0;

-- Every email, sent or not: counts toward the daily cap and lets you see what went out.
CREATE TABLE outbox (
  id          TEXT PRIMARY KEY,
  user_id     TEXT,
  to_email    TEXT NOT NULL,
  subject     TEXT NOT NULL,
  text_body   TEXT NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('sent', 'logged', 'failed', 'capped')),
  error       TEXT,
  created_at  INTEGER NOT NULL
);
CREATE INDEX idx_outbox_created ON outbox(created_at);

-- Tournaments: prizes are awarded exactly once.
ALTER TABLE tournaments ADD COLUMN prizes_awarded_at INTEGER;

-- Admin-editable settings (the weekly tournament's day, time and format).
CREATE TABLE settings (
  key         TEXT PRIMARY KEY,
  value_json  TEXT NOT NULL,
  updated_at  INTEGER NOT NULL,
  updated_by  TEXT
);

-- Badge catalogue
INSERT OR IGNORE INTO badges (id, name, description, icon_key) VALUES
  ('champion',         'Champion',          'Won a tournament',                              'crown'),
  ('final-table',      'Final Table',       'Reached a final table',                         'table'),
  ('top-10',           'Top 10%',           'Finished in the top 10% of a tournament',       'star'),
  ('first-tournament', 'First Shuffle',     'Played your first tournament',                  'cards'),
  ('knockout-artist',  'Knockout Artist',   'Knocked out 3 or more players in one tournament', 'fist'),
  ('regular',          'Saturday Regular',  'Played 5 tournaments in one season',            'calendar');

-- Cosmetics: everyone has the classic set; the rest unlock with badges.
INSERT OR IGNORE INTO cosmetics (id, kind, name, asset_key) VALUES
  ('back-crimson',   'card_back',  'Crimson Classic', 'crimson'),
  ('back-midnight',  'card_back',  'Midnight Blue',   'midnight'),
  ('back-gold',      'card_back',  'Royal Gold',      'gold'),
  ('felt-crimson',   'table_felt', 'Crimson Felt',    'crimson'),
  ('felt-emerald',   'table_felt', 'Emerald Felt',    'emerald'),
  ('felt-sapphire',  'table_felt', 'Sapphire Felt',   'sapphire'),
  ('frame-none',     'chip_set',   'No Frame',        'none'),
  ('frame-gold',     'chip_set',   'Gold Frame',      'gold'),
  ('frame-diamond',  'chip_set',   'Diamond Frame',   'diamond');
