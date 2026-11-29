import { describe, expect, it } from 'vitest';
import { bankAfterAction, DEFAULT_TIMER, onDeadline, startTurn, topUpBank } from '../src/index.js';

describe('action timer', () => {
  it('gives the normal action time first', () => {
    const c = startTurn(3, 1_000);
    expect(c.deadline).toBe(1_000 + DEFAULT_TIMER.actionMs);
    expect(c.usingBank).toBe(false);
  });

  it('switches on the time bank at the deadline, then auto-acts when it runs out', () => {
    const c = startTurn(3, 0);
    const first = onDeadline(c, 30_000, c.deadline);
    expect(first.kind).toBe('use_bank');
    if (first.kind !== 'use_bank') return;
    expect(first.clock.deadline).toBe(c.deadline + 30_000);
    expect(onDeadline(first.clock, 30_000, first.clock.deadline).kind).toBe('auto_act');
  });

  it('auto-acts straight away with an empty bank', () => {
    const c = startTurn(3, 0);
    expect(onDeadline(c, 0, c.deadline).kind).toBe('auto_act');
  });

  it('refuses to expire early', () => {
    const c = startTurn(3, 0);
    expect(() => onDeadline(c, 0, c.deadline - 1)).toThrow();
  });

  it('charges only the time used past the normal deadline', () => {
    const c = startTurn(3, 0);
    expect(bankAfterAction(c, 60_000, 5_000)).toBe(60_000);
    const banked = { ...c, usingBank: true, deadline: c.deadline + 60_000 };
    expect(bankAfterAction(banked, 60_000, DEFAULT_TIMER.actionMs + 12_000)).toBe(48_000);
  });

  it('tops up the bank at each level, up to the cap', () => {
    expect(topUpBank(30_000)).toBe(40_000);
    expect(topUpBank(115_000)).toBe(DEFAULT_TIMER.maxBankMs);
  });
});
