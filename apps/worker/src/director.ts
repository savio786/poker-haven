/**
 * Tournament director rules as pure functions: no Cloudflare APIs, no clock.
 * The TournamentDO calls these and carries out what they decide.
 */

/* ------------------------------------------------------------------ */
/* Blind structure                                                      */
/* ------------------------------------------------------------------ */

export interface Level {
  level: number; // 1-based; breaks carry the number of the level they follow
  smallBlind: number;
  bigBlind: number;
  /** Big-blind ante (paid by the big blind). */
  ante: number;
  durationSec: number;
  isBreak: boolean;
}

const BLINDS: [number, number][] = [
  [50, 100], [75, 150], [100, 200], [150, 300], [200, 400], [250, 500],
  [300, 600], [400, 800], [500, 1_000], [600, 1_200], [800, 1_600], [1_000, 2_000],
  [1_500, 3_000], [2_000, 4_000], [2_500, 5_000], [3_000, 6_000], [4_000, 8_000], [5_000, 10_000],
  [6_000, 12_000], [8_000, 16_000], [10_000, 20_000], [15_000, 30_000], [20_000, 40_000], [25_000, 50_000],
  [30_000, 60_000], [40_000, 80_000], [50_000, 100_000], [75_000, 150_000], [100_000, 200_000], [150_000, 300_000],
];

/**
 * Weekly structure for a 10,000 stack: 10-minute levels, big-blind ante from level 5,
 * a 5-minute break after every 6 levels. Pass shorter times for testing.
 */
export function defaultStructure(levelSec = 600, breakSec = 300, anteFromLevel = 5, breakEvery = 6): Level[] {
  const out: Level[] = [];
  BLINDS.forEach(([sb, bb], i) => {
    const level = i + 1;
    out.push({ level, smallBlind: sb, bigBlind: bb, ante: level >= anteFromLevel ? bb : 0, durationSec: levelSec, isBreak: false });
    if (breakSec > 0 && level % breakEvery === 0 && level < BLINDS.length) {
      out.push({ level, smallBlind: sb, bigBlind: bb, ante: level >= anteFromLevel ? bb : 0, durationSec: breakSec, isBreak: true });
    }
  });
  return out;
}

/* ------------------------------------------------------------------ */
/* Seat draw                                                            */
/* ------------------------------------------------------------------ */

export interface Entrant {
  userId: string;
  name: string;
}

export interface SeatAssignment {
  userId: string;
  name: string;
  tableNo: number;
  seat: number;
}

function shuffled<T>(items: readonly T[], rand: (n: number) => number): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** Random draw over as few tables as possible, with table sizes differing by at most one. */
export function seatDraw(entrants: readonly Entrant[], tableSize: number, rand: (n: number) => number): SeatAssignment[] {
  const tables = Math.max(1, Math.ceil(entrants.length / tableSize));
  const order = shuffled(entrants, rand);
  const seatsByTable = Array.from({ length: tables }, () => shuffled(Array.from({ length: tableSize }, (_, i) => i + 1), rand));
  return order.map((e, i) => {
    const t = i % tables;
    return { userId: e.userId, name: e.name, tableNo: t + 1, seat: seatsByTable[t]![Math.floor(i / tables)]! };
  });
}

/* ------------------------------------------------------------------ */
/* Balancing and breaking tables                                        */
/* ------------------------------------------------------------------ */

export interface TablePlayers {
  tableId: string;
  tableNo: number;
  /** Players seated, by seat number. */
  seats: Record<number, string>;
  /** True if the table is between hands right now, so players can be taken from it. */
  free: boolean;
}

export interface Move {
  userId: string;
  fromTableId: string;
  toTableId: string;
  toSeat: number;
}

export interface Plan {
  /** A table whose players all move elsewhere; it closes. */
  breakTableId: string | null;
  moves: Move[];
}

const countOf = (t: TablePlayers) => Object.keys(t.seats).length;

function freeSeats(t: TablePlayers, tableSize: number): number[] {
  return Array.from({ length: tableSize }, (_, i) => i + 1).filter((s) => !t.seats[s]);
}

/**
 * What to do after `reportingTableId` finishes a hand.
 *
 * 1. If everyone still in fits at one table fewer, break a table: prefer a free table
 *    with the fewest players (the reporting table is free). Its players are spread to
 *    the emptiest tables first.
 * 2. Otherwise, if the reporting table has 2+ more players than the shortest table, move
 *    players from it (next big blind first, per `moveOrder`) until the gap is at most 1.
 *
 * Only free tables lose players, so nobody is taken out of a hand in progress.
 */
