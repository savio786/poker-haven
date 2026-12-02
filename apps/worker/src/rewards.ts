import type { Env } from './env.js';

/* ------------------------------------------------------------------ */
/* Rules (pure)                                                         */
/* ------------------------------------------------------------------ */

export const DEFAULT_COSMETICS = ['back-crimson', 'felt-vegas', 'felt-casino', 'felt-crimson', 'frame-none'];

/** Cosmetics each badge unlocks. */
export const BADGE_UNLOCKS: Record<string, string[]> = {
  champion: ['back-gold', 'frame-gold'],
  'final-table': ['felt-emerald'],
  'top-10': ['back-midnight'],
  regular: ['felt-sapphire'],
  'knockout-artist': ['frame-diamond'],
};

/**
 * Season points: 5 for taking part, plus 100 × √(entrants ÷ place) for the top 15% (at least the top 3).
 * Bigger fields are worth more: winning against 200 players ≈ 1,419 points, against 10 ≈ 321.
 */
export function pointsFor(place: number, entrants: number): number {
  const participation = 5;
  if (entrants < 2 || place < 1) return participation;
  const scoring = Math.max(3, Math.ceil(entrants * 0.15));
  if (place > scoring) return participation;
  return participation + Math.round(100 * Math.sqrt(entrants / place));
}

export interface BadgeInput {
  place: number;
  entrants: number;
  tableSize: number;
  knockouts: number;
  /** Tournaments finished before this one. */
  eventsBefore: number;
  /** Tournaments played this season, including this one. */
  seasonEventsAfter: number;
}

export function badgesFor(r: BadgeInput): string[] {
  const out: string[] = [];
  if (r.place === 1 && r.entrants >= 2) out.push('champion');
  if (r.entrants > r.tableSize && r.place <= r.tableSize) out.push('final-table');
  if (r.entrants >= 10 && r.place <= Math.ceil(r.entrants * 0.1)) out.push('top-10');
  if (r.eventsBefore === 0) out.push('first-tournament');
  if (r.knockouts >= 3) out.push('knockout-artist');
  if (r.seasonEventsAfter === 5) out.push('regular');
  return out;
}

/** Seasons are calendar quarters (UTC). */
export function seasonOf(t: number): { id: string; name: string; startsAt: number; endsAt: number } {
  const d = new Date(t);
  const y = d.getUTCFullYear();
  const q = Math.floor(d.getUTCMonth() / 3);
  return {
    id: `season-${y}-q${q + 1}`,
    name: `${['Winter', 'Spring', 'Summer', 'Autumn'][q]} ${y}`,
    startsAt: Date.UTC(y, q * 3, 1),
    endsAt: Date.UTC(y, q * 3 + 3, 1) - 1,
  };
}

export async function ensureSeason(env: Env, t: number) {
  const s = seasonOf(t);
  await env.DB.prepare(`INSERT OR IGNORE INTO seasons (id, name, starts_at, ends_at) VALUES (?1, ?2, ?3, ?4)`).bind(s.id, s.name, s.startsAt, s.endsAt).run();
  return s;
}

/* ------------------------------------------------------------------ */
/* Awarding (D1)                                                        */
/* ------------------------------------------------------------------ */

export interface Award {
  userId: string;
  place: number;
  points: number;
  badges: string[];
  entrants: number;
}

async function batch(env: Env, stmts: D1PreparedStatement[]) {
  for (let i = 0; i < stmts.length; i += 80) await env.DB.batch(stmts.slice(i, i + 80));
}

/**
 * Gives out points, badges and cosmetics for a finished tournament and adds it to the season.
 * Runs once: the first caller claims the tournament; later calls return null.
 */
