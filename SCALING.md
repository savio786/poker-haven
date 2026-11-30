# Scaling Poker Haven

## What runs where

| Piece | Cloudflare product | How it scales |
|---|---|---|
| Web app (HTML, JS, CSS) | Workers static assets | Served from Cloudflare's network. Free and unlimited, and asset requests don't count as Worker requests. |
| API (`/api/*`) | Worker | Runs wherever the player is. Each request is independent. |
| Each cash table | One `TableDO` Durable Object | One object per table. Tables don't share anything, so 10 tables or 1,000 tables work the same way. |
| Each tournament | One `TournamentDO` | It directs its own tables: seating, balancing and blinds. |
| Password hashing, fairness scan | `HeavyDO` (8 copies, plus one scanner) | Keeps CPU-heavy work off the Worker's 10 ms limit on the free plan. |
| Accounts, hand history, leaderboards | D1 (SQLite) | A single database. Fine into the millions of hands. |

## Free plan limits that matter

These are Cloudflare's daily free allowances. They reset at 00:00 UTC.

| Limit | Free allowance | What uses it here |
|---|---|---|
| Worker requests | 100,000 a day | API calls and WebSocket connections. Static files don't count. |
| Worker CPU | 10 ms per request | Normal API calls use 1–3 ms. Password hashing (about 20 ms) runs in `HeavyDO` for this reason. |
| Durable Object requests | 100,000 a day | Each socket connection counts as one request, and 20 incoming messages count as one. Keep-alive pings are answered automatically and don't wake the object. |
| **Durable Object duration** | **13,000 GB-s a day** | **The real ceiling.** A table is billed while it's awake: during a hand, and while its turn clock is running. That works out to about **25–28 table-hours a day** in total. |
| D1 rows written | 100,000 a day | About 25–40 rows per hand (the hand, its players, its actions), so roughly **2,500–4,000 hands a day**. |
| D1 rows read | 5 million a day | Leaderboards and profiles. Unlikely to be the limit. |
| D1 storage | 5 GB | Roughly 5–10 million hands. |
| Cron triggers | 5 per account | This app uses **none**. Your other Workers already use all five, so a Durable Object alarm runs the scheduler every 15 minutes instead. |

### What that means in players

| Scenario | Free plan |
|---|---|
| A weekly tournament of up to about **50–60 players** (6–7 tables for 3–4 hours), plus a few casual tables | ✅ Fits |
| A weekly tournament of about 100 players (11+ tables) | ⚠️ May run out of Durable Object time on the day |
| Several busy cash tables running all day, every day | ⚠️ Upgrade |

You'll know a limit was hit from errors in **Logs** or a failing uptime check. You can watch usage in the Cloudflare dashboard under **Workers & Pages → Overview** and **Storage & Databases → D1**.

## The upgrade: Workers Paid ($5 a month)

Upgrade in the dashboard under **Workers & Pages → Plans**. No code change is needed. You get:

- no daily request limit, and 30 s of CPU per request;
- **400,000 GB-s** of Durable Object time a month included, about 800+ table-hours, which covers a large weekly tournament plus daily cash games. After that it costs $12.50 per million GB-s;
- 1 million Durable Object requests a month included, then $0.15 per million;
- D1: 50 million rows written and 25 billion rows read a month included.

For a hobby-sized game this stays at the $5 minimum. The prices are from Cloudflare's Durable Objects pricing page as of November 2026, so check it before relying on them.

## Beyond that

If the game outgrows the paid plan:

1. **Hand history volume.** Move old hands (over 90 days) to R2 as compressed JSON files and keep only summaries in D1. The admin "open any hand" page would read from R2.
2. **Leaderboard reads.** Cache the season leaderboard for 60 seconds with the Cache API. It changes only when a tournament ends.
3. **Very large tournaments (500+ players).** `TournamentDO` is a single object. It handles hundreds of entrants comfortably, because each table runs in its own object. Past about 1,000 entrants, split the summary broadcast onto a separate object, so spectators don't load the director.
4. **Several regions.** Durable Objects are created near the first person to open them. A tournament could use a location hint (for example `enam` for eastern North America) so tables sit near most players.

## Why Docker, Kubernetes and Redis aren't needed

The original spec assumed one long-running Node server with Redis for shared state and BullMQ for jobs. Here:

- **Shared state:** each Durable Object is the single source of truth for one table or tournament, so there's nothing to keep in sync, and no Redis.
- **Scheduled jobs:** Durable Object alarms run the turn clocks and blind levels, and one more alarm runs the weekly scheduler every 15 minutes. There's no job queue.
- **Scaling and failover:** Cloudflare runs the code on its network and restarts objects on healthy machines. A table that moves picks up from its last saved state, and players' sockets reconnect.

A Docker setup would add a server to patch, a database to back up and a bill, with nothing gained at this size. If you ever leave Cloudflare, the poker engine (`packages/engine`) is plain TypeScript with no dependencies and runs anywhere Node runs.
