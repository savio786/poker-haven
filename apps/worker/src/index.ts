import { jwtSecret } from './secret.js';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { signToken, verifyToken } from './auth.js';
import type { Env } from './env.js';
import { issueSession, optionalUser, recordIp, requireUser, nowSec, type App } from './http.js';
import { registerAccountRoutes } from './accounts.js';
import { registerMeRoutes } from './me.js';
import { getWeekly, registerAdminRoutes, structureFrom } from './admin.js';
import { announceRegistration, notifyResults, sendStartReminders } from './notify.js';
import { registerPushRoutes, sendSpinReady } from './push.js';
import { SPIN_EVERY } from './home.js';
import { awardTournament, ensureSeason } from './rewards.js';
import { clock, scanner } from './heavy-do.js';
import { polishHandler } from './coach-ai.js';
import { CUSTOM_TABLE, customConfig, registerHomeRoutes } from './home.js';
import { TABLES } from './tables.js';
import { defaultStructure, nextWeeklyStart } from './director.js';
import type { TournamentMeta } from './tournament-do.js';

export { TableDO } from './table-do.js';
export { TournamentDO } from './tournament-do.js';
export { HeavyDO } from './heavy-do.js';

/** Tournament tables are created by their tournament: "<tournamentId>-t<number>". */
const TOURNAMENT_TABLE = /^[a-z0-9-]{3,60}-t\d{1,4}$/;
const isTableId = (id: string) => !!TABLES[id] || TOURNAMENT_TABLE.test(id) || CUSTOM_TABLE.test(id);
const TOURNAMENT_ID = /^[a-z0-9-]{3,60}$/;

const app = new Hono<App>();

const TICKET_SECONDS = 30;

// Make sure the scheduler clock is running (once per Worker instance; the alarm keeps itself going).
let clockChecked = false;
app.use('/api/*', async (c, next) => {
  if (!clockChecked) {
    clockChecked = true;
    c.executionCtx.waitUntil(clock(c.env).ensureClock().catch((e) => { clockChecked = false; console.error('clock', e); }));
  }
  const allowed = (c.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return cors({ origin: (o) => (allowed.includes(o) ? o : null), credentials: true })(c, next);
});

app.onError((e, c) => {
  console.error(e);
  return c.json({ error: 'server_error' }, 500);
});

/* ---------- health ---------- */

/** For uptime checks: 200 if the Worker and database answer, 503 if the database doesn't. */
app.get('/api/v1/health', async (c) => {
  const started = Date.now();
  let db = false;
  try {
    db = (await c.env.DB.prepare('SELECT 1 AS ok').first<{ ok: number }>())?.ok === 1;
  } catch {
    db = false;
  }
  const migrated = db ? !!(await c.env.DB.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'settings'`).first()) : false;
  const body = {
    ok: db && migrated,
    database: db ? (migrated ? 'ok' : 'not migrated') : 'unreachable',
    jwtSecret: db && migrated ? (await jwtSecret(c.env)).length >= 32 : false,
    jwtSource: c.env.JWT_SECRET && c.env.JWT_SECRET.length >= 32 ? 'secret' : 'generated',
    email: c.env.RESEND_API_KEY ? 'on' : 'off',
    googleSignIn: !!(c.env.GOOGLE_CLIENT_ID && c.env.GOOGLE_CLIENT_SECRET),
    version: c.env.CF_VERSION?.id ?? 'local',
    ms: Date.now() - started,
  };
  c.header('Cache-Control', 'no-store');
  return c.json(body, body.ok && body.jwtSecret ? 200 : 503);
});

/* ---------- auth ---------- */

registerAccountRoutes(app);
registerMeRoutes(app);

/**
 * Guest sign-in for step 3: a display name gets a real user row (so hand history has an owner)
 * and a 7-day session. Email/password and Google sign-in replace this in a later step.
 */
app.post('/api/v1/guest', async (c) => {
  const body = await c.req.json<{ name?: unknown }>().catch(() => ({ name: undefined }));
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!/^[A-Za-z0-9 _-]{2,20}$/.test(name)) return c.json({ error: 'name must be 2-20 letters, numbers, spaces, - or _' }, 400);

  const id = crypto.randomUUID();
  let display = name;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await c.env.DB.prepare(
        `INSERT INTO users (id, email, display_name, role, confirmed_18, is_guest, created_at) VALUES (?1, ?2, ?3, 'player', 0, 1, ?4)`,
      ).bind(id, `${id}@guest.invalid`, display, Date.now()).run();
      break;
    } catch (e) {
      if (!String(e).includes('UNIQUE') || attempt === 4) throw e;
      display = `${name}#${Math.floor(1000 + Math.random() * 9000)}`;
    }
  }
  await recordIp(c, id);
  const token = await issueSession(c, { id, name: display });
  return c.json({ user: { id, name: display }, token });
});

