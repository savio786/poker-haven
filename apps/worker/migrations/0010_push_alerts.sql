-- Alerts on players' phones and computers (Web Push), without any paid service.
-- Each browser that turns alerts on gives us a subscription; we "ring" it, and the
-- game's service worker then fetches the message text from push_outbox.
CREATE TABLE push_subs (
  endpoint     TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id),
  created_at   INTEGER NOT NULL,
  last_sent_at INTEGER
);
CREATE INDEX idx_push_subs_user ON push_subs(user_id);

CREATE TABLE push_outbox (
  endpoint    TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  link        TEXT,
  tag         TEXT,
  created_at  INTEGER NOT NULL
);

-- When we last told a player their mega spin was ready, so each spin is announced once.
ALTER TABLE user_bonus ADD COLUMN spin_push_at INTEGER;
