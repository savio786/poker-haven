import { evaluateBest } from './evaluator.js';
import { newDeck } from './deck.js';
import type { Card } from './types.js';

/**
 * Chance of winning against `opponents` unknown hands, given your two cards and the board so far.
 * A Monte Carlo estimate: deal out the unknown cards many times and count how often you win
 * (a tie counts as a share). Uses only what a player in that seat can see.
 */
export function estimateEquity(hole: readonly Card[], board: readonly Card[], opponents: number, iterations = 200, rand: () => number = Math.random): number {
  if (opponents <= 0) return 1;
  const known = new Set<Card>([...hole, ...board]);
  const unknown = newDeck().filter((c) => !known.has(c));
  let score = 0;
  for (let i = 0; i < iterations; i++) {
    // Partial Fisher-Yates: draw just the cards this run needs.
    const need = opponents * 2 + (5 - board.length);
    const pool = unknown.slice();
    for (let k = 0; k < need; k++) {
      const j = k + Math.floor(rand() * (pool.length - k));
      [pool[k], pool[j]] = [pool[j]!, pool[k]!];
    }
    const fullBoard = [...board, ...pool.slice(opponents * 2, need)];
    const mine = evaluateBest([...hole, ...fullBoard]).score;
    let best = 0;
    let ties = 0;
    for (let o = 0; o < opponents; o++) {
      const theirs = evaluateBest([pool[o * 2]!, pool[o * 2 + 1]!, ...fullBoard]).score;
      if (theirs > best) best = theirs;
    }
    if (mine > best) score += 1;
    else if (mine === best) {
      for (let o = 0; o < opponents; o++) if (evaluateBest([pool[o * 2]!, pool[o * 2 + 1]!, ...fullBoard]).score === mine) ties++;
      score += 1 / (ties + 1);
    }
  }
  return score / iterations;
}

