import { describe, expect, it } from 'vitest';
import { CUSTOM_TABLE, DAILY_REWARDS, levelOf, nextStreak, utcDay } from '../src/home.js';

const day = (iso: string) => Date.parse(`${iso}T12:00:00Z`);

describe('daily streak', () => {
  it('starts at day 1, continues on consecutive days, and resets after a missed day', () => {
    expect(nextStreak(null, 0, day('2026-12-03'))).toEqual({ canClaim: true, streak: 1, reward: DAILY_REWARDS[0] });
    expect(nextStreak('2026-12-02', 3, day('2026-12-03'))).toEqual({ canClaim: true, streak: 4, reward: DAILY_REWARDS[3] });
    expect(nextStreak('2026-12-01', 3, day('2026-12-03')).streak).toBe(1);
    expect(nextStreak('2026-12-03', 2, day('2026-12-03')).canClaim).toBe(false);
  });
  it('stays at day 7 once reached', () => {
    expect(nextStreak('2026-12-02', 7, day('2026-12-03'))).toEqual({ canClaim: true, streak: 7, reward: DAILY_REWARDS[6] });
  });
  it('uses UTC days', () => {
    expect(utcDay(Date.parse('2026-12-03T23:59:59Z'))).toBe('2026-12-03');
  });
});

describe('levels', () => {
  it('grows with hands played and won', () => {
    expect(levelOf(0, 0)).toEqual({ level: 1, xp: 0, pct: 0 });
    expect(levelOf(10, 0).level).toBe(2); // 100 XP
    expect(levelOf(40, 20).level).toBe(3); // 700 XP
    const l = levelOf(15, 0); // 150 XP: halfway-ish through level 2 (100..400)
    expect(l.level).toBe(2);
    expect(l.pct).toBe(17);
  });
});

describe('player-made table ids', () => {
  it('accepts only our own format', () => {
    expect(CUSTOM_TABLE.test('c-seattle-ab3k9')).toBe(true);
    expect(CUSTOM_TABLE.test('c-lasvegas-ab3k9')).toBe(true);
    expect(CUSTOM_TABLE.test('haven-1')).toBe(false);
    expect(CUSTOM_TABLE.test('c-../x-ab3k9')).toBe(false);
  });
});
