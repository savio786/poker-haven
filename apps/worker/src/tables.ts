import { DEFAULT_TIMER } from '@poker-haven/engine';
import type { TableConfig } from './room.js';

/** Fixed ring-game tables for step 3. Tournaments create their own tables in step 5. */
const base = {
  maxSeats: 9,
  timer: DEFAULT_TIMER,
  bankTopUpEveryHands: 10,
  bombPotBBs: 2,
  nextHandDelayMs: 2_500,
  showdownDelayMs: 5_000,
  timeoutsBeforeSitOut: 2,
  sitOutLimitMs: 5 * 60_000,
  /** One house bot keeps the game going until 4 people are seated. */
  houseBot: 4,
};

export const TABLES: Record<string, TableConfig> = {
  'haven-1': {
    ...base,
    tableId: 'haven-1',
    city: 'Las Vegas',
    name: 'Haven Lounge 50/100',
    blinds: { smallBlind: 50, bigBlind: 100, ante: 0 },
    minBuyIn: 2_000,
    maxBuyIn: 10_000,
    bombPotEvery: 0,
  },
  'haven-2': {
    ...base,
    tableId: 'haven-2',
    city: 'Monaco',
    name: 'Bomb Pot Room 100/200',
    blinds: { smallBlind: 100, bigBlind: 200, ante: 0 },
    minBuyIn: 4_000,
    maxBuyIn: 20_000,
    bombPotEvery: 6,
  },
  'haven-practice': {
    ...base,
    maxSeats: 6,
    tableId: 'haven-practice',
    city: 'Practice',
    name: 'Practice Table 10/20',
    blinds: { smallBlind: 10, bigBlind: 20, ante: 0 },
    minBuyIn: 400,
    maxBuyIn: 2_000,
    bombPotEvery: 0,
    practice: true,
    // A bit quicker than real tables: you're learning, not waiting.
    nextHandDelayMs: 2_000,
  },
  'haven-hu': {
    ...base,
    houseBot: undefined, // a heads-up table only has room for two people
    maxSeats: 2,
    tableId: 'haven-hu',
    city: 'Miami',
    name: 'Heads-Up 25/50',
    blinds: { smallBlind: 25, bigBlind: 50, ante: 0 },
    minBuyIn: 1_000,
    maxBuyIn: 5_000,
    bombPotEvery: 0,
  },
};
