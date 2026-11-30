/**
 * House bots for cash tables.
 *
 * A bot only sees what a player in its seat would see: its own two cards, the board, the pot
 * and the bets. It never looks at the deck or at anyone else's cards. It estimates its chance
 * of winning by dealing out random hands for the unknown cards (a Monte Carlo estimate),
 * then weighs that against the price of calling, with a little personality and randomness so
 * it isn't predictable.
 */
import { evaluateBest, legalActions, newDeck, type Card, type HandState, type PlayerAction } from '@poker-haven/engine';

export interface BotProfile {
  id: string;
  name: string;
  /** 0 = tight (plays few hands), 1 = loose. */
  looseness: number;
  /** 0 = passive (calls), 1 = aggressive (bets and raises). */
  aggression: number;
}

/** Fixed bot accounts (created by migration 0004 so hand history can refer to them). */
export const BOTS: BotProfile[] = [
  { id: 'bot-1', name: 'Ace (bot)', looseness: 0.35, aggression: 0.55 },
  { id: 'bot-2', name: 'Lucky Lou (bot)', looseness: 0.75, aggression: 0.35 },
  { id: 'bot-3', name: 'Rocky (bot)', looseness: 0.15, aggression: 0.35 },
  { id: 'bot-4', name: 'Maverick (bot)', looseness: 0.6, aggression: 0.85 },
  { id: 'bot-5', name: 'Duchess (bot)', looseness: 0.3, aggression: 0.7 },
  { id: 'bot-6', name: 'Chipper (bot)', looseness: 0.5, aggression: 0.5 },
  { id: 'bot-7', name: 'River Rat (bot)', looseness: 0.65, aggression: 0.45 },
  { id: 'bot-8', name: 'Professor (bot)', looseness: 0.25, aggression: 0.6 },
];

export const isBotId = (id: string) => id.startsWith('bot-');
export const botProfile = (id: string) => BOTS.find((b) => b.id === id) ?? BOTS[0]!;

/** How long a bot "thinks" before acting, so play feels natural: 0.8-2.3 s. */
export function botThinkMs(rand: () => number = Math.random): number {
  return 800 + Math.floor(rand() * 1500);
}

/** Chance of winning against the players still in the hand, from the bot's point of view only. */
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

const potOf = (h: HandState) => h.deadMoney + h.players.reduce((sum, p) => sum + p.totalCommitted, 0);

/** The bot's move when it is its turn. Always returns a legal action. */
export function botDecision(hand: HandState, profile: BotProfile, rand: () => number = Math.random): PlayerAction {
  const legal = legalActions(hand);
  const seat = hand.toAct!;
  if (!legal) return { seat, type: 'fold' };
  const me = hand.players.find((p) => p.seat === seat)!;
  const opponents = hand.players.filter((p) => p.seat !== seat && !p.folded).length;
  const equity = estimateEquity(me.holeCards, hand.board, opponents, 200, rand);

  const pot = potOf(hand);
  const toCall = legal.callAmount;
  const potOdds = toCall > 0 ? toCall / (pot + toCall) : 0;
  // Looser bots play on with a bit less than the "right" price; tighter ones want a bit more.
  const slack = (profile.looseness - 0.4) * 0.12;
  // A fair share of the pot for this many players: above it, the hand is worth pushing.
  const fair = 1 / (opponents + 1);
  const strong = equity > Math.max(0.5, fair * 1.6);
  const decent = equity > fair * 1.15;

  const sizeTo = (fraction: number) => {
    const target = hand.currentBet + Math.round((pot + toCall) * fraction);
    return Math.max(legal.minTo, Math.min(legal.maxTo, target));
  };
  const aggressive = (to: number): PlayerAction => {
    if (to >= legal.maxTo) return { seat, type: 'all_in' };
    return { seat, type: legal.canBet ? 'bet' : 'raise', amount: to };
  };
  const canAggress = legal.canBet || legal.canRaise;

  // Nothing to call: bet good hands, sometimes bluff, otherwise check.
  if (legal.canCheck) {
    if (canAggress && strong && rand() < 0.45 + profile.aggression * 0.5) return aggressive(sizeTo(0.5 + rand() * 0.3));
    if (canAggress && decent && rand() < profile.aggression * 0.35) return aggressive(sizeTo(0.4));
    if (canAggress && hand.board.length > 0 && rand() < profile.aggression * 0.08) return aggressive(sizeTo(0.5)); // bluff
    return { seat, type: 'check' };
  }

  // Facing a bet.
  const allInCall = toCall >= me.stack;
  if (strong && canAggress && !allInCall && rand() < 0.2 + profile.aggression * 0.5) return aggressive(sizeTo(0.7 + rand() * 0.4));
  const needed = potOdds - slack + (allInCall ? 0.08 : 0);
  if (equity >= needed) return { seat, type: 'call' }; // a call for the whole stack is an all-in
  // An occasional curious call with a cheap price, more often for loose bots.
  if (potOdds < 0.2 && rand() < profile.looseness * 0.15) return { seat, type: 'call' };
  return { seat, type: 'fold' };
}
