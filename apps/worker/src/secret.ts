import type { Env } from './env.js';
import { randomToken } from './passwords.js';

let cached: string | null = null;

/**
 * The key that signs sign-in sessions, socket tickets and unsubscribe links.
 *
 * If a JWT_SECRET of 32+ characters is set (a Cloudflare secret, or .dev.vars locally), that is used.
 * Otherwise the app makes a random one the first time it's needed and keeps it in the
 * database's settings table, so nobody has to create or paste a secret to go live.
 * Only the Worker and the account owner can read D1; no API route returns this row.
 */
export async function jwtSecret(env: Env): Promise<string> {
  if (env.JWT_SECRET && env.JWT_SECRET.length >= 32) return env.JWT_SECRET;
  if (cached) return cached;
  const read = () => env.DB.prepare(`SELECT value_json FROM settings WHERE key = 'jwt_secret'`).first<{ value_json: string }>();
  let row = await read();
  if (!row) {
    // INSERT OR IGNORE: if two requests race on the very first start, both end up with the same key.
    await env.DB.prepare(`INSERT OR IGNORE INTO settings (key, value_json, updated_at, updated_by) VALUES ('jwt_secret', ?1, ?2, 'system')`)
      .bind(JSON.stringify(randomToken() + randomToken()), Date.now())
      .run();
    row = await read();
  }
  cached = JSON.parse(row!.value_json) as string;
  return cached;
}
