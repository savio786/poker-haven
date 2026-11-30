import { defaultStructure, type Level } from './director.js';
import type { Env } from './env.js';
import { audit, requireAdmin, type AppHono, type Ctx } from './http.js';
import { notifyResults } from './notify.js';
import { awardTournament } from './rewards.js';
import { scanner } from './heavy-do.js';
import type { TournamentMeta } from './tournament-do.js';

/* ---------- weekly tournament settings ---------- */

export interface WeeklySettings {
  enabled: boolean;
  name: string;
  /** 0 = Sunday ... 6 = Saturday */
  weekday: number;
  hour: number;
  minute: number;
  timeZone: string;
  startingStack: number;
  tableSize: number;
  maxPlayers: number;
  lateRegLevels: number;
  levelMinutes: number;
  breakMinutes: number;
  breakEvery: number;
  anteFromLevel: number;
}

export const DEFAULT_WEEKLY: WeeklySettings = {
  enabled: true,
  name: 'Saturday Night Haven',
  weekday: 6,
  hour: 20,
  minute: 0,
  timeZone: 'America/New_York',
  startingStack: 10_000,
  tableSize: 9,
  maxPlayers: 500,
  lateRegLevels: 6,
  levelMinutes: 10,
  breakMinutes: 5,
  breakEvery: 6,
  anteFromLevel: 5,
};

export async function getWeekly(env: Env): Promise<WeeklySettings> {
  const row = await env.DB.prepare(`SELECT value_json FROM settings WHERE key = 'weekly'`).first<{ value_json: string }>();
  return row ? { ...DEFAULT_WEEKLY, ...JSON.parse(row.value_json) } : DEFAULT_WEEKLY;
}

const int = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

export function validateWeekly(w: Partial<WeeklySettings>): string | null {
  if (w.name !== undefined && (typeof w.name !== 'string' || w.name.trim().length < 3 || w.name.length > 50)) return 'name must be 3-50 characters';
  if (w.weekday !== undefined && !int(w.weekday, 0, 6)) return 'weekday must be 0 (Sunday) to 6 (Saturday)';
  if (w.hour !== undefined && !int(w.hour, 0, 23)) return 'hour must be 0-23';
  if (w.minute !== undefined && !int(w.minute, 0, 59)) return 'minute must be 0-59';
  if (w.timeZone !== undefined) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: w.timeZone });
    } catch {
      return 'unknown time zone';
    }
  }
  return validateFormat(w);
}

function validateFormat(f: Partial<{ startingStack: number; tableSize: number; maxPlayers: number; lateRegLevels: number; levelMinutes: number; breakMinutes: number; breakEvery: number; anteFromLevel: number; minPlayers: number }>): string | null {
  if (f.startingStack !== undefined && !int(f.startingStack, 500, 1_000_000)) return 'starting stack must be 500-1,000,000';
  if (f.tableSize !== undefined && !int(f.tableSize, 2, 9)) return 'table size must be 2-9';
  if (f.maxPlayers !== undefined && !int(f.maxPlayers, 2, 2000)) return 'max players must be 2-2,000';
  if (f.minPlayers !== undefined && !int(f.minPlayers, 2, 2000)) return 'min players must be 2-2,000';
  if (f.lateRegLevels !== undefined && !int(f.lateRegLevels, 0, 20)) return 'late registration must be 0-20 levels';
  if (f.levelMinutes !== undefined && !int(f.levelMinutes, 1, 60)) return 'levels must be 1-60 minutes';
  if (f.breakMinutes !== undefined && !int(f.breakMinutes, 0, 30)) return 'breaks must be 0-30 minutes';
  if (f.breakEvery !== undefined && !int(f.breakEvery, 1, 30)) return 'break every 1-30 levels';
  if (f.anteFromLevel !== undefined && !int(f.anteFromLevel, 1, 31)) return 'ante from level 1-31';
  return null;
}

