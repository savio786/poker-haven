import { useEffect, useState } from 'react';
import type { Card } from '@poker-haven/engine';
import { api, ApiError } from '../lib/api';
import { liveTip, pct, reviewHand, winChance, type HandRecord, type Review } from '../lib/coach';
import type { TableState } from '../state/table';

/* ---------- Live coach card: practice tables only ---------- */

export function PracticeCoach({ state }: { state: TableState }) {
  const { table, hand, mySeat, turn } = state;
  const me = mySeat !== null ? hand?.players[mySeat] : undefined;
  const cards = me?.cards ?? null;
  const live = !!table?.practice && !!hand && !!me && !me.folded && !hand.result && !!cards && cards.length === 2;
  const opponents = hand ? Object.values(hand.players).filter((p) => p.seat !== mySeat && !p.folded).length : 0;
  const boardKey = hand?.board.join('') ?? '';
  const cardKey = cards?.join('') ?? '';
  const [equity, setEquity] = useState<number | null>(null);

  useEffect(() => {
    if (!live) return setEquity(null);
    // Let the cards draw first; the estimate takes a few milliseconds.
    const t = setTimeout(() => setEquity(winChance(cards as Card[], hand!.board, opponents)), 30);
    return () => clearTimeout(t);
  }, [live, cardKey, boardKey, opponents]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!table?.practice) return null;
  const myTurn = !!turn && turn.seat === mySeat && !!turn.legal;
  const tip = live && equity !== null && myTurn ? liveTip(equity, turn!.legal!.callAmount, hand!.potTotal, opponents, turn!.legal!.canBet || turn!.legal!.canRaise) : null;
  const color = equity === null ? '#888' : equity >= 0.55 ? '#38d17a' : equity >= 0.3 ? '#f0c14b' : '#ff6b6b';

  return (
    <div className="pointer-events-none absolute left-1.5 top-1.5 z-30 w-[31vw] rounded-xl border border-gold-500/40 bg-black/70 p-1.5 text-cream sm:left-4 sm:top-4 sm:w-[17rem] sm:p-2.5 shadow-lg backdrop-blur-sm sm:left-4 sm:top-4" aria-live="polite">
      <div className="flex flex-wrap items-center justify-between gap-x-2 whitespace-nowrap text-[10px] uppercase tracking-wider text-gold-300 sm:text-xs">
        <span>🎓 Coach</span>
        {live && equity !== null && <span className="font-display text-sm sm:text-base normal-case tracking-normal" style={{ color }}>{pct(equity)} to win</span>}
      </div>
      {live && equity !== null ? (
        <>
          <div className="mt-1 h-1.5 overflow-hidden sm:mt-1.5 sm:h-2 rounded-full bg-white/15">
            <div className="h-full rounded-full transition-all duration-500" style={{ width: pct(equity), background: color }} />
          </div>
          <p className="mt-1 text-[11px] leading-snug text-cream/85 sm:mt-1.5 sm:text-xs">
            {tip ? tip.text : `Against ${opponents} player${opponents === 1 ? '' : 's'}. I'll give you a tip on your turn.`}
          </p>
        </>
      ) : (
        <p className="mt-1 text-[11px] leading-snug text-cream/70 sm:text-xs">
          {mySeat === null ? 'Sit down: bots join you, and I show your chance of winning as you play.' : me?.folded ? 'You folded. Open History after the hand to review it.' : 'Your win chance appears here when cards are dealt.'}
        </p>
      )}
    </div>
  );
}

/* ---------- Hand review (from the history panel) ---------- */

const ICON = { good: '✅', ok: '💡', mistake: '⚠️' } as const;

export function HandReview({ handId, token, userId }: { handId: string; token: string; userId: string }) {
  const [review, setReview] = useState<Review | null>(null);
  const [polished, setPolished] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      let rec: HandRecord | null = null;
      for (let attempt = 0; attempt < 3 && !rec; attempt++) {
        try {
          rec = await api<HandRecord>(`/hands/${encodeURIComponent(handId)}`, { token });
        } catch (e) {
          // The hand is saved a moment after it ends; try again shortly.
          if (e instanceof ApiError && e.status === 404 && attempt < 2) await new Promise((r) => setTimeout(r, 1200));
          else throw e;
        }
      }
      await new Promise((r) => setTimeout(r, 0));
      const r = reviewHand(rec!, userId);
      if (!r) throw new Error('You weren’t dealt into this hand.');
      setReview(r);
      // Optional: friendlier wording from a free AI model. If it's busy or used up for today, the review above stands as is.
      api<{ text: string | null }>('/coach/polish', {
        token,
        body: { net: r.net, summary: r.summary, tip: r.tip, notes: r.notes.map((n) => ({ street: n.street, action: n.action, verdict: n.verdict, equity: Math.round(n.equity * 100), need: Math.round(n.need * 100) })) },
      })
        .then((p) => p.text && setPolished(p.text))
        .catch(() => {});
    } catch (e) {
      setError(e instanceof ApiError && e.status === 403 ? 'You weren’t in this hand.' : e instanceof Error ? e.message : 'Couldn’t load this hand.');
    } finally {
      setBusy(false);
    }
  }

  if (!review) {
    return (
      <div className="border-t border-white/10 px-3 py-2">
        <button type="button" disabled={busy} className="btn btn-gold w-full py-1.5 text-base" onClick={run}>
          {busy ? 'Reviewing…' : '🎓 Review my play'}
        </button>
        {error && <p className="mt-1 text-center text-sm text-[#ff9a9a]">{error}</p>}
      </div>
    );
  }
  return (
    <div className="space-y-2 border-t border-gold-500/30 bg-black/20 px-3 py-3 text-sm">
      <p className="font-semibold text-gold-300">🎓 {polished ?? review.summary}</p>
      <ul className="space-y-1.5">
        {review.notes.map((n, i) => (
          <li key={i} className="flex gap-2 leading-snug text-cream/90">
            <span aria-label={n.verdict === 'good' ? 'good' : n.verdict === 'mistake' ? 'mistake' : 'note'}>{ICON[n.verdict]}</span>
            <span>{n.text}</span>
          </li>
        ))}
      </ul>
      <p className="rounded-lg bg-gold-500/10 px-2 py-1.5 text-cream/85">{review.tip}</p>
    </div>
  );
}
