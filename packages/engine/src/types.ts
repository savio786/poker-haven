export const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A'] as const;
export const SUITS = ['c', 'd', 'h', 's'] as const;

export type Rank = (typeof RANKS)[number];
export type Suit = (typeof SUITS)[number];
/** Two characters: rank then suit, e.g. "Ah", "Td", "2c". */
export type Card = `${Rank}${Suit}`;

export type Street = 'preflop' | 'flop' | 'turn' | 'river';
export type Phase = Street | 'complete';

export type ActionType = 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'all_in';

export interface PlayerAction {
  type: ActionType;
  seat: number;
  /** For bet and raise: the TOTAL the player will have committed on this street ("raise to"). */
  amount?: number;
}

export interface SeatInput {
  seat: number;
  playerId: string;
  stack: number;
}

export interface BlindConfig {
  smallBlind: number;
  bigBlind: number;
  /** Big-blind ante: paid in full by the big-blind player, as dead money. 0 = no ante. */
  ante: number;
}

export interface HandPlayer {
  seat: number;
  playerId: string;
  startStack: number;
  stack: number;
  holeCards: [Card, Card];
  /** Chips put in on the current street (blinds count, the ante does not). */
  committed: number;
  /** Live chips put in over the whole hand (the ante is tracked as dead money instead). */
  totalCommitted: number;
  folded: boolean;
  allIn: boolean;
  /** The street's currentBet at the moment this player last acted; null = has not acted this street. */
  lastActedBet: number | null;
}

export type LogType =
  | 'post_sb'
  | 'post_bb'
  | 'post_ante'
  | 'post_bomb'
  | ActionType
  | 'timeout_fold'
  | 'timeout_check';

export interface LogEntry {
  seq: number;
  street: Street;
  seat: number;
  type: LogType;
  /** Chips this entry moved from the player's stack. */
  amount: number;
  /** For bets and raises: the street total after the action. */
  toAmount?: number;
}

export interface PotAward {
  amount: number;
  eligibleSeats: number[];
  winners: { seat: number; amount: number }[];
  /** Name of the winning hand, absent when the hand ended without a showdown. */
  handName?: string;
}

export interface ShownHand {
  seat: number;
  cards: [Card, Card];
  /** Empty when the hand ended before the flop. */
  handName: string;
  best5: Card[];
}

export interface HandResult {
  showdown: boolean;
  /** Uncalled chips returned before the pots were built. */
  refunds: { seat: number; amount: number }[];
  pots: PotAward[];
  shown: ShownHand[];
  finalStacks: Record<number, number>;
}

export interface HandState {
  handId: string;
  /** Bomb pot: everyone antes this amount and the hand starts on the flop. 0 = normal hand. */
  bombPot: number;
  blinds: BlindConfig;
  buttonSeat: number;
  sbSeat: number;
  bbSeat: number;
  /** Sorted by seat number, ascending. */
  players: HandPlayer[];
  /** Cards still undealt, top of deck first. Never sent to clients. */
  deck: Card[];
  board: Card[];
  phase: Phase;
  toAct: number | null;
  /** Big-blind ante chips: dead money that always goes to the main pot. */
  deadMoney: number;
  /** The highest street commitment a player must match. */
  currentBet: number;
  /** Size of the last full bet or raise on this street; the next raise must add at least this much. */
  minRaise: number;
  log: LogEntry[];
  result: HandResult | null;
}

export interface LegalActions {
  seat: number;
  canFold: boolean;
  canCheck: boolean;
  /** Chips needed to call (capped at the player's stack); 0 when checking is possible. */
  callAmount: number;
  canBet: boolean;
  canRaise: boolean;
  /** Smallest legal bet or raise-to total (an all-in for less is allowed separately). */
  minTo: number;
  /** Largest legal bet or raise-to total: the player's whole stack. */
  maxTo: number;
}

export type EngineErrorCode =
  | 'HAND_COMPLETE'
  | 'HAND_NOT_COMPLETE'
  | 'CANNOT_SHOW'
  | 'NOT_YOUR_TURN'
  | 'ILLEGAL_ACTION'
  | 'ILLEGAL_AMOUNT'
  | 'RAISE_NOT_ALLOWED'
  | 'BAD_SETUP';

export class EngineError extends Error {
  constructor(
    public readonly code: EngineErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'EngineError';
  }
}
