import { jwtSecret } from './secret.js';
import type { Context, Hono } from 'hono';
import { hashIp, signToken, verifyToken, type TokenClaims } from './auth.js';
import type { Env } from './env.js';

export type App = { Bindings: Env; Variables: { user: TokenClaims } };
export type AppHono = Hono<App>;
export type Ctx = Context<App>;

export const SESSION_DAYS = 7;
export const nowSec = () => Math.floor(Date.now() / 1000);

export interface SessionUser {
  id: string;
  name: string;
  role: 'player' | 'admin';
  isGuest: boolean;
  email: string | null;
  emailVerified: boolean;
}

export function getCookie(header: string | undefined, name: string): string | undefined {
  return header?.split(';').map((s) => s.trim().split('=')).find(([k]) => k === name)?.[1];
}

function bearer(c: Ctx): string | undefined {
  const header = c.req.header('Authorization');
  return header?.startsWith('Bearer ') ? header.slice(7) : getCookie(c.req.header('Cookie'), 'ph_session');
}

/**
 * The signed-in user, checked against the database every time so a ban or role change
 * takes effect immediately (one primary-key read per request).
 */
export async function requireUser(c: Ctx): Promise<SessionUser | Response> {
  const token = bearer(c);
  const claims = token ? await verifyToken(token, (await jwtSecret(c.env)), 'session') : null;
  if (!claims) return c.json({ error: 'unauthorized' }, 401);
  const row = await c.env.DB.prepare(
    `SELECT id, display_name, role, is_guest, email, email_verified, banned_at, ban_reason FROM users WHERE id = ?1`,
  ).bind(claims.sub).first<{ id: string; display_name: string; role: string; is_guest: number; email: string; email_verified: number; banned_at: number | null; ban_reason: string | null }>();
  if (!row) return c.json({ error: 'unauthorized' }, 401);
  if (row.banned_at) return c.json({ error: `account suspended${row.ban_reason ? `: ${row.ban_reason}` : ''}` }, 403);
  return {
    id: row.id,
    name: row.display_name,
    role: row.role === 'admin' ? 'admin' : 'player',
    isGuest: !!row.is_guest,
    email: row.is_guest ? null : row.email,
    emailVerified: !!row.email_verified,
  };
}

export async function optionalUser(c: Ctx): Promise<SessionUser | null> {
  if (!bearer(c)) return null;
  const r = await requireUser(c);
  return r instanceof Response ? null : r;
}

export async function requireAdmin(c: Ctx): Promise<SessionUser | Response> {
  const u = await requireUser(c);
  if (u instanceof Response) return u;
  return u.role === 'admin' ? u : c.json({ error: 'admins only' }, 403);
}

/** Signs a 7-day session, sets it as an httpOnly cookie, and returns it for the app to keep. */
export async function issueSession(c: Ctx, user: { id: string; name: string }): Promise<string> {
  const token = await signToken({ sub: user.id, name: user.name, typ: 'session', exp: nowSec() + SESSION_DAYS * 86_400 }, (await jwtSecret(c.env)));
  const secure = new URL(c.req.url).protocol === 'https:' ? '; Secure' : '';
  c.header('Set-Cookie', `ph_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_DAYS * 86_400}${secure}`, { append: true });
  return token;
}

export function clearSession(c: Ctx) {
  c.header('Set-Cookie', 'ph_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0', { append: true });
}

/** The caller's IP (Cloudflare sets CF-Connecting-IP; local dev has none, so DEV_TOOLS uses 127.0.0.1). */
export function clientIp(c: Ctx): string | null {
  return c.req.header('CF-Connecting-IP') ?? (c.env.DEV_TOOLS === '1' ? '127.0.0.1' : null);
}

/** Records a hashed IP for the user (for same-IP collusion checks). Never stores the raw address. */
export async function recordIp(c: Ctx, userId: string): Promise<void> {
  const ip = clientIp(c);
  if (!ip) return;
  const h = await hashIp(ip, (await jwtSecret(c.env)));
  await c.env.DB.prepare(
    `INSERT INTO user_ips (user_id, ip_hash, first_seen, last_seen) VALUES (?1, ?2, ?3, ?3)
     ON CONFLICT(user_id, ip_hash) DO UPDATE SET last_seen = excluded.last_seen`,
  ).bind(userId, h, Date.now()).run();
}

export function appUrl(c: Ctx | null, env: Env): string {
  if (env.APP_URL) return env.APP_URL.replace(/\/$/, '');
  return c ? new URL(c.req.url).origin : 'http://localhost:8787';
}

export async function audit(env: Env, actorId: string | null, action: string, targetType: string, targetId: string | null, details: unknown, ipHash: string | null = null) {
  await env.DB.prepare(
    `INSERT INTO audit_log (id, actor_user_id, action, target_type, target_id, details_json, ip_hash, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
  ).bind(crypto.randomUUID(), actorId, action, targetType, targetId, JSON.stringify(details ?? null), ipHash, Date.now()).run();
}

export type { TokenClaims };
