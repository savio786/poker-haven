/**
 * The Spade Haven-style start page: free coin bonuses, invites, avatars, player cards and
 * player-made tables. Coins are play money only: they're shown on the start page and earned
 * from bonuses; table buy-ins stay free.
 */
import type { Env } from './env.js';
import { requireUser, type AppHono } from './http.js';
import { TABLES } from './tables.js';
import type { TableConfig } from './room.js';

/* ---------- rules (shared with the client through /api/v1/home) ---------- */

export const HOUR = 3_600_000;
export const SPIN_EVERY = 4 * HOUR;
export const HOURLY_EVERY = HOUR;
export const HOURLY_COINS = 100;
/** Same wheel as Spade Haven: 16 wedges, one 10K jackpot. */
export const WHEEL_VALUES = [500, 2500, 750, 250, 1000, 250, 10000, 1500, 250, 1000, 2000, 500, 750, 250, 5000, 1000];
/** Daily streak rewards, day 1 to day 7 (day 7 repeats while the streak lasts). */
export const DAILY_REWARDS = [500, 750, 1000, 1500, 2000, 3000, 5000];
export const INVITE_COINS = 2_500;
export const INVITE_CAP = 20;
export const AVATAR_KEYS = Array.from({ length: 20 }, (_, i) => `c${String(i + 1).padStart(2, '0')}`);

export const CITIES = ['New York', 'Chicago', 'Miami', 'Seattle', 'Las Vegas', 'London', 'Monaco'];
const citySlug = (c: string) => c.toLowerCase().replace(/[^a-z]/g, '');
/** Stakes players can choose when creating a table. */
export const STAKES = [
  { sb: 10, bb: 20, min: 400, max: 2_000 },
  { sb: 25, bb: 50, min: 1_000, max: 5_000 },
  { sb: 50, bb: 100, min: 2_000, max: 10_000 },
  { sb: 100, bb: 200, min: 4_000, max: 20_000 },
  { sb: 250, bb: 500, min: 10_000, max: 50_000 },
];
export const CUSTOM_TABLE = /^c-[a-z]{4,12}-[a-z0-9]{5}$/;
const CUSTOM_LIMIT_TOTAL = 40;
const CUSTOM_IDLE_MS = 2 * HOUR;

/* ---------- pure helpers (unit tested) ---------- */

export const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Streak after claiming today, given the last claim day: continues if it was yesterday, otherwise restarts at 1. */
export function nextStreak(lastDay: string | null, streak: number, now: number): { canClaim: boolean; streak: number; reward: number } {
  const today = utcDay(now);
  const yesterday = utcDay(now - 24 * HOUR);
  if (lastDay === today) return { canClaim: false, streak, reward: DAILY_REWARDS[Math.min(streak, 7) - 1] ?? DAILY_REWARDS[0]! };
  const s = lastDay === yesterday ? Math.min(streak + 1, 7) : 1;
  return { canClaim: true, streak: s, reward: DAILY_REWARDS[s - 1]! };
}

/** Level from hands played and won (10 XP a hand, 15 more for a win); level n needs 100·(n−1)² XP. */
export function levelOf(played: number, won: number): { level: number; pct: number; xp: number } {
  const xp = played * 10 + won * 15;
  const level = Math.floor(Math.sqrt(xp / 100)) + 1;
  const lo = 100 * (level - 1) ** 2;
  const hi = 100 * level ** 2;
  return { level, xp, pct: Math.round(((xp - lo) / (hi - lo)) * 100) };
}

export function randomIndex(n: number): number {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0]! % n;
}

const inviteCode = () => {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const a = new Uint8Array(7);
  crypto.getRandomValues(a);
  return Array.from(a, (x) => abc[x % abc.length]).join('');
};

/* ---------- coins ---------- */

async function grant(env: Env, userId: string, kind: string, amount: number): Promise<number> {
  const now = Date.now();
  const [, row] = await env.DB.batch([
    env.DB.prepare(`INSERT INTO coin_grants (id, user_id, kind, amount, created_at) VALUES (?1, ?2, ?3, ?4, ?5)`).bind(crypto.randomUUID(), userId, kind, amount, now),
    env.DB.prepare(`UPDATE users SET chip_balance = chip_balance + ?2 WHERE id = ?1 RETURNING chip_balance`).bind(userId, amount),
  ]);
  return (row!.results[0] as { chip_balance: number } | undefined)?.chip_balance ?? 0;
}

