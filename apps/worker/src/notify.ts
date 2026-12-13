import { jwtSecret } from './secret.js';
import { signToken } from './auth.js';
import { layout, sendEmail } from './email.js';
import type { Env } from './env.js';
import { appUrl } from './http.js';
import type { Award } from './rewards.js';
import { pushTo } from './push.js';

export type Kind = 'reg_open' | 'starts_soon' | 'started' | 'eliminated' | 'result' | 'badge' | 'system';

export interface Notice {
  userId: string;
  kind: Kind;
  title: string;
  body: string;
  /** In-app link, e.g. "#/t/weekly-2026-12-05". */
  link?: string;
  /** Makes the notice go out at most once per user, kind and ref (e.g. the tournament id). */
  refId?: string;
  /** Also email it, if the player has a verified email and hasn't turned emails off. */
  email?: { subject: string; button?: string };
}

const BADGE_NAMES: Record<string, string> = {
  champion: 'Champion', 'final-table': 'Final Table', 'top-10': 'Top 10%', 'first-tournament': 'First Shuffle',
  'knockout-artist': 'Knockout Artist', regular: 'Saturday Regular',
};

export const ordinal = (n: number) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
};

export async function unsubscribeUrl(env: Env, userId: string): Promise<string> {
  const token = await signToken({ sub: userId, name: '', typ: 'unsub', exp: Math.floor(Date.now() / 1000) + 365 * 86_400 }, (await jwtSecret(env)));
  return `${appUrl(null, env)}/api/v1/unsubscribe?token=${encodeURIComponent(token)}`;
}

export async function notify(env: Env, n: Notice): Promise<void> {
  const payload = JSON.stringify({ title: n.title, body: n.body, link: n.link ?? null });
  const inApp = await env.DB.prepare(
    `INSERT OR IGNORE INTO notifications (id, user_id, kind, payload_json, channel, sent_at, ref_id, created_at) VALUES (?1, ?2, ?3, ?4, 'in_app', ?5, ?6, ?5)`,
  ).bind(crypto.randomUUID(), n.userId, n.kind, payload, Date.now(), n.refId ?? null).run();
  // The same notice as an alert on their phone or computer, if they turned alerts on (once, like the notice).
  if (inApp.meta.changes === 1) await pushTo(env, n.userId, { title: n.title, body: n.body, link: n.link, tag: n.kind }).catch(() => 0);
  if (!n.email) return;

  const user = await env.DB.prepare(
    `SELECT u.email, u.email_verified, u.is_guest, u.banned_at, COALESCE(p.email_enabled, 1) AS email_enabled
     FROM users u LEFT JOIN notification_prefs p ON p.user_id = u.id WHERE u.id = ?1`,
  ).bind(n.userId).first<{ email: string; email_verified: number; is_guest: number; banned_at: number | null; email_enabled: number }>();
  if (!user || user.is_guest || !user.email_verified || !user.email_enabled || user.banned_at) return;

  // Claim the email slot first so retries never send twice.
  const claim = await env.DB.prepare(
    `INSERT OR IGNORE INTO notifications (id, user_id, kind, payload_json, channel, sent_at, ref_id, created_at) VALUES (?1, ?2, ?3, ?4, 'email', ?5, ?6, ?5)`,
  ).bind(crypto.randomUUID(), n.userId, n.kind, payload, Date.now(), n.refId ?? `${n.kind}-${Date.now()}`).run();
  if (claim.meta.changes !== 1) return;

  const base = appUrl(null, env);
  const { html, text } = layout({
    heading: n.title,
    lines: [n.body],
    button: n.link ? { label: n.email.button ?? 'Open Poker Haven', url: `${base}/${n.link}` } : undefined,
    footer: `Play chips only. Poker Haven never involves real money. Don't want these emails? Unsubscribe: ${await unsubscribeUrl(env, n.userId)}`,
  });
  await sendEmail(env, { to: user.email, userId: n.userId, subject: n.email.subject, text, html });
}

/** Results for everyone who played: in the app for all, by email for those with points or badges. */
export async function notifyResults(env: Env, tournamentId: string, name: string, seasonName: string, awards: Award[]) {
  for (const a of awards) {
    const badgeText = a.badges.length ? ` New badge${a.badges.length > 1 ? 's' : ''}: ${a.badges.map((b) => BADGE_NAMES[b] ?? b).join(', ')}.` : '';
    await notify(env, {
      userId: a.userId,
      kind: 'result',
      refId: tournamentId,
      title: a.place === 1 ? `You won ${name}!` : `You finished ${ordinal(a.place)} in ${name}`,
      body: `${ordinal(a.place)} of ${a.entrants} · +${a.points} ${seasonName} points.${badgeText}`,
      link: `#/t/${tournamentId}`,
      email: a.points > 5 || a.badges.length ? { subject: a.place === 1 ? `🏆 You won ${name}` : `Your result: ${ordinal(a.place)} in ${name}`, button: 'See the results' } : undefined,
    });
  }
}

/** "Starts in 1 hour" for everyone registered (run by the cron every 15 minutes; each goes out once). */
export async function sendStartReminders(env: Env, now: number) {
  const { results: soon } = await env.DB.prepare(
    `SELECT id, name, starts_at FROM tournaments WHERE status = 'registering' AND starts_at > ?1 AND starts_at <= ?2`,
  ).bind(now, now + 65 * 60_000).all<{ id: string; name: string; starts_at: number }>();
  for (const t of soon) {
    const { results: players } = await env.DB.prepare(`SELECT user_id FROM tournament_entries WHERE tournament_id = ?1 AND status = 'registered'`).bind(t.id).all<{ user_id: string }>();
    const mins = Math.max(1, Math.round((t.starts_at - now) / 60_000));
    for (const p of players) {
      await notify(env, {
        userId: p.user_id,
        kind: 'starts_soon',
        refId: t.id,
        title: `${t.name} starts in ${mins} minutes`,
        body: 'Your seat is drawn when it starts. Open Poker Haven a few minutes early so you don’t miss your first hands.',
        link: `#/t/${t.id}`,
        email: { subject: `Starting soon: ${t.name}`, button: 'Go to the tournament' },
      });
      // A last call when it's minutes away (an alert and an in-app notice; no second email).
      if (t.starts_at - now <= 20 * 60_000) {
        await notify(env, {
          userId: p.user_id,
          kind: 'starts_soon',
          refId: `${t.id}:last-call`,
          title: `${t.name} starts in ${mins} minutes!`,
          body: 'Open Poker Haven now so you’re ready for the first hand.',
          link: `#/t/${t.id}`,
        });
      }
    }
  }
}

/** When next week's tournament opens: an in-app notice for every account, an email for those who asked. */
export async function announceRegistration(env: Env, t: { id: string; name: string; startsAt: number }) {
  const { results: users } = await env.DB.prepare(
    `SELECT u.id, COALESCE(p.weekly_enabled, 0) AS weekly FROM users u LEFT JOIN notification_prefs p ON p.user_id = u.id
     WHERE u.is_guest = 0 AND u.banned_at IS NULL LIMIT 5000`,
  ).all<{ id: string; weekly: number }>();
  const when = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(t.startsAt);
  for (const u of users) {
    await notify(env, {
      userId: u.id,
      kind: 'reg_open',
      refId: t.id,
      title: `Registration is open: ${t.name}`,
      body: `${when}. Free entry, 10,000 chips, badges and season points for the top finishers.`,
      link: `#/t/${t.id}`,
      email: u.weekly ? { subject: `Registration open: ${t.name}`, button: 'Register free' } : undefined,
    });
  }
}
