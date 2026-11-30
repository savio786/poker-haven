import type { Env } from './env.js';

/**
 * Fairness checks. Each finding becomes a flag for an admin to review: nothing here bans anyone.
 * The rules are pure functions so they can be tested; runDetection feeds them from D1.
 */

/* ---------- 1. Robot-like timing ---------- */

export interface TimingFinding {
  userId: string;
  actions: number;
  meanMs: number;
  stdevMs: number;
  score: number;
}

/**
 * People are slow and uneven: they take 1–15 s and vary a lot. A script tends to answer
 * fast and at almost the same speed every time. Flags players with 40+ timed actions whose
 * timing spread is under 250 ms, or whose spread is tiny relative to their average.
 */
export function timingFindings(rows: { userId: string; ms: number }[], minActions = 40): TimingFinding[] {
  const by = new Map<string, number[]>();
  for (const r of rows) if (r.ms >= 0) by.set(r.userId, [...(by.get(r.userId) ?? []), r.ms]);
  const out: TimingFinding[] = [];
  for (const [userId, ms] of by) {
    if (ms.length < minActions) continue;
    const mean = ms.reduce((a, b) => a + b, 0) / ms.length;
    const stdev = Math.sqrt(ms.reduce((a, b) => a + (b - mean) ** 2, 0) / ms.length);
    const cv = mean > 0 ? stdev / mean : 0;
    if (stdev < 250 || cv < 0.12) {
      const score = Math.min(1, Math.max(stdev < 250 ? 1 - stdev / 250 : 0, cv < 0.12 ? 1 - cv / 0.12 : 0) * 0.6 + Math.min(1, ms.length / 200) * 0.4);
      out.push({ userId, actions: ms.length, meanMs: Math.round(mean), stdevMs: Math.round(stdev), score: Math.round(score * 100) / 100 });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

/* ---------- 2. Same IP at the same table ---------- */

export interface SameIpFinding {
  userIds: [string, string];
  handsTogether: number;
  score: number;
}

/** Pairs who share an IP address and played 3+ hands at the same table. */
export function sameIpFindings(handPlayers: { handId: string; userId: string }[], ips: { userId: string; ipHash: string }[], minHands = 3): SameIpFinding[] {
  const ipsOf = new Map<string, Set<string>>();
  for (const r of ips) ipsOf.set(r.userId, (ipsOf.get(r.userId) ?? new Set()).add(r.ipHash));
  const byHand = new Map<string, string[]>();
  for (const r of handPlayers) byHand.set(r.handId, [...(byHand.get(r.handId) ?? []), r.userId]);
  const together = new Map<string, number>();
  for (const users of byHand.values()) {
    const u = [...new Set(users)].sort();
    for (let i = 0; i < u.length; i++)
      for (let j = i + 1; j < u.length; j++) {
        const a = ipsOf.get(u[i]!);
        const b = ipsOf.get(u[j]!);
        if (!a || !b || ![...a].some((h) => b.has(h))) continue;
        const key = `${u[i]}|${u[j]}`;
        together.set(key, (together.get(key) ?? 0) + 1);
      }
  }
  return [...together.entries()]
    .filter(([, n]) => n >= minHands)
    .map(([k, n]) => ({ userIds: k.split('|') as [string, string], handsTogether: n, score: Math.min(1, 0.4 + n / 50) }))
    .sort((a, b) => b.handsTogether - a.handsTogether);
}

/* ---------- 3. Chip dumping ---------- */

export interface HandSummary {
  handId: string;
  players: { userId: string; startStack: number; net: number; folded: boolean }[];
}

export interface DumpFinding {
  from: string;
  to: string;
  hands: number;
  chips: number;
  score: number;
}

/**
 * A "dump": a player puts in 40%+ of their stack, then folds, and the same opponent wins.
 * Doing that to one opponent 3+ times in the window is suspicious.
 */
export function dumpFindings(hands: HandSummary[], minHands = 3): DumpFinding[] {
  const pairs = new Map<string, { hands: number; chips: number }>();
  for (const h of hands) {
    const winner = [...h.players].sort((a, b) => b.net - a.net)[0];
    if (!winner || winner.net <= 0) continue;
    for (const p of h.players) {
      if (p.userId === winner.userId || !p.folded || p.net >= 0) continue;
      if (-p.net < 0.4 * p.startStack) continue;
      const key = `${p.userId}|${winner.userId}`;
      const cur = pairs.get(key) ?? { hands: 0, chips: 0 };
      pairs.set(key, { hands: cur.hands + 1, chips: cur.chips - p.net });
    }
  }
  return [...pairs.entries()]
    .filter(([, v]) => v.hands >= minHands)
    .map(([k, v]) => {
      const [from, to] = k.split('|') as [string, string];
      return { from, to, hands: v.hands, chips: v.chips, score: Math.min(1, 0.5 + v.hands / 10) };
    })
    .sort((a, b) => b.hands - a.hands);
}

/* ---------- running the checks ---------- */

async function flag(env: Env, kind: string, userIds: string[], score: number, evidence: unknown): Promise<boolean> {
  const ids = JSON.stringify([...userIds].sort());
  const recent = await env.DB.prepare(`SELECT 1 FROM risk_flags WHERE kind = ?1 AND user_ids_json = ?2 AND created_at > ?3`)
    .bind(kind, ids, Date.now() - 86_400_000).first();
  if (recent) return false; // already flagged in the last day
  await env.DB.prepare(`INSERT INTO risk_flags (id, kind, user_ids_json, score, evidence_json, status, created_at) VALUES (?1, ?2, ?3, ?4, ?5, 'open', ?6)`)
    .bind(crypto.randomUUID(), kind, ids, score, JSON.stringify(evidence), Date.now()).run();
  return true;
}

export async function runDetection(env: Env, since: number): Promise<{ timing: number; sameIp: number; dumping: number }> {
  const { results: timing } = await env.DB.prepare(
    `SELECT a.user_id AS userId, a.ms_to_act AS ms FROM hand_actions a
     WHERE a.created_at >= ?1 AND a.ms_to_act IS NOT NULL AND a.user_id IS NOT NULL AND a.action NOT LIKE 'post_%' AND a.action NOT LIKE 'timeout_%' LIMIT 100000`,
  ).bind(since).all<{ userId: string; ms: number }>();

  const { results: hp } = await env.DB.prepare(
    `SELECT hp.hand_id AS handId, hp.user_id AS userId, hp.start_stack AS startStack, hp.net AS net,
       EXISTS (SELECT 1 FROM hand_actions a WHERE a.hand_id = hp.hand_id AND a.user_id = hp.user_id AND a.action IN ('fold', 'timeout_fold')) AS folded
     FROM hand_players hp JOIN hands h ON h.id = hp.hand_id WHERE h.started_at >= ?1 LIMIT 100000`,
  ).bind(since).all<{ handId: string; userId: string; startStack: number; net: number; folded: number }>();

  const { results: ips } = await env.DB.prepare(
    `SELECT DISTINCT ui.user_id AS userId, ui.ip_hash AS ipHash FROM user_ips ui
     WHERE ui.user_id IN (SELECT hp.user_id FROM hand_players hp JOIN hands h ON h.id = hp.hand_id WHERE h.started_at >= ?1)`,
  ).bind(since).all<{ userId: string; ipHash: string }>();

  // House bots are not players: leave them out of every check.
  const human = (id: string) => !id.startsWith('bot-');
  timing.splice(0, timing.length, ...timing.filter((r) => human(r.userId)));
  hp.splice(0, hp.length, ...hp.filter((r) => human(r.userId)));

  const hands = new Map<string, HandSummary>();
  for (const r of hp) {
    const h = hands.get(r.handId) ?? { handId: r.handId, players: [] };
    h.players.push({ userId: r.userId, startStack: r.startStack, net: r.net, folded: !!r.folded });
    hands.set(r.handId, h);
  }

  let counts = { timing: 0, sameIp: 0, dumping: 0 };
  for (const f of timingFindings(timing)) if (await flag(env, 'timing_bot', [f.userId], f.score, f)) counts.timing++;
  for (const f of sameIpFindings(hp, ips)) if (await flag(env, 'same_ip', f.userIds, f.score, f)) counts.sameIp++;
  for (const f of dumpFindings([...hands.values()])) if (await flag(env, 'chip_dump', [f.from, f.to], f.score, f)) counts.dumping++;
  return counts;
}
