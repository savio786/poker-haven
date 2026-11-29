# Deploying Poker Haven

Poker Haven runs on Cloudflare's free plan as one Worker with:

- the web app (static files),
- the API,
- three Durable Object classes: tables, tournaments, and a small helper for CPU-heavy work,
- one D1 database.

GitHub Actions tests every change and deploys `main` to **https://poker.sedigitaltransformation.com**.

There are no servers or containers to run, and no Docker. The reasons are under "Why no Docker" at the end.

---

## One-time setup (about 15 minutes)

### 1. Create the GitHub repository

1. Go to https://github.com/new while signed in as **savio786**.
2. For **Repository name**, enter `poker-haven`.
3. Choose **Private** or Public. Both work, and Actions minutes are free for public repos.
4. Leave "Add a README", ".gitignore" and "license" **unticked**, so the repo starts empty.
5. Click **Create repository**.

### 2. Make a Cloudflare API token for GitHub

1. Open https://dash.cloudflare.com/profile/api-tokens and click **Create Token**.
2. Next to **Edit Cloudflare Workers**, click **Use template**.
3. Under **Permissions**, click **+ Add more** and add these two rows:
   - **Account → D1 → Edit**
   - **Zone → DNS → Edit**

   D1 is needed for database migrations and backups. DNS is needed for the custom domain.
4. Set **Account Resources** to *Include → your account*.
5. Set **Zone Resources** to *Include → Specific zone → sedigitaltransformation.com*.
6. Click **Continue to summary**, then **Create Token**.
7. Copy the token. Cloudflare shows it only once. Paste it straight into GitHub in step 4, not into a chat or a file.

### 3. Find your Cloudflare account ID

Open https://dash.cloudflare.com and choose your account. The **Account ID** is in the right-hand column of the account home page, under *API*. You can also find it in the address bar: `dash.cloudflare.com/<account id>/…`.

### 4. Add the secrets to GitHub

In the repo, go to **Settings → Secrets and variables → Actions → New repository secret**. Add each secret below.

| Name | What to put in it | Needed? |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | The token from step 2 | **Yes** |
| `CLOUDFLARE_ACCOUNT_ID` | The ID from step 3 | **Yes** |
| `JWT_SECRET` | A long random string (at least 32 characters). If you skip it, the app makes its own on first start and keeps it in the database. | Optional |
| `ADMIN_EMAILS` | Your email address. Separate several with commas. Accounts that sign up with these addresses become admins. | Recommended |
| `RESEND_API_KEY` | A key from https://resend.com, which has a free tier of 3,000 emails a month. Without it, emails are only logged. | Optional |
| `EMAIL_FROM` | For example, `Poker Haven <play@sedigitaltransformation.com>`. The domain must be verified in Resend. | With Resend |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | From Google Cloud Console → Credentials → OAuth client (Web). Set the redirect URI to `https://poker.sedigitaltransformation.com/api/v1/auth/google/callback`. | Optional |

Each deploy uploads the app secrets you have set to Cloudflare. A secret left empty in GitHub is skipped, so a value already stored on Cloudflare stays as it is.

> **Never** change `JWT_SECRET` casually. Changing it signs everyone out and breaks unsubscribe links in emails already sent.

### 5. Optional: require approval for deploys

Go to **Settings → Environments → New environment**, name it `production`, and tick **Required reviewers** (add yourself). Every deploy will then wait for you to click **Approve** in the Actions tab. Without this step, every push to `main` goes live as soon as the tests pass.

### 6. Push the code

From the project folder:

```bash
git remote add origin https://github.com/savio786/poker-haven.git
git push -u origin main
```

Then open the **Actions** tab. The **Deploy** workflow runs in this order:

1. Tests.
2. Database migrations.
3. Deploy.
4. A health check against the live site.

The first deploy also creates the `poker.sedigitaltransformation.com` DNS record and its HTTPS certificate. The certificate can take a few minutes to become active.

### 7. Check it's live

