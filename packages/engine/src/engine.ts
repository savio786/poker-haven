import { evaluateBest } from './evaluator.js';
import {
  EngineError,
  type BlindConfig,
  type Card,
  type HandPlayer,
  type HandResult,
  type HandState,
  type LegalActions,
  type LogType,
  type PlayerAction,
  type PotAward,
  type SeatInput,
  type ShownHand,
  type Street,
} from './types.js';

/* ------------------------------------------------------------------ */
/* Seat helpers                                                         */
/* ------------------------------------------------------------------ */

/**
 * Next button seat: the first occupied seat clockwise after the previous button
 * ("moving button" rule). Pass null for the first hand at a table.
 */
export function nextButton(occupiedSeats: readonly number[], previousButton: number | null): number {
  if (occupiedSeats.length === 0) throw new EngineError('BAD_SETUP', 'no occupied seats');
  const sorted = [...occupiedSeats].sort((a, b) => a - b);
  if (previousButton === null) return sorted[0]!;
  return sorted.find((s) => s > previousButton) ?? sorted[0]!;
}

/** Players clockwise, starting with the first seat AFTER `seat`, ending with `seat` itself if present. */
function clockwiseAfter(players: readonly HandPlayer[], seat: number): HandPlayer[] {
  const idx = players.findIndex((p) => p.seat > seat);
  if (idx === -1) return players.slice();
  return [...players.slice(idx), ...players.slice(0, idx)];
}

function player(state: HandState, seat: number): HandPlayer {
  const p = state.players.find((x) => x.seat === seat);
  if (!p) throw new EngineError('BAD_SETUP', `no player in seat ${seat}`);
  return p;
}

const live = (s: HandState) => s.players.filter((p) => !p.folded);
const canStillAct = (s: HandState) => s.players.filter((p) => !p.folded && !p.allIn);

/* ------------------------------------------------------------------ */
/* Starting a hand                                                      */
/* ------------------------------------------------------------------ */

export interface StartHandInput {
  handId: string;
  /** Players dealt in. Each needs a stack above 0. */
  seats: SeatInput[];
  /** Use nextButton() to pick this. Must be one of the seats. */
  buttonSeat: number;
  blinds: BlindConfig;
  /** A full shuffled 52-card deck (shuffledDeck()). Top of deck = index 0. */
  deck: Card[];
  /**
   * Bomb pot: every player puts in this amount, there is no preflop betting,
   * and the hand starts on the flop. Blinds and ante are skipped. Default 0 (normal hand).
   */
  bombPot?: number;
}

