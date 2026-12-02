import type { TableDO } from './table-do.js';
import type { TournamentDO } from './tournament-do.js';
import type { HeavyDO } from './heavy-do.js';

export interface Env {
  DB: D1Database;
  TABLE: DurableObjectNamespace<TableDO>;
  TOURNAMENT: DurableObjectNamespace<TournamentDO>;
  HEAVY: DurableObjectNamespace<HeavyDO>;
  /** "1" turns on /api/v1/dev/* helpers (quick test tournaments). Never set in production. */
  DEV_TOOLS?: string;
  ASSETS: Fetcher;
  /** At least 32 random characters. `wrangler secret put JWT_SECRET` in production, .dev.vars locally. */
  JWT_SECRET: string;
  /** Comma-separated origins allowed to call the API from a browser on another domain. */
  ALLOWED_ORIGINS: string;
  /** Public address used in email links, e.g. https://poker.sedigitaltransformation.com */
  APP_URL?: string;
  /** Resend API key (secret). Without it, emails are only logged in the outbox table. */
  RESEND_API_KEY?: string;
  /** Sender, e.g. "Poker Haven <play@sedigitaltransformation.com>" (the domain must be verified in Resend). */
  EMAIL_FROM?: string;
  /** Emails per day before skipping (Resend free tier allows 100). Default 90. */
  EMAIL_DAILY_CAP?: string;
  /** Google sign-in (optional): OAuth client from Google Cloud Console. The secret is a wrangler secret. */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** Comma-separated emails that become admins when they sign up or sign in. */
  ADMIN_EMAILS?: string;
  /** Workers AI (free allowance), used only for optional coach wording. */
  AI?: { run(model: string, input: unknown): Promise<unknown> };
  /** Which deployed version is running (for /api/v1/health). */
  CF_VERSION?: { id: string; tag: string; timestamp: string };
}
