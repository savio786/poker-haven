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
import { useEffect, useMemo } from 'react';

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
}: {
  state: TableState;
  layout: Layout;
  width: number;
  now: number;
  onSit: (seat: number) => void;
  onRemoveBot?: (seat: number) => void;
}) {
  const { table, hand, seats, mySeat, turn } = state;
  const felt = FELTS[useCosmetics().felt] ?? FELTS.vegas;
  if (!table) return null;
  const n = table.maxSeats;
  const anchor = mySeat ?? 1;
  const height = width / L.aspect;
  const handOver = !!hand?.result;
  const dealerX = dealerPoint(n);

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

  let message = '';
  const liveHand = hand && !hand.result;
  if (table.closed) message = table.mode === 'tournament' ? 'This table has closed' : 'Table closed';
  else if (table.hold && !liveHand) {
    message = table.holdReason === 'break' ? 'Break: play resumes soon' : table.holdReason === 'tournament over' ? 'Tournament over' : 'Waiting for the tournament to start';
  } else if (hand?.result && winners[0]) {
    const w = winners[0];
    message = `${seats[w.seat]?.name ?? `Seat ${w.seat}`} wins ${chips(w.amount)}${w.handName ? ` with ${w.handName}` : ''}`;
  } else if (hand?.bombPot) message = 'Bomb pot!';
  else if (table.handsUntilBomb !== null && table.handsUntilBomb !== undefined) {
    message = table.handsUntilBomb === 0 ? 'Bomb pot next hand' : `${table.handsUntilBomb} hands until bomb pot`;
  } else if (!hand) message = Object.keys(seats).length < 2 ? 'Waiting for players' : '';

  return (
    <div className="stage relative select-none" style={{ width, height, ['--u' as string]: `${width / L.unitsWide}px` }}>
      {/* Dealer, standing behind the rail with her hands resting on it */}
      <img
        src="/dealer.webp"
        alt="Dealer"
        draggable={false}
        className="pointer-events-none absolute -translate-x-1/2 drop-shadow-[0_10px_18px_rgba(0,0,0,0.6)]"
        style={{
          left: `${dealerX}%`,
          bottom: `${100 - (L.felt.top - 3.4 * L.aspect + 1.5)}%`,
          width: `calc(var(--u) * ${L.portrait ? 20 : 18.5})`,
        }}
      />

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
          style={{ left: `${L.message.x}%`, top: `${L.message.y}%` }}
        >
          {message}
        </div>
      )}

      {/* Pot */}
      {hand && pot > 0 && (
        <div
          key={`pot-${hand.board.length}`}
          className="pot-pulse absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-[calc(var(--u)*0.6)] rounded-full bg-black/55 py-[calc(var(--u)*0.25)] pl-[calc(var(--u)*0.4)] pr-[calc(var(--u)*1.2)] shadow-lg"
          style={{ left: `${L.pot.x}%`, top: `${L.pot.y}%` }}
        >
          <ChipStack amount={pot} size={0.9} />
          <span className="font-display text-[calc(var(--u)*2)] text-gold-300">Pot {chips(pot)}</span>
        </div>
      )}

      {/* Board */}
      <div className="absolute flex -translate-x-1/2 -translate-y-1/2" style={{ left: `${L.board.x}%`, top: `${L.board.y}%`, gap: 'calc(var(--u) * 0.6)' }}>
        {Array.from({ length: 5 }, (_, i) => {
          const c = hand?.board[i] as Card | undefined;
          const usedByWinner = handOver && c && winners.some((w) => hand?.players[w.seat]?.best5?.includes(c));
          return c ? (
            <div key={`${hand!.handId}-${c}`} className="flip-in" style={{ animationDelay: `${(i < 3 ? i : 0) * 110}ms` }}>
              <PlayingCard card={c} w={L.portrait ? 7.4 : 6.2} highlight={!!usedByWinner} />
            </div>
          ) : (
            <div key={i} className="rounded-[calc(var(--u)*0.55)] border border-white/10 bg-black/15" style={{ width: `calc(var(--u) * ${L.portrait ? 7.4 : 6.2})`, height: `calc(var(--u) * ${(L.portrait ? 7.4 : 6.2) * 1.4})` }} />
          );
        })}
      </div>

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
            onRemoveBot={s.bot && mySeat !== null && onRemoveBot ? () => onRemoveBot(seatNo) : undefined}
            deal={{ animate: animateDeal, dx, dy, delays: [order * 90, (order + dealOrder.length) * 90] }}
          />
        );
      })}
    </div>
  );
}
