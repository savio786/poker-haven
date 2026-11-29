# Poker Haven

Browser Texas Hold'em with a weekly play-money tournament. Free to play, no real money.
Runs entirely on Cloudflare's free plan: Workers, Durable Objects, D1, static assets.

```
packages/engine   Rules engine: pure TypeScript, 72 tests            (step 2)
apps/worker       Worker API + one Durable Object per table, 16 tests (step 3)
apps/web          React + Tailwind table UI, 6 tests                  (step 4)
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
npm test                                       # all 94 tests
npm run smoke -w @poker-haven/worker           # 15 live end-to-end checks against :8787
```

## Deploy to Cloudflare (free plan)

```bash
cd apps/worker
npx wrangler login
npx wrangler d1 create poker-haven         # copy the database_id into wrangler.jsonc
npm run db:migrate:remote
npx wrangler secret put JWT_SECRET         # paste 64 random hex characters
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

## Not yet (later steps)

- Real accounts (email/password, Google) and a chip wallet. Buy-ins are free for now.
- Tournaments, table balancing and the blind clock (step 5).
- Leaderboards, admin panel and notifications (step 6).
