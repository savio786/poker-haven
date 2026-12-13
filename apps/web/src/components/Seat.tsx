import type { CSSProperties } from 'react';
import type { HandPlayer, SeatInfo, Turn } from '../state/table';
import { chips } from '../state/table';
import { PlayerPic } from '../lib/home';
import { PlayingCard } from './PlayingCard';
import { FRAMES } from '../lib/me';

export /** The trophy with wings over a winner's seat, with what they won. */
function WinnerBadge({ amount, style }: { amount: number; style: CSSProperties }) {
  return (
    <div className="winner-badge pointer-events-none absolute z-30" style={style} aria-label={`Winner: ${chips(amount)}`}>
      <svg viewBox="0 0 200 184" className="h-full w-full overflow-visible" aria-hidden>
        <defs>
          <linearGradient id="wb-gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff6c2" /><stop offset=".45" stopColor="#ffc83d" /><stop offset="1" stopColor="#b86a00" /></linearGradient>
          <radialGradient id="wb-disc" cx=".5" cy=".4" r=".6"><stop offset="0" stopColor="#3a3a46" /><stop offset="1" stopColor="#0d0d14" /></radialGradient>
        </defs>
        <circle cx="100" cy="78" r="66" fill="url(#wb-disc)" stroke="url(#wb-gold)" strokeWidth="7" />
        {/* wings */}
        {[-1, 1].map((d) => (
          <g key={d} transform={`translate(100 88) scale(${d} 1)`} fill="url(#wb-gold)" stroke="#7a4300" strokeWidth="2">
            <path d="M34 -6 C60 -30 88 -30 98 -22 C80 -18 70 -12 62 -4 C78 -8 90 -4 94 2 C76 2 66 6 58 12 C70 12 80 16 82 22 C62 20 48 22 38 26 Z" />
          </g>
        ))}
        {/* trophy */}
        <g fill="url(#wb-gold)" stroke="#7a4300" strokeWidth="2.5">
          <path d="M72 30 H128 V58 C128 76 116 88 100 88 C84 88 72 76 72 58 Z" />
          <path d="M72 38 H58 C58 56 66 64 76 66" fill="none" strokeWidth="6" stroke="url(#wb-gold)" />
          <path d="M128 38 H142 C142 56 134 64 124 66" fill="none" strokeWidth="6" stroke="url(#wb-gold)" />
          <rect x="94" y="88" width="12" height="14" />
          <rect x="80" y="102" width="40" height="10" rx="3" />
        </g>
        <text x="100" y="66" textAnchor="middle" fontFamily="Bebas Neue, Impact, sans-serif" fontSize="30" fill="#fff" stroke="#000" strokeWidth="4" paintOrder="stroke">{chips(amount)}</text>
        <text x="100" y="158" textAnchor="middle" fontFamily="Bebas Neue, Impact, sans-serif" fontSize="52" letterSpacing="2" fill="url(#wb-gold)" stroke="#3a1d00" strokeWidth="6" paintOrder="stroke">WINNER</text>
      </svg>
    </div>
  );
}


const ACTION_LABEL: Record<string, string> = {
  fold: 'Fold', timeout_fold: 'Fold', check: 'Check', timeout_check: 'Check', call: 'Call',
  bet: 'Bet', raise: 'Raise', all_in: 'All-in', post_sb: 'SB', post_bb: 'BB', post_ante: 'Ante', post_bomb: 'Bomb',
};

function TimerRing({ turn, now }: { turn: Turn; now: number }) {
  const total = Math.max(1, turn.deadline - turn.startedAt);
  const left = Math.max(0, turn.deadline - now);
  const f = Math.min(1, left / total);
  const colour = turn.usingBank ? '#b18cff' : f > 0.5 ? '#f8dd94' : f > 0.25 ? '#f59e0b' : '#ef4444';
  const C = 2 * Math.PI * 47;
  return (
    <svg viewBox="0 0 100 100" className="pointer-events-none absolute -inset-[9%] h-[118%] w-[118%] -rotate-90" aria-hidden>
      <circle cx="50" cy="50" r="47" fill="none" stroke="rgba(0,0,0,0.45)" strokeWidth="6" />
      <circle cx="50" cy="50" r="47" fill="none" stroke={colour} strokeWidth="6" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - f)} />
    </svg>
  );
}