async function bonusRow(env: Env, userId: string) {
  await env.DB.prepare(`INSERT OR IGNORE INTO user_bonus (user_id) VALUES (?1)`).bind(userId).run();
  return (await env.DB.prepare(`SELECT last_spin, last_hourly, daily_day, daily_streak FROM user_bonus WHERE user_id = ?1`).bind(userId).first<{
    last_spin: number;
    last_hourly: number;
    daily_day: string | null;
    daily_streak: number;
  }>())!;
}

/** Called when someone signs up with an invite code: both players get coins (inviter capped). */
export async function applyInvite(env: Env, newUserId: string, code: unknown): Promise<void> {
  if (typeof code !== 'string' || !/^[A-Z0-9]{7}$/.test(code.toUpperCase())) return;
  const inviter = await env.DB.prepare(`SELECT id FROM users WHERE invite_code = ?1`).bind(code.toUpperCase()).first<{ id: string }>();
  if (!inviter || inviter.id === newUserId) return;
  const linked = await env.DB.prepare(`UPDATE users SET referred_by = ?2 WHERE id = ?1 AND referred_by IS NULL`).bind(newUserId, inviter.id).run();
  if (!linked.meta.changes) return;
  await grant(env, newUserId, 'invited', INVITE_COINS);
  const paid = await env.DB.prepare(`SELECT COUNT(*) AS n FROM coin_grants WHERE user_id = ?1 AND kind = 'invite'`).bind(inviter.id).first<{ n: number }>();
  if ((paid?.n ?? 0) < INVITE_CAP) await grant(env, inviter.id, 'invite', INVITE_COINS);
}

/* ---------- player stats, level and rings ---------- */

export function cityOf(tableId: string, custom: Map<string, string>): string | null {
  return TABLES[tableId]?.city ?? custom.get(tableId) ?? (/-t\d+$/.test(tableId) ? 'New York' : null);
}

async function playerCard(env: Env, userId: string) {
  const [u, totals, recent, byTable, customs] = await Promise.all([
    env.DB.prepare(`SELECT id, display_name, avatar, chip_balance, created_at, is_bot FROM users WHERE id = ?1`).bind(userId).first<{
      id: string; display_name: string; avatar: string | null; chip_balance: number; created_at: number; is_bot: number;
    }>(),
    env.DB.prepare(`SELECT COUNT(*) AS played, COALESCE(SUM(net > 0), 0) AS won, COALESCE(MAX(net), 0) AS best FROM hand_players WHERE user_id = ?1`).bind(userId).first<{ played: number; won: number; best: number }>(),
    env.DB.prepare(
      `SELECT hp.net FROM hand_players hp JOIN hands h ON h.id = hp.hand_id WHERE hp.user_id = ?1 ORDER BY h.started_at DESC LIMIT 5`,
    ).bind(userId).all<{ net: number }>(),
    env.DB.prepare(`SELECT h.table_id, COUNT(*) AS wins FROM hand_players hp JOIN hands h ON h.id = hp.hand_id WHERE hp.user_id = ?1 AND hp.net > 0 GROUP BY h.table_id`).bind(userId).all<{ table_id: string; wins: number }>(),
    env.DB.prepare(`SELECT id, city FROM custom_tables`).all<{ id: string; city: string }>(),
  ]);
  if (!u) return null;
  const custom = new Map(customs.results.map((r) => [r.id, r.city]));
  const rings: Record<string, number> = Object.fromEntries(CITIES.map((c) => [c, 0]));
  for (const r of byTable.results) {
    const c = cityOf(r.table_id, custom);
    if (c && c in rings) rings[c]! += r.wins;
  }
  const played = totals?.played ?? 0;
  const won = totals?.won ?? 0;
  return {
    id: u.id,
    name: u.display_name,
    avatar: u.avatar,
    bot: !!u.is_bot,
    coins: u.chip_balance,
    ...levelOf(played, won),
    stats: {
      played,
      won,
      winRate: played ? Math.round((won / played) * 1000) / 10 : 0,
      biggestWin: totals?.best ?? 0,
      last5: recent.results.map((r) => (r.net > 0 ? 'W' : r.net < 0 ? 'L' : 'T')).reverse(),
    },
    rings: CITIES.map((city) => ({ city, wins: rings[city] ?? 0 })),
  };
}