export function startHand(input: StartHandInput): HandState {
  const { handId, blinds, buttonSeat } = input;
  if (input.seats.length < 2) throw new EngineError('BAD_SETUP', 'need at least 2 players');
  if (new Set(input.seats.map((s) => s.seat)).size !== input.seats.length) throw new EngineError('BAD_SETUP', 'duplicate seat');
  if (input.seats.some((s) => !Number.isInteger(s.stack) || s.stack <= 0)) throw new EngineError('BAD_SETUP', 'every stack must be a positive integer');
  if (!input.seats.some((s) => s.seat === buttonSeat)) throw new EngineError('BAD_SETUP', 'button must be an occupied seat');
  if (!(blinds.smallBlind > 0 && blinds.bigBlind >= blinds.smallBlind && blinds.ante >= 0)) throw new EngineError('BAD_SETUP', 'bad blinds');
  if (input.deck.length !== 52 || new Set(input.deck).size !== 52) throw new EngineError('BAD_SETUP', 'deck must be 52 distinct cards');
  const bombPot = input.bombPot ?? 0;
  if (!Number.isInteger(bombPot) || bombPot < 0) throw new EngineError('BAD_SETUP', 'bombPot must be a whole number of chips');

  const deck = input.deck.slice();
  const sorted = [...input.seats].sort((a, b) => a.seat - b.seat);
  const players: HandPlayer[] = sorted.map((s) => ({
    seat: s.seat,
    playerId: s.playerId,
    startStack: s.stack,
    stack: s.stack,
    holeCards: ['2c', '2c'] as [Card, Card], // replaced below
    committed: 0,
    totalCommitted: 0,
    folded: false,
    allIn: false,
    lastActedBet: null,
  }));

  const headsUp = players.length === 2;
  const sbSeat = headsUp ? buttonSeat : clockwiseAfter(players, buttonSeat)[0]!.seat;
  const bbSeat = clockwiseAfter(players, sbSeat)[0]!.seat;

  // Deal one card at a time, starting left of the button.
  const dealOrder = clockwiseAfter(players, buttonSeat);
  const holes = new Map<number, Card[]>();
  for (let round = 0; round < 2; round++) {
    for (const p of dealOrder) {
      const c = deck.shift()!;
      holes.set(p.seat, [...(holes.get(p.seat) ?? []), c]);
    }
  }
  for (const p of players) p.holeCards = holes.get(p.seat) as [Card, Card];

  const state: HandState = {
    handId,
    bombPot,
    blinds: { ...blinds },
    buttonSeat,
    sbSeat,
    bbSeat,
    players,
    deck,
    board: [],
    phase: 'preflop',
    toAct: null,
    deadMoney: 0,
    currentBet: blinds.bigBlind,
    minRaise: blinds.bigBlind,
    log: [],
    result: null,
  };

  if (bombPot > 0) {
    // Everyone antes; the chips count toward side pots like any bet. Then straight to the flop.
    for (const p of clockwiseAfter(players, buttonSeat)) {
      const paid = Math.min(bombPot, p.stack);
      p.stack -= paid;
      p.totalCommitted += paid;
      if (p.stack === 0) p.allIn = true;
      log(state, p.seat, 'post_bomb', paid);
    }
    closeStreet(state);
    return state;
  }

  // Blinds come before the ante when a short stack can't cover both.
  post(state, sbSeat, blinds.smallBlind, 'post_sb', true);
  post(state, bbSeat, blinds.bigBlind, 'post_bb', true);
  if (blinds.ante > 0) post(state, bbSeat, blinds.ante, 'post_ante', false);

  // Preflop, action starts left of the big blind (heads-up that is the button, who posted the small blind).
  state.toAct = findNextToAct(state, bbSeat);
  if (state.toAct === null) closeStreet(state);
  return state;
}

function post(state: HandState, seat: number, amount: number, type: LogType, liveChips: boolean): void {
  const p = player(state, seat);
  const paid = Math.min(amount, p.stack);
  p.stack -= paid;
  if (liveChips) {
    p.committed += paid;
    p.totalCommitted += paid;
  } else {
    state.deadMoney += paid;
  }
  if (p.stack === 0) p.allIn = true;
  log(state, seat, type, paid);
}

function log(state: HandState, seat: number, type: LogType, amount: number, toAmount?: number): void {
  const street = state.phase === 'complete' ? 'river' : state.phase;
  state.log.push({ seq: state.log.length + 1, street, seat, type, amount, ...(toAmount !== undefined ? { toAmount } : {}) });
}

/* ------------------------------------------------------------------ */
/* Whose turn, and what they may do                                     */
/* ------------------------------------------------------------------ */

function needsToAct(state: HandState, p: HandPlayer): boolean {
  if (p.folded || p.allIn) return false;
  const actors = canStillAct(state);
  // Last player with chips, already matching the bet: nobody left to play against.
  if (actors.length === 1 && p.committed >= state.currentBet) return false;
  return p.lastActedBet === null || p.committed < state.currentBet;
}

function findNextToAct(state: HandState, afterSeat: number): number | null {
  if (live(state).length < 2) return null;
  for (const p of clockwiseAfter(state.players, afterSeat)) if (needsToAct(state, p)) return p.seat;
  return null;
}

/**
 * A player may raise unless every raise since they last acted was an incomplete
 * all-in. Incomplete all-ins that add up to a full raise do reopen the action.
 */
function raiseReopened(state: HandState, p: HandPlayer): boolean {
  return p.lastActedBet === null || state.currentBet - p.lastActedBet >= state.minRaise;
}

export function legalActions(state: HandState): LegalActions | null {
  if (state.phase === 'complete' || state.toAct === null) return null;
  const p = player(state, state.toAct);
  const toCall = state.currentBet - p.committed;
  const maxTo = p.committed + p.stack;
  const canCheck = toCall <= 0;
  const noBetYet = state.currentBet === 0;
  const opponentsWithChips = canStillAct(state).length > 1;
  const canAggress = maxTo > state.currentBet && raiseReopened(state, p) && opponentsWithChips;
  const minTo = noBetYet ? state.blinds.bigBlind : state.currentBet + state.minRaise;
  return {
    seat: p.seat,
    canFold: true,
    canCheck,
    callAmount: canCheck ? 0 : Math.min(toCall, p.stack),
    canBet: noBetYet && canAggress,
    canRaise: !noBetYet && canAggress,
    minTo: Math.min(minTo, maxTo),
    maxTo,
  };
}