export interface SeatProps {
  seat: SeatInfo;
  player: HandPlayer | null;
  isMe: boolean;
  turn: Turn | null;
  now: number;
  style: CSSProperties;
  /** Deal animation settings for this seat's two cards. */
  deal: { animate: boolean; dx: number; dy: number; delays: [number, number] };
  portrait: boolean;
  handOver: boolean;
  /** Shown on bots when the viewer is seated: sends the bot away. */
  onRemoveBot?: () => void;
  /** Avatar diameter in table units (bigger when the table has fewer seats). */
  size: number;
  /** Your chance of winning this hand (0-1), shown as a hand strength bar under your seat. */
  strength?: number | null;
  /** Opens the gift menu for this player. */
  onGift?: () => void;
  /** The gift this player was sent most recently (shown for a while). */
  gift?: string;
  /** What this player won in the hand that just ended. */
  winAmount?: number;
}

/** Plain-words label and colour for a win chance. */
export function strengthLabel(x: number): { text: string; color: string } {
  if (x >= 0.8) return { text: 'MONSTER', color: '#38d17a' };
  if (x >= 0.6) return { text: 'STRONG', color: '#38d17a' };
  if (x >= 0.4) return { text: 'GOOD', color: '#a3d94a' };
  if (x >= 0.25) return { text: 'FAIR', color: '#f0c14b' };
  return { text: 'WEAK', color: '#ff6b6b' };
}