/* ---------- tables ---------- */

app.get('/api/v1/tables', (c) =>
  c.json({
    tables: Object.values(TABLES).map((t) => ({
      tableId: t.tableId,
      name: t.name,
      maxSeats: t.maxSeats,
      blinds: t.blinds,
      minBuyIn: t.minBuyIn,
      maxBuyIn: t.maxBuyIn,
      bombPotEvery: t.bombPotEvery,
      practice: !!t.practice,
    })),
  }),
);

/**
 * A 30-second, single-use ticket for opening a socket (keeps session tokens out of URLs and logs).
 * Body: { tableId } for a table, or { tournamentId } for a tournament's clock and updates.
 */
app.post('/api/v1/ws-ticket', async (c) => {
  const u = await requireUser(c);
  if (u instanceof Response) return u;
  const body = await c.req.json<{ tableId?: unknown; tournamentId?: unknown }>().catch(() => ({ tableId: undefined, tournamentId: undefined }));
  if (typeof body.tournamentId === 'string') {
    if (!TOURNAMENT_ID.test(body.tournamentId)) return c.json({ error: 'unknown tournament' }, 404);
    const ticket = await signToken(
      { sub: u.id, name: u.name, typ: 'tws', tableId: body.tournamentId, nonce: crypto.randomUUID(), exp: nowSec() + TICKET_SECONDS },
      (await jwtSecret(c.env)),
    );
    return c.json({ ticket, expiresIn: TICKET_SECONDS });
  }
  const tableId = typeof body.tableId === 'string' ? body.tableId : '';
  if (!isTableId(tableId)) return c.json({ error: 'unknown table' }, 404);
  if (CUSTOM_TABLE.test(tableId)) {
    // Player-made tables: make sure it exists and its table has its settings before anyone connects.
    const config = await customConfig(c.env, tableId);
    if (!config) return c.json({ error: 'unknown table' }, 404);
    await c.env.TABLE.get(c.env.TABLE.idFromName(tableId)).initCustomTable(config);
  }
  await recordIp(c, u.id);
  const ticket = await signToken(
    { sub: u.id, name: u.name, typ: 'ws', tableId, nonce: crypto.randomUUID(), exp: nowSec() + TICKET_SECONDS },
    (await jwtSecret(c.env)),
  );
  return c.json({ ticket, expiresIn: TICKET_SECONDS });
});

app.get('/api/v1/tables/:tableId/ws', async (c) => {
  const tableId = c.req.param('tableId');
  if (!isTableId(tableId)) return c.json({ error: 'unknown table' }, 404);
  if (c.req.header('Upgrade') !== 'websocket') return c.json({ error: 'expected a websocket upgrade' }, 426);
  const claims = await verifyToken(c.req.query('ticket') ?? '', (await jwtSecret(c.env)), 'ws');
  if (!claims || claims.tableId !== tableId || !claims.nonce) return c.json({ error: 'bad or expired ticket' }, 401);

  const headers = new Headers(c.req.raw.headers);
  headers.set('x-table-id', tableId);
  headers.set('x-user-id', claims.sub);
  headers.set('x-user-name', claims.name);
  const frame = await c.env.DB.prepare(
    `SELECT c.asset_key FROM user_cosmetics uc JOIN cosmetics c ON c.id = uc.cosmetic_id WHERE uc.user_id = ?1 AND uc.equipped = 1 AND c.kind = 'chip_set'`,
  ).bind(claims.sub).first<{ asset_key: string }>();
  headers.set('x-user-frame', frame?.asset_key ?? 'none');
  const pic = await c.env.DB.prepare(`SELECT avatar FROM users WHERE id = ?1`).bind(claims.sub).first<{ avatar: string | null }>();
  headers.set('x-user-avatar', pic?.avatar ?? '');
  headers.set('x-ticket-nonce', claims.nonce);
  headers.set('x-ticket-exp', String(claims.exp));
  const stub = c.env.TABLE.get(c.env.TABLE.idFromName(tableId));
  return stub.fetch(new Request(c.req.raw.url, { headers }));
});

