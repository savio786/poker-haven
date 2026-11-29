import { describe, expect, it } from 'vitest';
import { deckCommitment, newDeck, randomSalt, secureRandomInt, shuffle, shuffledDeck } from '../src/index.js';

describe('deck', () => {
  it('has 52 distinct cards', () => {
    const d = newDeck();
    expect(d).toHaveLength(52);
    expect(new Set(d).size).toBe(52);
  });

  it('shuffle returns a permutation and leaves the input alone', () => {
    const d = newDeck();
    const copy = d.slice();
    const s = shuffle(d);
    expect(d).toEqual(copy);
    expect([...s].sort()).toEqual([...d].sort());
  });

  it('shuffledDeck gives different orders', () => {
    const a = shuffledDeck().join('');
    const b = shuffledDeck().join('');
    expect(a).not.toBe(b); // 1 in 52! chance of a false failure
  });

  it('puts a card in every position about equally often', () => {
    const trials = 26_000;
    const counts = new Array(52).fill(0);
    for (let i = 0; i < trials; i++) counts[shuffledDeck().indexOf('Ah')]++;
    for (const c of counts) {
      expect(c).toBeGreaterThan(380); // expected 500 each
      expect(c).toBeLessThan(620);
    }
  });
});

describe('secureRandomInt', () => {
  it('stays in range', () => {
    for (let i = 0; i < 10_000; i++) {
      const v = secureRandomInt(7);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(7);
      expect(Number.isInteger(v)).toBe(true);
    }
  });

  it('returns 0 for a range of 1', () => {
    expect(secureRandomInt(1)).toBe(0);
  });

  it.each([0, -1, 1.5, 2 ** 32 + 1, Number.NaN])('rejects %s', (bad) => {
    expect(() => secureRandomInt(bad)).toThrow(RangeError);
  });
});

describe('deck commitment', () => {
  it('is a stable SHA-256 hex digest that changes with the deck or salt', async () => {
    const d = newDeck();
    const salt = randomSalt();
    const h1 = await deckCommitment(d, salt);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(await deckCommitment(d, salt)).toBe(h1);
    expect(await deckCommitment(shuffle(d), salt)).not.toBe(h1);
    expect(await deckCommitment(d, randomSalt())).not.toBe(h1);
  });
});
