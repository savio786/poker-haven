/**
 * Web Push alerts ("It's your turn", "The tournament starts soon", "Your mega spin is ready").
 *
 * Free and self-contained: no push provider account. The VAPID key pair is made on first use and
 * kept in the settings table (like the sign-in secret). We send "empty" pushes, which need no
 * payload encryption; the service worker then asks /api/v1/push/latest for the words to show.
 */
import type { Env } from './env.js';
import { requireUser, type AppHono } from './http.js';

const b64url = (buf: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(buf instanceof Uint8Array ? buf : new Uint8Array(buf)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const enc = new TextEncoder();

/** The push services browsers use. We only ever contact these, so a subscription can't point us anywhere else. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /\.notify\.windows\.com$/, /^android\.googleapis\.com$/];
export function validEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== 'string' || endpoint.length > 1000) return false;
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && PUSH_HOSTS.some((h) => h.test(u.hostname));
  } catch {
    return false;
  }
}

interface Vapid { publicKey: string; privateJwk: JsonWebKey }
let cached: Vapid | null = null;

/** The server's VAPID key pair, created once and stored. */
export async function vapid(env: Env): Promise<Vapid> {
  if (cached) return cached;
  const read = async () => {
    const r = await env.DB.prepare(`SELECT value_json FROM settings WHERE key = 'vapid'`).first<{ value_json: string }>();
    return r ? (JSON.parse(r.value_json) as Vapid) : null;
  };
  let v = await read();
  if (!v) {
    const kp = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    const raw = (await crypto.subtle.exportKey('raw', kp.publicKey)) as ArrayBuffer;
    const fresh: Vapid = { publicKey: b64url(raw), privateJwk: (await crypto.subtle.exportKey('jwk', kp.privateKey)) as JsonWebKey };
    await env.DB.prepare(`INSERT OR IGNORE INTO settings (key, value_json, updated_at, updated_by) VALUES ('vapid', ?1, ?2, 'system')`)
      .bind(JSON.stringify(fresh), Date.now()).run();
    v = await read(); // another request may have won the race; use whichever was stored
  }
  cached = v!;
  return cached;
}

/** The signed token push services ask for (RFC 8292), valid for 12 hours. */
async function vapidAuth(env: Env, endpoint: string): Promise<string> {
  const v = await vapid(env);
  const key = await crypto.subtle.importKey('jwk', v.privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64url(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'mailto:noreply@sedigitaltransformation.com' })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${head}.${body}`));
  return `vapid t=${head}.${body}.${b64url(sig)}, k=${v.publicKey}`;
}

export interface PushMessage { title: string; body: string; link?: string; tag?: string }

/** Ring every browser this player turned alerts on in. Dead subscriptions are removed. */
export async function pushTo(env: Env, userId: string, m: PushMessage): Promise<number> {
  const { results } = await env.DB.prepare(`SELECT endpoint FROM push_subs WHERE user_id = ?1 LIMIT 10`).bind(userId).all<{ endpoint: string }>();
  let sent = 0;
  for (const { endpoint } of results) {
    if (!validEndpoint(endpoint)) continue;
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO push_outbox (endpoint, title, body, link, tag, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT(endpoint) DO UPDATE SET title = excluded.title, body = excluded.body, link = excluded.link, tag = excluded.tag, created_at = excluded.created_at`,
    ).bind(endpoint, m.title.slice(0, 120), m.body.slice(0, 300), m.link ?? null, m.tag ?? null, now).run();
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: await vapidAuth(env, endpoint), TTL: '3600', Urgency: 'high', 'Content-Length': '0' },
      });
      if (res.status === 404 || res.status === 410) {
        await env.DB.prepare(`DELETE FROM push_subs WHERE endpoint = ?1`).bind(endpoint).run();
        await env.DB.prepare(`DELETE FROM push_outbox WHERE endpoint = ?1`).bind(endpoint).run();
      } else if (res.ok) {
        sent++;
        await env.DB.prepare(`UPDATE push_subs SET last_sent_at = ?2 WHERE endpoint = ?1`).bind(endpoint, now).run();
      }
    } catch { /* push service unreachable: try again next time */ }
  }
  return sent;
}