/** Your own hand history: your cards, the board, the actions. Other players' cards only if they showed. */
app.get('/api/v1/hands/:handId', async (c) => {
  const u = await requireUser(c);
  if (u instanceof Response) return u;
  const handId = c.req.param('handId');
  const hand = await c.env.DB.prepare(`SELECT * FROM hands WHERE id = ?1`).bind(handId).first<Record<string, unknown>>();
  if (!hand) return c.json({ error: 'not found' }, 404);
  const { results: players } = await c.env.DB.prepare(
    `SELECT hp.user_id, u.display_name, hp.seat, hp.start_stack, hp.end_stack, hp.hole_cards, hp.showed, hp.net
     FROM hand_players hp JOIN users u ON u.id = hp.user_id WHERE hp.hand_id = ?1 ORDER BY hp.seat`,
  ).bind(handId).all<Record<string, unknown>>();
  if (!players.some((p) => p.user_id === u.id)) return c.json({ error: 'you were not in this hand' }, 403);
  const { results: actions } = await c.env.DB.prepare(
    `SELECT seq, street, user_id, action, amount, to_amount FROM hand_actions WHERE hand_id = ?1 ORDER BY seq`,
  ).bind(handId).all();
  return c.json({
    hand: { ...hand, deck_reveal: hand.deck_reveal },
    players: players.map((p) => ({ ...p, hole_cards: p.user_id === u.id || p.showed ? p.hole_cards : null })),
    actions,
  });
});

app.get('/api/v1/me/hands', async (c) => {
  const u = await requireUser(c);
  if (u instanceof Response) return u;
  const { results } = await c.env.DB.prepare(
    `SELECT h.id, h.table_id, h.hand_no, h.board, h.ended_at, hp.seat, hp.hole_cards, hp.net
     FROM hand_players hp JOIN hands h ON h.id = hp.hand_id WHERE hp.user_id = ?1 ORDER BY h.ended_at DESC LIMIT 50`,
  ).bind(u.id).all();
  return c.json({ hands: results });
});

registerHomeRoutes(app);
registerPushRoutes(app);

/* ---------- coach ---------- */

app.post('/api/v1/coach/polish', polishHandler);

/* ---------- tournaments ---------- */

const tournament = (env: Env, id: string) => env.TOURNAMENT.get(env.TOURNAMENT.idFromName(id));

app.get('/api/v1/tournaments', async (c) => {
  const u = await optionalUser(c);
  const { results } = await c.env.DB.prepare(
    `SELECT t.id, t.name, t.status, t.starts_at, t.reg_opens_at, t.starting_stack, t.table_size, t.max_players, t.late_reg_levels,
       (SELECT COUNT(*) FROM tournament_entries e WHERE e.tournament_id = t.id AND e.status != 'unregistered') AS entrants,
       (SELECT e.status FROM tournament_entries e WHERE e.tournament_id = t.id AND e.user_id = ?2) AS my_status
     FROM tournaments t
     WHERE t.status IN ('scheduled', 'registering', 'late_reg', 'running')
        OR (t.status IN ('finished', 'cancelled') AND COALESCE(t.finished_at, t.starts_at) > ?1)
     ORDER BY t.starts_at LIMIT 20`,
  ).bind(Date.now() - 3 * 86_400_000, u?.id ?? '').all();
  return c.json({ tournaments: results, now: Date.now() });
});

app.get('/api/v1/tournaments/:id', async (c) => {
  const id = c.req.param('id');
  if (!TOURNAMENT_ID.test(id)) return c.json({ error: 'not found' }, 404);
  const u = await optionalUser(c);
  const summary = await tournament(c.env, id).summary(u?.id ?? null);
  return summary ? c.json(summary) : c.json({ error: 'not found' }, 404);
});