export function planAfterHand(
  tablesIn: readonly TablePlayers[],
  reportingTableId: string,
  moveOrder: readonly string[],
  tableSize: number,
  rand: (n: number) => number = () => 0,
): Plan {
  const tables = tablesIn.map((t) => ({ ...t, seats: { ...t.seats } }));
  const total = tables.reduce((n, t) => n + countOf(t), 0);
  const moves: Move[] = [];

  const place = (userId: string, from: TablePlayers, to: TablePlayers) => {
    const open = freeSeats(to, tableSize);
    const seat = open[rand(open.length)]!;
    const fromSeat = Number(Object.entries(from.seats).find(([, u]) => u === userId)![0]);
    delete from.seats[fromSeat];
    to.seats[seat] = userId;
    moves.push({ userId, fromTableId: from.tableId, toTableId: to.tableId, toSeat: seat });
  };

  if (tables.length > 1 && total <= (tables.length - 1) * tableSize) {
    const candidates = tables.filter((t) => t.free || t.tableId === reportingTableId);
    if (candidates.length > 0) {
      const breaking = candidates.reduce((a, b) => (countOf(b) < countOf(a) || (countOf(b) === countOf(a) && b.tableNo > a.tableNo) ? b : a));
      const others = tables.filter((t) => t !== breaking);
      const leaving = breaking.tableId === reportingTableId
        ? [...moveOrder.filter((u) => Object.values(breaking.seats).includes(u)), ...Object.values(breaking.seats).filter((u) => !moveOrder.includes(u))]
        : Object.values(breaking.seats);
      for (const userId of leaving) {
        const dest = others.filter((t) => countOf(t) < tableSize).reduce((a, b) => (countOf(b) < countOf(a) ? b : a));
        place(userId, breaking, dest);
      }
      return { breakTableId: breaking.tableId, moves };
    }
  }

  const reporting = tables.find((t) => t.tableId === reportingTableId);
  if (!reporting || tables.length < 2) return { breakTableId: null, moves };
  const queue = moveOrder.filter((u) => Object.values(reporting.seats).includes(u));
  for (;;) {
    const others = tables.filter((t) => t !== reporting);
    const shortest = others.reduce((a, b) => (countOf(b) < countOf(a) ? b : a));
    if (countOf(reporting) - countOf(shortest) < 2 || queue.length === 0) break;
    place(queue.shift()!, reporting, shortest);
  }
  return { breakTableId: null, moves };
}

/* ------------------------------------------------------------------ */
/* Finishing places                                                     */
/* ------------------------------------------------------------------ */

/**
 * Places for players knocked out in the same hand. `remaining` counts players still in
 * before these busts. The bigger starting stack finishes higher; equal stacks tie.
 */
export function finishPlaces(busted: readonly { userId: string; startStack: number }[], remaining: number): { userId: string; place: number }[] {
  const sorted = [...busted].sort((a, b) => b.startStack - a.startStack); // best first
  const out: { userId: string; place: number }[] = [];
  const firstPlace = remaining - busted.length + 1;
  sorted.forEach((b, i) => {
    const prev = out[i - 1];
    const tie = i > 0 && sorted[i - 1]!.startStack === b.startStack;
    out.push({ userId: b.userId, place: tie ? prev!.place : firstPlace + i });
  });
  return out;
}

/* ------------------------------------------------------------------ */
/* Weekly schedule                                                      */
/* ------------------------------------------------------------------ */

/** Minutes the zone is ahead of UTC at instant `t` (negative west of Greenwich). */
export function zoneOffsetMinutes(t: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(t));
  const get = (k: string) => Number(parts.find((p) => p.type === k)!.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.round((asUtc - Math.floor(t / 1000) * 1000) / 60_000);
}

/** UTC instant of a wall-clock time in a zone (handles daylight saving). */
export function zonedTime(y: number, month: number, d: number, h: number, mi: number, timeZone: string): number {
  const guess = Date.UTC(y, month - 1, d, h, mi);
  let t = guess - zoneOffsetMinutes(guess, timeZone) * 60_000;
  t = guess - zoneOffsetMinutes(t, timeZone) * 60_000;
  return t;
}

/**
 * Next start strictly after `now` for a weekly event, e.g. Saturday (6) 20:00 America/New_York.
 * weekday: 0 = Sunday ... 6 = Saturday.
 */
export function nextWeeklyStart(now: number, weekday: number, hour: number, minute: number, timeZone: string): number {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' });
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  for (let add = 0; add <= 8; add++) {
    const probe = now + add * 86_400_000;
    const parts = fmt.formatToParts(new Date(probe));
    const get = (k: string) => parts.find((p) => p.type === k)!.value;
    if (days.indexOf(get('weekday')) !== weekday) continue;
    const t = zonedTime(Number(get('year')), Number(get('month')), Number(get('day')), hour, minute, timeZone);
    if (t > now) return t;
  }
  throw new Error('no weekly start found');
}
