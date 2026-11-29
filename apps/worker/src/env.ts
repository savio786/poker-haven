export interface Env {
  DB: D1Database;
  TABLE: DurableObjectNamespace;
  ASSETS: Fetcher;
  /** At least 32 random characters. `wrangler secret put JWT_SECRET` in production, .dev.vars locally. */
  JWT_SECRET: string;
  /** Comma-separated origins allowed to call the API from a browser on another domain. */
  ALLOWED_ORIGINS: string;
}