app.get('/api/v1/tournaments/:id/leaderboard', async (c) => {
  const id = c.req.param('id');
  if (!TOURNAMENT_ID.test(id)) return c.json({ error: 'not found' }, 404);
  const board = await tournament(c.env, id).leaderboard();
  return board ? c.json(board) : c.json({ error: 'not found' }, 404);
});

app.post('/api/v1/tournaments/:id/register', async (c) => {
  const u = await requireUser(c);
  if (u instanceof Response) return u;
  const id = c.req.param('id');
  if (!TOURNAMENT_ID.test(id)) return c.json({ error: 'not found' }, 404);
  const r = await tournament(c.env, id).register({ id: u.id, name: u.name });
  return c.json(r, r.ok ? 200 : 409);
});

app.delete('/api/v1/tournaments/:id/register', async (c) => {
  const u = await requireUser(c);
  if (u instanceof Response) return u;
  const id = c.req.param('id');
  if (!TOURNAMENT_ID.test(id)) return c.json({ error: 'not found' }, 404);
  const r = await tournament(c.env, id).unregister({ id: u.id, name: u.name });
  return c.json(r, r.ok ? 200 : 409);
});

app.get('/api/v1/tournaments/:id/ws', async (c) => {
  const id = c.req.param('id');
  if (c.req.header('Upgrade') !== 'websocket') return c.json({ error: 'expected a websocket upgrade' }, 426);
  const claims = await verifyToken(c.req.query('ticket') ?? '', (await jwtSecret(c.env)), 'tws');
  if (!claims || claims.tableId !== id) return c.json({ error: 'bad or expired ticket' }, 401);
  const headers = new Headers(c.req.raw.headers);
  headers.set('x-user-id', claims.sub);
  headers.set('x-user-name', claims.name);
  return tournament(c.env, id).fetch(new Request(c.req.raw.url, { headers }));
});

/* ---------- weekly scheduler ---------- */

/**
 * Creates the next weekly tournament from the admin's weekly settings (default: Saturday 8 PM
 * America/New_York, registration 7 days before). Safe to run any number of times.
 */
export async function ensureWeekly(env: Env, now: number): Promise<string | null> {
  const w = await getWeekly(env);
  if (!w.enabled) return null;
  const startsAt = nextWeeklyStart(now, w.weekday, w.hour, w.minute, w.timeZone);
  const regOpensAt = startsAt - 7 * 86_400_000;
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: w.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(startsAt);
  const label = new Intl.DateTimeFormat('en-US', { timeZone: w.timeZone, month: 'short', day: 'numeric' }).format(startsAt);
  const id = `weekly-${day}`;
  const season = await ensureSeason(env, startsAt);
  const meta: TournamentMeta = {
    id,
    name: `${w.name} · ${label}`,
    startsAt,
    regOpensAt,
    startingStack: w.startingStack,
    tableSize: w.tableSize,
    maxPlayers: w.maxPlayers,
    minPlayers: 2,
    lateRegLevels: w.lateRegLevels,
    structure: structureFrom(w),
  };
  const created = await env.DB.prepare(
    `INSERT OR IGNORE INTO tournaments (id, name, season_id, structure_id, status, entry_type, starting_stack, table_size, max_players, min_players,
       late_reg_levels, reg_opens_at, starts_at, recurrence_rule, created_at)
     VALUES (?1, ?2, ?3, 'weekly-default', 'registering', 'free', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`,
  ).bind(id, meta.name, season.id, meta.startingStack, meta.tableSize, meta.maxPlayers, meta.minPlayers, meta.lateRegLevels, regOpensAt, startsAt,
    `WEEKLY;${w.weekday};${w.hour}:${String(w.minute).padStart(2, '0')};${w.timeZone}`, now).run();
  await tournament(env, id).init(meta);
  if (created.meta.changes === 1) await announceRegistration(env, { id, name: meta.name, startsAt });
  return id;
}

/** Safety net: award any finished tournament whose prizes were not given (e.g. a failed write). */
async function catchUpAwards(env: Env) {
  const { results } = await env.DB.prepare(`SELECT id FROM tournaments WHERE status = 'finished' AND prizes_awarded_at IS NULL LIMIT 5`).all<{ id: string }>();
  for (const t of results) {
    const r = await awardTournament(env, t.id);
    if (r) await notifyResults(env, t.id, r.name, r.seasonName, r.awards);
  }
}

