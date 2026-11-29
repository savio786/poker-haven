import { describe, expect, it } from 'vitest';
import { compareHands, evaluateBest, HandCategory, type Card } from '../src/index.js';

const h = (s: string) => s.split(' ') as Card[];

describe('hand categories', () => {
  it.each([
    ['Royal Flush', 'As Ks Qs Js Ts 2d 3c', HandCategory.StraightFlush],
    ['Straight Flush', '9h 8h 7h 6h 5h Ac Kd', HandCategory.StraightFlush],
    ['Four of a Kind', '7c 7d 7h 7s Kd 2c 3d', HandCategory.FourOfAKind],
    ['Full House', 'Qc Qd Qh 4s 4d 2c 9h', HandCategory.FullHouse],
    ['Flush', 'Ad 9d 7d 4d 2d Kc Qh', HandCategory.Flush],
    ['Straight', '9c 8d 7h 6s 5d 2c 2h', HandCategory.Straight],
    ['Three of a Kind', '8c 8d 8h Ks 4d 2c 3h', HandCategory.ThreeOfAKind],
    ['Two Pair', 'Jc Jd 4h 4s Ad 2c 7h', HandCategory.TwoPair],
    ['One Pair', 'Tc Td 8h 6s 4d 2c 3h', HandCategory.OnePair],
    ['High Card', 'Ac Jd 8h 6s 4d 2c 3h', HandCategory.HighCard],
  ])('%s', (name, cards, category) => {
    const v = evaluateBest(h(cards));
    expect(v.category).toBe(category);
    expect(v.name).toBe(name);
    expect(v.best5).toHaveLength(5);
  });
});

describe('straights', () => {
  it('counts A-2-3-4-5 as a five-high straight', () => {
    const v = evaluateBest(h('Ac 2d 3h 4s 5d Kc Qh'));
    expect(v.category).toBe(HandCategory.Straight);
    expect(compareHands(h('Ac 2d 3h 4s 5d Kc Qh'), h('2c 3d 4h 5s 6d Kh Qd'))).toBeLessThan(0);
  });

  it('counts a steel wheel as a straight flush, below a six-high one', () => {
    expect(evaluateBest(h('Ah 2h 3h 4h 5h Kc Qd')).category).toBe(HandCategory.StraightFlush);
    expect(compareHands(h('Ah 2h 3h 4h 5h Kc Qd'), h('2h 3h 4h 5h 6h Kc Qd'))).toBeLessThan(0);
  });

  it('does not wrap around (Q-K-A-2-3 is not a straight)', () => {
    expect(evaluateBest(h('Qc Kd Ah 2s 3d 8c 9h')).category).toBe(HandCategory.HighCard);
  });

  it('takes the highest of overlapping straights', () => {
    const v = evaluateBest(h('4c 5d 6h 7s 8d 9c Th'));
    expect(v.best5.map((c) => c[0])).toEqual(['T', '9', '8', '7', '6']);
  });
});

describe('best five of seven and tie-breaks', () => {
  it('prefers a flush over a straight in the same seven cards', () => {
    expect(evaluateBest(h('2h 6h 9h Jh 7c 8d Th')).category).toBe(HandCategory.Flush);
  });

  it('makes the best full house from two sets of trips', () => {
    const v = evaluateBest(h('Kc Kd Kh 9s 9d 9c 2h'));
    expect(v.category).toBe(HandCategory.FullHouse);
    expect(v.best5.filter((c) => c[0] === 'K')).toHaveLength(3);
    expect(v.best5.filter((c) => c[0] === '9')).toHaveLength(2);
  });

  it('uses the kicker to break a pair tie', () => {
    const board = 'Ac 9d 7h 4s 2d';
    expect(compareHands(h(`Ah Kc ${board}`), h(`Ad Qc ${board}`))).toBeGreaterThan(0);
  });

  it('picks the best two pair and kicker when three pairs are available', () => {
    expect(compareHands(h('Kc Kd 8h 8s 3d 3c Ah'), h('Kh Ks 8c 8d 4d 4c Qh'))).toBeGreaterThan(0);
  });

  it('ties when the board plays for both', () => {
    const board = 'As Ks Qs Js Ts';
    expect(compareHands(h(`2c 3d ${board}`), h(`4h 5h ${board}`))).toBe(0);
  });

  it('compares flushes card by card', () => {
    expect(compareHands(h('Ah Kh 9h 5h 2h 3c 4d'), h('Ah Kh 9h 5h 3h 2c 4d'))).toBeLessThan(0);
  });

  it('ranks the categories in order', () => {
    const ladder = [
      'Ac Jd 8h 6s 4d 2c 3h',
      'Tc Td 8h 6s 4d 2c 3h',
      'Jc Jd 4h 4s Ad 2c 7h',
      '8c 8d 8h Ks 4d 2c 3h',
      '9c 8d 7h 6s 5d 2c 2h',
      'Ad 9d 7d 4d 2d Kc Qh',
      'Qc Qd Qh 4s 4d 2c 9h',
      '7c 7d 7h 7s Kd 2c 3d',
      '9h 8h 7h 6h 5h Ac Kd',
    ].map((s) => evaluateBest(h(s)).score);
    expect([...ladder].sort((a, b) => a - b)).toEqual(ladder);
  });

  it('rejects duplicate or too few cards', () => {
    expect(() => evaluateBest(h('Ac Ac 2d 3d 4d'))).toThrow();
    expect(() => evaluateBest(h('Ac 2d 3d 4d'))).toThrow();
  });
});