/** Checks an edited blind structure and renumbers it (breaks carry the level before them). */
export function validateStructure(levels: unknown): { levels: Level[] } | { error: string } {
  if (!Array.isArray(levels) || levels.length < 1 || levels.length > 80) return { error: 'the structure needs 1-80 rows' };
  const out: Level[] = [];
  let n = 0;
  let lastBb = 0;
  for (const [i, raw] of levels.entries()) {
    const l = raw as Partial<Level>;
    const row = `row ${i + 1}`;
    if (!int(l.durationSec, 30, 7200)) return { error: `${row}: length must be 30 s to 2 h` };
    if (l.isBreak) {
      if (n === 0) return { error: 'the structure cannot start with a break' };
      const prev = out[out.length - 1]!;
      out.push({ ...prev, durationSec: l.durationSec!, isBreak: true });
      continue;
    }
    if (!int(l.smallBlind, 1, 1e9) || !int(l.bigBlind, 1, 1e9) || l.bigBlind! < l.smallBlind!) return { error: `${row}: blinds must be whole numbers with big ≥ small` };
    if (!int(l.ante ?? 0, 0, 1e9)) return { error: `${row}: ante must be 0 or more` };
    if (l.bigBlind! < lastBb) return { error: `${row}: blinds can't go down` };
    lastBb = l.bigBlind!;
    out.push({ level: ++n, smallBlind: l.smallBlind!, bigBlind: l.bigBlind!, ante: l.ante ?? 0, durationSec: l.durationSec!, isBreak: false });
  }
  return { levels: out };
}

function structureFrom(w: { levelMinutes: number; breakMinutes: number; breakEvery: number; anteFromLevel: number }) {
  return defaultStructure(w.levelMinutes * 60, w.breakMinutes * 60, w.anteFromLevel, w.breakEvery);
}

const tournament = (env: Env, id: string) => env.TOURNAMENT.get(env.TOURNAMENT.idFromName(id));

function slug(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'event';
}

/* ---------- routes ---------- */

