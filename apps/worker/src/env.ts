import type { TableDO } from './table-do.js';
import type { TournamentDO } from './tournament-do.js';

export interface Env {
  DB: D1Database;
  TABLE: DurableObjectNamespace<TableDO>;
  TOURNAMENT: DurableObjectNamespace<TournamentDO>;
  /** "1" turns on /api/v1/dev/* helpers (quick test tournaments). Never set in production. */
  DEV_TOOLS?: string;
  ASSETS: Fetcher;
  /** At least 32 random characters. `wrangler secret put JWT_SECRET` in production, .dev.vars locally. */
  JWT_SECRET: string;
  /** Comma-separated origins allowed to call the API from a browser on another domain. */
  ALLOWED_ORIGINS: string;
}
