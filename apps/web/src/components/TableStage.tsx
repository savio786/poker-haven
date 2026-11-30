import type { Card } from '@poker-haven/engine';
import type { TableState } from '../state/table';
import { chips } from '../state/table';
import { ChipStack } from './art';
import { betPoint, buttonPoint, dealerPoint, seatPoint, type Layout } from './geometry';
import { PlayingCard } from './PlayingCard';
import { FELTS, useCosmetics } from '../lib/me';
import { EmptySeat, Seat } from './Seat';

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
  const felt = FELTS[useCosmetics().felt] ?? FELTS.casino;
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
          bottom: `${100 - (L.felt.top - 2.5)}%`,
          width: `calc(var(--u) * ${L.portrait ? 19 : 19})`,
        }}
      />

      {/* Rail: dark polished wood with a gold edge, studs and a string of lights */}
      <div
        className="absolute rounded-[50%] shadow-[0_22px_50px_rgba(0,0,0,0.85)]"
        style={{
          left: `${L.felt.left - 4.2}%`, right: `${L.felt.right - 4.2}%`, top: `${L.felt.top - 6.8}%`, bottom: `${L.felt.bottom - 6.8}%`,
          background: 'linear-gradient(180deg, #e9bf6c 0%, #8a5a1c 45%, #d9a54a 70%, #5a3a12 100%)',
        }}
      />
      <div
        className="absolute rounded-[50%]"
        style={{
          left: `${L.felt.left - 3.8}%`, right: `${L.felt.right - 3.8}%`, top: `${L.felt.top - 6.2}%`, bottom: `${L.felt.bottom - 6.2}%`,
          background: 'radial-gradient(ellipse at 50% 30%, #5a2614 0%, #3a160b 45%, #1e0905 80%, #120502 100%)',
          boxShadow: 'inset 0 calc(var(--u) * 0.6) calc(var(--u) * 1.2) rgba(255,210,150,0.18), inset 0 calc(var(--u) * -0.8) calc(var(--u) * 1.4) rgba(0,0,0,0.7)',
        }}
      />
      <svg
        className="pointer-events-none absolute"
        style={{ left: `${L.felt.left - 3.8}%`, right: `${L.felt.right - 3.8}%`, top: `${L.felt.top - 6.2}%`, bottom: `${L.felt.bottom - 6.2}%`, width: `${100 - (L.felt.left - 3.8) - (L.felt.right - 3.8)}%`, height: `${100 - (L.felt.top - 6.2) - (L.felt.bottom - 6.2)}%` }}
        viewBox="0 0 1000 1000"
        preserveAspectRatio="none"
        aria-hidden
      >
        {/* small warm bulbs all the way round the outer rail */}
        <ellipse cx="500" cy="500" rx="488" ry="484" fill="none" stroke="#fff1c9" strokeWidth="4" strokeLinecap="round" strokeDasharray="0 22" vectorEffect="non-scaling-stroke" style={{ filter: 'drop-shadow(0 0 2px #ffd77a)' }} />
        {/* gold studs on the padded inner rail */}
        <ellipse cx="500" cy="500" rx="465" ry="440" fill="none" stroke="#e8b54f" strokeWidth="9" strokeLinecap="round" strokeDasharray="0 150" opacity="0.9" vectorEffect="non-scaling-stroke" />
      </svg>
      <div
        className="absolute rounded-[50%]"
        style={{
          left: `${L.felt.left - 0.6}%`, right: `${L.felt.right - 0.6}%`, top: `${L.felt.top - 1.0}%`, bottom: `${L.felt.bottom - 1.0}%`,
          background: 'linear-gradient(180deg, #f3cf86, #9a6a24)',
        }}
      />
      <div
        className="absolute overflow-hidden rounded-[50%]"
        style={{
          left: `${L.felt.left}%`, right: `${L.felt.right}%`, top: `${L.felt.top}%`, bottom: `${L.felt.bottom}%`,
          background: felt,
          boxShadow: 'inset 0 0 calc(var(--u) * 4) rgba(0,0,0,0.6)',
        }}
      >
        <div className="absolute inset-[6%] rounded-[50%] border-[calc(var(--u)*0.18)] border-gold-300/30" />
      </div>
      {/* Printed on the felt */}
      {!message && (
        <div className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap text-center font-display text-[calc(var(--u)*2.6)] leading-none text-black/25" style={{ left: `${L.message.x}%`, top: `${L.message.y}%` }}>
          POKER HAVEN
        </div>
      )}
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
              <PlayingCard card={c} w={L.portrait ? 6.4 : 5.2} highlight={!!usedByWinner} />
            </div>
          ) : (
            <div key={i} className="rounded-[calc(var(--u)*0.55)] border border-white/10 bg-black/15" style={{ width: `calc(var(--u) * ${L.portrait ? 6.4 : 5.2})`, height: `calc(var(--u) * ${(L.portrait ? 6.4 : 5.2) * 1.4})` }} />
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
              className="pop absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-[calc(var(--u)*0.3)] rounded-full bg-black/60 py-[calc(var(--u)*0.15)] pl-[calc(var(--u)*0.2)] pr-[calc(var(--u)*0.9)] shadow"
              style={{ left: `${b.x}%`, top: `${b.y}%` }}
            >
              <ChipStack amount={p.committed} size={0.75} />
              <span className="font-display text-[calc(var(--u)*1.7)] text-cream">{chips(p.committed)}</span>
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

      {/* Seats */}
      {Array.from({ length: n }, (_, i) => i + 1).map((seatNo) => {
        const pt = seatPoint(L, seatNo, anchor, n);
        const style = { left: `${pt.x}%`, top: `${pt.y}%` };
        const s = seats[seatNo];
        if (!s) return <EmptySeat key={seatNo} seatNo={seatNo} style={style} canSit={mySeat === null && table.mode !== 'tournament'} onSit={() => onSit(seatNo)} />;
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