/* ------------------------------------------------------------------ */
/* Applying an action                                                   */
/* ------------------------------------------------------------------ */

export interface ApplyOptions {
  /** Marks a fold/check forced by the action timer, for the hand log. */
  timeout?: boolean;
}

/** Returns a NEW state; the input is never mutated. Throws EngineError on any illegal action. */
export function applyAction(prev: HandState, action: PlayerAction, opts: ApplyOptions = {}): HandState {
  if (prev.phase === 'complete') throw new EngineError('HAND_COMPLETE', 'the hand is over');
  if (action.seat !== prev.toAct) throw new EngineError('NOT_YOUR_TURN', `seat ${action.seat} acted out of turn (seat ${prev.toAct} to act)`);

  const state: HandState = structuredClone(prev);
  const p = player(state, action.seat);
  const legal = legalActions(state)!;
  const toCall = state.currentBet - p.committed;

  const putIn = (chips: number) => {
    p.stack -= chips;
    p.committed += chips;
    p.totalCommitted += chips;
    if (p.stack === 0) p.allIn = true;
  };

  const raiseTo = (to: number, kind: 'bet' | 'raise' | 'all_in') => {
    const increment = to - state.currentBet;
    const chips = to - p.committed;
    putIn(chips);
    if (increment >= state.minRaise) state.minRaise = increment; // full raise
    state.currentBet = to;
    log(state, p.seat, kind, chips, to);
  };

  switch (action.type) {
    case 'fold':
      p.folded = true;
      log(state, p.seat, opts.timeout ? 'timeout_fold' : 'fold', 0);
      break;

    case 'check':
      if (!legal.canCheck) throw new EngineError('ILLEGAL_ACTION', `cannot check facing ${toCall}`);
      log(state, p.seat, opts.timeout ? 'timeout_check' : 'check', 0);
      break;

    case 'call': {
      if (legal.canCheck) throw new EngineError('ILLEGAL_ACTION', 'nothing to call; check instead');
      const chips = Math.min(toCall, p.stack);
      putIn(chips);
      log(state, p.seat, 'call', chips);
      break;
    }

    case 'bet':
    case 'raise': {
      const allowed = action.type === 'bet' ? legal.canBet : legal.canRaise;
      if (!allowed) {
        const why = action.type === 'bet' && state.currentBet > 0 ? 'there is already a bet; raise instead'
          : action.type === 'raise' && state.currentBet === 0 ? 'nothing to raise; bet instead'
          : 'raising is not reopened for this player';
        throw new EngineError(raiseReopened(state, p) || action.type === 'bet' ? 'ILLEGAL_ACTION' : 'RAISE_NOT_ALLOWED', why);
      }
      const to = action.amount;
      if (to === undefined || !Number.isInteger(to)) throw new EngineError('ILLEGAL_AMOUNT', 'amount must be an integer raise-to total');
      if (to > legal.maxTo) throw new EngineError('ILLEGAL_AMOUNT', `max is ${legal.maxTo}`);
      const isAllIn = to === legal.maxTo;
      if (to < legal.minTo && !isAllIn) throw new EngineError('ILLEGAL_AMOUNT', `min is ${legal.minTo}`);
      if (to <= state.currentBet) throw new EngineError('ILLEGAL_AMOUNT', `must exceed the current bet of ${state.currentBet}`);
      raiseTo(to, isAllIn ? 'all_in' : action.type);
      break;
    }

    case 'all_in': {
      if (legal.canBet || legal.canRaise) {
        raiseTo(legal.maxTo, 'all_in');
      } else if (legal.maxTo > state.currentBet && canStillAct(state).length > 1) {
        throw new EngineError('RAISE_NOT_ALLOWED', 'raising is not reopened for this player; call or fold');
      } else {
        // All-in that only calls (or the player is the last one with chips: put in just the call).
        const chips = Math.min(Math.max(toCall, 0), p.stack);
        putIn(chips);
        log(state, p.seat, p.allIn ? 'all_in' : chips > 0 ? 'call' : 'check', chips, p.committed);
      }
      break;
    }

    default:
      throw new EngineError('ILLEGAL_ACTION', `unknown action ${(action as PlayerAction).type}`);
  }

  if (action.type !== 'fold') p.lastActedBet = state.currentBet;

  if (live(state).length === 1) {
    finishUncontested(state);
    return state;
  }
  state.toAct = findNextToAct(state, p.seat);
  if (state.toAct === null) closeStreet(state);
  return state;
}

