import { describe, expect, it } from 'vitest';
import { BADGE_UNLOCKS, badgesFor, pointsFor, seasonOf } from '../src/rewards.js';

describe('season points', () => {
  it('pays the top 15% (at least 3) and gives everyone else 5 for taking part', () => {
    expect(pointsFor(1, 50)).toBe(5 + 707);
    expect(pointsFor(8, 50)).toBe(5 + 250); // 8th of 50 is inside the top 15% (8)
    expect(pointsFor(9, 50)).toBe(5);
    expect(pointsFor(3, 4)).toBe(5 + 115); // small field still pays 3 places
    expect(pointsFor(1, 1)).toBe(5);
  });

  it('is worth more against a bigger field, and more for a better place', () => {
    expect(pointsFor(1, 200)).toBeGreaterThan(pointsFor(1, 10));
    for (let p = 2; p <= 30; p++) expect(pointsFor(p, 200)).toBeLessThanOrEqual(pointsFor(p - 1, 200));
  });
});

describe('badges', () => {
  const base = { place: 30, entrants: 50, tableSize: 9, knockouts: 0, eventsBefore: 3, seasonEventsAfter: 2 };

  it('gives a winner of a big field champion, final table and top 10%', () => {
    expect(badgesFor({ ...base, place: 1 })).toEqual(['champion', 'final-table', 'top-10']);
  });

  it('gives a final-table badge only when there was more than one table', () => {
    expect(badgesFor({ ...base, place: 9 })).toContain('final-table');
    expect(badgesFor({ ...base, place: 10 })).not.toContain('final-table');
    expect(badgesFor({ ...base, entrants: 8, place: 2 })).not.toContain('final-table');
  });

  it('tracks first tournament, knockouts and the fifth event of a season', () => {
    expect(badgesFor({ ...base, eventsBefore: 0 })).toEqual(['first-tournament']);
    expect(badgesFor({ ...base, knockouts: 3 })).toEqual(['knockout-artist']);
    expect(badgesFor({ ...base, seasonEventsAfter: 5 })).toEqual(['regular']);
    expect(badgesFor({ ...base, seasonEventsAfter: 6 })).toEqual([]);
  });

  it('every unlock points at a real cosmetic id', () => {
    const ids = ['back-crimson', 'back-midnight', 'back-gold', 'felt-crimson', 'felt-emerald', 'felt-sapphire', 'frame-none', 'frame-gold', 'frame-diamond'];
    for (const list of Object.values(BADGE_UNLOCKS)) for (const c of list) expect(ids).toContain(c);
  });
});

describe('seasons', () => {
  it('are calendar quarters', () => {
    expect(seasonOf(Date.parse('2026-11-29T12:00:00Z'))).toMatchObject({ id: 'season-2026-q4', name: 'Autumn 2026' });
    expect(seasonOf(Date.parse('2027-01-01T00:00:00Z')).id).toBe('season-2027-q1');
    const s = seasonOf(Date.parse('2026-05-15T00:00:00Z'));
    expect(new Date(s.startsAt).toISOString()).toBe('2026-04-01T00:00:00.000Z');
    expect(new Date(s.endsAt + 1).toISOString()).toBe('2026-07-01T00:00:00.000Z');
  });
});
