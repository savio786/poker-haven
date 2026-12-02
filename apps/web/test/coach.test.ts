import { describe, expect, it } from 'vitest';
import { liveTip, oneIn, priceOf, reviewHand, type HandRecord } from '../src/lib/coach';

const rec = (myCards: string, board: string, actions: HandRecord['actions']): HandRecord => ({
  hand: { id: 'h1', hand_no: 7, board, big_blind: 100 },
  players: [
    { user_id: 'me', display_name: 'Me', seat: 1, hole_cards: myCards, net: 0 },
    { user_id: 'bot-1', display_name: 'Ace (bot)', seat: 2, hole_cards: null, net: 0 },
  ],
  actions,
});
const a = (seq: number, street: 'preflop' | 'flop' | 'turn' | 'river', user_id: string, action: string, amount = 0) => ({ seq, street, user_id, action, amount, to_amount: null });

describe('coach basics', () => {
  it('works out the price of calling', () => {
    expect(priceOf(100, 300)).toBeCloseTo(0.25);
    expect(priceOf(0, 300)).toBe(0);
  });
  it('speaks in plain words', () => {
    expect(oneIn(0.25)).toBe('about 1 time in 4');
    expect(oneIn(0.62)).toBe('62% of the time');
  });
  it('tells you to fold a weak hand facing a big bet, and to bet a strong one', () => {
    expect(liveTip(0.1, 500, 500, 1, true).tone).toBe('careful');
    expect(liveTip(0.8, 0, 300, 1, true).tone).toBe('go');
  });
});

describe('hand review', () => {
  it('flags folding aces before the flop to a small raise', () => {
    const r = reviewHand(rec('AsAh', '', [a(1, 'preflop', 'me', 'post_sb', 50), a(2, 'preflop', 'bot-1', 'post_bb', 100), a(3, 'preflop', 'me', 'call', 50), a(4, 'preflop', 'bot-1', 'raise', 200), a(5, 'preflop', 'me', 'fold')]), 'me', 400)!;
    expect(r.notes).toHaveLength(2);
    expect(r.notes[1]!.verdict).toBe('mistake');
    expect(r.notes[1]!.text).toMatch(/folded/);
    expect(r.summary).toMatch(/One decision/);
  });

  it('praises folding junk to a big river bet', () => {
    const r = reviewHand(
      rec('7c2d', 'AsKsQhJd9c', [
        a(1, 'preflop', 'bot-1', 'post_sb', 50), a(2, 'preflop', 'me', 'post_bb', 100), a(3, 'preflop', 'bot-1', 'call', 50), a(4, 'preflop', 'me', 'check'),
        a(5, 'flop', 'me', 'check'), a(6, 'flop', 'bot-1', 'check'), a(7, 'turn', 'me', 'check'), a(8, 'turn', 'bot-1', 'check'),
        a(9, 'river', 'me', 'check'), a(10, 'river', 'bot-1', 'bet', 400), a(11, 'river', 'me', 'fold'),
      ]),
      'me',
      400,
    )!;
    const last = r.notes.at(-1)!;
    expect(last.action).toBe('fold');
    expect(last.verdict).toBe('good');
    expect(last.need).toBeCloseTo(400 / 1000);
  });

  it('flags folding when you could check for free', () => {
    const r = reviewHand(rec('7c2d', 'AsKsQh', [a(1, 'preflop', 'bot-1', 'post_sb', 50), a(2, 'preflop', 'me', 'post_bb', 100), a(3, 'preflop', 'bot-1', 'call', 50), a(4, 'preflop', 'me', 'fold')]), 'me', 200)!;
    expect(r.notes[0]!.verdict).toBe('mistake');
    expect(r.tip).toMatch(/check instead of folding/);
  });

  it('returns nothing for a hand you were not in', () => {
    expect(reviewHand(rec('AsAh', '', []), 'someone-else')).toBeNull();
  });
});
