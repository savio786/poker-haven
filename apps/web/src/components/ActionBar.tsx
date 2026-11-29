import { useEffect, useMemo, useState } from 'react';
import type { ActionType } from '@poker-haven/engine';
import { chips, potSizedTo, type TableState } from '../state/table';

export function ActionBar({
  state,
  pending,
  act,
  preFold,
  setPreFold,
  onShow,
  canShow,
}: {
  state: TableState;
  pending: boolean;
  act: (k: ActionType, amount?: number) => void;
  preFold: boolean;
  setPreFold: (v: boolean) => void;
  onShow: () => void;
  canShow: boolean;
}) {
  const { hand, turn, mySeat, table } = state;
  const me = mySeat !== null ? hand?.players[mySeat] : undefined;
  const legal = turn && turn.seat === mySeat ? turn.legal : null;
  const canAggress = !!legal && (legal.canBet || legal.canRaise);
  const bb = table?.blinds.bigBlind ?? 100;

  const [amount, setAmount] = useState(0);
  useEffect(() => {
    if (legal) setAmount(legal.minTo);
  }, [legal?.minTo, legal?.maxTo, turn?.deadline]); // eslint-disable-line react-hooks/exhaustive-deps

  const presets = useMemo(() => {
    if (!legal || !hand || !me || !canAggress) return [];
    const list = [
      { label: 'Min', to: legal.minTo },
      { label: '½ Pot', to: potSizedTo(hand, legal, me, 0.5) },
      { label: '¾ Pot', to: potSizedTo(hand, legal, me, 0.75) },
      { label: 'Pot', to: potSizedTo(hand, legal, me, 1) },
      { label: 'All-in', to: legal.maxTo },
    ];
    return list.filter((p, i) => i === 0 || i === list.length - 1 || (p.to > legal.minTo && p.to < legal.maxTo));
  }, [legal, hand, me, canAggress]);

  // Keyboard: F fold, C check/call, R bet/raise.
  useEffect(() => {
    if (!legal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement && e.target.type !== 'range') return;
      const k = e.key.toLowerCase();
      if (k === 'f') act('fold');
      else if (k === 'c') act(legal.canCheck ? 'check' : 'call');
      else if (k === 'r' && canAggress) doRaise();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  function doRaise() {
    if (!legal) return;
    const to = Math.max(legal.minTo, Math.min(legal.maxTo, Math.round(amount)));
    if (to === legal.maxTo) act('all_in');
    else act(legal.canBet ? 'bet' : 'raise', to);
  }

  if (!table) return null;

  if (mySeat === null) {
    return <Shell><p className="text-center text-cream/80">Choose an empty seat to sit down, or just watch.</p></Shell>;
  }

  if (!legal) {
    const inHand = !!me && !me.folded && !hand?.result;
    return (
      <Shell>
        <div className="flex flex-wrap items-center justify-center gap-3">
          {canShow && (
            <button type="button" className="btn btn-gold px-6 py-2 text-xl" onClick={onShow}>
              Show cards
            </button>
          )}
          {inHand && (
            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-gold-500/40 bg-black/40 px-4 py-2 text-cream/90">
              <input type="checkbox" className="h-5 w-5 accent-[#efc35e]" checked={preFold} onChange={(e) => setPreFold(e.target.checked)} />
              Check / Fold when it's my turn
            </label>
          )}
          {!inHand && !canShow && <p className="text-cream/70">{me?.folded ? 'You folded. Next hand soon.' : hand?.result ? 'Next hand starting…' : 'Waiting for the next hand…'}</p>}
          {inHand && turn && <p className="text-cream/70">Waiting for {state.seats[turn.seat]?.name ?? 'player'}…</p>}
        </div>
      </Shell>
    );
  }

  const fill = legal.maxTo > legal.minTo ? ((amount - legal.minTo) / (legal.maxTo - legal.minTo)) * 100 : 100;
  const isAllIn = amount >= legal.maxTo;

  return (
    <Shell>
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        {canAggress ? (
          <div className="flex min-w-0 flex-1 flex-col gap-2 md:max-w-[460px]">
            <div className="flex flex-wrap gap-1.5">
              {presets.map((p) => (
                <button key={p.label} type="button" className={`btn btn-dark flex-1 whitespace-nowrap px-1 py-1 text-sm sm:px-2 sm:text-base ${amount === p.to ? 'border-gold-300 text-gold-300' : ''}`} onClick={() => setAmount(p.to)}>
                  {p.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <button type="button" aria-label="Less" className="btn btn-dark h-9 w-9 shrink-0 text-xl" onClick={() => setAmount((a) => Math.max(legal.minTo, a - bb))}>−</button>
              <input
                type="range"
                className="bet-slider min-w-0 flex-1"
                min={legal.minTo}
                max={legal.maxTo}
                step={Math.max(1, Math.min(bb / 2, Math.floor((legal.maxTo - legal.minTo) / 100) || 1))}
                value={amount}
                onChange={(e) => setAmount(Number(e.target.value))}
                style={{ ['--fill' as string]: `${fill}%` }}
                aria-label="Bet amount"
              />
              <button type="button" aria-label="More" className="btn btn-dark h-9 w-9 shrink-0 text-xl" onClick={() => setAmount((a) => Math.min(legal.maxTo, a + bb))}>+</button>
              <input
                type="number"
                inputMode="numeric"
                className="w-24 shrink-0 rounded-lg border border-gold-500/50 bg-black/50 px-2 py-1.5 text-right font-display text-xl text-gold-300"
                value={amount}
                min={legal.minTo}
                max={legal.maxTo}
                onChange={(e) => setAmount(Number(e.target.value))}
                aria-label="Bet amount in chips"
              />
            </div>
          </div>
        ) : (
          <div className="hidden flex-1 md:block" />
        )}
        <div className="grid grid-cols-3 gap-2 md:w-[440px]">
          <button type="button" disabled={pending} className="btn btn-fold py-3 text-2xl" onClick={() => act('fold')}>
            Fold
          </button>
          {legal.canCheck ? (
            <button type="button" disabled={pending} className="btn btn-call py-3 text-2xl" onClick={() => act('check')}>
              Check
            </button>
          ) : (
            <button type="button" disabled={pending} className="btn btn-call py-3 text-2xl leading-none" onClick={() => act('call')}>
              Call<span className="block text-lg">{chips(legal.callAmount)}</span>
            </button>
          )}
          <button type="button" disabled={pending || !canAggress} className="btn btn-raise py-3 text-2xl leading-none" onClick={doRaise}>
            {isAllIn ? 'All-in' : legal.canBet ? 'Bet' : 'Raise'}
            {canAggress && <span className="block text-lg">{isAllIn ? chips(legal.maxTo) : `${legal.canBet ? '' : 'to '}${chips(amount)}`}</span>}
          </button>
        </div>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="rounded-2xl border border-gold-500/30 bg-gradient-to-b from-wine-900/95 to-wine-950/95 p-3 shadow-[0_-6px_24px_rgba(0,0,0,0.5)] backdrop-blur">{children}</div>;
}
