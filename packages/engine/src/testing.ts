import { newDeck } from './deck.js';
import type { Card } from './types.js';

/**
 * Builds a 52-card deck that deals the given hole cards and board, for tests and replays.
 * `dealOrder` = seats clockwise starting LEFT of the button (the order startHand deals in).
 */
export function riggedDeck(dealOrder: number[], holes: Record<number, [Card, Card]>, board: Card[] = []): Card[] {
  const top: (Card | null)[] = [];
  for (let round = 0; round < 2; round++) {
    for (const seat of dealOrder) {
      const h = holes[seat];
      if (!h) throw new Error(`no hole cards for seat ${seat}`);
      top.push(h[round]!);
    }
  }
  // burn, flop x3, burn, turn, burn, river
  const b = (i: number) => board[i] ?? null;
  top.push(null, b(0), b(1), b(2), null, b(3), null, b(4));

  const used = new Set(top.filter((c): c is Card => c !== null));
  if (used.size !== top.filter((c) => c !== null).length) throw new Error('duplicate card in rigged deck');
  const filler = newDeck().filter((c) => !used.has(c));
  const deck = top.map((c) => c ?? filler.shift()!);
  return [...deck, ...filler];
}

/** Small seeded PRNG (mulberry32) for repeatable simulations. Not for real shuffles. */
export function seededRandomInt(seed: number): (max: number) => number {
  let a = seed >>> 0;
  return (max: number) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const r = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    return Math.floor(r * max);
  };
}
