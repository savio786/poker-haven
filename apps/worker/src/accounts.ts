import { jwtSecret } from './secret.js';
import { signToken, verifyToken } from './auth.js';
import { layout, sendEmail } from './email.js';
import type { Env } from './env.js';
import { appUrl, audit, clearSession, getCookie, issueSession, nowSec, recordIp, requireUser, type AppHono, type Ctx } from './http.js';
import { passwordProblem, randomToken, sha256Hex } from './passwords.js';
import { heavy } from './heavy-do.js';
import { applyInvite } from './home.js';

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
const NAME_RE = /^[A-Za-z0-9 _-]{2,20}$/;
const LOCK_AFTER = 5;
const LOCK_MS = 15 * 60_000;

const isAdminEmail = (env: Env, email: string) =>
  (env.ADMIN_EMAILS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean).includes(email.toLowerCase());

async function body<T>(c: Ctx): Promise<Partial<T>> {
  return (await c.req.json<T>().catch(() => ({}))) as Partial<T>;
}

/** Creates a one-time link token (verify: 2 days, reset: 1 hour); only its hash is stored. */
async function makeEmailToken(env: Env, userId: string, kind: 'verify' | 'reset'): Promise<string> {
  const token = randomToken();
  const ttl = kind === 'verify' ? 2 * 86_400_000 : 3_600_000;
  await env.DB.prepare(`INSERT INTO email_tokens (token_hash, user_id, kind, expires_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5)`)
    .bind(await sha256Hex(token), userId, kind, Date.now() + ttl, Date.now()).run();
  return token;
}

async function useEmailToken(env: Env, token: string, kind: 'verify' | 'reset'): Promise<string | null> {
  const h = await sha256Hex(token);
  const row = await env.DB.prepare(`SELECT user_id, expires_at, used_at FROM email_tokens WHERE token_hash = ?1 AND kind = ?2`).bind(h, kind)
    .first<{ user_id: string; expires_at: number; used_at: number | null }>();
  if (!row || row.used_at || row.expires_at < Date.now()) return null;
  await env.DB.prepare(`UPDATE email_tokens SET used_at = ?2 WHERE token_hash = ?1`).bind(h, Date.now()).run();
  return row.user_id;
}

export async function sendVerification(c: Ctx, user: { id: string; name: string; email: string }) {
  const token = await makeEmailToken(c.env, user.id, 'verify');
  const url = `${appUrl(c, c.env)}/#/verify?token=${token}`;
  const { html, text } = layout({
    heading: `Welcome to Poker Haven, ${user.name}!`,
    lines: ['Confirm your email so we can send tournament reminders and your results.', 'This link works for 2 days.'],
    button: { label: 'Confirm my email', url },
  });
  await sendEmail(c.env, { to: user.email, userId: user.id, subject: 'Confirm your Poker Haven email', text, html });
}

async function nameTaken(env: Env, name: string, exceptId?: string) {
  const row = await env.DB.prepare(`SELECT id FROM users WHERE display_name = ?1 COLLATE NOCASE`).bind(name).first<{ id: string }>();
  return !!row && row.id !== exceptId;
}

