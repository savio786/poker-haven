import { RANKS, SUITS, type Card } from './types.js';

/** Returns a uniformly random integer in [0, maxExclusive). */
export type RandomInt = (maxExclusive: number) => number;

const UINT32_RANGE = 2 ** 32;

/**
 * Cryptographically secure, unbiased random integer in [0, maxExclusive).
 * Uses WebCrypto (available in Cloudflare Workers, browsers and Node 19+) with
 * rejection sampling, so every value is exactly equally likely — the same
 * guarantee as Node's crypto.randomInt.
 */
export const secureRandomInt: RandomInt = (maxExclusive) => {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 0 || maxExclusive > UINT32_RANGE) {
    throw new RangeError(`maxExclusive must be an integer in 1..2^32, got ${maxExclusive}`);
  }
  const limit = UINT32_RANGE - (UINT32_RANGE % maxExclusive);
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    const v = buf[0]!;
    if (v < limit) return v % maxExclusive;
  }
};

export function newDeck(): Card[] {
  const deck: Card[] = [];
  for (const s of SUITS) for (const r of RANKS) deck.push(`${r}${s}`);
  return deck;
}

/** Fisher–Yates shuffle. Returns a new array; the input is untouched. */
export function shuffle<T>(items: readonly T[], rand: RandomInt = secureRandomInt): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    const tmp = a[i]!;
    a[i] = a[j]!;
    a[j] = tmp;
  }
  return a;
}

export function shuffledDeck(rand: RandomInt = secureRandomInt): Card[] {
  return shuffle(newDeck(), rand);
}

function toHex(bytes: ArrayBuffer | Uint8Array): string {
  return Array.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}

/** 16 random bytes as hex, used to salt the deck commitment. */
export function randomSalt(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return toHex(b);
}

/**
 * SHA-256 of the deck order and a secret salt. Publish it when the hand starts;
 * publish the deck and salt when it ends, so anyone can check the deck wasn't changed mid-hand.
 */
export async function deckCommitment(deck: readonly Card[], salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${deck.join('')}:${salt}`);
  return toHex(await crypto.subtle.digest('SHA-256', data));
}