/* ---------- player-made tables ---------- */

export async function customConfig(env: Env, tableId: string): Promise<TableConfig | null> {
  if (!CUSTOM_TABLE.test(tableId)) return null;
  const r = await env.DB.prepare(`SELECT * FROM custom_tables WHERE id = ?1`).bind(tableId).first<{
    id: string; name: string; city: string; small_blind: number; big_blind: number; max_seats: number; min_buy_in: number; max_buy_in: number; created_by: string;
  }>();
  if (!r) return null;
  const base = TABLES['haven-1']!;
  return {
    ...base,
    tableId: r.id,
    name: r.name,
    city: r.city,
    createdBy: r.created_by,
    maxSeats: r.max_seats,
    blinds: { smallBlind: r.small_blind, bigBlind: r.big_blind, ante: 0 },
    minBuyIn: r.min_buy_in,
    maxBuyIn: r.max_buy_in,
    bombPotEvery: 0,
    practice: false,
  };
}

type PresenceSeat = { seat: number; userId: string; name: string; bot: boolean; avatar: string | null; stack: number };

/* ---------- routes ---------- */

/* ---------- tipping the dealer and gifts for players ---------- */

export const TIP_AMOUNTS = [10, 50, 100];
export const GIFTS: Record<string, { cost: number; give: number; label: string }> = {
  drink: { cost: 50, give: 0, label: 'a drink' },
  rose: { cost: 100, give: 0, label: 'a rose' },
  chips: { cost: 500, give: 500, label: '500 coins' },
};
const TABLE_ID = /^(haven-[a-z0-9-]{1,20}|c-[a-z]{4,12}-[a-z0-9]{5}|[a-z0-9-]{3,60}-t\d{1,4})$/;

/** Take coins if the player has enough. Returns the new balance, or null when they're short. */
async function spend(env: Env, userId: string, kind: string, amount: number): Promise<number | null> {
  const r = await env.DB.prepare(`UPDATE users SET chip_balance = chip_balance - ?2 WHERE id = ?1 AND chip_balance >= ?2 RETURNING chip_balance`).bind(userId, amount).first<{ chip_balance: number }>();
  if (!r) return null;
  await env.DB.prepare(`INSERT INTO coin_grants (id, user_id, kind, amount, created_at) VALUES (?1, ?2, ?3, ?4, ?5)`).bind(crypto.randomUUID(), userId, kind, -amount, Date.now()).run();
  return r.chip_balance;
}

/** One tip or gift every few seconds per player, so nobody floods the table. */
async function tooSoon(env: Env, userId: string): Promise<boolean> {
  const r = await env.DB.prepare(`SELECT MAX(created_at) AS t FROM coin_grants WHERE user_id = ?1 AND kind IN ('tip', 'gift')`).bind(userId).first<{ t: number | null }>();
  return !!r?.t && Date.now() - r.t < 4_000;
}

