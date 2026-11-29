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
};

export const TABLES: Record<string, TableConfig> = {
  'haven-1': {
    ...base,
    tableId: 'haven-1',
    name: 'Haven Lounge 50/100',
    blinds: { smallBlind: 50, bigBlind: 100, ante: 0 },
    minBuyIn: 2_000,
    maxBuyIn: 10_000,
    bombPotEvery: 0,
  },
  'haven-2': {
    ...base,
    tableId: 'haven-2',
    name: 'Bomb Pot Room 100/200',
    blinds: { smallBlind: 100, bigBlind: 200, ante: 0 },
    minBuyIn: 4_000,
    maxBuyIn: 20_000,
    bombPotEvery: 6,
  },
  'haven-hu': {
    ...base,
    maxSeats: 2,
    tableId: 'haven-hu',
    name: 'Heads-Up 25/50',
    blinds: { smallBlind: 25, bigBlind: 50, ante: 0 },
    minBuyIn: 1_000,
    maxBuyIn: 5_000,
    bombPotEvery: 0,
  },
};
