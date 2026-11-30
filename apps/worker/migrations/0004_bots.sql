-- House bots for cash tables. They need user rows because hand history refers to users.
-- Their names end in "(bot)": real names can't contain brackets, so they never clash.
ALTER TABLE users ADD COLUMN is_bot INTEGER NOT NULL DEFAULT 0;

INSERT OR IGNORE INTO users (id, email, display_name, is_guest, is_bot, chip_balance, created_at) VALUES
  ('bot-1', 'bot-1@bots.invalid', 'Ace (bot)',        1, 1, 0, 0),
  ('bot-2', 'bot-2@bots.invalid', 'Lucky Lou (bot)',  1, 1, 0, 0),
  ('bot-3', 'bot-3@bots.invalid', 'Rocky (bot)',      1, 1, 0, 0),
  ('bot-4', 'bot-4@bots.invalid', 'Maverick (bot)',   1, 1, 0, 0),
  ('bot-5', 'bot-5@bots.invalid', 'Duchess (bot)',    1, 1, 0, 0),
  ('bot-6', 'bot-6@bots.invalid', 'Chipper (bot)',    1, 1, 0, 0),
  ('bot-7', 'bot-7@bots.invalid', 'River Rat (bot)',  1, 1, 0, 0),
  ('bot-8', 'bot-8@bots.invalid', 'Professor (bot)',  1, 1, 0, 0);
