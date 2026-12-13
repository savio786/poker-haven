import type { Card } from '@poker-haven/engine';
import type { TableState } from '../state/table';
import { chips } from '../state/table';
import { ChipStack } from './art';
import { betPoint, buttonPoint, dealerPoint, seatPoint, type Layout } from './geometry';
import { PlayingCard } from './PlayingCard';
import { FELTS, useCosmetics } from '../lib/me';
import { EmptySeat, Seat } from './Seat';
import { Coin } from '../lib/home';
import { play } from '../lib/sound';
import { useEffect, useMemo, useState } from 'react';
import { winChance } from '../lib/coach';
import { usePrefs } from '../lib/prefs';
import { emoteEmoji, emoteText } from './QuickChat';
import type { FxEvent } from '../state/table';

const titleCase = (t: string) => t.replace(/\b\w/g, (c) => c.toUpperCase());

export type GiftKind = 'drink' | 'rose' | 'chips';
export const GIFT_MENU: { kind: GiftKind; icon: string; label: string; cost: number }[] = [
  { kind: 'drink', icon: '🍸', label: 'Drink', cost: 50 },
  { kind: 'rose', icon: '🌹', label: 'Rose', cost: 100 },
  { kind: 'chips', icon: '🪙', label: '500 coins', cost: 500 },
];
const giftIcon = (g?: string) => GIFT_MENU.find((x) => x.kind === g)?.icon ?? '🎁';