export function registerAccountRoutes(app: AppHono) {
  app.get('/api/v1/auth/config', (c) => c.json({ google: !!(c.env.GOOGLE_CLIENT_ID && c.env.GOOGLE_CLIENT_SECRET) }));

  /**
   * Create an account. If the request carries a guest session, the guest is upgraded in place:
   * same id, so hand history and tournament results carry over.
   */
  app.post('/api/v1/auth/register', async (c) => {
    const b = await body<{ email: string; password: string; name: string; confirmed18: boolean }>(c);
    const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
    const name = typeof b.name === 'string' ? b.name.trim() : '';
    if (!EMAIL_RE.test(email)) return c.json({ error: 'enter a valid email address' }, 400);
    const pwProblem = passwordProblem(b.password);
    if (pwProblem) return c.json({ error: pwProblem }, 400);
    if (b.confirmed18 !== true) return c.json({ error: 'you must be 18 or older to play' }, 400);

    const existing = await c.env.DB.prepare(`SELECT id FROM users WHERE email = ?1`).bind(email).first();
    if (existing) return c.json({ error: 'an account with that email already exists; sign in instead' }, 409);

    const hash = await heavy(c.env).hash(b.password!);
    const role = isAdminEmail(c.env, email) ? 'admin' : 'player';
    const guest = c.req.header('Authorization') ? await requireUser(c) : null;
    let id: string;
    let display: string;
    if (guest && !(guest instanceof Response) && guest.isGuest) {
      id = guest.id;
      display = name && NAME_RE.test(name) && !(await nameTaken(c.env, name, id)) ? name : guest.name;
      await c.env.DB.prepare(
        `UPDATE users SET email = ?2, password_hash = ?3, display_name = ?4, is_guest = 0, confirmed_18 = 1, role = CASE WHEN ?5 = 'admin' THEN 'admin' ELSE role END WHERE id = ?1`,
      ).bind(id, email, hash, display, role).run();
    } else {
      if (!NAME_RE.test(name)) return c.json({ error: 'name must be 2-20 letters, numbers, spaces, - or _' }, 400);
      if (await nameTaken(c.env, name)) return c.json({ error: 'that name is taken' }, 409);
      id = crypto.randomUUID();
      display = name;
      await c.env.DB.prepare(
        `INSERT INTO users (id, email, password_hash, display_name, role, confirmed_18, is_guest, created_at) VALUES (?1, ?2, ?3, ?4, ?5, 1, 0, ?6)`,
      ).bind(id, email, hash, display, role, Date.now()).run();
    }
    await recordIp(c, id);
    await applyInvite(c.env, id, (b as { invite?: unknown }).invite);
    await sendVerification(c, { id, name: display, email });
    const token = await issueSession(c, { id, name: display });
    return c.json({ user: { id, name: display }, token });
  });

  app.post('/api/v1/auth/login', async (c) => {
    const b = await body<{ email: string; password: string }>(c);
    const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
    const row = await c.env.DB.prepare(
      `SELECT id, display_name, password_hash, failed_logins, locked_until, banned_at, role FROM users WHERE email = ?1 AND is_guest = 0`,
    ).bind(email).first<{ id: string; display_name: string; password_hash: string | null; failed_logins: number; locked_until: number | null; banned_at: number | null; role: string }>();
    const generic = c.json({ error: 'wrong email or password' }, 401);
    if (!row) {
      await heavy(c.env).verify('x', 'pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='); // same timing as a real check
      return generic;
    }
    if (row.locked_until && row.locked_until > Date.now()) {
      return c.json({ error: `too many attempts; try again in ${Math.ceil((row.locked_until - Date.now()) / 60_000)} minutes` }, 429);
    }
    if (!(await heavy(c.env).verify(String(b.password ?? ''), row.password_hash))) {
      const fails = row.failed_logins + 1;
      await c.env.DB.prepare(`UPDATE users SET failed_logins = ?2, locked_until = ?3 WHERE id = ?1`)
        .bind(row.id, fails >= LOCK_AFTER ? 0 : fails, fails >= LOCK_AFTER ? Date.now() + LOCK_MS : null).run();
      return generic;
    }
    if (row.banned_at) return c.json({ error: 'account suspended' }, 403);
    await c.env.DB.prepare(`UPDATE users SET failed_logins = 0, locked_until = NULL, role = CASE WHEN ?2 = 1 THEN 'admin' ELSE role END WHERE id = ?1`)
      .bind(row.id, isAdminEmail(c.env, email) ? 1 : 0).run();
    await recordIp(c, row.id);
    const token = await issueSession(c, { id: row.id, name: row.display_name });
    return c.json({ user: { id: row.id, name: row.display_name }, token });
  });

  app.post('/api/v1/auth/logout', (c) => {
    clearSession(c);
    return c.json({ ok: true });
  });

  /** After Google sign-in the session is only in a cookie; the app calls this to get it as a token. */
  app.post('/api/v1/auth/session', async (c) => {
    const u = await requireUser(c);
    if (u instanceof Response) return u;
    const token = await issueSession(c, u);
    return c.json({ user: { id: u.id, name: u.name }, token });
  });

  app.post('/api/v1/auth/verify-email', async (c) => {
    const b = await body<{ token: string }>(c);
    const userId = typeof b.token === 'string' ? await useEmailToken(c.env, b.token, 'verify') : null;
    if (!userId) return c.json({ error: 'this link has expired or was already used' }, 400);
    await c.env.DB.prepare(`UPDATE users SET email_verified = 1 WHERE id = ?1`).bind(userId).run();
    await c.env.DB.prepare(`INSERT OR IGNORE INTO notification_prefs (user_id) VALUES (?1)`).bind(userId).run();
    return c.json({ ok: true });
  });

  app.post('/api/v1/auth/verify-email/resend', async (c) => {
    const u = await requireUser(c);
    if (u instanceof Response) return u;
    if (!u.email) return c.json({ error: 'add an email to your account first' }, 400);
    if (u.emailVerified) return c.json({ ok: true, alreadyVerified: true });
    await sendVerification(c, { id: u.id, name: u.name, email: u.email });
    return c.json({ ok: true });
  });

  /** Always answers the same way, so it can't be used to find out who has an account. */
  app.post('/api/v1/auth/password/forgot', async (c) => {
    const b = await body<{ email: string }>(c);
    const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
    const row = await c.env.DB.prepare(`SELECT id, display_name FROM users WHERE email = ?1 AND is_guest = 0 AND banned_at IS NULL`).bind(email)
      .first<{ id: string; display_name: string }>();
    if (row) {
      const token = await makeEmailToken(c.env, row.id, 'reset');
      const { html, text } = layout({
        heading: 'Reset your password',
        lines: [`Hi ${row.display_name}, someone asked to reset your Poker Haven password.`, "If that wasn't you, ignore this email. The link works for 1 hour."],
        button: { label: 'Choose a new password', url: `${appUrl(c, c.env)}/#/reset?token=${token}` },
      });
      await sendEmail(c.env, { to: email, userId: row.id, subject: 'Reset your Poker Haven password', text, html });
    }
    return c.json({ ok: true });
  });

  app.post('/api/v1/auth/password/reset', async (c) => {
    const b = await body<{ token: string; password: string }>(c);
    const problem = passwordProblem(b.password);
    if (problem) return c.json({ error: problem }, 400);
    const userId = typeof b.token === 'string' ? await useEmailToken(c.env, b.token, 'reset') : null;
    if (!userId) return c.json({ error: 'this link has expired or was already used' }, 400);
    await c.env.DB.prepare(`UPDATE users SET password_hash = ?2, failed_logins = 0, locked_until = NULL, email_verified = 1 WHERE id = ?1`)
      .bind(userId, await heavy(c.env).hash(b.password!)).run();
    await audit(c.env, userId, 'password_reset', 'user', userId, null);
    return c.json({ ok: true });
  });

  /* ---------- Google sign-in (on when GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set) ---------- */

  const redirectUri = (c: Ctx) => `${appUrl(c, c.env)}/api/v1/auth/google/callback`;

  app.get('/api/v1/auth/google', async (c) => {
    if (!c.env.GOOGLE_CLIENT_ID) return c.json({ error: 'Google sign-in is not set up' }, 404);
    const nonce = randomToken();
    const state = await signToken({ sub: nonce, name: '', typ: 'oauth', exp: nowSec() + 600 }, (await jwtSecret(c.env)));
    const secure = new URL(c.req.url).protocol === 'https:' ? '; Secure' : '';
    c.header('Set-Cookie', `ph_oauth=${state}; HttpOnly; Path=/api/v1/auth/google; SameSite=Lax; Max-Age=600${secure}`);
    const q = new URLSearchParams({ client_id: c.env.GOOGLE_CLIENT_ID, redirect_uri: redirectUri(c), response_type: 'code', scope: 'openid email profile', state: nonce, prompt: 'select_account' });
    return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${q}`);
  });

  app.get('/api/v1/auth/google/callback', async (c) => {
    const fail = (why: string) => c.redirect(`${appUrl(c, c.env)}/#/signin?error=${encodeURIComponent(why)}`);
    const cookie = getCookie(c.req.header('Cookie'), 'ph_oauth');
    const state = cookie ? await verifyToken(cookie, (await jwtSecret(c.env)), 'oauth') : null;
    if (!state || state.sub !== c.req.query('state')) return fail('Sign-in expired. Please try again.');
    const code = c.req.query('code');
    if (!code || !c.env.GOOGLE_CLIENT_ID || !c.env.GOOGLE_CLIENT_SECRET) return fail('Google sign-in was cancelled.');

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: c.env.GOOGLE_CLIENT_ID, client_secret: c.env.GOOGLE_CLIENT_SECRET, redirect_uri: redirectUri(c), grant_type: 'authorization_code' }),
    });
    if (!tokenRes.ok) return fail('Google sign-in failed.');
    const { access_token } = (await tokenRes.json()) as { access_token: string };
    const infoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { authorization: `Bearer ${access_token}` } });
    if (!infoRes.ok) return fail('Google sign-in failed.');
    const info = (await infoRes.json()) as { sub: string; email?: string; email_verified?: boolean; name?: string };
    if (!info.email || !info.email_verified) return fail('Your Google email is not verified.');
    const email = info.email.toLowerCase();

    let user = await c.env.DB.prepare(
      `SELECT u.id, u.display_name, u.banned_at FROM oauth_accounts o JOIN users u ON u.id = o.user_id WHERE o.provider = 'google' AND o.provider_user_id = ?1`,
    ).bind(info.sub).first<{ id: string; display_name: string; banned_at: number | null }>();
    if (!user) {
      user = await c.env.DB.prepare(`SELECT id, display_name, banned_at FROM users WHERE email = ?1`).bind(email).first();
      if (!user) {
        let name = (info.name ?? email.split('@')[0]!).replace(/[^A-Za-z0-9 _-]/g, '').slice(0, 20).trim() || 'Player';
        if (name.length < 2) name = `${name}Player`;
        while (await nameTaken(c.env, name)) name = `${name.slice(0, 15)}#${Math.floor(1000 + Math.random() * 9000)}`;
        const id = crypto.randomUUID();
        await c.env.DB.prepare(
          `INSERT INTO users (id, email, email_verified, display_name, role, confirmed_18, is_guest, created_at) VALUES (?1, ?2, 1, ?3, ?4, 0, 0, ?5)`,
        ).bind(id, email, name, isAdminEmail(c.env, email) ? 'admin' : 'player', Date.now()).run();
        user = { id, display_name: name, banned_at: null };
      } else {
        await c.env.DB.prepare(`UPDATE users SET email_verified = 1 WHERE id = ?1`).bind(user.id).run();
      }
      await c.env.DB.prepare(`INSERT OR IGNORE INTO oauth_accounts (provider, provider_user_id, user_id) VALUES ('google', ?1, ?2)`).bind(info.sub, user.id).run();
    }
    if (user.banned_at) return fail('This account is suspended.');
    await recordIp(c, user.id);
    await issueSession(c, { id: user.id, name: user.display_name });
    return c.redirect(`${appUrl(c, c.env)}/#/signed-in`);
  });
}
