import { jwtSecret } from './secret.js';
import { verifyToken } from './auth.js';
import type { Env } from './env.js';
import { requireUser, type AppHono } from './http.js';
import { DEFAULT_COSMETICS, seasonOf } from './rewards.js';

const NAME_RE = /^[A-Za-z0-9 _-]{2,20}$/;

export function registerMeRoutes(app: AppHono) {
  /** Who I am, what I've unlocked and equipped, and my settings. */
  app.get('/api/v1/me', async (c) => {
    const u = await requireUser(c);
    if (u instanceof Response) return u;
    const [cos, badges, prefs, unread] = await Promise.all([
      c.env.DB.prepare(
        `SELECT c.id, c.kind, c.name, c.asset_key, COALESCE(uc.equipped, 0) AS equipped, uc.user_id IS NOT NULL AS owned
         FROM cosmetics c LEFT JOIN user_cosmetics uc ON uc.cosmetic_id = c.id AND uc.user_id = ?1 ORDER BY c.kind, c.id`,
      ).bind(u.id).all<{ id: string; kind: string; name: string; asset_key: string; equipped: number; owned: number }>(),
      c.env.DB.prepare(
        `SELECT b.id, b.name, b.description, b.icon_key, COUNT(ub.badge_id) AS times, MIN(ub.awarded_at) AS first_at
         FROM badges b LEFT JOIN user_badges ub ON ub.badge_id = b.id AND ub.user_id = ?1 GROUP BY b.id ORDER BY b.rowid`,
      ).bind(u.id).all(),
      c.env.DB.prepare(`SELECT email_enabled, weekly_enabled FROM notification_prefs WHERE user_id = ?1`).bind(u.id).first<{ email_enabled: number; weekly_enabled: number }>(),
      c.env.DB.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?1 AND channel = 'in_app' AND read_at IS NULL`).bind(u.id).first<{ n: number }>(),
    ]);
    const cosmetics = cos.results.map((x) => ({ ...x, owned: !!x.owned || DEFAULT_COSMETICS.includes(x.id), equipped: !!x.equipped }));
    const equipped: Record<string, string> = { card_back: 'crimson', table_felt: 'crimson', chip_set: 'none' };
    for (const x of cosmetics) if (x.equipped) equipped[x.kind] = x.asset_key;
    return c.json({
      user: u,
      cosmetics,
      equipped: { cardBack: equipped.card_back, felt: equipped.table_felt, frame: equipped.chip_set },
      badges: badges.results,
      prefs: { emailEnabled: prefs ? !!prefs.email_enabled : true, weeklyEnabled: !!prefs?.weekly_enabled },
      unreadNotifications: unread?.n ?? 0,
    });
  });

  app.patch('/api/v1/me', async (c) => {
    const u = await requireUser(c);
    if (u instanceof Response) return u;
    const b = await c.req.json<{ name?: string }>().catch(() => ({}) as { name?: string });
    const name = typeof b.name === 'string' ? b.name.trim() : '';
    if (!NAME_RE.test(name)) return c.json({ error: 'name must be 2-20 letters, numbers, spaces, - or _' }, 400);
    const taken = await c.env.DB.prepare(`SELECT id FROM users WHERE display_name = ?1 COLLATE NOCASE AND id != ?2`).bind(name, u.id).first();
    if (taken) return c.json({ error: 'that name is taken' }, 409);
    await c.env.DB.prepare(`UPDATE users SET display_name = ?2 WHERE id = ?1`).bind(u.id, name).run();
    return c.json({ ok: true, name });
  });

  app.put('/api/v1/me/cosmetics/equip', async (c) => {
    const u = await requireUser(c);
    if (u instanceof Response) return u;
    const b = await c.req.json<{ cosmeticId?: string }>().catch(() => ({}) as { cosmeticId?: string });
    const item = await c.env.DB.prepare(`SELECT id, kind FROM cosmetics WHERE id = ?1`).bind(b.cosmeticId ?? '').first<{ id: string; kind: string }>();
    if (!item) return c.json({ error: 'unknown item' }, 404);
    if (!DEFAULT_COSMETICS.includes(item.id)) {
      const owned = await c.env.DB.prepare(`SELECT 1 FROM user_cosmetics WHERE user_id = ?1 AND cosmetic_id = ?2`).bind(u.id, item.id).first();
      if (!owned) return c.json({ error: 'you have not unlocked that yet' }, 403);
    }
    await c.env.DB.batch([
      c.env.DB.prepare(`UPDATE user_cosmetics SET equipped = 0 WHERE user_id = ?1 AND cosmetic_id IN (SELECT id FROM cosmetics WHERE kind = ?2)`).bind(u.id, item.kind),
      c.env.DB.prepare(`INSERT INTO user_cosmetics (user_id, cosmetic_id, equipped, awarded_at) VALUES (?1, ?2, 1, ?3) ON CONFLICT(user_id, cosmetic_id) DO UPDATE SET equipped = 1`).bind(u.id, item.id, Date.now()),
    ]);
    return c.json({ ok: true });
  });

  app.get('/api/v1/me/notifications', async (c) => {
    const u = await requireUser(c);
    if (u instanceof Response) return u;
    const { results } = await c.env.DB.prepare(
      `SELECT id, kind, payload_json, read_at, created_at FROM notifications WHERE user_id = ?1 AND channel = 'in_app' ORDER BY created_at DESC LIMIT 30`,
    ).bind(u.id).all<{ id: string; kind: string; payload_json: string; read_at: number | null; created_at: number }>();
    return c.json({ notifications: results.map((n) => ({ id: n.id, kind: n.kind, ...JSON.parse(n.payload_json), read: !!n.read_at, at: n.created_at })) });
  });

  app.post('/api/v1/me/notifications/read', async (c) => {
    const u = await requireUser(c);
    if (u instanceof Response) return u;
    await c.env.DB.prepare(`UPDATE notifications SET read_at = ?2 WHERE user_id = ?1 AND channel = 'in_app' AND read_at IS NULL`).bind(u.id, Date.now()).run();
    return c.json({ ok: true });
  });

  app.put('/api/v1/me/notification-prefs', async (c) => {
    const u = await requireUser(c);
    if (u instanceof Response) return u;
    const b = await c.req.json<{ emailEnabled?: boolean; weeklyEnabled?: boolean }>().catch(() => ({}) as { emailEnabled?: boolean; weeklyEnabled?: boolean });
    await c.env.DB.prepare(
      `INSERT INTO notification_prefs (user_id, email_enabled, weekly_enabled) VALUES (?1, ?2, ?3)
       ON CONFLICT(user_id) DO UPDATE SET email_enabled = excluded.email_enabled, weekly_enabled = excluded.weekly_enabled`,
    ).bind(u.id, b.emailEnabled === false ? 0 : 1, b.weeklyEnabled ? 1 : 0).run();
    return c.json({ ok: true });
  });

  /** Tournament results and season stats (mine, or anyone's public profile). */
  async function profile(env: Env, userId: string) {
    const user = await env.DB.prepare(`SELECT id, display_name, created_at, is_guest FROM users WHERE id = ?1 AND banned_at IS NULL`).bind(userId)
      .first<{ id: string; display_name: string; created_at: number; is_guest: number }>();
    if (!user) return null;
    const season = seasonOf(Date.now());
    const [results, badges, standing, frame] = await Promise.all([
      env.DB.prepare(
        `SELECT t.id, t.name, t.starts_at, e.finish_position AS place, e.points_awarded AS points,
           (SELECT COUNT(*) FROM tournament_entries x WHERE x.tournament_id = t.id AND x.status IN ('eliminated', 'winner')) AS entrants
         FROM tournament_entries e JOIN tournaments t ON t.id = e.tournament_id
         WHERE e.user_id = ?1 AND t.status = 'finished' AND e.finish_position IS NOT NULL ORDER BY t.starts_at DESC LIMIT 20`,
      ).bind(userId).all(),
      env.DB.prepare(
        `SELECT b.id, b.name, b.description, b.icon_key, COUNT(*) AS times FROM user_badges ub JOIN badges b ON b.id = ub.badge_id WHERE ub.user_id = ?1 GROUP BY b.id ORDER BY MIN(ub.awarded_at)`,
      ).bind(userId).all(),
      env.DB.prepare(
        `SELECT points, events_played, wins, best_finish,
           (SELECT COUNT(*) + 1 FROM season_standings s2 WHERE s2.season_id = s.season_id AND s2.points > s.points) AS rank
         FROM season_standings s WHERE season_id = ?1 AND user_id = ?2`,
      ).bind(season.id, userId).first(),
      env.DB.prepare(`SELECT c.asset_key FROM user_cosmetics uc JOIN cosmetics c ON c.id = uc.cosmetic_id WHERE uc.user_id = ?1 AND uc.equipped = 1 AND c.kind = 'chip_set'`).bind(userId).first<{ asset_key: string }>(),
    ]);
    return {
      player: { id: user.id, name: user.display_name, since: user.created_at, guest: !!user.is_guest, frame: frame?.asset_key ?? 'none' },
      season: { id: season.id, name: season.name, ...(standing ?? { points: 0, events_played: 0, wins: 0, best_finish: null, rank: null }) },
      badges: badges.results,
      results: results.results,
    };
  }

  app.get('/api/v1/me/results', async (c) => {
    const u = await requireUser(c);
    if (u instanceof Response) return u;
    return c.json(await profile(c.env, u.id));
  });

  app.get('/api/v1/players/:id', async (c) => {
    const p = await profile(c.env, c.req.param('id'));
    return p ? c.json(p) : c.json({ error: 'not found' }, 404);
  });

  /* ---------- seasons ---------- */

  app.get('/api/v1/seasons', async (c) => {
    const current = seasonOf(Date.now());
    await c.env.DB.prepare(`INSERT OR IGNORE INTO seasons (id, name, starts_at, ends_at) VALUES (?1, ?2, ?3, ?4)`).bind(current.id, current.name, current.startsAt, current.endsAt).run();
    const { results } = await c.env.DB.prepare(`SELECT id, name, starts_at, ends_at FROM seasons ORDER BY starts_at DESC LIMIT 12`).all();
    return c.json({ current: current.id, seasons: results });
  });

  app.get('/api/v1/seasons/:id/leaderboard', async (c) => {
    const id = c.req.param('id') === 'current' ? seasonOf(Date.now()).id : c.req.param('id');
    const offset = Math.max(0, Number(c.req.query('offset') ?? 0) || 0);
    const season = await c.env.DB.prepare(`SELECT id, name, starts_at, ends_at FROM seasons WHERE id = ?1`).bind(id).first();
    const { results } = await c.env.DB.prepare(
      `SELECT s.user_id, u.display_name AS name, s.points, s.events_played, s.wins, s.best_finish,
         (SELECT c.asset_key FROM user_cosmetics uc JOIN cosmetics c ON c.id = uc.cosmetic_id WHERE uc.user_id = s.user_id AND uc.equipped = 1 AND c.kind = 'chip_set') AS frame
       FROM season_standings s JOIN users u ON u.id = s.user_id
       WHERE s.season_id = ?1 AND u.banned_at IS NULL ORDER BY s.points DESC, s.wins DESC, s.best_finish ASC LIMIT 100 OFFSET ?2`,
    ).bind(id, offset).all<Record<string, unknown>>();
    const count = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM season_standings WHERE season_id = ?1`).bind(id).first<{ n: number }>();
    return c.json({ season: season ?? { id, name: seasonOf(Date.now()).name }, total: count?.n ?? 0, standings: results.map((r, i) => ({ rank: offset + i + 1, ...r })) });
  });

  /* ---------- unsubscribe (link in every email) ---------- */

  app.get('/api/v1/unsubscribe', async (c) => {
    const claims = await verifyToken(c.req.query('token') ?? '', (await jwtSecret(c.env)), 'unsub');
    const page = (msg: string) =>
      c.html(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Poker Haven</title>
<body style="margin:0;background:#14040a;color:#fbf1dc;font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh">
<div style="max-width:420px;padding:28px;border:1px solid #8f6418;border-radius:16px;background:#3a0b18;text-align:center">
<h1 style="color:#f8dd94;margin-top:0">Poker Haven</h1><p>${msg}</p><p><a style="color:#efc35e" href="/">Back to the tables</a></p></div></body>`);
    if (!claims) return page('This unsubscribe link is not valid any more. You can turn emails off in your profile.');
    await c.env.DB.prepare(
      `INSERT INTO notification_prefs (user_id, email_enabled, weekly_enabled) VALUES (?1, 0, 0)
       ON CONFLICT(user_id) DO UPDATE SET email_enabled = 0, weekly_enabled = 0`,
    ).bind(claims.sub).run();
    return page("You're unsubscribed. We won't email you again unless you turn emails back on in your profile.");
  });
}