/** "Your mega spin is ready": once per spin, for players with alerts on (run by the 15-minute clock). */
export async function sendSpinReady(env: Env, now: number, spinEvery: number) {
  const { results } = await env.DB.prepare(
    `SELECT b.user_id, b.last_spin + ?2 AS ready_at FROM user_bonus b
     WHERE b.last_spin IS NOT NULL AND b.last_spin + ?2 <= ?1 AND b.last_spin + ?2 > ?1 - 3 * 3600000
       AND (b.spin_push_at IS NULL OR b.spin_push_at < b.last_spin + ?2)
       AND EXISTS (SELECT 1 FROM push_subs s WHERE s.user_id = b.user_id) LIMIT 500`,
  ).bind(now, spinEvery).all<{ user_id: string; ready_at: number }>();
  for (const r of results) {
    await env.DB.prepare(`UPDATE user_bonus SET spin_push_at = ?2 WHERE user_id = ?1`).bind(r.user_id, now).run();
    await pushTo(env, r.user_id, { title: 'Your mega spin is ready 🎡', body: 'Spin the wheel for up to 10,000 free coins.', link: '#/', tag: 'spin' });
  }
}

export function registerPushRoutes(app: AppHono) {
  app.get('/api/v1/push/key', async (c) => c.json({ publicKey: (await vapid(c.env)).publicKey }));

  app.post('/api/v1/push/subscribe', async (c) => {
    const u = await requireUser(c);
    if (u instanceof Response) return u;
    const b = await c.req.json<{ endpoint?: unknown }>().catch(() => ({}) as { endpoint?: unknown });
    if (!validEndpoint(b.endpoint)) return c.json({ error: 'bad_request', message: "This browser's alert address isn't one we can use." }, 400);
    const n = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM push_subs WHERE user_id = ?1`).bind(u.id).first<{ n: number }>();
    if ((n?.n ?? 0) >= 10) await c.env.DB.prepare(`DELETE FROM push_subs WHERE endpoint IN (SELECT endpoint FROM push_subs WHERE user_id = ?1 ORDER BY created_at LIMIT 1)`).bind(u.id).run();
    await c.env.DB.prepare(
      `INSERT INTO push_subs (endpoint, user_id, created_at) VALUES (?1, ?2, ?3) ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id`,
    ).bind(b.endpoint, u.id, Date.now()).run();
    return c.json({ ok: true });
  });

  app.post('/api/v1/push/unsubscribe', async (c) => {
    const b = await c.req.json<{ endpoint?: unknown }>().catch(() => ({}) as { endpoint?: unknown });
    if (typeof b.endpoint === 'string') {
      await c.env.DB.prepare(`DELETE FROM push_subs WHERE endpoint = ?1`).bind(b.endpoint).run();
      await c.env.DB.prepare(`DELETE FROM push_outbox WHERE endpoint = ?1`).bind(b.endpoint).run();
    }
    return c.json({ ok: true });
  });

  /** For the service worker: the words for the alert that just rang. The endpoint is the browser's own secret address. */
  app.post('/api/v1/push/latest', async (c) => {
    const b = await c.req.json<{ endpoint?: unknown }>().catch(() => ({}) as { endpoint?: unknown });
    if (!validEndpoint(b.endpoint)) return c.json({ error: 'bad_request' }, 400);
    const m = await c.env.DB.prepare(`SELECT title, body, link, tag, created_at FROM push_outbox WHERE endpoint = ?1`).bind(b.endpoint).first<{ title: string; body: string; link: string | null; tag: string | null; created_at: number }>();
    if (!m || Date.now() - m.created_at > 6 * 3600_000) return c.json({ title: 'Poker Haven', body: 'Something new is waiting for you at the tables.', link: '#/' });
    return c.json(m);
  });

  /** Send yourself a test alert from Settings. */
  app.post('/api/v1/push/test', async (c) => {
    const u = await requireUser(c);
    if (u instanceof Response) return u;
    const sent = await pushTo(c.env, u.id, { title: 'Alerts are on ✅', body: "You'll hear from us when your tournament starts or your mega spin is ready.", link: '#/', tag: 'test' });
    return c.json({ sent });
  });
}
