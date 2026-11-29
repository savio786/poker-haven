import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { hashIp, signToken, verifyToken, type TokenClaims } from './auth.js';
import type { Env } from './env.js';
import { TABLES } from './tables.js';

export { TableDO } from './table-do.js';

type App = { Bindings: Env; Variables: { user: TokenClaims } };
const app = new Hono<App>();

const SESSION_DAYS = 7;
const TICKET_SECONDS = 30;
const nowSec = () => Math.floor(Date.now() / 1000);

app.use('/api/*', async (c, next) => {
  const allowed = (c.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return cors({ origin: (o) => (allowed.includes(o) ? o : null), credentials: true })(c, next);
});

app.onError((e, c) => {
  console.error(e);
  return c.json({ error: 'server_error' }, 500);
});

/* ---------- auth ---------- */

async function requireUser(c: Context<App>): Promise<TokenClaims | Response> {
  const header = c.req.header('Authorization');
  const token = header?.startsWith('Bearer ') ? header.slice(7) : getCookie(c.req.header('Cookie'), 'ph_session');
  const claims = token ? await verifyToken(token, c.env.JWT_SECRET, 'session') : null;
  return claims ?? c.json({ error: 'unauthorized' }, 401);
}

function getCookie(header: string | undefined, name: string): string | undefined {
  return header?.split(';').map((s) => s.trim().split('=')).find(([k]) => k === name)?.[1];
}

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
        `INSERT INTO users (id, email, display_name, role, confirmed_18, created_at) VALUES (?1, ?2, ?3, 'player', 0, ?4)`,
      ).bind(id, `${id}@guest.invalid`, display, Date.now()).run();
      break;
    } catch (e) {
      if (!String(e).includes('UNIQUE') || attempt === 4) throw e;
      display = `${name}#${Math.floor(1000 + Math.random() * 9000)}`;
    }
  }
  const ip = c.req.header('CF-Connecting-IP');
  if (ip) {
    const h = await hashIp(ip, c.env.JWT_SECRET);
    await c.env.DB.prepare(
      `INSERT INTO user_ips (user_id, ip_hash, first_seen, last_seen) VALUES (?1, ?2, ?3, ?3)
       ON CONFLICT(user_id, ip_hash) DO UPDATE SET last_seen = excluded.last_seen`,
    ).bind(id, h, Date.now()).run();
  }

  const token = await signToken({ sub: id, name: display, typ: 'session', exp: nowSec() + SESSION_DAYS * 86_400 }, c.env.JWT_SECRET);
  const secure = new URL(c.req.url).protocol === 'https:' ? '; Secure' : '';
  c.header('Set-Cookie', `ph_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_DAYS * 86_400}${secure}`);
  return c.json({ user: { id, name: display }, token });
});

app.get('/api/v1/me', async (c) => {
  const u = await requireUser(c);
  if (u instanceof Response) return u;
  return c.json({ user: { id: u.sub, name: u.name } });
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
    })),
  }),
);

/** A 30-second, single-use ticket for opening a table socket (keeps session tokens out of URLs and logs). */
app.post('/api/v1/ws-ticket', async (c) => {
  const u = await requireUser(c);
  if (u instanceof Response) return u;
  const body = await c.req.json<{ tableId?: unknown }>().catch(() => ({ tableId: undefined }));
  const tableId = typeof body.tableId === 'string' ? body.tableId : '';
  if (!TABLES[tableId]) return c.json({ error: 'unknown table' }, 404);
  const ticket = await signToken(
    { sub: u.sub, name: u.name, typ: 'ws', tableId, nonce: crypto.randomUUID(), exp: nowSec() + TICKET_SECONDS },
    c.env.JWT_SECRET,
  );
  return c.json({ ticket, expiresIn: TICKET_SECONDS });
});

app.get('/api/v1/tables/:tableId/ws', async (c) => {
  const tableId = c.req.param('tableId');
  if (!TABLES[tableId]) return c.json({ error: 'unknown table' }, 404);
  if (c.req.header('Upgrade') !== 'websocket') return c.json({ error: 'expected a websocket upgrade' }, 426);
  const claims = await verifyToken(c.req.query('ticket') ?? '', c.env.JWT_SECRET, 'ws');
  if (!claims || claims.tableId !== tableId || !claims.nonce) return c.json({ error: 'bad or expired ticket' }, 401);

  const headers = new Headers(c.req.raw.headers);
  headers.set('x-table-id', tableId);
  headers.set('x-user-id', claims.sub);
  headers.set('x-user-name', claims.name);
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
  if (!players.some((p) => p.user_id === u.sub)) return c.json({ error: 'you were not in this hand' }, 403);
  const { results: actions } = await c.env.DB.prepare(
    `SELECT seq, street, user_id, action, amount, to_amount FROM hand_actions WHERE hand_id = ?1 ORDER BY seq`,
  ).bind(handId).all();
  return c.json({
    hand: { ...hand, deck_reveal: hand.deck_reveal },
    players: players.map((p) => ({ ...p, hole_cards: p.user_id === u.sub || p.showed ? p.hole_cards : null })),
    actions,
  });
});

app.get('/api/v1/me/hands', async (c) => {
  const u = await requireUser(c);
  if (u instanceof Response) return u;
  const { results } = await c.env.DB.prepare(
    `SELECT h.id, h.table_id, h.hand_no, h.board, h.ended_at, hp.seat, hp.hole_cards, hp.net
     FROM hand_players hp JOIN hands h ON h.id = hp.hand_id WHERE hp.user_id = ?1 ORDER BY h.ended_at DESC LIMIT 50`,
  ).bind(u.sub).all();
  return c.json({ hands: results });
});

app.notFound((c) => (c.req.path.startsWith('/api/') ? c.json({ error: 'not found' }, 404) : c.env.ASSETS.fetch(c.req.raw)));

export default app;