/** A small pop-up menu of coin amounts (tips) or gifts. */
function Picker({ x, y, title, items, onPick, onClose }: {
  x: number; y: number; title: string; items: { key: string; icon: string; label: string; cost: number }[]; onPick: (key: string) => void; onClose: () => void;
}) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <>
      <div className="fixed inset-0 z-[55]" onClick={onClose} />
      <div className="pop absolute z-[56] -translate-x-1/2 rounded-2xl border-2 border-[#e8c46f] bg-gradient-to-b from-[#3a0a16] to-[#14040a] p-2 shadow-[0_10px_30px_rgba(0,0,0,0.8)]" style={{ left: x, top: y }} role="dialog" aria-label={title}>
        <div className="px-2 pb-1 text-center font-display text-[15px] tracking-widest text-gold-300">{title}</div>
        <div className="flex gap-1.5">
          {items.map((it) => (
            <button key={it.key} type="button" onClick={() => { onPick(it.key); onClose(); }}
              className="flex w-[74px] flex-col items-center rounded-xl border border-white/15 bg-black/40 px-1 py-1.5 text-cream hover:border-gold-300 hover:bg-[#5a1424]">
              <span className="text-2xl leading-none">{it.icon}</span>
              <span className="mt-0.5 text-[11px] leading-tight">{it.label}</span>
              <span className="flex items-center gap-0.5 font-display text-[14px] text-gold-300"><Coin size={12} />{it.cost}</span>
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

/** Something flying across the table: a coin to the dealer or a gift to a player. */
function Flyer({ from, to, icon, delay = 0 }: { from: { x: number; y: number }; to: { x: number; y: number }; icon: React.ReactNode; delay?: number }) {
  return (
    <span className="gift-fly pointer-events-none absolute z-40" aria-hidden
      style={{ left: from.x, top: from.y, ['--dx' as string]: `${to.x - from.x}px`, ['--dy' as string]: `${to.y - from.y}px`, animationDelay: `${delay}ms` }}>
      {icon}
    </span>
  );
}

/** Your chance of winning the current hand, for the hand strength bar (worked out in the browser). */
function useMyStrength(state: TableState): number | null {
  const { hand, mySeat } = state;
  const me = mySeat !== null ? hand?.players[mySeat] : undefined;
  const cards = me?.cards && me.cards.length === 2 ? (me.cards as Card[]) : null;
  const live = !!hand && !!me && !me.folded && !hand.result && !!cards;
  const opponents = hand ? Object.values(hand.players).filter((p) => p.seat !== mySeat && !p.folded).length : 0;
  const key = `${cards?.join('')}|${hand?.board.join('')}|${opponents}`;
  const [x, setX] = useState<number | null>(null);
  useEffect(() => {
    if (!live) { setX(null); return; }
    const t = setTimeout(() => setX(winChance(cards!, hand!.board, opponents)), 40);
    return () => clearTimeout(t);
  }, [live, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return x;
}

/** When a hand ends, a shower of coins flies from the pot to each winner's seat. */
function WinCoins({ from, to, amount, width, height, delay, u }: {
  from: { x: number; y: number }; to: { x: number; y: number }; amount: number; width: number; height: number; delay: number; u: number;
}) {
  const count = Math.max(9, Math.min(16, Math.round(Math.log10(Math.max(10, amount)) * 3.5)));
  const dx = ((to.x - from.x) / 100) * width;
  const dy = ((to.y - from.y) / 100) * height;
  const coins = useMemo(
    () => Array.from({ length: count }, (_, i) => ({
      sx: (Math.random() - 0.5) * u * 5,
      sy: (Math.random() - 0.5) * u * 2.4,
      lift: u * (3 + Math.random() * 4),
      d: delay + i * 70 + Math.random() * 40,
      spin: (Math.random() - 0.5) * 540,
    })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  useEffect(() => {
    const ts = [0, 3, 7].filter((k) => k < count).map((k) => setTimeout(() => play('chip'), coins[k]!.d + 900));
    return () => ts.forEach(clearTimeout);
  }, [coins, count]);
  return (
    <div className="pointer-events-none absolute z-30" style={{ left: `${from.x}%`, top: `${from.y}%` }} aria-hidden>
      {coins.map((c, i) => (
        <span
          key={i}
          className="coin-fly absolute"
          style={{
            ['--sx' as string]: `${c.sx}px`, ['--sy' as string]: `${c.sy}px`,
            ['--dx' as string]: `${dx}px`, ['--dy' as string]: `${dy}px`,
            ['--lift' as string]: `${c.lift}px`, ['--spin' as string]: `${c.spin}deg`,
            animationDelay: `${c.d}ms`,
          }}
        >
          <Coin size={Math.max(18, u * 3)} />
        </span>
      ))}
    </div>
  );
}

const DEAL_WINDOW_MS = 2500;

export function TableStage({
  state,
  layout: L,
  width,
  now,
  onSit,
  onRemoveBot,
  onTip,
  onGift,
}: {
  state: TableState;
  layout: Layout;
  width: number;
  now: number;
  onSit: (seat: number) => void;
  onRemoveBot?: (seat: number) => void;
  onTip?: (amount: number) => void;
  onGift?: (toId: string, gift: GiftKind) => void;
}) {
  const { table, hand, seats, mySeat, turn } = state;
  const felt = FELTS[useCosmetics().felt] ?? FELTS.vegas;
  const strength = useMyStrength(state);
  const prefs = usePrefs();
  const [picker, setPicker] = useState<null | { kind: 'tip' } | { kind: 'gift'; toId: string; name: string; x: number; y: number }>(null);
  if (!table) return null;
  const n = table.maxSeats;
  const anchor = mySeat ?? 1;
  const height = width / L.aspect;
  const handOver = !!hand?.result;
  const dealerX = dealerPoint(n);
  // Fewer seats, bigger pictures.
  const seatSize = L.portrait ? (n <= 6 ? 10.8 : 9.4) : n <= 6 ? 12.4 : n <= 8 ? 11.2 : 10.6;
  const u = width / L.unitsWide;
  const dealerW = L.portrait ? 17 : 18.5;
  const inBay = dealerX === 50; // she stands in a cut-out in the rail at top centre
  const px = (p: { x: number; y: number }) => ({ x: (p.x / 100) * width, y: (p.y / 100) * height });
  const seatOfUser = (id: string) => Object.values(seats).find((x) => x.userId === id)?.seat;
  const userPx = (id: string) => {
    const sn = seatOfUser(id);
    return sn !== undefined ? px(seatPoint(L, sn, anchor, n)) : { x: width / 2, y: height * 0.98 };
  };
  // the dealer's chest, where tips land and her thank-you appears
  const dealerPx = { x: (dealerX / 100) * width, y: (L.felt.top / 100) * height - u * dealerW * 0.42 };
  const tNow = Date.now();
  const recentFx = state.fx.filter((e) => tNow - e.at < 4_500);
  const lastTip = [...state.fx].reverse().find((e) => e.kind === 'tip' && tNow - e.at < 4_000);
  const giftOn = (userId: string) => [...state.fx].reverse().find((e) => e.kind === 'gift' && e.toId === userId && tNow - e.at < 90_000)?.gift;
  const canTreat = !!state.me && !table.closed;

  // Deal order: one card at a time clockwise from the left of the button.
  const dealOrder = hand
    ? Object.keys(hand.players).map(Number).sort((a, b) => a - b)
    : [];
  if (hand) {
    const idx = dealOrder.findIndex((s) => s > hand.button);
    dealOrder.push(...dealOrder.splice(0, idx === -1 ? dealOrder.length : idx));
  }
  const animateDeal = !!hand && now - hand.dealtAt < DEAL_WINDOW_MS && !hand.bombPot;

  const pot = hand ? hand.potTotal - Object.values(hand.players).reduce((t, p) => t + p.committed, 0) : 0;
  const winners = hand?.result?.pots.flatMap((p) => p.winners.map((w) => ({ ...w, handName: p.handName }))) ?? [];
  // A showdown: the winning hand's name goes up in lights and the cards that didn't play go grey.
  const showdown = handOver && winners.some((w) => w.handName);
  const bigHand = showdown ? titleCase(winners.find((w) => w.handName)!.handName!) : null;
  const winTotals = new Map<number, number>();
  for (const w of winners) winTotals.set(w.seat, (winTotals.get(w.seat) ?? 0) + w.amount);

  let message = '';
  const liveHand = hand && !hand.result;
  if (table.closed) message = table.mode === 'tournament' ? 'This table has closed' : 'Table closed';
  else if (table.hold && !liveHand) {
    message = table.holdReason === 'break' ? 'Break: play resumes soon' : table.holdReason === 'tournament over' ? 'Tournament over' : 'Waiting for the tournament to start';
  } else if (hand?.result && winners[0]) {
    const w = winners[0];
    message = `${seats[w.seat]?.name ?? `Seat ${w.seat}`} wins ${chips(w.amount)}${w.handName ? '' : ': everyone else folded'}`;
  } else if (hand?.bombPot) message = 'Bomb pot!';
  else if (table.handsUntilBomb !== null && table.handsUntilBomb !== undefined) {
    message = table.handsUntilBomb === 0 ? 'Bomb pot next hand' : `${table.handsUntilBomb} hands until bomb pot`;
  } else if (!hand) message = Object.keys(seats).length < 2 ? 'Waiting for players' : '';

  return (
    <div className="stage relative select-none" style={{ width, height, ['--u' as string]: `${width / L.unitsWide}px` }}>
      {/* Heads-up: the dealer stands behind the rail, off to the side */}
      {!inBay && <img
        src="/dealer.webp"
        alt="Dealer"
        draggable={false}
        className="pointer-events-none absolute -translate-x-1/2 drop-shadow-[0_10px_18px_rgba(0,0,0,0.6)]"
        style={{
          left: `${dealerX}%`,
          bottom: `${100 - (L.felt.top - 3.4 * L.aspect + 1.5)}%`,
          width: `calc(var(--u) * ${L.portrait ? 20 : 18.5})`,
        }}
      />}

      {/* The table: a long rounded rectangle in the Luxury Vegas style:
          polished brass edge, padded cognac leather rail with stitching and gold studs, burgundy felt. */}
      {(() => {
        const box = (inset: number, insetY = inset) => ({
          left: `${L.felt.left - inset}%`,
          right: `${L.felt.right - inset}%`,
          top: `${L.felt.top - insetY}%`,
          bottom: `${L.felt.bottom - insetY}%`,
        });
        const ry = (n: number) => n * L.aspect; // equal thickness on every side (percent of height vs width)
        const T = L.portrait ? 5.4 : 3.6; // leather thickness, % of width (thicker on phones so the stitching shows)
        const band = (width * T) / 100; // leather thickness in pixels
        // The rail's size in pixels, so the stitching and studs follow its rounded ends exactly.
        const lw = (width * (100 - (L.felt.left - T) - (L.felt.right - T))) / 100;
        const lh = (height * (100 - (L.felt.top - ry(T)) - (L.felt.bottom - ry(T)))) / 100;
        const ring = (inset: number) => ({ x: inset, y: inset, w: lw - inset * 2, h: lh - inset * 2, r: (lh - inset * 2) / 2 });
        const stitchOuter = ring(band * 0.2);
        const stitchInner = ring(band * 0.8);
        const studs = ring(band * 0.5);
        return (
          <>
            {/* Shadow on the floor and a polished brass outer edge */}
            <div className="absolute rounded-full shadow-[0_30px_70px_rgba(0,0,0,0.9)]" style={{ ...box(T + 0.6, ry(T + 0.6)), background: 'linear-gradient(180deg, #fbe6a8 0%, #c9973f 30%, #8a5d1c 55%, #e6bf68 78%, #6b4512 100%)' }} />
            {/* Padded cognac leather: lit from above, rounded like a cushion */}
            <div
              className="absolute overflow-hidden rounded-full"
              style={{
                ...box(T, ry(T)),
                background: 'radial-gradient(120% 140% at 50% 0%, #d49a62 0%, #b0703b 28%, #8c5226 55%, #63361a 82%, #4a2611 100%)',
                boxShadow: `inset 0 ${band * 0.18}px ${band * 0.3}px rgba(255,226,180,0.45), inset 0 ${-band * 0.25}px ${band * 0.45}px rgba(40,16,4,0.75), inset 0 0 ${band * 0.6}px rgba(40,16,4,0.35)`,
              }}
            >
              <div className="tex-leather absolute inset-0" />
            </div>
            <svg className="pointer-events-none absolute" style={{ left: `${L.felt.left - T}%`, top: `${L.felt.top - ry(T)}%`, width: lw, height: lh }} viewBox={`0 0 ${lw} ${lh}`} aria-hidden>
              <defs>
                <radialGradient id="stud" cx="0.35" cy="0.3" r="0.75">
                  <stop offset="0" stopColor="#fff6d0" />
                  <stop offset="0.45" stopColor="#e7bf62" />
                  <stop offset="1" stopColor="#7a5216" />
                </radialGradient>
              </defs>
              {/* two rows of saddle stitching */}
              {[stitchOuter, stitchInner].map((r, i) => (
                <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} rx={r.r} fill="none" stroke="#f5e0bf" strokeOpacity="0.55" strokeWidth={Math.max(1, band * 0.045)} strokeDasharray={`${Math.max(3, band * 0.16)} ${Math.max(2.5, band * 0.12)}`} />
              ))}
              {/* gold studs along the middle of the rail */}
              <rect x={studs.x} y={studs.y} width={studs.w} height={studs.h} rx={studs.r} fill="none" stroke="url(#stud)" strokeWidth={Math.max(4, band * 0.3)} strokeLinecap="round" strokeDasharray={`0 ${Math.max(40, band * 4.2)}`} style={{ filter: 'drop-shadow(0 1px 1px rgba(0,0,0,0.6))' }} />
            </svg>
            {/* Inner brass bezel between the leather and the felt */}
            <div className="absolute rounded-full" style={{ ...box(0.6, ry(0.6)), background: 'linear-gradient(180deg, #fbe3a0, #b98a37 50%, #7c5417)', boxShadow: '0 0 0 1px rgba(0,0,0,0.35)' }} />
            {/* Burgundy felt with a cloth texture and a soft overhead spotlight */}
            <div className="absolute overflow-hidden rounded-full" style={{ ...box(0), background: felt, boxShadow: `inset 0 0 ${band * 1.6}px rgba(0,0,0,0.65), inset 0 ${band * 0.35}px ${band * 0.5}px rgba(0,0,0,0.45)` }}>
              <div className="tex-felt absolute inset-0" />
              <div className="absolute inset-0" style={{ background: 'radial-gradient(60% 70% at 50% 42%, rgba(255,220,200,0.14), rgba(255,220,200,0) 70%)' }} />
              <div className="absolute inset-[5.5%] rounded-full border-[calc(var(--u)*0.14)] border-[#e8c46f]/35" />
              <div className="absolute inset-[6.4%] rounded-full border-[calc(var(--u)*0.06)] border-[#e8c46f]/20" />
            </div>
          </>
        );
      })()}
      {inBay && (() => {
        // The dealer's bay: the rail curves in around her, and her chip tray sits in it.
        const T = L.portrait ? 5.4 : 3.6;
        const band = (width * T) / 100;
        const railTop = ((L.felt.top - (T + 0.6) * L.aspect) / 100) * height;
        const feltTop = (L.felt.top / 100) * height;
        const bayW = dealerW * u * 0.96;
        const bayBottom = feltTop + u * (L.portrait ? 3.4 : 2.8);
        const rim = band + u * 0.6;
        const pod = (side: -1 | 1) => (
          <div key={side} className="absolute flex -translate-x-1/2 -translate-y-1/2 items-center justify-center gap-[calc(var(--u)*0.35)] rounded-full border border-[#fff1b8]/70 shadow-[0_2px_6px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.5)]"
            style={{ left: width / 2 + side * (bayW / 2 + rim + u * 3.2), top: railTop + rim * 0.5, width: u * 4.4, height: u * 1.7, background: 'linear-gradient(180deg, #fbe3a0, #b98a37 55%, #7c5417)' }}>
            {[0, 1, 2].map((k) => <i key={k} className="block rounded-full bg-[#3a2208]" style={{ width: u * 0.45, height: u * 0.45 }} />)}
          </div>
        );
        return (
          <>
            <div className="pointer-events-none absolute overflow-hidden" style={{ left: width / 2 - bayW / 2 - rim - 2, width: bayW + rim * 2 + 4, top: railTop, height: bayBottom - railTop + rim + 2 }} aria-hidden>
              {/* brass edge, then leather, then brass bezel, then the dark bay */}
              <div className="absolute" style={{ left: 2, right: 2, top: -rim * 2, bottom: 2, borderRadius: `0 0 ${bayW * 0.3 + rim}px ${bayW * 0.3 + rim}px`, background: 'linear-gradient(180deg, #fbe6a8 0%, #c9973f 30%, #8a5d1c 55%, #e6bf68 78%, #6b4512 100%)' }} />
              <div className="absolute overflow-hidden" style={{ left: 2 + u * 0.6, right: 2 + u * 0.6, top: -rim * 2, bottom: 2 + u * 0.6, borderRadius: `0 0 ${bayW * 0.3 + band}px ${bayW * 0.3 + band}px`, background: 'radial-gradient(120% 140% at 50% 0%, #d49a62 0%, #b0703b 28%, #8c5226 55%, #63361a 82%, #4a2611 100%)' }}>
                <div className="tex-leather absolute inset-0" />
              </div>
              <div className="absolute" style={{ left: 2 + rim - u * 0.6, right: 2 + rim - u * 0.6, top: -rim * 2, bottom: 2 + rim - u * 0.6, borderRadius: `0 0 ${bayW * 0.3 + u * 0.6}px ${bayW * 0.3 + u * 0.6}px`, background: 'linear-gradient(180deg, #fbe3a0, #b98a37 50%, #7c5417)' }} />
              <div className="absolute" style={{ left: 2 + rim, right: 2 + rim, top: -rim * 2, bottom: 2 + rim, borderRadius: `0 0 ${bayW * 0.3}px ${bayW * 0.3}px`, background: 'radial-gradient(90% 120% at 50% 0%, #3a0a16 0%, #1d0409 70%)', boxShadow: `inset 0 ${-u * 0.6}px ${u * 1.4}px rgba(0,0,0,0.7)` }} />
            </div>
            {!L.portrait && pod(-1)}
            {!L.portrait && !(onTip && canTreat) && pod(1)}
            {onTip && canTreat && (
              <button type="button" onClick={() => setPicker({ kind: 'tip' })} aria-label="Tip the dealer" title="Tip the dealer"
                className="tip-pill absolute z-20 -translate-x-1/2 -translate-y-1/2 font-display leading-none"
                style={{ left: width / 2 + (bayW / 2 + rim + u * (L.portrait ? 2.6 : 3.2)), top: railTop + rim * 0.5, width: u * (L.portrait ? 6.6 : 5.4), height: u * (L.portrait ? 3 : 2.4), fontSize: u * (L.portrait ? 1.7 : 1.45) }}>
                TIP
              </button>
            )}
            <img
              src="/dealer.webp"
              alt="Dealer"
              draggable={false}
              className="pointer-events-none absolute -translate-x-1/2 drop-shadow-[0_10px_18px_rgba(0,0,0,0.6)]"
              style={{ left: '50%', top: bayBottom - u * 0.4 - dealerW * u * (548 / 580), width: dealerW * u }}
            />
          </>
        );
      })()}
      {/* Printed on the felt */}
      <div
        className="pointer-events-none absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-[calc(var(--u)*0.8)] whitespace-nowrap font-display leading-none tracking-[0.18em] text-[#f2d083]/25 [text-shadow:0_1px_0_rgba(0,0,0,0.35)]"
        style={{ left: `${L.message.x}%`, top: `${L.message.y + (message ? 7 : 0)}%`, fontSize: `calc(var(--u) * ${L.portrait ? 2.6 : 3})` }}
      >
        <span style={{ fontSize: '1.3em' }}>♠</span>POKER HAVEN
      </div>
      {message && (
        <div
          key={message}
          className={`fade-up absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full px-[calc(var(--u)*1.6)] py-[calc(var(--u)*0.3)] text-center font-display text-[calc(var(--u)*2)] ${hand?.result ? 'bg-black/55 text-gold-300' : 'text-cream/80 [text-shadow:0_2px_4px_rgba(0,0,0,0.6)]'}`}
          style={{ left: `${L.message.x}%`, top: bigHand ? `calc(${L.board.y}% - var(--u) * ${L.portrait ? 7.6 : 6.6})` : `${L.message.y}%` }}
        >
          {message}
        </div>
      )}

      {/* Pot */}
      {hand && pot > 0 && (
        <div
          key={`pot-${pot}`}
          className="pot-pulse absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-[calc(var(--u)*0.6)] rounded-full bg-black/55 py-[calc(var(--u)*0.25)] pl-[calc(var(--u)*0.4)] pr-[calc(var(--u)*1.2)] shadow-lg"
          style={{ left: `${L.pot.x}%`, top: `${L.pot.y}%` }}
        >
          <ChipStack amount={pot} size={0.9} />
          <span className="font-display text-[calc(var(--u)*2)] text-gold-300">Pot {chips(pot)}</span>
        </div>
      )}

      {/* Board */}
      <div className="board-cards absolute flex -translate-x-1/2 -translate-y-1/2" style={{ left: `${L.board.x}%`, top: `${L.board.y}%`, gap: 'calc(var(--u) * 0.6)' }}>
        {Array.from({ length: 5 }, (_, i) => {
          const c = hand?.board[i] as Card | undefined;
          const usedByWinner = handOver && c && winners.some((w) => hand?.players[w.seat]?.best5?.includes(c));
          return c ? (
            <div key={`${hand!.handId}-${c}`} className="flip-in" style={{ animationDelay: `${(i < 3 ? i : 0) * 110}ms` }}>
              <PlayingCard card={c} w={L.portrait ? 7.4 : 6.2} highlight={!!usedByWinner} dim={showdown && !usedByWinner} />
            </div>
          ) : (
            <div key={i} className="rounded-[calc(var(--u)*0.55)] border border-white/10 bg-black/15" style={{ width: `calc(var(--u) * ${L.portrait ? 7.4 : 6.2})`, height: `calc(var(--u) * ${(L.portrait ? 7.4 : 6.2) * 1.4})` }} />
          );
        })}
      </div>

      {bigHand && (
        <div key={`big-${hand?.handId}`} className="hand-banner pointer-events-none absolute z-30 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap" style={{ left: `${L.board.x}%`, top: `calc(${L.board.y}% + var(--u) * ${L.portrait ? 6.4 : 5.6})`, fontSize: `calc(var(--u) * ${L.portrait ? 4.2 : 3.8})` }}>
          <span className="gold-text italic">{bigHand}</span>
        </div>
      )}

      {/* Bets in front of each seat */}
      {hand &&
        Object.values(hand.players).map((p) => {
          if (p.committed <= 0) return null;
          const b = betPoint(L, p.seat, anchor, n);
          return (
            <div
              key={`bet-${p.seat}-${p.committed}`}
              className="pop absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center"
              style={{ left: `${b.x}%`, top: `${b.y}%` }}
            >
              <ChipStack amount={p.committed} size={1.05} />
              <span className="-mt-[calc(var(--u)*0.2)] rounded-full bg-black/45 px-[calc(var(--u)*0.6)] font-display text-[calc(var(--u)*1.6)] leading-tight text-gold-300 [text-shadow:0_1px_2px_#000]">{chips(p.committed)}</span>
            </div>
          );
        })}

      {/* Dealer button */}
      {hand && (() => {
        const d = buttonPoint(L, hand.button, anchor, n);
        return (
          <div
            className="absolute flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-[calc(var(--u)*0.2)] border-[#bbb] bg-gradient-to-b from-white to-[#d9d9d9] font-display text-[calc(var(--u)*1.6)] text-[#222] shadow-[0_2px_4px_rgba(0,0,0,0.6)] transition-all duration-500"
            style={{ left: `${d.x}%`, top: `${d.y}%`, width: 'calc(var(--u) * 2.6)', height: 'calc(var(--u) * 2.6)' }}
            aria-label="Dealer button"
          >
            D
          </div>
        );
      })()}

      {/* Coins flying from the pot to the winners */}
      {handOver && hand && (() => {
        const bySeat = new Map<number, number>();
        for (const w of winners) bySeat.set(w.seat, (bySeat.get(w.seat) ?? 0) + w.amount);
        return [...bySeat].map(([seatNo, amount], k) => (
          <WinCoins
            key={`win-${hand.handId}-${seatNo}`}
            from={{ x: L.pot.x, y: L.pot.y }}
            to={seatPoint(L, seatNo, anchor, n)}
            amount={amount}
            width={width}
            height={height}
            delay={250 + k * 350}
            u={width / L.unitsWide}
          />
        ));
      })()}

      {/* Heads-up: the tip button sits beside the dealer */}
      {onTip && canTreat && !inBay && (
        <button type="button" onClick={() => setPicker({ kind: 'tip' })} aria-label="Tip the dealer" className="tip-pill absolute z-20 -translate-x-1/2 -translate-y-1/2 font-display leading-none"
          style={{ left: dealerPx.x + u * dealerW * 0.62, top: (L.felt.top / 100) * height, width: u * 5.4, height: u * 2.4, fontSize: u * 1.45 }}>
          TIP
        </button>
      )}
      {lastTip && (
        <div key={lastTip.id} className="pop absolute z-30 -translate-x-1/2 whitespace-nowrap rounded-2xl border-2 border-[#f4c6d6] bg-white px-[calc(var(--u)*1.2)] py-[calc(var(--u)*0.4)] font-display text-[calc(var(--u)*1.6)] tracking-wide text-[#7a1430] shadow-[0_6px_16px_rgba(0,0,0,0.6)]"
          style={{ left: dealerPx.x + u * dealerW * 0.42, top: dealerPx.y - u * dealerW * 0.5 }}>
          Thank you, {lastTip.from}! ❤
        </div>
      )}
      {recentFx.map((e) =>
        e.kind === 'tip' ? (
          [0, 1, 2].map((k) => <Flyer key={`${e.id}-${k}`} from={userPx(e.fromId)} to={dealerPx} delay={k * 120} icon={<Coin size={Math.max(18, u * 2.4)} />} />)
        ) : e.toId ? (
          <Flyer key={e.id} from={userPx(e.fromId)} to={userPx(e.toId)} icon={<span style={{ fontSize: Math.max(22, u * 3.2) }}>{giftIcon(e.gift)}</span>} />
        ) : null,
      )}

      {/* Seats */}
      {Array.from({ length: n }, (_, i) => i + 1).map((seatNo) => {
        const pt = seatPoint(L, seatNo, anchor, n);
        const style = { left: `${pt.x}%`, top: `${pt.y}%` };
        const s = seats[seatNo];
        if (!s) return mySeat === null && table.mode !== 'tournament' ? <EmptySeat key={seatNo} seatNo={seatNo} style={style} canSit onSit={() => onSit(seatNo)} /> : null;
        const player = hand?.players[seatNo] ?? null;
        const order = dealOrder.indexOf(seatNo);
        const dx = ((dealerX - pt.x) / 100) * width;
        const dy = ((8 - pt.y) / 100) * height;
        return (
          <Seat
            key={seatNo}
            seat={s}
            player={player}
            isMe={seatNo === mySeat}
            turn={turn}
            now={now}
            style={style}
            portrait={L.portrait}
            handOver={handOver}
            size={seatNo === mySeat ? seatSize + 0.8 : seatSize}
            gift={giftOn(s.userId)}
            winAmount={handOver ? winTotals.get(seatNo) : undefined}
            onGift={onGift && canTreat && s.userId !== state.me?.userId ? () => { const p = px(seatPoint(L, seatNo, anchor, n)); setPicker({ kind: 'gift', toId: s.userId, name: s.name.replace(/ \(bot\)$/, ''), x: p.x, y: p.y }); } : undefined}
            strength={seatNo === mySeat ? strength : null}
            onRemoveBot={s.bot && mySeat !== null && onRemoveBot ? () => onRemoveBot(seatNo) : undefined}
            deal={{ animate: animateDeal, dx, dy, delays: [order * 90, (order + dealOrder.length) * 90] }}
          />
        );
      })}
      {/* Quick-chat bubbles over the players */}
      {state.emotes.filter((e) => Date.now() - e.at < 4_000 && (prefs.chat || e.seat === mySeat) && seats[e.seat]).map((e) => {
        const p = px(seatPoint(L, e.seat, anchor, n));
        const sz = (e.seat === mySeat ? seatSize + 0.8 : seatSize) * u;
        // your own bubble sits above your cards on phones, where the cards are over your picture
        const lift = e.seat === mySeat ? u * (L.portrait ? 2.6 + seatSize * 0.95 : 3.4) : 0;
        const emoji = emoteEmoji(e.key);
        return emoji ? (
          <span key={e.id} className="emote-pop pointer-events-none absolute z-40" style={{ left: p.x, top: p.y - lift - sz * 0.55, fontSize: sz * 0.62 }} aria-hidden>{emoji}</span>
        ) : (
          <span key={e.id} className="speech pointer-events-none absolute z-40 whitespace-nowrap rounded-2xl border-2 border-[#f4e3bd] bg-white px-[calc(var(--u)*1.1)] py-[calc(var(--u)*0.35)] font-semibold text-[#3a0a16] shadow-[0_6px_16px_rgba(0,0,0,.6)]"
            style={{ left: p.x, top: p.y - lift - sz * 0.62, fontSize: Math.max(13, u * 1.55) }} aria-hidden>
            {emoteText(e.key)}
          </span>
        );
      })}
      {picker?.kind === 'tip' && onTip && (
        <Picker x={dealerPx.x} y={dealerPx.y} title="TIP THE DEALER" onClose={() => setPicker(null)} onPick={(k) => onTip(Number(k))}
          items={[10, 50, 100].map((a) => ({ key: String(a), icon: a === 100 ? '💐' : a === 50 ? '💝' : '🪙', label: a === 100 ? 'Big tip' : a === 50 ? 'Nice tip' : 'Tip', cost: a }))} />
      )}
      {picker?.kind === 'gift' && onGift && (
        <Picker x={Math.min(Math.max(picker.x, 130), width - 130)} y={Math.min(picker.y, height - 150)} title={`GIFT FOR ${picker.name.toUpperCase()}`} onClose={() => setPicker(null)}
          onPick={(k) => onGift(picker.toId, k as GiftKind)} items={GIFT_MENU.map((g) => ({ key: g.kind, icon: g.icon, label: g.label, cost: g.cost }))} />
      )}
    </div>
  );
}
