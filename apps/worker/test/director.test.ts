import { describe, expect, it } from 'vitest';
import { seededRandomInt } from '@poker-haven/engine';
import { defaultStructure, finishPlaces, nextWeeklyStart, planAfterHand, seatDraw, zoneOffsetMinutes, type TablePlayers } from '../src/director.js';

const players = (n: number) => Array.from({ length: n }, (_, i) => ({ userId: `u${i + 1}`, name: `P${i + 1}` }));

function table(tableNo: number, users: string[], free = true): TablePlayers {
  return { tableId: `t${tableNo}`, tableNo, free, seats: Object.fromEntries(users.map((u, i) => [i + 1, u])) };
}

describe('blind structure', () => {
  it('starts at 50/100, adds the big-blind ante at level 5 and breaks every 6 levels', () => {
    const s = defaultStructure();
    expect(s[0]).toMatchObject({ level: 1, smallBlind: 50, bigBlind: 100, ante: 0, durationSec: 600, isBreak: false });
    expect(s.find((l) => l.level === 4)!.ante).toBe(0);
    expect(s.find((l) => l.level === 5)).toMatchObject({ ante: 400, bigBlind: 400 });
    const breaks = s.filter((l) => l.isBreak);
    expect(breaks[0]).toMatchObject({ level: 6, durationSec: 300 });
    expect(breaks.every((b) => b.level % 6 === 0)).toBe(true);
    // blinds only go up
    const playing = s.filter((l) => !l.isBreak);
    expect(playing.every((l, i) => i === 0 || l.bigBlind > playing[i - 1]!.bigBlind)).toBe(true);
  });
});

describe('seat draw', () => {
  it('uses as few tables as possible, balanced within one, with no seat used twice', () => {
    for (const n of [2, 9, 10, 17, 50, 500]) {
      const a = seatDraw(players(n), 9, seededRandomInt(n));
      const tables = Math.ceil(n / 9);
      const counts = Array.from({ length: tables }, (_, t) => a.filter((x) => x.tableNo === t + 1).length);
      expect(a).toHaveLength(n);
      expect(new Set(a.map((x) => x.userId)).size).toBe(n);
      expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
      for (let t = 1; t <= tables; t++) {
        const seats = a.filter((x) => x.tableNo === t).map((x) => x.seat);
        expect(new Set(seats).size).toBe(seats.length);
        expect(seats.every((s) => s >= 1 && s <= 9)).toBe(true);
      }
    }
  });
});

