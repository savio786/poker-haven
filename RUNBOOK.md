# Poker Haven runbook

What to do when something goes wrong. Each problem is a short, numbered checklist.

Where to look:

- **Health:** https://poker.sedigitaltransformation.com/api/v1/health. You get `200` when everything is fine and `503` when something is wrong. The JSON response says what.
- **Logs:** in the Cloudflare dashboard, go to **Workers & Pages → poker-haven → Logs**. You can also run `npx wrangler tail --format pretty` from `apps/worker`, which needs `npx wrangler login` the first time.
- **Admin panel:** https://poker.sedigitaltransformation.com/#/admin, signed in with an email listed in `ADMIN_EMAILS`.

Every admin action is recorded under **Admin → Audit log**.

---

## The site is down or erroring right after a deploy

1. Roll back first and investigate after. Go to **GitHub → Actions → Rollback → Run workflow**. Leave **version** empty to go back one version, give a reason, and run it. It takes about a minute.
2. Confirm the health check passes again.
3. Look at the failing version's logs in Cloudflare. Fix the problem on a branch, open a pull request, let CI pass, then merge.

What a rollback does and doesn't cover:

- A rollback restores the **code only**. Database migrations that already ran stay in place, so write migrations that only add things (new tables or columns), never rename or drop. Older code then keeps working with the newer database.
- If a migration itself was wrong, see *Restore the database* below.
- Live tables survive a deploy or rollback. Players' sockets reconnect, and the game resumes from the last saved state.

## The health check says `"database": "unreachable"`

This is usually a short D1 incident. Check https://www.cloudflarestatus.com.

If it lasts more than about 15 minutes, set a notice on the main site. Games in progress keep running, because table state lives in the Durable Objects. Only sign-ins, profiles and saving hand history fail.

## The health check says `"jwtSecret": false`

The sign-in key couldn't be read. With no `JWT_SECRET` set, the app makes its own and keeps it in the database (`"jwtSource": "generated"`), so this almost always means the database is unreachable too. See the entry above.

## Restore the database

D1 **Time Travel** keeps point-in-time restore for the last 30 days on Cloudflare's side.

```bash
cd apps/worker
npx wrangler d1 time-travel info poker-haven                                # see the current bookmark
npx wrangler d1 time-travel restore poker-haven --timestamp=2026-12-01T18:00:00Z
```

The restore replaces the whole database. Anything written after that moment is lost, so pick the latest safe time.

There is also a nightly SQL export. Go to **Actions → Nightly database backup**, open a run, and download the artifact. To load it into a scratch database for inspection:

```bash
gunzip poker-haven-2026-12-01.sql.gz
npx wrangler d1 create poker-haven-restore-check
npx wrangler d1 execute poker-haven-restore-check --remote --file poker-haven-2026-12-01.sql
```

## Cancel or fix a tournament

- **Cancel:** go to **Admin → Tournaments**, find the tournament, and click **Cancel**. Give a reason: anyone on the tournament page sees it at once, and all its tables close. No email or bell notice goes out, so post a note on the site if players need to know. Prizes and season points are not awarded for a cancelled tournament.
- **Wrong blinds or start time, before it starts:** edit it in **Admin → Tournaments**. Blind levels can't go down from one level to the next.
- **The weekly schedule is wrong:** change the day, time and blinds in **Admin → Weekly settings**. Weeks that haven't been created yet use the new settings. A week already on the schedule keeps its old settings until you edit or cancel it.
- **Prizes didn't arrive after a finish:** the scheduler retries every 15 minutes. Prizes can't be paid twice, because a second award is refused.

## A player is cheating or abusive

1. Look at **Admin → Fairness flags**. The hourly scan raises three kinds of flag:
   - very regular, bot-like timing;
   - accounts on the same network that often sit together;
   - one player repeatedly losing chips to the same other player.

   A flag is a lead to investigate, not proof.
2. Open their recent hands in **Admin → Hands**. You see every player's cards there, for disputes.
3. To ban someone, go to **Admin → Players**, open the player, and click **Ban** with a reason. From that moment, every request they make is refused and they can't join or rejoin a table. A table they are already connected to keeps them until their connection drops; after that they can't reconnect. **Unban** reverses it.
4. Mark the flag **Actioned** or **Dismissed** so the list stays useful.

The game uses play chips only, with no money involved. The worst outcome of cheating is an unfair leaderboard, so a ban plus an apology to affected players is usually enough.

## Emails aren't arriving

1. Look at **Admin → Emails**. It lists every email and its status:
   - `sent`: sent through Resend.
   - `logged`: `RESEND_API_KEY` isn't set, so the email was only recorded.
   - `capped`: today's limit was reached.
   - `failed`: Resend refused it. The error is shown.
2. **Capped:** the default limit is 90 emails a day (`EMAIL_DAILY_CAP` in `apps/worker/wrangler.jsonc`), which keeps you under Resend's free 100 a day. The count resets at midnight UTC. Raise the limit only after moving to a paid Resend plan.
3. **Failed with a domain error:** the `EMAIL_FROM` domain must be verified in Resend (**Domains**, with the DNS records added in Cloudflare).
4. Players can turn email off in their profile, and every email has an unsubscribe link. A missing email may simply be someone's choice.

## The weekly tournament wasn't created

The scheduler runs from a Durable Object alarm every 15 minutes. It books its next run itself, and any API request (including the 30-minute uptime check) restarts it if it ever stopped. If next week's tournament is missing:

1. Open **Admin → Weekly settings** and check the weekly tournament is turned on.
2. Open https://poker.sedigitaltransformation.com/api/v1/health once. That restarts the clock if it had stopped, and the tournament appears within a few seconds.
3. Look in **Logs** for errors mentioning `clock`.

## The free plan's daily limits were hit

Symptoms:

- **Error 1027:** the Worker's 100,000 requests per day were used up.
- **Errors about Durable Object or D1 limits** in the logs.

The limits reset at 00:00 UTC. For a fix that lasts, see SCALING.md. The usual answer is the $5 a month Workers Paid plan.

## Rotate a secret

- **Cloudflare API token:** create a new token (DEPLOY.md, step 2), update `CLOUDFLARE_API_TOKEN` in GitHub, and then delete the old token in Cloudflare.
- **Resend or Google:** update the value in GitHub and run **Actions → Deploy → Run workflow**.
- **The sign-in key:** changing it signs everyone out and breaks unsubscribe links in emails already sent. Do it only if it leaked. If you set `JWT_SECRET` in GitHub, change it there and redeploy. If the app generated its own, delete the `jwt_secret` row from the `settings` table (`npx wrangler d1 execute poker-haven --remote --command "DELETE FROM settings WHERE key = 'jwt_secret'"`); a new one is made on the next request.

## Things that must never happen in production

- **`DEV_TOOLS=1`.** It turns on the `/api/v1/dev/*` test routes. CI fails if it appears in `wrangler.jsonc`. Never add it as a Cloudflare secret either.
- **Committing `.dev.vars`.** It holds local secrets and is gitignored.
- **Real money.** Chips have no cash value, and prizes are badges, points and cosmetics. Keep it that way. Real-money poker needs gambling licences.
