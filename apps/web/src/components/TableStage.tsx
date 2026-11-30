import type { Card } from '@poker-haven/engine';
import type { TableState } from '../state/table';
import { chips } from '../state/table';
import { ChipStack, Dealer } from './art';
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
  const felt = FELTS[useCosmetics().felt] ?? FELTS.crimson;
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
      {/* Dealer, behind the rail */}
      <Dealer className="absolute -translate-x-1/2" style={{ left: `${dealerX}%`, top: `calc(var(--u) * ${L.portrait ? -1 : -1.5})`, width: `calc(var(--u) * ${L.portrait ? 13 : 12})` }} />

      {/* Rail and felt */}
      <div
        className="absolute rounded-[50%] shadow-[0_18px_40px_rgba(0,0,0,0.75)]"
        style={{
          left: `${L.felt.left - 2.2}%`, right: `${L.felt.right - 2.2}%`, top: `${L.felt.top - 3.2}%`, bottom: `${L.felt.bottom - 3.2}%`,
          background: 'linear-gradient(180deg, #f3cf86 0%, #b88232 35%, #f0c46e 55%, #8a5a1c 100%)',
        }}
      />
      <div
        className="absolute rounded-[50%]"
        style={{
          left: `${L.felt.left - 0.9}%`, right: `${L.felt.right - 0.9}%`, top: `${L.felt.top - 1.3}%`, bottom: `${L.felt.bottom - 1.3}%`,
          background: 'linear-gradient(180deg, #3b0d18, #1d0409)',
        }}
      />
      <div
        className="absolute overflow-hidden rounded-[50%]"
        style={{
          left: `${L.felt.left}%`, right: `${L.felt.right}%`, top: `${L.felt.top}%`, bottom: `${L.felt.bottom}%`,
          background: felt,
          boxShadow: 'inset 0 0 calc(var(--u) * 4) rgba(0,0,0,0.65)',
        }}
      >
        <div className="absolute inset-[7%] rounded-[50%] border-[calc(var(--u)*0.18)] border-gold-400/25" />
      </div>
      {/* Printed on the felt */}
      {!message && (
        <div className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap text-center font-display text-[calc(var(--u)*2.6)] leading-none text-[#ff9fb0]/25" style={{ left: `${L.message.x}%`, top: `${L.message.y}%` }}>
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