describe('balancing', () => {
  it('moves the next big blind from a table that is 2+ players bigger', () => {
    const t1 = table(1, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']);
    const t2 = table(2, ['j', 'k', 'l', 'm', 'n', 'o', 'p'], false);
    const plan = planAfterHand([t1, t2], 't1', ['c', 'd', 'e'], 9);
    expect(plan.breakTableId).toBeNull();
    expect(plan.moves).toHaveLength(1);
    expect(plan.moves[0]).toMatchObject({ userId: 'c', fromTableId: 't1', toTableId: 't2' });
    expect(t2.seats[plan.moves[0]!.toSeat]).toBeUndefined(); // landed on an empty seat
  });

  it('leaves tables alone when they are within one player', () => {
    const plan = planAfterHand([table(1, ['a', 'b', 'c', 'd', 'e', 'f']), table(2, ['g', 'h', 'i', 'j', 'k'])], 't1', ['a'], 9);
    expect(plan).toEqual({ breakTableId: null, moves: [] });
  });

  it('never takes players from a table that is mid-hand', () => {
    const plan = planAfterHand([table(1, ['a', 'b', 'c', 'd', 'e', 'f']), table(2, ['g', 'h'], false)], 't2', ['g'], 9);
    expect(plan.moves.every((m) => m.fromTableId === 't2')).toBe(true);
  });

  it('breaks a table once everyone fits at one fewer, spreading its players evenly', () => {
    const t1 = table(1, ['a', 'b', 'c', 'd', 'e', 'f'], false);
    const t2 = table(2, ['g', 'h', 'i', 'j', 'k', 'l'], false);
    const t3 = table(3, ['m', 'n', 'o', 'p', 'q']);
    const plan = planAfterHand([t1, t2, t3], 't3', ['n', 'o', 'p', 'q', 'm'], 9);
    expect(plan.breakTableId).toBe('t3');
    expect(plan.moves).toHaveLength(5);
    const to1 = plan.moves.filter((m) => m.toTableId === 't1').length;
    const to2 = plan.moves.filter((m) => m.toTableId === 't2').length;
    expect(Math.abs(to1 - to2)).toBeLessThanOrEqual(1);
    const seats1 = plan.moves.filter((m) => m.toTableId === 't1').map((m) => m.toSeat);
    expect(new Set(seats1).size).toBe(seats1.length);
  });

  it('prefers breaking an idle short table over the one that just finished', () => {
    const plan = planAfterHand([table(1, ['a', 'b', 'c', 'd', 'e']), table(2, ['f'])], 't1', ['a'], 9);
    expect(plan.breakTableId).toBe('t2');
    expect(plan.moves).toEqual([{ userId: 'f', fromTableId: 't2', toTableId: 't1', toSeat: expect.any(Number) }]);
  });

  it('consolidates to the final table', () => {
    const plan = planAfterHand([table(1, ['a', 'b', 'c', 'd', 'e']), table(2, ['f', 'g', 'h', 'i'])], 't2', ['f', 'g', 'h', 'i'], 9);
    expect(plan.breakTableId).toBe('t2');
    expect(plan.moves.map((m) => m.userId)).toEqual(['f', 'g', 'h', 'i']);
  });

  it('keeps every table within one player through a long run of random busts', () => {
    const rand = seededRandomInt(7);
    let tables: TablePlayers[] = [1, 2, 3, 4, 5, 6].map((n) => table(n, Array.from({ length: 9 }, (_, i) => `p${n}-${i}`)));
    for (let step = 0; step < 400 && tables.reduce((n, t) => n + Object.keys(t.seats).length, 0) > 1; step++) {
      const t = tables[rand(tables.length)]!;
      const seated = Object.entries(t.seats);
      if (seated.length > 1 && rand(3) === 0) delete t.seats[Number(seated[rand(seated.length)]![0])]; // someone busts
      const order = Object.values(t.seats);
      const plan = planAfterHand(tables.map((x) => ({ ...x, free: x === t })), t.tableId, order, 9, rand);
      for (const m of plan.moves) {
        const from = tables.find((x) => x.tableId === m.fromTableId)!;
        const to = tables.find((x) => x.tableId === m.toTableId)!;
        const seat = Number(Object.entries(from.seats).find(([, u]) => u === m.userId)![0]);
        delete from.seats[seat];
        expect(to.seats[m.toSeat]).toBeUndefined();
        to.seats[m.toSeat] = m.userId;
      }
      if (plan.breakTableId) {
        expect(Object.keys(tables.find((x) => x.tableId === plan.breakTableId)!.seats)).toHaveLength(0);
        tables = tables.filter((x) => x.tableId !== plan.breakTableId);
      }
      const total = tables.reduce((n, x) => n + Object.keys(x.seats).length, 0);
      expect(tables.length).toBeLessThanOrEqual(Math.ceil(total / 9) + 1);
    }
    const total = tables.reduce((n, x) => n + Object.keys(x.seats).length, 0);
    if (total <= 9) expect(tables.length).toBe(1);
  });
});

describe('finishing places', () => {
  it('gives the bigger starting stack the better place when two bust in one hand', () => {
    expect(finishPlaces([{ userId: 'small', startStack: 800 }, { userId: 'big', startStack: 2_400 }], 10)).toEqual([
      { userId: 'big', place: 9 },
      { userId: 'small', place: 10 },
    ]);
  });

  it('ties players who started the hand with the same stack', () => {
    expect(finishPlaces([{ userId: 'a', startStack: 500 }, { userId: 'b', startStack: 500 }], 7).map((x) => x.place)).toEqual([6, 6]);
  });

  it('places a single bust last among those remaining', () => {
    expect(finishPlaces([{ userId: 'a', startStack: 1 }], 2)).toEqual([{ userId: 'a', place: 2 }]);
  });
});

describe('weekly schedule (Saturday 8 PM Eastern)', () => {
  const NY = 'America/New_York';
  it('finds the next Saturday 8 PM in Eastern Standard Time', () => {
    const now = Date.parse('2026-11-29T18:00:00Z'); // Sunday
    expect(new Date(nextWeeklyStart(now, 6, 20, 0, NY)).toISOString()).toBe('2026-12-06T01:00:00.000Z'); // Sat 8 PM EST = 01:00Z Sunday
  });

  it('uses Eastern Daylight Time in summer', () => {
    const now = Date.parse('2026-07-01T12:00:00Z');
    expect(new Date(nextWeeklyStart(now, 6, 20, 0, NY)).toISOString()).toBe('2026-07-05T00:00:00.000Z'); // Sat 8 PM EDT
  });

  it('rolls to the following week once the start has passed', () => {
    const start = Date.parse('2026-12-06T01:00:00Z');
    expect(nextWeeklyStart(start, 6, 20, 0, NY)).toBe(Date.parse('2026-12-13T01:00:00Z'));
    expect(nextWeeklyStart(start - 60_000, 6, 20, 0, NY)).toBe(start);
  });

  it('handles the week daylight saving starts', () => {
    // DST starts Sunday 8 March 2026; the Saturday before is still EST.
    expect(new Date(nextWeeklyStart(Date.parse('2026-03-05T00:00:00Z'), 6, 20, 0, NY)).toISOString()).toBe('2026-03-08T01:00:00.000Z');
    expect(zoneOffsetMinutes(Date.parse('2026-03-10T12:00:00Z'), NY)).toBe(-240);
  });
});