/** What the action timer does when a player runs out of time: check if free, otherwise fold. */
export function applyTimeout(state: HandState): HandState {
  const legal = legalActions(state);
  if (!legal) throw new EngineError('HAND_COMPLETE', 'the hand is over');
  return applyAction(state, { seat: legal.seat, type: legal.canCheck ? 'check' : 'fold' }, { timeout: true });
}

/* ------------------------------------------------------------------ */
/* Streets, pots and showdown                                           */
/* ------------------------------------------------------------------ */

const NEXT_STREET: Record<Street, Street | null> = { preflop: 'flop', flop: 'turn', turn: 'river', river: null };

function closeStreet(state: HandState): void {
  for (;;) {
    for (const p of state.players) {
      p.committed = 0;
      p.lastActedBet = null;
    }
    state.currentBet = 0;
    state.minRaise = state.blinds.bigBlind;

    const next = state.phase === 'complete' ? null : NEXT_STREET[state.phase];
    if (next === null) {
      showdown(state);
      return;
    }
    state.deck.shift(); // burn
    const n = next === 'flop' ? 3 : 1;
    state.board.push(...state.deck.splice(0, n));
    state.phase = next;

    // Postflop, action starts left of the button.
    state.toAct = findNextToAct(state, state.buttonSeat);
    if (state.toAct !== null) return;
    // Nobody can act (all-in run-out): deal the next street straight away.
  }
}

/** Gives back the part of the biggest contribution that nobody matched. */
function refundUncalled(state: HandState): { seat: number; amount: number }[] {
  const byTotal = [...state.players].sort((a, b) => b.totalCommitted - a.totalCommitted);
  const top = byTotal[0]!;
  const second = byTotal[1]?.totalCommitted ?? 0;
  const extra = top.totalCommitted - second;
  if (extra <= 0) return [];
  top.totalCommitted -= extra;
  top.stack += extra;
  if (top.stack > 0) top.allIn = false;
  return [{ seat: top.seat, amount: extra }];
}

/** Main pot and side pots from each player's total contribution. Folded chips stay in, folded players aren't eligible. */
export function buildPots(players: readonly HandPlayer[], deadMoney = 0): { amount: number; eligibleSeats: number[] }[] {
  const levels = [...new Set(players.map((p) => p.totalCommitted).filter((t) => t > 0))].sort((a, b) => a - b);
  const pots: { amount: number; eligibleSeats: number[] }[] = [];
  let prev = 0;
  for (const level of levels) {
    let amount = 0;
    for (const p of players) amount += Math.max(0, Math.min(p.totalCommitted, level) - prev);
    const eligibleSeats = players.filter((p) => !p.folded && p.totalCommitted >= level).map((p) => p.seat);
    const last = pots.at(-1);
    if (eligibleSeats.length === 0 && last) last.amount += amount;
    else if (last && last.eligibleSeats.join() === eligibleSeats.join()) last.amount += amount;
    else pots.push({ amount, eligibleSeats });
    prev = level;
  }
  if (pots[0]) pots[0].amount += deadMoney;
  else if (deadMoney > 0) pots.push({ amount: deadMoney, eligibleSeats: players.filter((p) => !p.folded).map((p) => p.seat) });
  return pots;
}

/** Splits a pot evenly; odd chips go one at a time to winners clockwise from the button. */
function splitPot(state: HandState, amount: number, winnerSeats: number[]): { seat: number; amount: number }[] {
  const share = Math.floor(amount / winnerSeats.length);
  let remainder = amount - share * winnerSeats.length;
  const order = clockwiseAfter(state.players, state.buttonSeat).map((p) => p.seat).filter((s) => winnerSeats.includes(s));
  return order.map((seat) => {
    const extra = remainder > 0 ? 1 : 0;
    remainder -= extra;
    return { seat, amount: share + extra };
  });
}

function finalize(state: HandState, result: Omit<HandResult, 'finalStacks'>): void {
  for (const pot of result.pots) for (const w of pot.winners) player(state, w.seat).stack += w.amount;
  state.phase = 'complete';
  state.toAct = null;
  state.result = { ...result, finalStacks: Object.fromEntries(state.players.map((p) => [p.seat, p.stack])) };
}