/** Every 15 minutes: weekly tournament, start reminders, missed prizes. Hourly: fairness checks. */
export async function runScheduled(env: Env, _source: string, now: number) {
  // Runs every 15 minutes from the clock alarm (see heavy-do.ts), or from a cron if one is set.
  // The first run of each hour also scans the last two hours for unfair play.
  if (new Date(now).getUTCMinutes() < 15) await scanner(env).detect(now - 2 * 3_600_000);
  await ensureWeekly(env, now);
  await sendStartReminders(env, now);
  await sendSpinReady(env, now, SPIN_EVERY).catch((e) => console.error('spin alerts', e));
  await catchUpAwards(env);
}

registerAdminRoutes(app, ensureWeekly);

/* ---------- development helpers (DEV_TOOLS=1 only) ---------- */

app.post('/api/v1/dev/tournaments', async (c) => {
  if (c.env.DEV_TOOLS !== '1') return c.json({ error: 'not found' }, 404);
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
  const num = (k: string, d: number) => (typeof b[k] === 'number' ? (b[k] as number) : d);
  const now = Date.now();
  const id = `dev-${crypto.randomUUID().slice(0, 8)}`;
  const actionMs = num('actionMs', 20_000);
  const meta: TournamentMeta = {
    id,
    name: typeof b.name === 'string' ? b.name.slice(0, 60) : 'Test Tournament',
    startsAt: now + num('startsInSec', 60) * 1000,
    regOpensAt: now,
    startingStack: num('startingStack', 10_000),
    tableSize: num('tableSize', 9),
    maxPlayers: num('maxPlayers', 500),
    minPlayers: num('minPlayers', 2),
    lateRegLevels: num('lateRegLevels', 2),
    structure: defaultStructure(num('levelSec', 60), num('breakSec', 0), 5, num('breakEvery', 6)),
    timer: { actionMs, initialBankMs: num('bankMs', 30_000), bankTopUpMs: 5_000, maxBankMs: 60_000 },
    handDelayMs: num('handDelayMs', 2_500),
    showdownDelayMs: num('showdownDelayMs', 5_000),
  };
  await c.env.DB.prepare(
    `INSERT INTO tournaments (id, name, structure_id, status, entry_type, starting_stack, table_size, max_players, min_players,
       late_reg_levels, reg_opens_at, starts_at, created_at)
     VALUES (?1, ?2, 'weekly-default', 'registering', 'free', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
  ).bind(id, meta.name, meta.startingStack, meta.tableSize, meta.maxPlayers, meta.minPlayers, meta.lateRegLevels, meta.regOpensAt, meta.startsAt, now).run();
  await tournament(c.env, id).init(meta);
  return c.json({ id, startsAt: meta.startsAt });
});

app.post('/api/v1/dev/run-scheduler', async (c) => {
  if (c.env.DEV_TOOLS !== '1') return c.json({ error: 'not found' }, 404);
  const b = await c.req.json<{ cron?: string }>().catch(() => ({}) as { cron?: string });
  await runScheduled(c.env, b.cron ?? '*/15 * * * *', Date.now());
  return c.json({ ok: true });
});

/** The emails that would have gone out (local dev has no RESEND_API_KEY), newest first, with their text. */
app.get('/api/v1/dev/outbox', async (c) => {
  if (c.env.DEV_TOOLS !== '1') return c.json({ error: 'not found' }, 404);
  const { results } = await c.env.DB.prepare(`SELECT to_email, subject, text_body, status, created_at FROM outbox ORDER BY created_at DESC LIMIT 50`).all();
  return c.json({ emails: results });
});

app.notFound((c) => (c.req.path.startsWith('/api/') ? c.json({ error: 'not found' }, 404) : c.env.ASSETS.fetch(c.req.raw)));

export default {
  fetch: app.fetch,
  /** Cron trigger: keeps next Saturday's tournament created and scheduled. */
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runScheduled(env, event.cron, Date.now()));
  },
} satisfies ExportedHandler<Env>;
