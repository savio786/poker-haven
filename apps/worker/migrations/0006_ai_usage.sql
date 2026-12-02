-- Daily count of AI coach calls, to stay well inside Cloudflare's free Workers AI allowance.
CREATE TABLE ai_usage (
  day     TEXT NOT NULL,          -- UTC date, e.g. 2026-12-02
  user_id TEXT NOT NULL,
  calls   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, user_id)
);
