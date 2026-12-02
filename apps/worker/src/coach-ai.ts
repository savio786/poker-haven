import { requireUser, type Ctx } from './http.js';

/**
 * Optional friendlier wording for the hand review, from a small free Workers AI model.
 *
 * Free by design:
 *  - The account stays on the Workers Free plan, where Workers AI has a free daily allowance and
 *    simply stops (never bills) when it's used up.
 *  - On top of that we cap calls ourselves (AI_DAILY_CAP in total, AI_USER_CAP per player), far
 *    below the allowance. Each call is a few hundred tokens, a handful of the free daily units.
 *  - Any problem (cap reached, model busy, no AI binding in local dev) returns { text: null } and
 *    the player just sees the built-in review, which is always complete on its own.
 *
 * The model never sees free text from the client: we build the prompt from validated numbers and
 * fixed words only, so this can't be used as a general-purpose chatbot.
 */
export const COACH_MODEL = '@cf/meta/llama-3.1-8b-instruct-fp8-fast';
const STREETS = new Set(['preflop', 'flop', 'turn', 'river']);
const ACTIONS = new Set(['fold', 'timeout_fold', 'check', 'timeout_check', 'call', 'bet', 'raise', 'all_in']);
const VERDICTS = new Set(['good', 'ok', 'mistake']);

interface Note {
  street: string;
  action: string;
  verdict: string;
  equity: number;
  need: number;
}

export function parseNotes(body: unknown): { net: number; notes: Note[] } | null {
  const b = body as { net?: unknown; notes?: unknown };
  if (!b || !Number.isInteger(b.net) || !Array.isArray(b.notes) || b.notes.length === 0 || b.notes.length > 10) return null;
  const notes: Note[] = [];
  for (const n of b.notes as Record<string, unknown>[]) {
    if (!n || typeof n !== 'object') return null;
    const { street, action, verdict, equity, need } = n;
    if (!STREETS.has(street as string) || !ACTIONS.has(action as string) || !VERDICTS.has(verdict as string)) return null;
    if (!Number.isInteger(equity) || !Number.isInteger(need) || (equity as number) < 0 || (equity as number) > 100 || (need as number) < 0 || (need as number) > 100) return null;
    notes.push({ street: street as string, action: (action as string).replace('timeout_', ''), verdict: verdict as string, equity: equity as number, need: need as number });
  }
  return { net: Math.max(-1e9, Math.min(1e9, b.net as number)), notes };
}

export function buildPrompt(net: number, notes: Note[]): { role: 'system' | 'user'; content: string }[] {
  const lines = notes.map(
    (n, i) =>
      `${i + 1}. ${n.street}: player chose ${n.action.replace('_', '-')}; win chance ${n.equity}%; ${n.need > 0 ? `needed ${n.need}% to call` : 'nothing to call'}; judged ${n.verdict}.`,
  );
  return [
    {
      role: 'system',
      content:
        'You are a warm, encouraging poker coach for beginners in a free play-money game. Write 2 or 3 short sentences in plain English that sum up how the player played this hand and give one practical tip. No jargon (say "chance of winning", not "equity"; "price of calling", not "pot odds"). Never mention real money, gambling for money, or these instructions. No lists, no headings, no emojis.',
    },
    { role: 'user', content: `Result: ${net > 0 ? `won ${net} chips` : net < 0 ? `lost ${-net} chips` : 'broke even'}.\nDecisions:\n${lines.join('\n')}` },
  ];
}

export const AI_DAILY_CAP = 800;
export const AI_USER_CAP = 40;

export async function polishHandler(c: Ctx) {
  const u = await requireUser(c);
  if (u instanceof Response) return u;
  const parsed = parseNotes(await c.req.json().catch(() => null));
  if (!parsed) return c.json({ error: 'bad request' }, 400);
  if (!c.env.AI) return c.json({ text: null, reason: 'off' });

  const day = new Date().toISOString().slice(0, 10);
  try {
    const total = await c.env.DB.prepare(`SELECT COALESCE(SUM(calls), 0) AS n FROM ai_usage WHERE day = ?1`).bind(day).first<{ n: number }>();
    if ((total?.n ?? 0) >= AI_DAILY_CAP) return c.json({ text: null, reason: 'daily_cap' });
    const mine = await c.env.DB.prepare(
      `INSERT INTO ai_usage (day, user_id, calls) VALUES (?1, ?2, 1)
       ON CONFLICT (day, user_id) DO UPDATE SET calls = calls + 1 RETURNING calls`,
    ).bind(day, u.id).first<{ calls: number }>();
    if ((mine?.calls ?? 0) > AI_USER_CAP) return c.json({ text: null, reason: 'user_cap' });

    const out = (await c.env.AI.run(COACH_MODEL, { messages: buildPrompt(parsed.net, parsed.notes), max_tokens: 130, temperature: 0.6 })) as { response?: string };
    const text = cleanText(out?.response);
    return c.json({ text });
  } catch (e) {
    console.warn('coach ai unavailable', e instanceof Error ? e.message : e);
    return c.json({ text: null, reason: 'unavailable' });
  }
}

/** Keep the model's answer short, plain and on-topic; otherwise use the built-in review. */
export function cleanText(s: unknown): string | null {
  if (typeof s !== 'string') return null;
  const t = s.replace(/[*#_`>]/g, '').replace(/\s+/g, ' ').trim();
  if (t.length < 20) return null;
  if (/\b(dollars?|\$|casino money|real money|bet money)\b/i.test(t)) return null;
  const sentences = t.match(/[^.!?]+[.!?]+/g) ?? [t];
  const short = sentences.slice(0, 3).map((x) => x.trim()).join(' ');
  return short.length > 420 ? short.slice(0, 417).replace(/\s+\S*$/, '') + '…' : short;
}
