# Poker Haven

Browser Texas Hold'em with a weekly play-money tournament. Free to play, no real money.
Runs entirely on Cloudflare's free plan: Workers, Durable Objects, D1, static assets.

```
packages/engine   Rules engine: pure TypeScript, 72 tests                         (step 2)
apps/worker       Worker API, table + tournament Durable Objects, 37 tests         (steps 3, 5)
apps/web          React + Tailwind table, lobby and tournament screens, 7 tests   (steps 4, 5)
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
npm test                                       # all 116 tests
npm run smoke -w @poker-haven/worker           # 15 live end-to-end checks against :8787
node apps/worker/scripts/tournament-sim.mjs http://localhost:8787 50   # 50 bots play a whole tournament (22 checks)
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
npm run db:migrate:remote
npx wrangler secret put JWT_SECRET         # paste 64 random hex characters
                                           # (do NOT set DEV_TOOLS in production)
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

## Not yet (step 6)

- Prizes (badges, points, cosmetics) and the season leaderboard.
- The admin panel (create, edit or cancel tournaments; the `cancel` RPC already exists) and reminder emails.
- Real accounts (email/password, Google) and a chip wallet. Buy-ins are free for now.