export function registerHomeRoutes(app: AppHono) {
  /** Tip the dealer: a few coins, and she thanks you in front of the table. */
  app.post('/api/v1/tables/:id/tip', async (c) => {
    const u = await requireUser(c);
    if (u instanceof Response) return u;
    const tableId = c.req.param('id');
    const b = await c.req.json<{ amount?: number }>().catch(() => ({}) as { amount?: number });
    const amount = Number(b.amount);
    if (!TABLE_ID.test(tableId) || !TIP_AMOUNTS.includes(amount)) return c.json({ error: 'bad_request', message: 'Choose a tip of 10, 50 or 100 coins.' }, 400);
    const stub = c.env.TABLE.get(c.env.TABLE.idFromName(tableId));
    const p = await stub.presence(u.id);
    if (!p.here) return c.json({ error: 'not_here', message: 'Open the table to tip the dealer.' }, 409);
    if (await tooSoon(c.env, u.id)) return c.json({ error: 'slow_down', message: 'One moment, the dealer is still saying thank you.' }, 429);
    const coins = await spend(c.env, u.id, 'tip', amount);
    if (coins === null) return c.json({ error: 'not_enough', message: "You don't have enough coins for that tip." }, 402);
    await stub.fx({ kind: 'tip', fromId: u.id, from: p.name ?? u.name, amount });
    return c.json({ coins });
  });

  /** Send another player a drink, a rose or coins. */
  app.post('/api/v1/tables/:id/gift', async (c) => {
    const u = await requireUser(c);
    if (u instanceof Response) return u;
    const tableId = c.req.param('id');
    const b = await c.req.json<{ to?: string; gift?: string }>().catch(() => ({}) as { to?: string; gift?: string });
    const g = b.gift ? GIFTS[b.gift] : undefined;
    if (!TABLE_ID.test(tableId) || !g || typeof b.to !== 'string' || b.to === u.id) return c.json({ error: 'bad_request', message: 'Pick a gift and a player.' }, 400);
    const stub = c.env.TABLE.get(c.env.TABLE.idFromName(tableId));
    const p = await stub.presence(u.id, b.to);
    if (!p.here) return c.json({ error: 'not_here', message: 'Open the table to send gifts.' }, 409);
    if (!p.otherSeated) return c.json({ error: 'not_seated', message: 'That player has left the table.' }, 409);
    if (g.give && p.otherBot) return c.json({ error: 'bot', message: "House bots can't keep coins, but they'd love a drink!" }, 400);
    if (await tooSoon(c.env, u.id)) return c.json({ error: 'slow_down', message: 'One gift at a time, please.' }, 429);
    if (g.give) {
      const today = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM coin_grants WHERE user_id = ?1 AND kind = 'gift' AND amount = ?2 AND created_at > ?3`).bind(u.id, -g.cost, Date.now() - 24 * HOUR).first<{ n: number }>();
      if ((today?.n ?? 0) >= 10) return c.json({ error: 'limit', message: 'You can send coins 10 times a day.' }, 429);
    }
    const coins = await spend(c.env, u.id, 'gift', g.cost);
    if (coins === null) return c.json({ error: 'not_enough', message: "You don't have enough coins for that gift." }, 402);
    if (g.give) await grant(c.env, b.to, 'gift_received', g.give);
    await stub.fx({ kind: 'gift', fromId: u.id, from: p.name ?? u.name, toId: b.to, gift: b.gift });
    return c.json({ coins });
  });

  /** Your coins, for the tip and gift menus. */
  app.get('/api/v1/me/coins', async (c) => {
    const u = await requireUser(c);
    if (u instanceof Response) return u;
    const r = await c.env.DB.prepare(`SELECT chip_balance FROM users WHERE id = ?1`).bind(u.id).first<{ chip_balance: number }>();
    return c.json({ coins: r?.chip_balance ?? 0 });
  });

  /** Everything the start page needs in one call. */
  app.get('/api/v1/home', async (c) => {
    const u = await requireUser(c);
    if (u instanceof Response) return u;
    const now = Date.now();
    let me = await c.env.DB.prepare(`SELECT invite_code, avatar FROM users WHERE id = ?1`).bind(u.id).first<{ invite_code: string | null; avatar: string | null }>();
    if (me && !me.invite_code) {
      for (let i = 0; i < 4; i++) {
        const code = inviteCode();
        const r = await c.env.DB.prepare(`UPDATE users SET invite_code = ?2 WHERE id = ?1 AND invite_code IS NULL AND NOT EXISTS (SELECT 1 FROM users WHERE invite_code = ?2)`).bind(u.id, code).run();
        if (r.meta.changes) { me = { ...me, invite_code: code }; break; }
      }
    }
    const [b, card, invited, unread] = await Promise.all([
      bonusRow(c.env, u.id),
      playerCard(c.env, u.id),
      c.env.DB.prepare(`SELECT COUNT(*) AS n FROM coin_grants WHERE user_id = ?1 AND kind = 'invite'`).bind(u.id).first<{ n: number }>(),
      c.env.DB.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?1 AND channel = 'in_app' AND read_at IS NULL`).bind(u.id).first<{ n: number }>(),
    ]);
    const daily = nextStreak(b.daily_day, b.daily_streak, now);
    return c.json({
      now,
      me: card,
      bonus: {
        spinReadyAt: b.last_spin + SPIN_EVERY,
        spinEvery: SPIN_EVERY,
        wheel: WHEEL_VALUES,
        hourlyReadyAt: b.last_hourly + HOURLY_EVERY,
        hourlyCoins: HOURLY_COINS,
        daily: { canClaim: daily.canClaim, streak: daily.canClaim ? daily.streak - 1 : daily.streak, nextReward: daily.reward, rewards: DAILY_REWARDS },
      },
      invite: { code: me?.invite_code ?? null, coins: INVITE_COINS, invited: invited?.n ?? 0, cap: INVITE_CAP },
      avatars: AVATAR_KEYS,
      unreadNotifications: unread?.n ?? 0,
    });
  });

  /** Spin the wheel: the server picks the wedge; the client animates to it. */
  app.post('/api/v1/bonus/spin', async (c) => {
    const u = await requireUser(c);
    if (u instanceof Response) return u;
    const now = Date.now();
    await bonusRow(c.env, u.id);
    const claim = await c.env.DB.prepare(`UPDATE user_bonus SET last_spin = ?2 WHERE user_id = ?1 AND last_spin <= ?3`).bind(u.id, now, now - SPIN_EVERY).run();
    if (!claim.meta.changes) return c.json({ error: 'not ready yet' }, 429);
    const index = randomIndex(WHEEL_VALUES.length);
    const prize = WHEEL_VALUES[index]!;
    const coins = await grant(c.env, u.id, 'spin', prize);
    return c.json({ index, prize, coins, nextAt: now + SPIN_EVERY });
  });

  app.post('/api/v1/bonus/hourly', async (c) => {
    const u = await requireUser(c);
    if (u instanceof Response) return u;
    const now = Date.now();
    await bonusRow(c.env, u.id);
    const claim = await c.env.DB.prepare(`UPDATE user_bonus SET last_hourly = ?2 WHERE user_id = ?1 AND last_hourly <= ?3`).bind(u.id, now, now - HOURLY_EVERY).run();
    if (!claim.meta.changes) return c.json({ error: 'not ready yet' }, 429);
    const coins = await grant(c.env, u.id, 'hourly', HOURLY_COINS);
    return c.json({ prize: HOURLY_COINS, coins, nextAt: now + HOURLY_EVERY });
  });

  app.post('/api/v1/bonus/daily', async (c) => {
    const u = await requireUser(c);
    if (u instanceof Response) return u;
    const now = Date.now();
    const b = await bonusRow(c.env, u.id);
    const d = nextStreak(b.daily_day, b.daily_streak, now);
    if (!d.canClaim) return c.json({ error: 'already claimed today' }, 429);
    // Only one claim wins even if two arrive at once: the row must still show the day we read.
    const claim = await c.env.DB.prepare(
      `UPDATE user_bonus SET daily_day = ?2, daily_streak = ?3 WHERE user_id = ?1 AND COALESCE(daily_day, '') = ?4`,
    ).bind(u.id, utcDay(now), d.streak, b.daily_day ?? '').run();
    if (!claim.meta.changes) return c.json({ error: 'already claimed today' }, 429);
    const coins = await grant(c.env, u.id, 'daily', d.reward);
    return c.json({ prize: d.reward, streak: d.streak, coins });
  });

  app.put('/api/v1/me/avatar', async (c) => {
    const u = await requireUser(c);
    if (u instanceof Response) return u;
    const b = await c.req.json<{ avatar?: unknown }>().catch(() => ({ avatar: undefined }));
    const avatar = b.avatar === null ? null : typeof b.avatar === 'string' && AVATAR_KEYS.includes(b.avatar) ? b.avatar : undefined;
    if (avatar === undefined) return c.json({ error: 'unknown picture' }, 400);
    await c.env.DB.prepare(`UPDATE users SET avatar = ?2 WHERE id = ?1`).bind(u.id, avatar).run();
    return c.json({ ok: true, avatar });
  });

  /** Profile card for any player (yours from the start page, others from a table seat). */
  app.get('/api/v1/players/:id/card', async (c) => {
    const card = await playerCard(c.env, c.req.param('id'));
    return card ? c.json(card) : c.json({ error: 'no such player' }, 404);
  });

  /** The lobby: fixed tables plus recent player-made ones, with who is sitting at each. */
  app.get('/api/v1/lobby', async (c) => {
    const now = Date.now();
    const [customs, presence] = await Promise.all([
      c.env.DB.prepare(`SELECT * FROM custom_tables WHERE created_at > ?1 ORDER BY created_at DESC LIMIT 60`).bind(now - 7 * 24 * HOUR).all<{
        id: string; name: string; city: string; small_blind: number; big_blind: number; max_seats: number; min_buy_in: number; max_buy_in: number; created_by: string; created_at: number;
      }>(),
      c.env.DB.prepare(`SELECT table_id, seats_json, hand_no, updated_at FROM table_presence`).all<{ table_id: string; seats_json: string; hand_no: number; updated_at: number }>(),
    ]);
    const seated = new Map(presence.results.map((p) => [p.table_id, { seats: JSON.parse(p.seats_json) as PresenceSeat[], handNo: p.hand_no, updatedAt: p.updated_at }]));
    const fixed = Object.values(TABLES).map((t) => ({
      tableId: t.tableId, name: t.name, city: t.city ?? null, maxSeats: t.maxSeats, blinds: t.blinds, minBuyIn: t.minBuyIn, maxBuyIn: t.maxBuyIn,
      practice: !!t.practice, custom: false, mine: false, seats: seated.get(t.tableId)?.seats ?? [], handNo: seated.get(t.tableId)?.handNo ?? 0,
    }));
    const me = c.req.header('Authorization') ? await requireUser(c) : null;
    const myId = me && !(me instanceof Response) ? me.id : null;
    const custom = customs.results
      .map((t) => ({
        tableId: t.id, name: t.name, city: t.city, maxSeats: t.max_seats, blinds: { smallBlind: t.small_blind, bigBlind: t.big_blind, ante: 0 },
        minBuyIn: t.min_buy_in, maxBuyIn: t.max_buy_in, practice: false, custom: true, mine: t.created_by === myId,
        seats: seated.get(t.id)?.seats ?? [], handNo: seated.get(t.id)?.handNo ?? 0, createdAt: t.created_at,
      }))
      // A player-made table stays listed while someone sits there, or for 2 hours after it was made.
      .filter((t) => t.seats.some((s) => !s.bot) || now - t.createdAt < CUSTOM_IDLE_MS);
    return c.json({ tables: [...fixed, ...custom], stakes: STAKES, cities: CITIES });
  });

  app.post('/api/v1/tables', async (c) => {
    const u = await requireUser(c);
    if (u instanceof Response) return u;
    const b = await c.req.json<{ stakes?: unknown; seats?: unknown }>().catch(() => ({ stakes: undefined, seats: undefined }));
    const st = typeof b.stakes === 'number' ? STAKES[b.stakes] : undefined;
    const seats = b.seats === 6 || b.seats === 9 ? b.seats : null;
    if (!st || !seats) return c.json({ error: 'choose the stakes and the number of seats' }, 400);
    const now = Date.now();
    // One fresh table per player at a time: reuse it if it's still recent.
    const mine = await c.env.DB.prepare(`SELECT id FROM custom_tables WHERE created_by = ?1 AND created_at > ?2 ORDER BY created_at DESC LIMIT 1`).bind(u.id, now - 10 * 60_000).first<{ id: string }>();
    if (mine) return c.json({ error: 'you made a table a few minutes ago; join that one or try again shortly', tableId: mine.id }, 429);
    const recent = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM custom_tables WHERE created_at > ?1`).bind(now - CUSTOM_IDLE_MS).first<{ n: number }>();
    if ((recent?.n ?? 0) >= CUSTOM_LIMIT_TOTAL) return c.json({ error: 'the lobby is full right now; join an open table' }, 429);
    const city = CITIES[randomIndex(CITIES.length)]!;
    const code = Array.from(crypto.getRandomValues(new Uint8Array(5)), (x) => 'abcdefghjkmnpqrstuvwxyz23456789'[x % 31]).join('');
    const id = `c-${citySlug(city)}-${code}`;
    const name = `${city} ${st.sb}/${st.bb}`;
    await c.env.DB.prepare(
      `INSERT INTO custom_tables (id, name, city, small_blind, big_blind, max_seats, min_buy_in, max_buy_in, created_by, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
    ).bind(id, name, city, st.sb, st.bb, seats, st.min, st.max, u.id, now).run();
    const config = await customConfig(c.env, id);
    await c.env.TABLE.get(c.env.TABLE.idFromName(id)).initCustomTable(config!);
    return c.json({ tableId: id, name, city });
  });
}