export function registerAdminRoutes(app: AppHono, ensureWeekly: (env: Env, now: number) => Promise<string | null>) {
  const admin = async (c: Ctx) => requireAdmin(c);

  app.get('/api/v1/admin/overview', async (c) => {
    const u = await admin(c);
    if (u instanceof Response) return u;
    const dayStart = new Date();
    dayStart.setUTCHours(0, 0, 0, 0);
    const q = (sql: string, ...b: unknown[]) => c.env.DB.prepare(sql).bind(...b).first<{ n: number }>().then((r) => r?.n ?? 0);
    return c.json({
      accounts: await q(`SELECT COUNT(*) AS n FROM users WHERE is_guest = 0`),
      guests: await q(`SELECT COUNT(*) AS n FROM users WHERE is_guest = 1 AND is_bot = 0`),
      banned: await q(`SELECT COUNT(*) AS n FROM users WHERE banned_at IS NOT NULL`),
      openFlags: await q(`SELECT COUNT(*) AS n FROM risk_flags WHERE status = 'open'`),
      upcoming: await q(`SELECT COUNT(*) AS n FROM tournaments WHERE status IN ('registering', 'late_reg', 'running')`),
      handsToday: await q(`SELECT COUNT(*) AS n FROM hands WHERE started_at >= ?1`, dayStart.getTime()),
      emailsToday: await q(`SELECT COUNT(*) AS n FROM outbox WHERE created_at >= ?1 AND status IN ('sent', 'logged')`, dayStart.getTime()),
      emailCap: Number(c.env.EMAIL_DAILY_CAP ?? 90),
      emailLive: !!c.env.RESEND_API_KEY,
    });
  });

  /* tournaments */

  app.get('/api/v1/admin/tournaments', async (c) => {
    const u = await admin(c);
    if (u instanceof Response) return u;
    const { results } = await c.env.DB.prepare(
      `SELECT t.id, t.name, t.status, t.starts_at, t.reg_opens_at, t.starting_stack, t.table_size, t.max_players, t.min_players, t.late_reg_levels,
         t.prizes_awarded_at, t.recurrence_rule,
         (SELECT COUNT(*) FROM tournament_entries e WHERE e.tournament_id = t.id AND e.status != 'unregistered') AS entrants
       FROM tournaments t ORDER BY t.starts_at DESC LIMIT 60`,
    ).all();
    return c.json({ tournaments: results });
  });

  app.post('/api/v1/admin/tournaments', async (c) => {
    const u = await admin(c);
    if (u instanceof Response) return u;
    const b = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
    const name = typeof b.name === 'string' ? b.name.trim() : '';
    if (name.length < 3 || name.length > 60) return c.json({ error: 'name must be 3-60 characters' }, 400);
    const startsAt = typeof b.startsAt === 'number' ? b.startsAt : Date.parse(String(b.startsAt ?? ''));
    if (!Number.isFinite(startsAt) || startsAt < Date.now() + 60_000) return c.json({ error: 'start time must be at least a minute from now' }, 400);
    const regOpensAt = typeof b.regOpensAt === 'number' ? b.regOpensAt : Date.now();
    const f = {
      startingStack: (b.startingStack as number) ?? 10_000,
      tableSize: (b.tableSize as number) ?? 9,
      maxPlayers: (b.maxPlayers as number) ?? 500,
      minPlayers: (b.minPlayers as number) ?? 2,
      lateRegLevels: (b.lateRegLevels as number) ?? 6,
      levelMinutes: (b.levelMinutes as number) ?? 10,
      breakMinutes: (b.breakMinutes as number) ?? 5,
      breakEvery: (b.breakEvery as number) ?? 6,
      anteFromLevel: (b.anteFromLevel as number) ?? 5,
    };
    const problem = validateFormat(f);
    if (problem) return c.json({ error: problem }, 400);
    let structure = structureFrom(f);
    if (b.structure !== undefined) {
      const v = validateStructure(b.structure);
      if ('error' in v) return c.json({ error: v.error }, 400);
      structure = v.levels;
    }
    const id = `${slug(name)}-${new Date(startsAt).toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomUUID().slice(0, 4)}`;
    const meta: TournamentMeta = { id, name, startsAt, regOpensAt, startingStack: f.startingStack, tableSize: f.tableSize, maxPlayers: f.maxPlayers, minPlayers: f.minPlayers, lateRegLevels: f.lateRegLevels, structure };
    await c.env.DB.prepare(
      `INSERT INTO tournaments (id, name, structure_id, status, entry_type, starting_stack, table_size, max_players, min_players, late_reg_levels, reg_opens_at, starts_at, created_by, created_at)
       VALUES (?1, ?2, 'weekly-default', 'registering', 'free', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`,
    ).bind(id, name, f.startingStack, f.tableSize, f.maxPlayers, f.minPlayers, f.lateRegLevels, regOpensAt, startsAt, u.id, Date.now()).run();
    await tournament(c.env, id).init(meta);
    await audit(c.env, u.id, 'tournament.create', 'tournament', id, { name, startsAt });
    return c.json({ id });
  });

  app.patch('/api/v1/admin/tournaments/:id', async (c) => {
    const u = await admin(c);
    if (u instanceof Response) return u;
    const id = c.req.param('id');
    const b = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
    const patch: Partial<TournamentMeta> = {};
    if (b.name !== undefined) {
      if (typeof b.name !== 'string' || b.name.trim().length < 3 || b.name.length > 60) return c.json({ error: 'name must be 3-60 characters' }, 400);
      patch.name = b.name.trim();
    }
    if (b.startsAt !== undefined) {
      const t = typeof b.startsAt === 'number' ? b.startsAt : Date.parse(String(b.startsAt));
      if (!Number.isFinite(t) || t < Date.now() + 60_000) return c.json({ error: 'start time must be at least a minute from now' }, 400);
      patch.startsAt = t;
    }
    for (const k of ['startingStack', 'tableSize', 'maxPlayers', 'minPlayers', 'lateRegLevels'] as const) if (b[k] !== undefined) (patch as Record<string, unknown>)[k] = b[k];
    const problem = validateFormat(patch as Record<string, number>);
    if (problem) return c.json({ error: problem }, 400);
    if (b.structure !== undefined) {
      const v = validateStructure(b.structure);
      if ('error' in v) return c.json({ error: v.error }, 400);
      patch.structure = v.levels;
    }
    const r = await tournament(c.env, id).update(patch);
    if (!r.ok) return c.json(r, 409);
    await c.env.DB.prepare(
      `UPDATE tournaments SET name = COALESCE(?2, name), starts_at = COALESCE(?3, starts_at), starting_stack = COALESCE(?4, starting_stack),
         table_size = COALESCE(?5, table_size), max_players = COALESCE(?6, max_players), min_players = COALESCE(?7, min_players), late_reg_levels = COALESCE(?8, late_reg_levels)
       WHERE id = ?1`,
    ).bind(id, patch.name ?? null, patch.startsAt ?? null, patch.startingStack ?? null, patch.tableSize ?? null, patch.maxPlayers ?? null, patch.minPlayers ?? null, patch.lateRegLevels ?? null).run();
    await audit(c.env, u.id, 'tournament.edit', 'tournament', id, { ...patch, structure: patch.structure ? `${patch.structure.length} rows` : undefined });
    return c.json({ ok: true });
  });

  app.post('/api/v1/admin/tournaments/:id/cancel', async (c) => {
    const u = await admin(c);
    if (u instanceof Response) return u;
    const id = c.req.param('id');
    const b = await c.req.json<{ reason?: string }>().catch(() => ({}) as { reason?: string });
    const reason = (b.reason ?? '').trim().slice(0, 200) || 'cancelled by the organiser';
    const r = await tournament(c.env, id).cancel(reason);
    if (!r.ok) return c.json(r, 409);
    await audit(c.env, u.id, 'tournament.cancel', 'tournament', id, { reason });
    return c.json({ ok: true });
  });

  app.post('/api/v1/admin/tournaments/:id/award', async (c) => {
    const u = await admin(c);
    if (u instanceof Response) return u;
    const id = c.req.param('id');
    const r = await awardTournament(c.env, id);
    if (!r) return c.json({ error: 'nothing to award: the tournament is not finished, or prizes were already given' }, 409);
    await notifyResults(c.env, id, r.name, r.seasonName, r.awards);
    await audit(c.env, u.id, 'tournament.award', 'tournament', id, { players: r.awards.length });
    return c.json({ ok: true, awarded: r.awards.length });
  });

  /* weekly settings */

  app.get('/api/v1/admin/settings/weekly', async (c) => {
    const u = await admin(c);
    if (u instanceof Response) return u;
    return c.json({ weekly: await getWeekly(c.env), defaults: DEFAULT_WEEKLY });
  });

  app.put('/api/v1/admin/settings/weekly', async (c) => {
    const u = await admin(c);
    if (u instanceof Response) return u;
    const b = await c.req.json<Partial<WeeklySettings>>().catch(() => ({}) as Partial<WeeklySettings>);
    const problem = validateWeekly(b);
    if (problem) return c.json({ error: problem }, 400);
    const next = { ...(await getWeekly(c.env)), ...b };
    await c.env.DB.prepare(
      `INSERT INTO settings (key, value_json, updated_at, updated_by) VALUES ('weekly', ?1, ?2, ?3)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    ).bind(JSON.stringify(next), Date.now(), u.id).run();
    await audit(c.env, u.id, 'settings.weekly', 'settings', 'weekly', b);
    return c.json({ weekly: next, note: 'Applies to weekly tournaments created from now on. Edit an already-created one under Tournaments.' });
  });

  app.post('/api/v1/admin/weekly/run', async (c) => {
    const u = await admin(c);
    if (u instanceof Response) return u;
    return c.json({ id: await ensureWeekly(c.env, Date.now()) });
  });

  /* fairness flags */

  app.get('/api/v1/admin/flags', async (c) => {
    const u = await admin(c);
    if (u instanceof Response) return u;
    const status = c.req.query('status') ?? 'open';
    const { results } = await c.env.DB.prepare(
      `SELECT id, kind, user_ids_json, tournament_id, hand_id, score, evidence_json, status, reviewed_by, created_at FROM risk_flags
       WHERE (?1 = 'all' OR status = ?1) ORDER BY created_at DESC LIMIT 100`,
    ).bind(status).all<Record<string, unknown> & { user_ids_json: string; evidence_json: string | null }>();
    const ids = [...new Set(results.flatMap((r) => JSON.parse(r.user_ids_json) as string[]))];
    const names = new Map<string, { name: string; banned: boolean }>();
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50);
      const { results: rows } = await c.env.DB.prepare(`SELECT id, display_name, banned_at FROM users WHERE id IN (${chunk.map((_, j) => `?${j + 1}`).join(',')})`)
        .bind(...chunk).all<{ id: string; display_name: string; banned_at: number | null }>();
      for (const r of rows) names.set(r.id, { name: r.display_name, banned: !!r.banned_at });
    }
    return c.json({
      flags: results.map((r) => ({
        ...r,
        users: (JSON.parse(r.user_ids_json) as string[]).map((id) => ({ id, ...(names.get(id) ?? { name: '(deleted)', banned: false }) })),
        evidence: r.evidence_json ? JSON.parse(r.evidence_json) : null,
      })),
    });
  });

  app.patch('/api/v1/admin/flags/:id', async (c) => {
    const u = await admin(c);
    if (u instanceof Response) return u;
    const b = await c.req.json<{ status?: string; note?: string }>().catch(() => ({}) as { status?: string; note?: string });
    if (!['open', 'dismissed', 'actioned'].includes(b.status ?? '')) return c.json({ error: 'status must be open, dismissed or actioned' }, 400);
    await c.env.DB.prepare(`UPDATE risk_flags SET status = ?2, reviewed_by = ?3 WHERE id = ?1`).bind(c.req.param('id'), b.status, u.id).run();
    await audit(c.env, u.id, `flag.${b.status}`, 'flag', c.req.param('id'), { note: b.note ?? null });
    return c.json({ ok: true });
  });

  app.post('/api/v1/admin/flags/scan', async (c) => {
    const u = await admin(c);
    if (u instanceof Response) return u;
    const b = await c.req.json<{ hours?: number }>().catch(() => ({}) as { hours?: number });
    const hours = Math.min(24 * 14, Math.max(1, Number(b.hours ?? 24)));
    const found = await scanner(c.env).detect(Date.now() - hours * 3_600_000);
    await audit(c.env, u.id, 'flags.scan', 'flags', null, { hours, found });
    return c.json({ ok: true, found });
  });

  /* players */

  app.get('/api/v1/admin/users', async (c) => {
    const u = await admin(c);
    if (u instanceof Response) return u;
    const q = `%${(c.req.query('q') ?? '').trim().slice(0, 50)}%`;
    const { results } = await c.env.DB.prepare(
      `SELECT u.id, u.display_name, CASE WHEN u.is_guest = 1 THEN NULL ELSE u.email END AS email, u.email_verified, u.is_guest, u.role, u.banned_at, u.ban_reason, u.created_at,
         (SELECT COUNT(*) FROM hand_players hp WHERE hp.user_id = u.id) AS hands,
         (SELECT COUNT(*) FROM risk_flags f WHERE f.user_ids_json LIKE '%' || u.id || '%' AND f.status = 'open') AS open_flags
       FROM users u WHERE u.display_name LIKE ?1 OR u.email LIKE ?1 OR u.id = ?2 ORDER BY u.created_at DESC LIMIT 50`,
    ).bind(q, (c.req.query('q') ?? '').trim()).all();
    return c.json({ users: results });
  });

  app.post('/api/v1/admin/users/:id/ban', async (c) => {
    const u = await admin(c);
    if (u instanceof Response) return u;
    const id = c.req.param('id');
    if (id === u.id) return c.json({ error: "you can't ban yourself" }, 400);
    const b = await c.req.json<{ reason?: string }>().catch(() => ({}) as { reason?: string });
    const reason = (b.reason ?? '').trim().slice(0, 200) || null;
    await c.env.DB.prepare(`UPDATE users SET banned_at = ?2, ban_reason = ?3 WHERE id = ?1`).bind(id, Date.now(), reason).run();
    await audit(c.env, u.id, 'user.ban', 'user', id, { reason });
    return c.json({ ok: true });
  });

  app.post('/api/v1/admin/users/:id/unban', async (c) => {
    const u = await admin(c);
    if (u instanceof Response) return u;
    await c.env.DB.prepare(`UPDATE users SET banned_at = NULL, ban_reason = NULL WHERE id = ?1`).bind(c.req.param('id')).run();
    await audit(c.env, u.id, 'user.unban', 'user', c.req.param('id'), null);
    return c.json({ ok: true });
  });

  app.post('/api/v1/admin/users/:id/role', async (c) => {
    const u = await admin(c);
    if (u instanceof Response) return u;
    const b = await c.req.json<{ role?: string }>().catch(() => ({}) as { role?: string });
    if (b.role !== 'admin' && b.role !== 'player') return c.json({ error: 'role must be admin or player' }, 400);
    if (c.req.param('id') === u.id && b.role !== 'admin') return c.json({ error: "you can't remove your own admin role" }, 400);
    await c.env.DB.prepare(`UPDATE users SET role = ?2 WHERE id = ?1 AND is_guest = 0`).bind(c.req.param('id'), b.role).run();
    await audit(c.env, u.id, 'user.role', 'user', c.req.param('id'), { role: b.role });
    return c.json({ ok: true });
  });

  /* disputes */

  app.get('/api/v1/admin/hands/:id', async (c) => {
    const u = await admin(c);
    if (u instanceof Response) return u;
    const id = c.req.param('id');
    const hand = await c.env.DB.prepare(`SELECT * FROM hands WHERE id = ?1`).bind(id).first();
    if (!hand) return c.json({ error: 'not found' }, 404);
    const { results: players } = await c.env.DB.prepare(
      `SELECT hp.*, u.display_name FROM hand_players hp JOIN users u ON u.id = hp.user_id WHERE hp.hand_id = ?1 ORDER BY hp.seat`,
    ).bind(id).all();
    const { results: actions } = await c.env.DB.prepare(
      `SELECT a.*, u.display_name FROM hand_actions a LEFT JOIN users u ON u.id = a.user_id WHERE a.hand_id = ?1 ORDER BY a.seq`,
    ).bind(id).all();
    await audit(c.env, u.id, 'hand.view', 'hand', id, null);
    return c.json({ hand, players, actions });
  });

  app.get('/api/v1/admin/audit', async (c) => {
    const u = await admin(c);
    if (u instanceof Response) return u;
    const { results } = await c.env.DB.prepare(
      `SELECT a.id, a.action, a.target_type, a.target_id, a.details_json, a.created_at, u.display_name AS actor FROM audit_log a
       LEFT JOIN users u ON u.id = a.actor_user_id ORDER BY a.created_at DESC LIMIT 100`,
    ).all();
    return c.json({ audit: results });
  });

  app.get('/api/v1/admin/outbox', async (c) => {
    const u = await admin(c);
    if (u instanceof Response) return u;
    const { results } = await c.env.DB.prepare(`SELECT id, to_email, subject, status, error, created_at FROM outbox ORDER BY created_at DESC LIMIT 100`).all();
    return c.json({ emails: results });
  });
}

export { structureFrom };