export function Seat({ seat, player, isMe, turn, now, style, deal, portrait, handOver, onRemoveBot, size, strength, onGift, gift, winAmount }: SeatProps) {
  const myTurn = turn?.seat === seat.seat;
  const folded = !!player?.folded;
  const label = player?.lastAction && !handOver ? ACTION_LABEL[player.lastAction.kind] : undefined;
  const showFaces = !!player?.cards;
  const cardW = isMe ? (portrait ? 6.4 : 6.4) : showFaces ? (portrait ? 5 : 4.2) : portrait ? 3.8 : 3.1;
  const won = player?.won;

  const cards = player && !folded && (
    <div
      className={`absolute flex ${isMe ? '' : 'left-1/2 -translate-x-1/2'}`}
      style={
        isMe && portrait
          ? { left: '50%', transform: 'translateX(-50%)', bottom: `calc(var(--u) * ${size * 0.85 + 3})`, gap: 'calc(var(--u) * 0.4)' }
          : isMe
          ? { left: `calc(50% + var(--u) * ${size / 2 - 2.4})`, bottom: 'calc(var(--u) * 3.2)', gap: 'calc(var(--u) * 0.4)' }
          : { bottom: `calc(var(--u) * ${size * 0.55})`, gap: 'calc(var(--u) * -0.6)' }
      }
    >
      {[0, 1].map((i) => (
        <div
          key={i}
          className={deal.animate ? 'deal-in' : ''}
          style={{ ['--dx' as string]: `${deal.dx}px`, ['--dy' as string]: `${deal.dy}px`, animationDelay: `${deal.delays[i]}ms`, transform: !isMe && !showFaces ? `rotate(${i ? 8 : -8}deg)` : undefined }}
        >
          <PlayingCard card={player.cards?.[i] ?? null} w={cardW} highlight={!!won && !!player.cards?.[i] && !!player.best5?.includes(player.cards[i]!)} dim={handOver && !!player.cards?.[i] && !(won && player.best5?.includes(player.cards[i]!))} />
        </div>
      ))}
    </div>
  );

  return (
    <div className="absolute" style={{ ...style, transform: `translateX(-50%) translateY(calc(-50% - var(--u) * ${isMe ? (portrait ? 2.6 : 3.4) : 0}))` }} data-seat={seat.seat}>
      <div className="relative flex flex-col items-center" style={{ width: 'calc(var(--u) * 13)' }}>
        {!isMe && cards}
        {/* Chrome ring around the picture, gold while it's this player's turn */}
        <div
          className={`seat-ring relative rounded-full shadow-[0_0_0_calc(var(--u)*0.14)_rgba(0,0,0,0.6),0_8px_18px_rgba(0,0,0,0.8)] ${myTurn ? 'seat-ring-turn' : ''} ${won ? 'win-glow' : FRAMES[seat.frame ?? 'none'] ?? ''}`}
          style={{ width: `calc(var(--u) * ${size})`, height: `calc(var(--u) * ${size})`, padding: 'calc(var(--u) * 0.55)' }}
        >
          <div className={`h-full w-full overflow-hidden rounded-full bg-wine-900 shadow-[inset_0_0_0_calc(var(--u)*0.12)_rgba(0,0,0,0.6)] transition-opacity ${folded || seat.sittingOut ? 'opacity-40' : ''}`}>
            <PlayerPic userId={seat.userId} name={seat.name} avatar={seat.avatar} bot={seat.bot} />
          </div>
          {seat.bot && onRemoveBot && (
            <button
              type="button"
              onClick={onRemoveBot}
              className="absolute -right-[10%] -top-[6%] z-20 flex items-center justify-center rounded-full border border-gold-600 bg-black/85 text-cream/80 hover:bg-wine-700 hover:text-white"
              style={{ width: 'calc(var(--u) * 2.4)', height: 'calc(var(--u) * 2.4)', fontSize: 'calc(var(--u) * 1.3)' }}
              aria-label={`Send ${seat.name} away`}
              title="Send this bot away"
            >
              ✕
            </button>
          )}
          {onGift && (
            <button type="button" onClick={onGift} aria-label={`Send ${seat.name} a gift`} title="Send a gift"
              className="absolute -left-[8%] -top-[4%] z-20 flex items-center justify-center rounded-full border border-white/80 bg-gradient-to-b from-[#3a3f5c] to-[#14162a] shadow-[0_2px_6px_rgba(0,0,0,0.6)] hover:brightness-125"
              style={{ width: 'calc(var(--u) * 2.6)', height: 'calc(var(--u) * 2.6)', fontSize: 'calc(var(--u) * 1.45)' }}>
              🎁
            </button>
          )}
          {gift && (
            <span key={gift} className="pop absolute -bottom-[2%] -left-[10%] z-20 rounded-full bg-black/70 p-[calc(var(--u)*0.2)] leading-none shadow" style={{ fontSize: 'calc(var(--u) * 2.2)' }} title="A gift from another player">
              {gift === 'drink' ? '🍸' : gift === 'rose' ? '🌹' : '🪙'}
            </span>
          )}
          {myTurn && turn && <TimerRing turn={turn} now={now} />}
          {!!winAmount && (
            <WinnerBadge
              key={`wb-${winAmount}`}
              amount={winAmount}
              style={isMe && portrait
                ? { left: '100%', top: '50%', width: `calc(var(--u) * ${size * 1.15})`, height: `calc(var(--u) * ${size * 1.06})`, translate: `calc(var(--u) * 0.6) -50%` }
                : isMe
                ? { right: '100%', top: '50%', width: `calc(var(--u) * ${size * 1.05})`, height: `calc(var(--u) * ${size * 0.97})`, translate: `calc(var(--u) * -0.6) -50%` }
                : { left: '50%', top: '50%', width: `calc(var(--u) * ${size * 1.12})`, height: `calc(var(--u) * ${size * 1.03})`, translate: '-50% -50%' }}
            />
          )}
          {!seat.connected && (
            <span className="absolute -bottom-[2%] -right-[12%] z-20 rounded-full bg-black/85 px-[calc(var(--u)*0.6)] text-[calc(var(--u)*1.05)] text-gold-300" title="Disconnected">
              offline
            </span>
          )}
          {label && (
            <span key={`${label}${player?.lastAction?.amount}`} className={`pop absolute left-1/2 top-[-14%] -translate-x-1/2 whitespace-nowrap rounded-full px-[calc(var(--u)*0.8)] font-display text-[calc(var(--u)*1.35)] leading-[1.5] shadow ${label === 'All-in' ? 'bg-magenta text-white' : label === 'Fold' ? 'bg-black/80 text-white/80' : 'bg-cream text-wine-900'}`}>
              {label}
            </span>
          )}
        </div>
        <div
          className={`seat-plate relative z-10 -mt-[calc(var(--u)*1.4)] flex flex-col items-center rounded-[calc(var(--u)*0.8)] border border-[#d8ad55]/70 bg-gradient-to-b from-[#1d1418]/95 to-[#070405]/95 px-[calc(var(--u)*1.3)] py-[calc(var(--u)*0.15)] shadow-[inset_0_1px_0_rgba(255,226,160,0.2),0_3px_10px_rgba(0,0,0,0.75)] ${isMe ? 'border-[#ffe7a3]' : ''}`}
          style={{ minWidth: `calc(var(--u) * ${size * 0.95})` }}
        >
          <span className="max-w-[calc(var(--u)*12)] truncate text-[calc(var(--u)*1.35)] font-medium leading-tight text-cream/90">
            {seat.bot ? seat.name.replace(/ \(bot\)$/, '') : seat.name}
            {seat.bot && <span className="ml-[calc(var(--u)*0.4)] rounded bg-gold-500/25 px-[calc(var(--u)*0.4)] text-[calc(var(--u)*1)] font-semibold text-gold-300">BOT</span>}
          </span>
          <span className="font-display text-[calc(var(--u)*1.9)] leading-tight text-white">
            {player?.allIn && !handOver ? 'ALL-IN' : chips(player ? player.stack : seat.stack)}
          </span>
          {isMe && strength != null && player && !folded && !handOver && (() => {
            const l = strengthLabel(strength);
            return (
              <div className="absolute right-[calc(100%+var(--u)*0.6)] top-1/2 z-10 -translate-y-1/2 overflow-hidden rounded-full border border-[#d8ad55]/60 bg-[#06170f]/90 shadow-[0_2px_8px_rgba(0,0,0,0.6)]" style={{ width: 'calc(var(--u) * 14)', height: 'calc(var(--u) * 3)' }} title={`About ${Math.round(strength * 100)}% to win`}>
                <div className="absolute inset-y-0 left-0 transition-all duration-500" style={{ width: `${Math.max(6, strength * 100)}%`, background: `linear-gradient(180deg, ${l.color}, ${l.color}99)` }} />
                <span className="absolute inset-0 flex flex-col items-center justify-center font-display leading-[1] tracking-[0.1em] text-white [text-shadow:0_1px_2px_#000]">
                  <span className="text-[calc(var(--u)*1)] opacity-85">HAND STRENGTH</span><b className="text-[calc(var(--u)*1.55)] font-normal">{l.text}</b>
                </span>
              </div>
            );
          })()}
        </div>
        {player?.allIn && !folded && (
          <span key={`ai-${player.stack}`} className="allin-ribbon pop relative z-20 -mt-[calc(var(--u)*0.5)] whitespace-nowrap font-display italic leading-none" style={{ fontSize: 'calc(var(--u) * 2)' }}>
            ALL IN
          </span>
        )}
        {(seat.sittingOut || seat.leaving) && (
          <span className="mt-[calc(var(--u)*0.3)] rounded bg-black/70 px-[calc(var(--u)*0.6)] text-[calc(var(--u)*1.1)] text-cream/80">
            {seat.leaving ? 'Leaving' : 'Sitting out'}
          </span>
        )}
        {player?.handName && (
          <span className="fade-up mt-[calc(var(--u)*0.3)] whitespace-nowrap rounded-full bg-gold-400 px-[calc(var(--u)*0.8)] font-display text-[calc(var(--u)*1.3)] text-wine-900">
            {player.handName}
          </span>
        )}
        {won ? (
          <span className="float-up pointer-events-none absolute left-1/2 top-0 font-display text-[calc(var(--u)*2.4)] text-gold-300 [text-shadow:0_2px_6px_#000]">
            +{chips(won)}
          </span>
        ) : null}
        {isMe && cards}
      </div>
    </div>
  );
}

export function EmptySeat({ seatNo, style, canSit, onSit }: { seatNo: number; style: CSSProperties; canSit: boolean; onSit: () => void }) {
  return (
    <div className="absolute -translate-x-1/2 -translate-y-1/2" style={style}>
      <button
        type="button"
        disabled={!canSit}
        onClick={onSit}
        className="group flex flex-col items-center justify-center rounded-full border-[calc(var(--u)*0.25)] border-dashed border-gold-500/50 bg-black/35 text-cream/70 transition enabled:hover:border-gold-300 enabled:hover:bg-black/55 enabled:hover:text-gold-300 disabled:cursor-default"
        style={{ width: 'calc(var(--u) * 7.4)', height: 'calc(var(--u) * 7.4)' }}
        aria-label={canSit ? `Sit in seat ${seatNo}` : `Seat ${seatNo} is empty`}
      >
        <span className="font-display text-[calc(var(--u)*1.5)] leading-none">{canSit ? 'Sit' : 'Empty'}</span>
        <span className="text-[calc(var(--u)*1)] opacity-70">Seat {seatNo}</span>
      </button>
    </div>
  );
}
