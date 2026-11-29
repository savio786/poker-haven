import { describe, expect, it } from 'vitest';
import { initialTableState, potSizedTo, reduce, type ServerMsg, type TableState } from '../src/state/table';

const me = { userId: 'u1', name: 'Ana' };
const welcome: ServerMsg = {
  t: 'welcome',
  seq: 10,
  now: 1_000_500,
  you: { userId: 'u1', seat: 1 },
  table: {
    tableId: 'haven-1',
    name: 'Lounge',
    maxSeats: 9,
    blinds: { smallBlind: 50, bigBlind: 100, ante: 0 },
    minBuyIn: 2000,
    maxBuyIn: 10000,
    handsUntilBomb: null,
    seats: [
      { seat: 1, userId: 'u1', name: 'Ana', stack: 5000, sittingOut: false, connected: true, leaving: false },
      { seat: 2, userId: 'u2', name: 'Ben', stack: 5000, sittingOut: false, connected: true, leaving: false },
    ],
  },
  hand: null,
  turn: null,
};

function run(...msgs: ServerMsg[]): TableState {
  return msgs.reduce((s, m) => reduce(s, m, 1_000_000), initialTableState(me));
}

const handStart: ServerMsg = {
  t: 'hand_start', seq: 11, handId: 'h-1', handNo: 1, button: 1, sbSeat: 1, bbSeat: 2,
  blinds: { smallBlind: 50, bigBlind: 100, ante: 0 }, bombPot: 0, deckCommitment: 'abc',
  seats: [{ seat: 1, userId: 'u1', stack: 5000 }, { seat: 2, userId: 'u2', stack: 5000 }],
};
const blinds: ServerMsg = { t: 'blinds_posted', seq: 13, handId: 'h-1', posts: [{ seat: 1, kind: 'post_sb', amount: 50 }, { seat: 2, kind: 'post_bb', amount: 100 }] };

describe('table reducer', () => {
  it('builds the table from a welcome snapshot and works out the clock skew', () => {
    const s = run(welcome);
    expect(s.mySeat).toBe(1);
    expect(Object.keys(s.seats)).toEqual(['1', '2']);
    expect(s.skew).toBe(500);
    expect(s.lastSeq).toBe(10);
  });

  it('tracks a hand: cards, blinds, actions, streets and the result', () => {
    let s = run(welcome, handStart, { t: 'hole_cards', seq: 12, handId: 'h-1', seat: 1, cards: ['As', 'Kd'] }, blinds);
    expect(s.hand!.players[1]!.cards).toEqual(['As', 'Kd']);
    expect(s.hand!.players[2]!.cards).toBeNull();
    expect(s.hand!.potTotal).toBe(150);
    expect(s.hand!.currentBet).toBe(100);
    expect(s.hand!.players[2]!.committed).toBe(100);

    s = reduce(s, { t: 'action_request', seq: 14, handId: 'h-1', seat: 1, deadline: 1_020_500, bankMs: 60000, legal: { seat: 1, canCheck: false, callAmount: 50, canBet: false, canRaise: true, minTo: 200, maxTo: 5000, canFold: true } }, 1_000_000);
    expect(s.turn!.deadline).toBe(1_020_000); // server deadline moved onto the client clock
    s = reduce(s, { t: 'player_action', seq: 15, handId: 'h-1', seat: 1, kind: 'raise', amount: 250, toAmount: 300, stack: 4700, committed: 300, potTotal: 400 }, 1_000_000);
    expect(s.turn).toBeNull();
    expect(s.hand!.currentBet).toBe(300);
    s = reduce(s, { t: 'player_action', seq: 16, handId: 'h-1', seat: 2, kind: 'call', amount: 200, toAmount: null, stack: 4700, committed: 300, potTotal: 600 }, 1_000_000);
    s = reduce(s, { t: 'street', seq: 17, handId: 'h-1', street: 'flop', cards: ['2c', '7d', 'Ah'], board: ['2c', '7d', 'Ah'] }, 1_000_000);
    expect(s.hand!.board).toHaveLength(3);
    expect(s.hand!.players[1]!.committed).toBe(0);
    expect(s.hand!.currentBet).toBe(0);

    s = reduce(s, {
      t: 'hand_end', seq: 18, handId: 'h-1', showdown: false, refunds: [], board: ['2c', '7d', 'Ah'],
      pots: [{ amount: 600, eligibleSeats: [1], winners: [{ seat: 1, amount: 600 }] }],
      shown: [], finalStacks: { 1: 5300, 2: 4700 },
    }, 1_000_000);
    expect(s.hand!.players[1]!.won).toBe(600);
    expect(s.seats[1]!.stack).toBe(5300);
    expect(s.notice?.tone).toBe('win');
    const lines = s.history[0]!.lines;
    expect(lines[0]).toContain('Hand #1');
    expect(lines).toContain('Ana raises to 300');
    expect(lines).toContain('Flop: 2♣ 7♦ A♥');
    expect(s.history[0]!.summary).toBe('Ana wins 600');
  });

  it('ignores messages it has already applied (replay overlap)', () => {
    const s = run(welcome, handStart, blinds);
    const again = reduce(s, blinds, 1_000_000);
    expect(again).toBe(s);
    const viaReplay = reduce(s, { t: 'replay', seq: 13, fromSeq: 10, messages: [handStart, blinds] }, 1_000_000);
    expect(viaReplay.hand!.potTotal).toBe(150);
  });

  it('removes seats that leave and forgets my seat when I leave', () => {
    const s = run(welcome, { t: 'seat_update', seq: 11, seat: 1, userId: 'u1', name: 'Ana', status: 'left', stack: 5000 });
    expect(s.seats[1]).toBeUndefined();
    expect(s.mySeat).toBeNull();
  });

  it('follows tournament levels, holds and moves', () => {
    let s = run(welcome, { t: 'level', seq: 11, level: 4, blinds: { smallBlind: 150, bigBlind: 300, ante: 0 } });
    expect(s.table!.blinds.bigBlind).toBe(300);
    expect(s.table!.level).toBe(4);
    s = reduce(s, { t: 'hold', seq: 12, hold: true, reason: 'break' }, 0);
    expect(s.table).toMatchObject({ hold: true, holdReason: 'break' });
    s = reduce(s, { t: 'seat_update', seq: 13, seat: 2, userId: 'u2', name: 'Ben', status: 'moved', stack: 5000 }, 0);
    expect(s.seats[2]).toBeUndefined();
    s = reduce(s, { t: 'table_closed', seq: 14 }, 0);
    expect(s.table!.closed).toBe(true);
  });

  it('turns rejected actions into a readable notice', () => {
    const s = run(welcome, { t: 'ack', ok: false, code: 'NOT_YOUR_TURN', actionId: 'x' });
    expect(s.notice).toMatchObject({ tone: 'error', text: "It's not your turn." });
  });
});

describe('pot-sized raises', () => {
  it('sizes from the pot after calling and stays within the legal range', () => {
    const s = run(welcome, handStart, blinds);
    const hand = s.hand!;
    const legal = { seat: 1, canFold: true, canCheck: false, callAmount: 50, canBet: false, canRaise: true, minTo: 200, maxTo: 5000 };
    const meP = hand.players[1]!;
    // Pot 150, Ana to call 50 -> pot after call 200; pot raise = 100 + 200 = 300.
    expect(potSizedTo(hand, legal, meP, 1)).toBe(300);
    expect(potSizedTo(hand, legal, meP, 0.5)).toBe(200);
    expect(potSizedTo(hand, { ...legal, maxTo: 250 }, meP, 1)).toBe(250);
  });
});
