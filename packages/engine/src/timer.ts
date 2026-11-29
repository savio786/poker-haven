/**
 * Pure action-timer arithmetic. The TableDO owns the real clock (Durable Object alarms);
 * these functions only decide deadlines so the rules are testable without time passing.
 */

export interface TimerConfig {
  /** Normal time to act, e.g. 20_000 ms. */
  actionMs: number;
  /** Time bank each player starts the tournament with, e.g. 60_000 ms. */
  initialBankMs: number;
  /** Added to every player's bank at each new level, e.g. 10_000 ms. */
  bankTopUpMs: number;
  /** Upper limit on a bank, e.g. 120_000 ms. */
  maxBankMs: number;
}

export const DEFAULT_TIMER: TimerConfig = {
  actionMs: 20_000,
  initialBankMs: 60_000,
  bankTopUpMs: 10_000,
  maxBankMs: 120_000,
};

export interface TurnClock {
  seat: number;
  startedAt: number;
  deadline: number;
  usingBank: boolean;
}

export function startTurn(seat: number, now: number, cfg: TimerConfig = DEFAULT_TIMER): TurnClock {
  return { seat, startedAt: now, deadline: now + cfg.actionMs, usingBank: false };
}

export type ExpiryOutcome =
  | { kind: 'use_bank'; clock: TurnClock; bankLeftMs: number }
  | { kind: 'auto_act' };

/**
 * Called when the deadline passes. If the player has bank time left and hasn't
 * used it yet this turn, the whole bank is switched on; otherwise the engine
 * auto-acts (applyTimeout: check if free, else fold).
 */
export function onDeadline(clock: TurnClock, bankLeftMs: number, now: number): ExpiryOutcome {
  if (now < clock.deadline) throw new Error('deadline has not passed');
  if (!clock.usingBank && bankLeftMs > 0) {
    return { kind: 'use_bank', clock: { ...clock, deadline: clock.deadline + bankLeftMs, usingBank: true }, bankLeftMs };
  }
  return { kind: 'auto_act' };
}

/** Bank remaining after the player acts. Only time spent past the normal deadline is charged. */
export function bankAfterAction(clock: TurnClock, bankLeftMs: number, actedAt: number, cfg: TimerConfig = DEFAULT_TIMER): number {
  if (!clock.usingBank) return bankLeftMs;
  const normalDeadline = clock.startedAt + cfg.actionMs;
  return Math.max(0, bankLeftMs - Math.max(0, actedAt - normalDeadline));
}

export function topUpBank(bankLeftMs: number, cfg: TimerConfig = DEFAULT_TIMER): number {
  return Math.min(cfg.maxBankMs, bankLeftMs + cfg.bankTopUpMs);
}