function finishUncontested(state: HandState): void {
  const refunds = refundUncalled(state);
  const winner = live(state)[0]!;
  const amount = state.players.reduce((sum, p) => sum + p.totalCommitted, 0) + state.deadMoney;
  finalize(state, {
    showdown: false,
    refunds,
    pots: [{ amount, eligibleSeats: [winner.seat], winners: [{ seat: winner.seat, amount }] }],
    shown: [],
  });
}

function showdown(state: HandState): void {
  const refunds = refundUncalled(state);
  const values = new Map(live(state).map((p) => [p.seat, evaluateBest([...p.holeCards, ...state.board])]));
  const pots: PotAward[] = buildPots(state.players, state.deadMoney).map((pot) => {
    const best = Math.max(...pot.eligibleSeats.map((s) => values.get(s)!.score));
    const winners = pot.eligibleSeats.filter((s) => values.get(s)!.score === best);
    return {
      amount: pot.amount,
      eligibleSeats: pot.eligibleSeats,
      winners: splitPot(state, pot.amount, winners),
      handName: values.get(winners[0]!)!.name,
    };
  });
  const shown: ShownHand[] = live(state).map((p) => {
    const v = values.get(p.seat)!;
    return { seat: p.seat, cards: p.holeCards, handName: v.name, best5: v.best5 };
  });
  finalize(state, { showdown: true, refunds, pots, shown });
}

/**
 * Lets a player reveal their cards after a hand that ended without a showdown
 * (the "Show" button). Anyone dealt into the hand may show, once.
 */
export function showCards(prev: HandState, seat: number): HandState {
  if (prev.phase !== 'complete' || !prev.result) throw new EngineError('HAND_NOT_COMPLETE', 'cards can be shown after the hand ends');
  const p = prev.players.find((x) => x.seat === seat);
  if (!p) throw new EngineError('CANNOT_SHOW', `seat ${seat} was not dealt in`);
  if (prev.result.shown.some((x) => x.seat === seat)) throw new EngineError('CANNOT_SHOW', 'already shown');
  const state: HandState = structuredClone(prev);
  const v = state.board.length >= 3 ? evaluateBest([...p.holeCards, ...state.board]) : null;
  state.result!.shown.push({ seat, cards: p.holeCards, handName: v?.name ?? '', best5: v?.best5 ?? [] });
  return state;
}

/* ------------------------------------------------------------------ */
/* Views                                                                */
/* ------------------------------------------------------------------ */

export interface PublicPlayerView {
  seat: number;
  playerId: string;
  stack: number;
  committed: number;
  folded: boolean;
  allIn: boolean;
  /** Only the viewer's own cards, or cards shown at showdown. */
  holeCards: [Card, Card] | null;
}

export interface PublicHandView {
  handId: string;
  bombPot: number;
  blinds: BlindConfig;
  buttonSeat: number;
  sbSeat: number;
  bbSeat: number;
  board: Card[];
  phase: HandState['phase'];
  toAct: number | null;
  currentBet: number;
  minRaise: number;
  potTotal: number;
  players: PublicPlayerView[];
  legal: LegalActions | null;
  result: HandResult | null;
}

/**
 * What one client may see. Never send HandState itself: it holds the deck and every hole card.
 * Pass viewerSeat = null for spectators.
 */
export function viewFor(state: HandState, viewerSeat: number | null): PublicHandView {
  const shownSeats = new Set(state.result?.shown.map((s) => s.seat) ?? []);
  const legal = legalActions(state);
  return {
    handId: state.handId,
    bombPot: state.bombPot,
    blinds: state.blinds,
    buttonSeat: state.buttonSeat,
    sbSeat: state.sbSeat,
    bbSeat: state.bbSeat,
    board: state.board.slice(),
    phase: state.phase,
    toAct: state.toAct,
    currentBet: state.currentBet,
    minRaise: state.minRaise,
    potTotal: state.players.reduce((sum, p) => sum + p.totalCommitted, 0) + state.deadMoney,
    players: state.players.map((p) => ({
      seat: p.seat,
      playerId: p.playerId,
      stack: p.stack,
      committed: p.committed,
      folded: p.folded,
      allIn: p.allIn,
      holeCards: p.seat === viewerSeat || shownSeats.has(p.seat) ? p.holeCards : null,
    })),
    legal: legal && legal.seat === viewerSeat ? legal : null,
    result: state.result,
  };
}