export async function awardTournament(env: Env, tournamentId: string): Promise<{ awards: Award[]; name: string; seasonName: string } | null> {
  const now = Date.now();
  const t = await env.DB.prepare(`SELECT id, name, status, starts_at, table_size FROM tournaments WHERE id = ?1`).bind(tournamentId)
    .first<{ id: string; name: string; status: string; starts_at: number; table_size: number }>();
  if (!t || t.status !== 'finished') return null;
  const claim = await env.DB.prepare(`UPDATE tournaments SET prizes_awarded_at = ?2 WHERE id = ?1 AND prizes_awarded_at IS NULL`).bind(tournamentId, now).run();
  if (claim.meta.changes !== 1) return null;

  const season = await ensureSeason(env, t.starts_at);
  const { results: entries } = await env.DB.prepare(
    `SELECT user_id, finish_position FROM tournament_entries WHERE tournament_id = ?1 AND status IN ('eliminated', 'winner') AND finish_position IS NOT NULL`,
  ).bind(tournamentId).all<{ user_id: string; finish_position: number }>();
  const entrants = entries.length;
  if (entrants === 0) return { awards: [], name: t.name, seasonName: season.name };

  const { results: kos } = await env.DB.prepare(
    `SELECT eliminated_by_user_id AS uid, COUNT(*) AS n FROM tournament_entries WHERE tournament_id = ?1 AND eliminated_by_user_id IS NOT NULL GROUP BY eliminated_by_user_id`,
  ).bind(tournamentId).all<{ uid: string; n: number }>();
  const knockouts = new Map(kos.map((k) => [k.uid, k.n]));

  const { results: before } = await env.DB.prepare(
    `SELECT e.user_id AS uid, COUNT(*) AS n FROM tournament_entries e
       JOIN tournaments t2 ON t2.id = e.tournament_id
       JOIN tournament_entries me ON me.user_id = e.user_id AND me.tournament_id = ?1
     WHERE t2.id != ?1 AND t2.prizes_awarded_at IS NOT NULL AND e.status IN ('eliminated', 'winner')
     GROUP BY e.user_id`,
  ).bind(tournamentId).all<{ uid: string; n: number }>();
  const eventsBefore = new Map(before.map((b) => [b.uid, b.n]));

  const { results: seasonRows } = await env.DB.prepare(
    `SELECT s.user_id AS uid, s.events_played AS n FROM season_standings s JOIN tournament_entries me ON me.user_id = s.user_id AND me.tournament_id = ?1 WHERE s.season_id = ?2`,
  ).bind(tournamentId, season.id).all<{ uid: string; n: number }>();
  const seasonEvents = new Map(seasonRows.map((r) => [r.uid, r.n]));

  const awards: Award[] = [];
  const stmts: D1PreparedStatement[] = [];
  for (const e of entries) {
    const place = e.finish_position;
    const points = pointsFor(place, entrants);
    const badges = badgesFor({
      place,
      entrants,
      tableSize: t.table_size,
      knockouts: knockouts.get(e.user_id) ?? 0,
      eventsBefore: eventsBefore.get(e.user_id) ?? 0,
      seasonEventsAfter: (seasonEvents.get(e.user_id) ?? 0) + 1,
    });
    awards.push({ userId: e.user_id, place, points, badges, entrants });

    stmts.push(env.DB.prepare(`UPDATE tournament_entries SET points_awarded = ?3 WHERE tournament_id = ?1 AND user_id = ?2`).bind(tournamentId, e.user_id, points));
    stmts.push(
      env.DB.prepare(
        `INSERT INTO season_standings (season_id, user_id, points, events_played, wins, best_finish, updated_at) VALUES (?1, ?2, ?3, 1, ?4, ?5, ?6)
         ON CONFLICT(season_id, user_id) DO UPDATE SET points = points + excluded.points, events_played = events_played + 1,
           wins = wins + excluded.wins, best_finish = MIN(COALESCE(best_finish, excluded.best_finish), excluded.best_finish), updated_at = excluded.updated_at`,
      ).bind(season.id, e.user_id, points, place === 1 ? 1 : 0, place, now),
    );
    for (const b of badges) {
      stmts.push(env.DB.prepare(`INSERT OR IGNORE INTO user_badges (user_id, badge_id, tournament_id, awarded_at) VALUES (?1, ?2, ?3, ?4)`).bind(e.user_id, b, tournamentId, now));
      for (const cos of BADGE_UNLOCKS[b] ?? []) {
        stmts.push(env.DB.prepare(`INSERT OR IGNORE INTO user_cosmetics (user_id, cosmetic_id, equipped, awarded_at) VALUES (?1, ?2, 0, ?3)`).bind(e.user_id, cos, now));
      }
    }
  }
  stmts.push(env.DB.prepare(`UPDATE tournaments SET season_id = ?2 WHERE id = ?1`).bind(tournamentId, season.id));
  await batch(env, stmts);
  return { awards, name: t.name, seasonName: season.name };
}