- Open https://poker.sedigitaltransformation.com/api/v1/health. It should show `"ok": true` and `"jwtSecret": true`.
- Open https://poker.sedigitaltransformation.com and sign up with an email from `ADMIN_EMAILS`. An **Admin** link appears in the menu.
- The first weekly tournament is created by the scheduler within 15 minutes of the first deploy. Change its day, time and blinds under **Admin → Weekly settings**.

The Worker also stays reachable at `https://poker-haven.<your-subdomain>.workers.dev` as a backup address.

### 8. Link it from the main site

Add a link to `https://poker.sedigitaltransformation.com` on sedigitaltransformation.com next to the other games.

---

## Everyday use

| You want to… | Do this |
|---|---|
| Ship a change | Push to `main`, or merge a pull request. CI runs on pull requests, and the deploy runs after the merge. |
| Ship without a code change | Go to **Actions → Deploy → Run workflow**. |
| Undo a bad deploy | Go to **Actions → Rollback → Run workflow** and leave the version empty to go back one version. See RUNBOOK.md. |
| Get a database backup | Go to **Actions → Nightly database backup**, open the newest run, and download the artifact under *Artifacts*. |
| See errors and logs | Open the Cloudflare dashboard, go to **Workers & Pages → poker-haven → Logs**, or run `npx wrangler tail` from `apps/worker`. |

### Workflows

| File | When it runs | What it does |
|---|---|---|
| `ci.yml` | Pull requests and branches other than `main` | Runs unit tests, typechecks, builds, checks the Worker bundles, and fails if `DEV_TOOLS` is in the production config |
| `deploy.yml` | Push to `main`, or by hand | Runs CI, applies D1 migrations, uploads secrets, deploys, and checks health |
| `rollback.yml` | By hand | Rolls the Worker back to the previous version, or to a version you choose |
| `backup.yml` | Daily at 07:17 UTC | Exports the full database as SQL and keeps it for 30 days |
| `uptime.yml` | Every 30 minutes | Fails, and GitHub emails you, if the site or the database is down |

GitHub turns off scheduled workflows in a repo that has had no commits for 60 days. If that happens, it emails you, and you re-enable them in the Actions tab with one click.

### Why there are no preview deploys for pull requests

A preview Worker would share the production database and the tournament Durable Objects, so testing a pull request could change real players' data. Test pull requests locally with `npm run dev:api` instead. That command uses its own local database.

---

## Local development (unchanged)

```bash
npm install
cp apps/worker/.dev.vars.example apps/worker/.dev.vars    # then edit it
npm run db:migrate:local -w @poker-haven/worker
npm run dev:api        # http://localhost:8787
```

`.dev.vars` is only for your machine: it is gitignored and is never uploaded. `DEV_TOOLS=1` belongs only there. Never put it in `wrangler.jsonc` or in a Cloudflare secret, because it turns on the `/api/v1/dev/*` test routes.

---

## If the custom domain fails

The custom domain needs `sedigitaltransformation.com` to be a zone in the **same** Cloudflare account as the Worker. If the deploy fails with a zone or route error:

- Make sure the token from step 2 has **Zone → DNS → Edit** for that zone.
- Make sure no existing DNS record named `poker` is in the way. If there is one, delete it in **DNS → Records**.
- To go live on workers.dev only, remove the `"routes"` line from `apps/worker/wrangler.jsonc`, and change `APP_URL` and `ALLOWED_ORIGINS` to the workers.dev address.

## Why no Docker

The original plan suggested Docker, Node, Postgres and Redis. This app doesn't need any of them:

- **Code:** Cloudflare runs the code as a Worker. There is no container image to build and no server to patch.
- **Real-time state:** each table and each tournament lives in its own Durable Object. That gives one place that holds the state, live WebSockets and an alarm clock, which replaces Redis, a socket server and BullMQ.
- **Database:** D1 is managed SQLite, so there is no Postgres to run.
- **Local development:** `wrangler dev` runs the same runtime on your laptop, so local and production match without a container.

If you ever need to leave Cloudflare, `packages/engine` is plain TypeScript with no dependencies. It would run unchanged in a Node server inside Docker. Only the thin Worker and Durable Object layer would need rewriting.
