# Poker Haven

Browser Texas Hold'em with a weekly play-money tournament. Free to play, no real money.
Runs entirely on Cloudflare's free plan: Workers, Durable Objects, D1, static assets.

```
packages/engine   Rules engine: pure TypeScript, 72 tests                                   (step 2)
apps/worker       Worker API, table + tournament Durable Objects, accounts, rewards,
                  notifications, admin, fairness checks, 50 tests                            (steps 3, 5, 6)
apps/web          React + Tailwind: lobby, table, tournaments, profile, leaderboard, admin   (steps 4-6)
```

## Run it locally

```bash
npm install
cp apps/worker/.dev.vars.example apps/worker/.dev.vars   # then put a long random JWT_SECRET in it
npm run db:migrate:local -w @poker-haven/worker          # creates the local D1 database
npm run dev:api                                          # builds the UI, serves everything on http://localhost:8787
```

Open http://localhost:8787 in two browser windows (or one normal and one private window). Sign in as a guest in each, pick the same table, and click an empty seat. A hand starts about 2.5 seconds after the second player sits.

While working on the UI, run `npm run dev:api` in one terminal and `npm run dev:web` in another, then open http://localhost:5173. The UI reloads instantly, and API and socket calls are passed through to the Worker.

```bash
npm test                                       # all 129 tests
npm run smoke -w @poker-haven/worker           # 15 live end-to-end checks against :8787
node apps/worker/scripts/tournament-sim.mjs http://localhost:8787 50   # 50 bots play a whole tournament (22 checks)
node apps/worker/scripts/step6-check.mjs http://localhost:8787         # accounts, prizes, emails, admin, flags (41 checks)
```

### Try a tournament locally

`DEV_TOOLS=1` in `.dev.vars` turns on a helper that creates a quick test tournament:

```bash
curl -X POST localhost:8787/api/v1/dev/tournaments -H 'content-type: application/json' \
  -d '{"name":"Test Cup","startsInSec":120,"levelSec":120}'          # prints {"id":"dev-…"}
node apps/worker/scripts/bots.mjs dev-… 7                          # 7 bots register and play
```

Open http://localhost:8787 and register from the lobby. When it starts, your table opens by itself. `POST /api/v1/dev/run-scheduler` creates next Saturday's weekly tournament straight away; in production the cron trigger does this every 15 minutes.
```

## Deploy to Cloudflare (free plan)

```bash
cd apps/worker
npx wrangler login
npx wrangler d1 create poker-haven         # copy the database_id into wrangler.jsonc
npm run db:migrate:remote                  # applies all migrations (0001-0003)
npx wrangler secret put JWT_SECRET         # paste 64 random hex characters
                                           # (do NOT set DEV_TOOLS in production)
