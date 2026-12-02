import { useEffect, useRef, useState } from 'react';
import type { TableState } from '../state/table';
import { HandReview } from './Coach';
import { chips } from '../state/table';

export function HistoryPanel({ state, onClose, token }: { state: TableState; onClose: () => void; token: string }) {
  const [open, setOpen] = useState<string | null>(state.history[0]?.handId ?? null);
  return (
    <aside className="slide-in fixed inset-y-0 right-0 z-40 flex w-full max-w-sm flex-col border-l border-gold-500/40 bg-wine-950/97 shadow-2xl" aria-label="Hand history">
      <header className="flex items-center justify-between border-b border-gold-500/30 px-4 py-3">
        <h2 className="font-display text-2xl text-gold-300">Hand history</h2>
        <button type="button" className="btn btn-dark px-3 py-1 text-lg" onClick={onClose}>Close</button>
      </header>
      <div className="flex-1 overflow-y-auto p-3">
        {state.history.length === 0 && <p className="p-4 text-center text-cream/60">Hands you see at this table will appear here.</p>}
        {state.history.map((h) => (
          <div key={h.handId} className="mb-2 overflow-hidden rounded-xl border border-white/10 bg-black/30">
            <button type="button" className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-white/5" onClick={() => setOpen(open === h.handId ? null : h.handId)} aria-expanded={open === h.handId}>
              <span className="font-display text-lg text-cream">Hand #{h.handNo}</span>
              <span className="truncate text-sm text-gold-300">{h.summary ?? 'in progress'}</span>
            </button>
            {open === h.handId && (
              <ol className="space-y-0.5 border-t border-white/10 px-3 py-2 text-sm text-cream/85">
                {h.lines.map((l, i) => (
                  <li key={i} className={/^(Flop|Turn|River)/.test(l) ? 'pt-1 font-semibold text-gold-300' : / wins /.test(l) ? 'font-semibold text-[#8ff0b0]' : ''}>{l}</li>
                ))}
              </ol>
            )}
            {open === h.handId && h.summary && state.me && <HandReview key={h.handId} handId={h.handId} token={token} userId={state.me.userId} />}
          </div>
        ))}
        {state.hand?.deckCommitment && (
          <p className="mt-4 break-all px-1 text-xs text-cream/50">
            Fairness: this hand's deck fingerprint is {state.hand.deckCommitment}. The full deck is revealed when the hand ends, so it can be checked against this.
          </p>
        )}
      </div>
    </aside>
  );
}

export function BuyInDialog({
  state,
  seat,
  onCancel,
  onSit,
}: {
  state: TableState;
  seat: number;
  onCancel: () => void;
  onSit: (buyIn: number) => void;
}) {
  const t = state.table!;
  const bb = t.blinds.bigBlind;
  const [amount, setAmount] = useState(Math.min(t.maxBuyIn, Math.max(t.minBuyIn, 50 * bb)));
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const fill = ((amount - t.minBuyIn) / (t.maxBuyIn - t.minBuyIn)) * 100;
  return (
    <dialog
      ref={ref}
      onCancel={onCancel}
      className="m-auto w-[min(92vw,420px)] rounded-2xl border border-gold-500/60 bg-gradient-to-b from-wine-800 to-wine-950 p-0 text-cream shadow-2xl backdrop:bg-black/70"
    >
      <form
        method="dialog"
        className="flex flex-col gap-4 p-6"
        onSubmit={(e) => {
          e.preventDefault();
          onSit(amount);
        }}
      >
        <h2 className="font-display text-3xl text-gold-300">Take seat {seat}</h2>
        <p className="text-sm text-cream/75">
          Play chips only: no real money. Buy in for {chips(t.minBuyIn)} to {chips(t.maxBuyIn)} at {chips(t.blinds.smallBlind)}/{chips(bb)}.
        </p>
        <div className="text-center font-display text-5xl text-gold-300">{chips(amount)}</div>
        <input
          type="range"
          className="bet-slider w-full"
          min={t.minBuyIn}
          max={t.maxBuyIn}
          step={bb}
          value={amount}
          onChange={(e) => setAmount(Number(e.target.value))}
          style={{ ['--fill' as string]: `${fill}%` }}
          aria-label="Buy-in amount"
        />
        <div className="flex justify-between text-xs text-cream/60">
          <span>{chips(t.minBuyIn)} ({t.minBuyIn / bb} BB)</span>
          <span>{chips(t.maxBuyIn)} ({t.maxBuyIn / bb} BB)</span>
        </div>
        <div className="mt-2 grid grid-cols-2 gap-3">
          <button type="button" className="btn btn-dark py-2.5 text-xl" onClick={onCancel}>Cancel</button>
          <button type="submit" className="btn btn-gold py-2.5 text-xl">Sit down</button>
        </div>
      </form>
    </dialog>
  );
}

export function Toast({ notice }: { notice: TableState['notice'] }) {
  const [visible, setVisible] = useState<TableState['notice']>(null);
  useEffect(() => {
    if (!notice) return;
    setVisible(notice);
    const t = setTimeout(() => setVisible(null), notice.tone === 'error' ? 3500 : 2500);
    return () => clearTimeout(t);
  }, [notice]);
  if (!visible) return null;
  const tone = visible.tone === 'error' ? 'border-red-400/70 bg-[#3d0a12]' : visible.tone === 'win' ? 'border-gold-300 bg-[#3b2a06] text-gold-300' : 'border-white/20 bg-black/80';
  return (
    <div role="status" className={`fade-up pointer-events-none fixed left-1/2 top-16 z-50 -translate-x-1/2 rounded-xl border px-5 py-2 font-semibold shadow-xl ${tone}`}>
      {visible.text}
    </div>
  );
}
