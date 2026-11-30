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

  // One panel that never changes shape: when it isn't your turn the same controls stay in place, dimmed,
  // so nothing jumps around. The Fold button doubles as "Check / Fold when it's my turn".
  const active = !!legal;
  const inHand = !!me && !me.folded && !hand?.result;
  const turnName = turn ? state.seats[turn.seat]?.name?.replace(/ \(bot\)$/, '') ?? 'player' : null;
  const status =
    mySeat === null ? 'Choose an empty seat to sit down, or just watch.'
    : active ? 'Your turn'
    : inHand && turnName ? `Waiting for ${turnName}…`
    : me?.folded ? 'You folded. Next hand soon.'
    : hand?.result ? 'Next hand starting…'
    : 'Waiting for the next hand…';

  const sizing = active && canAggress;
  const minTo = legal?.minTo ?? bb;
  const maxTo = legal?.maxTo ?? bb;
  const fill = sizing && maxTo > minTo ? ((amount - minTo) / (maxTo - minTo)) * 100 : 0;
  const isAllIn = sizing && amount >= maxTo;
  const dim = 'disabled:cursor-default disabled:opacity-35 disabled:saturate-50';
  const shownPresets = sizing ? presets : [{ label: 'Min', to: 0 }, { label: '½ Pot', to: 0 }, { label: '¾ Pot', to: 0 }, { label: 'Pot', to: 0 }, { label: 'All-in', to: 0 }];

  return (
    <Shell>
      <p className={`mb-2 h-5 truncate text-center text-sm ${active ? 'font-semibold text-gold-300' : 'text-cream/70'}`} aria-live="polite">{status}</p>
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-2 md:max-w-[460px]">
          <div className="flex gap-1.5">
            {shownPresets.map((p) => (
              <button key={p.label} type="button" disabled={!sizing} className={`btn btn-dark flex-1 whitespace-nowrap px-1 py-1 text-sm sm:px-2 sm:text-base ${dim} ${sizing && amount === p.to ? 'border-gold-300 text-gold-300' : ''}`} onClick={() => setAmount(p.to)}>
                {p.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <button type="button" aria-label="Less" disabled={!sizing} className={`btn btn-dark h-9 w-9 shrink-0 text-xl ${dim}`} onClick={() => setAmount((a) => Math.max(minTo, a - bb))}>−</button>
            <input
              type="range"
              className={`bet-slider min-w-0 flex-1 ${sizing ? '' : 'opacity-35'}`}
              disabled={!sizing}
              min={minTo}
              max={Math.max(maxTo, minTo + 1)}
              step={Math.max(1, Math.min(bb / 2, Math.floor((maxTo - minTo) / 100) || 1))}
              value={sizing ? amount : minTo}
              onChange={(e) => setAmount(Number(e.target.value))}
              style={{ ['--fill' as string]: `${fill}%` }}
              aria-label="Bet amount"
            />
            <button type="button" aria-label="More" disabled={!sizing} className={`btn btn-dark h-9 w-9 shrink-0 text-xl ${dim}`} onClick={() => setAmount((a) => Math.min(maxTo, a + bb))}>+</button>
            <input
              type="number"
              inputMode="numeric"
              disabled={!sizing}
              className={`w-24 shrink-0 rounded-lg border border-gold-500/50 bg-black/50 px-2 py-1.5 text-right font-display text-xl text-gold-300 ${sizing ? '' : 'opacity-35'}`}
              value={sizing ? amount : ''}
              min={minTo}
              max={maxTo}
              onChange={(e) => setAmount(Number(e.target.value))}
              aria-label="Bet amount in chips"
            />
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2 md:w-[440px]">
          {active ? (
            <button type="button" disabled={pending} className={`btn btn-fold h-16 text-2xl ${dim}`} onClick={() => act('fold')}>Fold</button>
          ) : (
            <button
              type="button"
              disabled={!inHand}
              aria-pressed={preFold}
              className={`btn btn-fold h-16 text-base leading-tight ${dim} ${preFold && inHand ? 'ring-2 ring-gold-300' : ''}`}
              onClick={() => setPreFold(!preFold)}
              title="Check if you can, otherwise fold, as soon as it's your turn"
            >
              <span className="mr-1">{preFold && inHand ? '☑' : '☐'}</span>Check / Fold
            </button>
          )}
          {canShow ? (
            <button type="button" className="btn btn-gold h-16 text-xl" onClick={onShow}>Show cards</button>
          ) : active && legal!.canCheck ? (
            <button type="button" disabled={pending} className={`btn btn-call h-16 text-2xl ${dim}`} onClick={() => act('check')}>Check</button>
          ) : active ? (
            <button type="button" disabled={pending} className={`btn btn-call h-16 text-2xl leading-none ${dim}`} onClick={() => act('call')}>
              Call<span className="block text-lg">{chips(legal!.callAmount)}</span>
            </button>
          ) : (
            <button type="button" disabled className={`btn btn-call h-16 text-2xl ${dim}`}>Check</button>
          )}
          <button type="button" disabled={!active || pending || !canAggress} className={`btn btn-raise h-16 text-2xl leading-none ${dim}`} onClick={doRaise}>
            {isAllIn ? 'All-in' : legal?.canBet ? 'Bet' : 'Raise'}
            {sizing && <span className="block text-lg">{isAllIn ? chips(maxTo) : `${legal!.canBet ? '' : 'to '}${chips(amount)}`}</span>}
          </button>
        </div>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="rounded-2xl border border-gold-500/30 bg-gradient-to-b from-wine-900/95 to-wine-950/95 p-3 shadow-[0_-6px_24px_rgba(0,0,0,0.5)] backdrop-blur">{children}</div>;
}
