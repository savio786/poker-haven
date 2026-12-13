import type { CSSProperties } from 'react';
import type { Card } from '@poker-haven/engine';
import { CARD_BACKS, useCosmetics } from '../lib/me';

const SUIT: Record<string, { glyph: string; red: boolean; name: string }> = {
  s: { glyph: '♠', red: false, name: 'spades' },
  h: { glyph: '♥', red: true, name: 'hearts' },
  d: { glyph: '♦', red: true, name: 'diamonds' },
  c: { glyph: '♣', red: false, name: 'clubs' },
};
const RANK_NAME: Record<string, string> = { A: 'Ace', K: 'King', Q: 'Queen', J: 'Jack', T: '10' };

/** "Ace of spades", for screen readers. */
export function cardName(card: string): string {
  const suit = { s: 'spades', h: 'hearts', d: 'diamonds', c: 'clubs' }[card[1] ?? ''] ?? '';
  return `${RANK_NAME[card[0]!] ?? card[0]} of ${suit}`;
}

/** Width in table units; height follows a standard 5:7 card. */
export function PlayingCard({
  card,
  w = 4.4,
  className = '',
  style,
  dim = false,
  highlight = false,
}: {
  card: Card | null;
  w?: number;
  className?: string;
  style?: CSSProperties;
  dim?: boolean;
  highlight?: boolean;
}) {
  const back = CARD_BACKS[useCosmetics().cardBack] ?? CARD_BACKS.crimson!;
  const size: CSSProperties = { width: `calc(var(--u) * ${w})`, height: `calc(var(--u) * ${w * 1.4})`, borderRadius: `calc(var(--u) * ${w * 0.11})`, ...style };
  if (!card) {
    return (
      <div className={`relative shrink-0 overflow-hidden border border-gold-500/70 shadow-[0_2px_6px_rgba(0,0,0,0.6)] ${className}`} style={size} aria-label="Face-down card">
        <svg viewBox="0 0 50 70" className="h-full w-full" preserveAspectRatio="none" aria-hidden>
          <rect width="50" height="70" fill={back.base} />
          <rect x="3" y="3" width="44" height="64" rx="4" fill="none" stroke={back.trim} strokeWidth="1.2" />
          {Array.from({ length: 7 }, (_, r) =>
            Array.from({ length: 5 }, (_, c) => (
              <path key={`${r}${c}`} d={`M${7 + c * 9} ${9 + r * 9} l3 -3 l3 3 l-3 3 z`} fill={back.pattern} />
            )),
          )}
          <circle cx="25" cy="35" r="9" fill={back.base} stroke={back.trim} strokeWidth="1.2" />
          <path d="M25 29c-2 3-5 4.5-5 7a2.6 2.6 0 0 0 4.4 1.6l-1 3h3.2l-1-3A2.6 2.6 0 0 0 30 36c0-2.5-3-4-5-7z" fill={back.trim} />
        </svg>
      </div>
    );
  }
  const suit = SUIT[card[1]!]!;
  const rank = card[0] === 'T' ? '10' : card[0]!;
  const colour = `${suit.red ? 'text-[#c8102e]' : 'text-[#16161d]'} card-suit-${card[1]}`;
  return (
    <div
      className={`relative shrink-0 select-none bg-gradient-to-b from-white to-[#f1ece2] shadow-[0_2px_6px_rgba(0,0,0,0.6)] ${colour} ${dim ? 'brightness-[.55] saturate-[.4]' : ''} ${highlight ? 'ring-[calc(var(--u)*0.3)] ring-gold-300 shadow-[0_0_calc(var(--u)*1.4)_rgba(255,214,90,0.85)]' : ''} ${className}`}
      style={size}
      aria-label={`${RANK_NAME[card[0]!] ?? rank} of ${suit.name}`}
    >
      <div className="absolute font-bold leading-none" style={{ left: `calc(var(--u) * ${w * 0.08})`, top: `calc(var(--u) * ${w * 0.06})`, fontSize: `calc(var(--u) * ${w * 0.36})` }}>
        <div className={rank === '10' ? 'tracking-[-0.08em]' : ''}>{rank}</div>
        <div style={{ fontSize: `calc(var(--u) * ${w * 0.3})` }}>{suit.glyph}</div>
      </div>
      <div className="absolute leading-none" style={{ right: `calc(var(--u) * ${w * 0.08})`, bottom: `calc(var(--u) * ${w * 0.04})`, fontSize: `calc(var(--u) * ${w * 0.62})` }}>
        {suit.glyph}
      </div>
    </div>
  );
}
