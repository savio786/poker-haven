import type { Card } from './types.js';

export enum HandCategory {
  HighCard = 0,
  OnePair = 1,
  TwoPair = 2,
  ThreeOfAKind = 3,
  Straight = 4,
  Flush = 5,
  FullHouse = 6,
  FourOfAKind = 7,
  StraightFlush = 8,
}

const CATEGORY_NAMES: Record<HandCategory, string> = {
  [HandCategory.HighCard]: 'High Card',
  [HandCategory.OnePair]: 'One Pair',
  [HandCategory.TwoPair]: 'Two Pair',
  [HandCategory.ThreeOfAKind]: 'Three of a Kind',
  [HandCategory.Straight]: 'Straight',
  [HandCategory.Flush]: 'Flush',
  [HandCategory.FullHouse]: 'Full House',
  [HandCategory.FourOfAKind]: 'Four of a Kind',
  [HandCategory.StraightFlush]: 'Straight Flush',
};

export interface HandValue {
  /** Higher is better; equal scores are an exact tie. */
  score: number;
  category: HandCategory;
  name: string;
  best5: Card[];
}

const RANK_VALUE: Record<string, number> = {
  '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9,
  T: 10, J: 11, Q: 12, K: 13, A: 14,
};

export function rankValue(card: Card): number {
  return RANK_VALUE[card[0]!]!;
}

/** Packs a category and up to five tie-break ranks (each 2..14) into one comparable number. */
function pack(category: HandCategory, ranks: number[]): number {
  let score = category;
  for (let i = 0; i < 5; i++) score = score * 16 + (ranks[i] ?? 0);
  return score;
}

/** Scores exactly five cards. */
export function evaluate5(cards: readonly Card[]): { score: number; category: HandCategory } {
  if (cards.length !== 5) throw new Error('evaluate5 needs exactly 5 cards');
  const values = cards.map(rankValue).sort((a, b) => b - a);
  const flush = cards.every((c) => c[1] === cards[0]![1]);

  const unique = [...new Set(values)];
  let straightHigh = 0;
  if (unique.length === 5) {
    if (unique[0]! - unique[4]! === 4) straightHigh = unique[0]!;
    else if (unique[0] === 14 && unique[1] === 5) straightHigh = 5; // A-2-3-4-5 "wheel"
  }

  if (straightHigh && flush) return { score: pack(HandCategory.StraightFlush, [straightHigh]), category: HandCategory.StraightFlush };

  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  // Groups ordered by size, then rank: e.g. full house KKK22 -> [13, 2]
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const ordered = groups.map(([v]) => v);
  const shape = groups.map(([, n]) => n).join('');

  if (shape === '41') return { score: pack(HandCategory.FourOfAKind, ordered), category: HandCategory.FourOfAKind };
  if (shape === '32') return { score: pack(HandCategory.FullHouse, ordered), category: HandCategory.FullHouse };
  if (flush) return { score: pack(HandCategory.Flush, values), category: HandCategory.Flush };
  if (straightHigh) return { score: pack(HandCategory.Straight, [straightHigh]), category: HandCategory.Straight };
  if (shape === '311') return { score: pack(HandCategory.ThreeOfAKind, ordered), category: HandCategory.ThreeOfAKind };
  if (shape === '221') return { score: pack(HandCategory.TwoPair, ordered), category: HandCategory.TwoPair };
  if (shape === '2111') return { score: pack(HandCategory.OnePair, ordered), category: HandCategory.OnePair };
  return { score: pack(HandCategory.HighCard, values), category: HandCategory.HighCard };
}

function* combinations<T>(items: readonly T[], k: number, start = 0, picked: T[] = []): Generator<T[]> {
  if (picked.length === k) {
    yield picked.slice();
    return;
  }
  for (let i = start; i <= items.length - (k - picked.length); i++) {
    picked.push(items[i]!);
    yield* combinations(items, k, i + 1, picked);
    picked.pop();
  }
}

/** Best five-card hand from 5 to 7 cards. */
export function evaluateBest(cards: readonly Card[]): HandValue {
  if (cards.length < 5 || cards.length > 7) throw new Error('evaluateBest needs 5 to 7 cards');
  if (new Set(cards).size !== cards.length) throw new Error('duplicate cards');
  let best: { score: number; category: HandCategory; best5: Card[] } | null = null;
  for (const combo of combinations(cards, 5)) {
    const v = evaluate5(combo);
    if (!best || v.score > best.score) best = { ...v, best5: combo };
  }
  const b = best!;
  const isRoyal = b.category === HandCategory.StraightFlush && b.best5.some((c) => c[0] === 'A') && b.best5.some((c) => c[0] === 'K');
  return {
    score: b.score,
    category: b.category,
    name: isRoyal ? 'Royal Flush' : CATEGORY_NAMES[b.category],
    best5: b.best5.sort((x, y) => rankValue(y) - rankValue(x)),
  };
}

/** Negative if a loses, 0 for a tie, positive if a wins. */
export function compareHands(a: readonly Card[], b: readonly Card[]): number {
  return evaluateBest(a).score - evaluateBest(b).score;
}