# then set APP_URL, EMAIL_FROM and ADMIN_EMAILS in wrangler.jsonc "vars" (see the comments there),
# and add the optional secrets below.
cd ../.. && npm run deploy                 # builds the UI, deploys Worker + UI together
npm run smoke -w @poker-haven/worker -- https://poker-haven.<you>.workers.dev
```

To serve it at poker.sedigitaltransformation.com, add a custom domain for the Worker in the Cloudflare dashboard (Workers & Pages → poker-haven → Settings → Domains & Routes).

## The table UI (apps/web)

- **Lobby:** guest sign-in ("free chips on your first sign-in") and the table list, with bomb-pot tables tagged.
- **Table:** an oval crimson felt with a gold rail, in front of an original night-skyline lounge. An illustrated dealer stands at the top of the table, and all the artwork is SVG drawn in code.
- **Seats:** you always sit at the bottom centre. Each seat shows a generated avatar (no photos), a countdown ring that turns purple when the time bank is in use, the stack, the last action, and "Sitting out" or "offline" when relevant. Empty seats open a buy-in dialog.
- **Animation:** cards are dealt from the dealer, board cards flip in, bets pop, and the pot pulses when bets are gathered. Winners glow, show a "+chips" float, and their five best cards are highlighted.
- **Action bar:** Fold, Check or Call, and Bet or Raise, plus a slider with Min, ½ Pot, ¾ Pot, Pot and All-in presets, ± buttons and an amount box. Keyboard shortcuts are F, C and R. A "Check / Fold when it's my turn" box is available while you wait.
- **Extras:** a hand history panel with a line for each action and the deck fingerprint for the fairness check, a Show cards button, and a sound toggle. Sounds are made in the browser, so there are no audio files to download.
- **Layout:** desktop and tablet use a wide table. Phones in portrait get a tall table with full-width buttons.
- **Reconnects:** the app reconnects automatically and asks only for the messages it missed. A banner shows while it reconnects.

## How a table works (apps/worker)

- The browser signs in (`POST /api/v1/guest`) and gets a session token.
- It asks for a socket ticket (`POST /api/v1/ws-ticket`), which lasts 30 seconds, works once, and is bound to one table.
- It opens `/api/v1/tables/:id/ws?ticket=…`. The Worker checks the ticket and passes the socket to that table's Durable Object.
- `TableDO` holds the sockets using the hibernation API. It keeps one alarm for the turn clock, the next hand, and freeing the seats of players who stopped playing, and it saves its state before sending anything out.
- `TableRoom` (`src/room.ts`) holds all the table logic and is tested on its own without Cloudflare.
- Every finished hand is written to D1 with every action and how long it took.

## The weekly tournament (step 5)

- **Schedule:** a cron trigger every 15 minutes makes sure next Saturday's "Saturday Night Haven" exists, starting at 8 PM America/New_York; daylight saving is handled. Registration opens 7 days before.
- **The director:** each tournament has its own `TournamentDO`, which runs:
  - registration, unregistration, and late registration through level 6;
  - the blind clock: 10-minute levels, a big-blind ante from level 5, a 5-minute break every 6 levels, and each player's time bank topped up every level;
  - the seat draw over as few tables as possible;
  - balancing after every hand: the next big blind moves first, only between hands;
  - breaking tables as players are knocked out, and announcing the final table;
  - finishing places: two players out in the same hand are ranked by the stack they started it with, and equal stacks tie. Places stay correct when late registration grows the field.
- **Tournament tables:** these are ordinary `TableDO`s in tournament mode. The director seats everyone, players who sit out still post blinds and fold, and each hand is reported to the director before the next is dealt.
- **Pure rules:** all of these rules live in `src/director.ts` and are unit-tested.
- **Results in D1:** `tournaments` (status, level), `tournament_entries` (table, seat, finishing place, who knocked you out and in which hand) and `tables`.
- **Screens:**
  - Lobby cards with a countdown and one-tap registration.
  - A tournament page with the clock, stats, players/standings, blind structure and the list of tables you can watch.
  - On your table: a bar showing the level, blinds, time left, players left, average stack and your rank.
  - When you're moved, you're switched to the new table automatically.
  - A "You finished 14th" or "Champion!" message when your tournament ends.

## Accounts, rewards, notifications and admin (step 6)

**Accounts.** Email and password (PBKDF2-SHA256, 100k iterations), 18+ confirmation, email verification and password-reset links (single use; only their hash is stored), and a 15-minute lock after 5 wrong passwords. Guests can add an email later and keep their id, results and badges. Google sign-in switches on when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set. Accounts listed in `ADMIN_EMAILS` become admins.

**Prizes and seasons.** When a tournament ends, players get points and badges, awarded exactly once (a cron retries if anything fails):

- **Points:** 5 for taking part, plus 100 × √(players ÷ place) for the top 15% (at least the top 3), so bigger fields are worth more.
- **Badges:** Champion, Final Table, Top 10%, First Shuffle, Knockout Artist (3+ knockouts) and Saturday Regular (5 events in a season).
- **Cosmetics:** badges unlock card backs (Midnight Blue, Royal Gold), felts (Emerald, Sapphire) and avatar frames (Gold, Diamond). Card back and felt change your own view; your frame shows to your table.
- **Seasons:** each season is a calendar quarter, with a leaderboard at `#/leaderboard`.

**Notifications.** In-app notices sit behind a bell in the header. Emails go out through Resend:

- registration opening (opt-in);
- "starting in about an hour" for players who registered;
- results for players who scored points or a badge.

Each email goes out once, every email has a signed unsubscribe link, and a daily cap (`EMAIL_DAILY_CAP`, default 90) keeps you inside Resend's free 100 a day. Without `RESEND_API_KEY`, emails are only recorded in the `outbox` table (and at `/api/v1/dev/outbox` locally).

**Admin panel (`#/admin`).** Everything here is written to the audit log:

- an overview;
- create, edit and cancel tournaments, including a level-by-level blind-structure editor;
- weekly settings (day, time, time zone, format);
- re-award prizes;
- fairness flags with dismiss or ban;
- player search with ban, unban and make admin;
- hand lookup with every player's cards and the deck reveal, for disputes;
- the audit log and recent emails.

**Fairness checks** run every hour (cron `5 * * * *`) and on demand. They flag:

- players who share an IP address and sat at the same table for 3+ hands;
- chip dumping: repeatedly folding 40%+ of your stack to the same opponent;
- robot-like timing: 40+ actions with almost no variation in speed.

Flags are hints for a person to review; nothing is banned automatically.

### Optional secrets for production

| What | How |
| --- | --- |
| Reminder and result emails | Create a free account at resend.com, verify your domain (e.g. sedigitaltransformation.com), then `npx wrangler secret put RESEND_API_KEY` and set `EMAIL_FROM` |
| Google sign-in | Google Cloud Console → APIs & Services → Credentials → OAuth client ID (Web). Authorised redirect URI: `https://<your domain>/api/v1/auth/google/callback`. Put the client ID in `GOOGLE_CLIENT_ID`; `npx wrangler secret put GOOGLE_CLIENT_SECRET` |
| Your admin account | Add your email to `ADMIN_EMAILS`, then sign up or sign in with it |

## Not yet

- A play-chip wallet for ring games: buy-ins are free for now. Tournaments don't need one.
- Step 7: the deployment plan (Docker, CI/CD, scaling).
