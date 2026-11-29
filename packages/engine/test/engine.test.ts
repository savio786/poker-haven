import { describe, expect, it } from 'vitest';
import {
  applyAction,
  applyTimeout,
  EngineError,
  legalActions,
  nextButton,
  riggedDeck,
  showCards,
  shuffledDeck,
  startHand,
  viewFor,
  type BlindConfig,
  type Card,
  type HandState,
  type PlayerAction,
} from '../src/index.js';

const BLINDS: BlindConfig = { smallBlind: 50, bigBlind: 100, ante: 0 };
const c = (s: string) => s.split(' ') as Card[];
const hole = (s: string) => c(s) as [Card, Card];

/** Seats 1..n with the given stacks. Deals rigged cards when holes are given. */
function deal(opts: {
  stacks: number[];
  button?: number;
  blinds?: BlindConfig;
  holes?: Record<number, string>;
  board?: string;
}): HandState {
  const seats = opts.stacks.map((stack, i) => ({ seat: i + 1, playerId: `p${i + 1}`, stack }));
  const button = opts.button ?? 1;
  const occupied = seats.map((s) => s.seat);
  const dealOrder = [...occupied.filter((s) => s > button), ...occupied.filter((s) => s <= button)];
  const deck = opts.holes
    ? riggedDeck(
        dealOrder,
        Object.fromEntries(Object.entries(opts.holes).map(([k, v]) => [Number(k), hole(v)])),
        opts.board ? c(opts.board) : [],
      )
    : shuffledDeck();
  return startHand({ handId: 'h1', seats, buttonSeat: button, blinds: opts.blinds ?? BLINDS, deck });
}

/** Applies actions in order; each is [seat, type, amount?]. */
function play(state: HandState, ...actions: [number, PlayerAction['type'], number?][]): HandState {
  return actions.reduce((s, [seat, type, amount]) => applyAction(s, { seat, type, ...(amount !== undefined ? { amount } : {}) }), state);
}

const stacks = (s: HandState) => Object.fromEntries(s.players.map((p) => [p.seat, p.stack]));

function expectError(fn: () => unknown, code: EngineError['code']) {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(EngineError);
    expect((e as EngineError).code).toBe(code);
    return;
  }
  throw new Error(`expected ${code}`);
}

describe('button rotation', () => {
  it('moves to the next occupied seat and wraps around', () => {
    expect(nextButton([1, 3, 7], null)).toBe(1);
    expect(nextButton([1, 3, 7], 3)).toBe(7);
    expect(nextButton([1, 3, 7], 7)).toBe(1);
    expect(nextButton([1, 3, 7], 4)).toBe(7); // previous button's player left
  });
});

describe('blinds and first to act', () => {
  it('3-handed: SB and BB left of the button, action starts left of the BB', () => {
    const s = deal({ stacks: [1000, 1000, 1000], button: 1 });
    expect([s.sbSeat, s.bbSeat, s.toAct]).toEqual([2, 3, 1]);
    expect(stacks(s)).toEqual({ 1: 1000, 2: 950, 3: 900 });
    expect(s.currentBet).toBe(100);
    expect(s.players.every((p) => p.holeCards.length === 2)).toBe(true);
    expect(s.deck).toHaveLength(52 - 6);
  });

  it('heads-up: the button posts the SB and acts first preflop, last after the flop', () => {
    let s = deal({ stacks: [1000, 1000], button: 1 });
    expect([s.sbSeat, s.bbSeat, s.toAct]).toEqual([1, 2, 1]);
    s = play(s, [1, 'call'], [2, 'check']);
    expect(s.phase).toBe('flop');
    expect(s.board).toHaveLength(3);
    expect(s.toAct).toBe(2);
  });

  it('a short big blind goes all-in but the others must still call the full blind', () => {
    const s = deal({ stacks: [1000, 1000, 60], button: 1 });
    expect(s.players.find((p) => p.seat === 3)!.allIn).toBe(true);
    expect(legalActions(s)!.callAmount).toBe(100);
  });

  it('big-blind ante: the BB pays it as dead money that goes into the pot', () => {
    let s = deal({ stacks: [1000, 1000, 1000], blinds: { smallBlind: 50, bigBlind: 100, ante: 100 } });
    expect(stacks(s)[3]).toBe(800);
    expect(s.deadMoney).toBe(100);
    expect(s.currentBet).toBe(100); // the ante doesn't count toward calling
    s = play(s, [1, 'fold'], [2, 'fold']);
    expect(s.result!.pots[0]!.amount).toBe(200); // SB 50 + dead ante 100 + BB's matched 50
    expect(s.result!.refunds).toEqual([{ seat: 3, amount: 50 }]);
    expect(stacks(s)).toEqual({ 1: 1000, 2: 950, 3: 1050 });
  });

  it('keeps the ante in the pot at showdown', () => {
    let s = deal({
      stacks: [1000, 1000, 1000],
      blinds: { smallBlind: 50, bigBlind: 100, ante: 100 },
      holes: { 1: 'As Ah', 2: 'Kc Kd', 3: '7c 2d' },
      board: '9s 8h 4c 3d Jh',
    });
    s = play(s, [1, 'call'], [2, 'call'], [3, 'check']);
    for (const street of ['flop', 'turn', 'river']) {
      expect(s.phase).toBe(street);
      s = play(s, [2, 'check'], [3, 'check'], [1, 'check']);
    }
    expect(s.result!.pots).toHaveLength(1);
    expect(s.result!.pots[0]!.amount).toBe(400);
    expect(stacks(s)[1]).toBe(1300);
  });
});

describe('action validation', () => {
  it('rejects out-of-turn actions', () => {
    const s = deal({ stacks: [1000, 1000, 1000] });
    expectError(() => applyAction(s, { seat: 2, type: 'call' }), 'NOT_YOUR_TURN');
  });

  it('rejects checking facing a bet, calling with nothing to call, and betting preflop', () => {
    let s = deal({ stacks: [1000, 1000, 1000] });
    expectError(() => applyAction(s, { seat: 1, type: 'check' }), 'ILLEGAL_ACTION');
    expectError(() => applyAction(s, { seat: 1, type: 'bet', amount: 300 }), 'ILLEGAL_ACTION');
    s = play(s, [1, 'call'], [2, 'call']);
    expectError(() => applyAction(s, { seat: 3, type: 'call' }), 'ILLEGAL_ACTION');
  });

  it('enforces the minimum raise and re-raise', () => {
    let s = deal({ stacks: [1000, 1000, 1000] });
    expectError(() => applyAction(s, { seat: 1, type: 'raise', amount: 150 }), 'ILLEGAL_AMOUNT');
    s = play(s, [1, 'raise', 300]);
    expect(s.minRaise).toBe(200);
    expect(legalActions(s)!.minTo).toBe(500);
    expectError(() => applyAction(s, { seat: 2, type: 'raise', amount: 400 }), 'ILLEGAL_AMOUNT');
    s = play(s, [2, 'raise', 500]);
    expect(s.currentBet).toBe(500);
  });

  it('rejects amounts over the stack and non-integers', () => {
    const s = deal({ stacks: [1000, 1000, 1000] });
    expectError(() => applyAction(s, { seat: 1, type: 'raise', amount: 1001 }), 'ILLEGAL_AMOUNT');
    expectError(() => applyAction(s, { seat: 1, type: 'raise', amount: 250.5 }), 'ILLEGAL_AMOUNT');
  });

  it('postflop: a bet must be at least the big blind', () => {
    let s = deal({ stacks: [1000, 1000, 1000] });
    s = play(s, [1, 'call'], [2, 'call'], [3, 'check']);
    expectError(() => applyAction(s, { seat: 2, type: 'bet', amount: 50 }), 'ILLEGAL_AMOUNT');
    expectError(() => applyAction(s, { seat: 2, type: 'raise', amount: 200 }), 'ILLEGAL_ACTION');
    s = play(s, [2, 'bet', 100]);
    expect(s.currentBet).toBe(100);
  });

  it('never mutates the previous state', () => {
    const s = deal({ stacks: [1000, 1000, 1000] });
    const before = JSON.stringify(s);
    play(s, [1, 'raise', 300], [2, 'fold']);
    expect(JSON.stringify(s)).toBe(before);
  });

  it('rejects any action once the hand is over', () => {
    const s = play(deal({ stacks: [1000, 1000] }), [1, 'fold']);
    expect(s.phase).toBe('complete');
    expectError(() => applyAction(s, { seat: 2, type: 'check' }), 'HAND_COMPLETE');
  });
});

describe('incomplete all-in raises', () => {
  it('do not reopen the betting for a player who already acted', () => {
    let s = deal({ stacks: [1000, 1000, 180] }); // BB has 180
    s = play(s, [1, 'call'], [2, 'call'], [3, 'all_in']); // 80 more: less than a full raise
    expect(s.currentBet).toBe(180);
    const legal = legalActions(s)!;
    expect(legal.seat).toBe(1);
    expect(legal.canRaise).toBe(false);
    expect(legal.callAmount).toBe(80);
    expectError(() => applyAction(s, { seat: 1, type: 'raise', amount: 1000 }), 'RAISE_NOT_ALLOWED');
    expectError(() => applyAction(s, { seat: 1, type: 'all_in' }), 'RAISE_NOT_ALLOWED');
  });

  it('do reopen it when several add up to a full raise', () => {
    let s = deal({ stacks: [160, 230, 1000, 2000] }); // button 1, SB 2, BB 3, seat 4 first
    s = play(s, [4, 'call'], [1, 'all_in'], [2, 'all_in'], [3, 'call']);
    // Seat 4 called 100; since then the bet went to 230 (+130), more than a full 100 raise.
    const legal = legalActions(s)!;
    expect(legal.seat).toBe(4);
    expect(legal.canRaise).toBe(true);
    expect(legal.minTo).toBe(330);
  });
});

describe('winning without a showdown', () => {
  it('returns the uncalled part of a bet and awards the pot', () => {
    let s = deal({ stacks: [1000, 1000, 1000] });
    s = play(s, [1, 'raise', 300], [2, 'fold'], [3, 'fold']);
    expect(s.phase).toBe('complete');
    expect(s.result!.showdown).toBe(false);
    expect(s.result!.refunds).toEqual([{ seat: 1, amount: 200 }]);
    expect(s.result!.pots[0]!.amount).toBe(250);
    expect(s.result!.finalStacks).toEqual({ 1: 1150, 2: 950, 3: 900 });
  });
});

describe('showdown', () => {
  it('checks down and pays the best hand', () => {
    let s = deal({
      stacks: [1000, 1000, 1000],
      holes: { 1: 'As Ah', 2: 'Ks Kh', 3: '2c 7d' },
      board: 'Ad 9c 5s 3h Jd',
    });
    s = play(s, [1, 'call'], [2, 'call'], [3, 'check']);
    expect(s.board).toEqual(c('Ad 9c 5s'));
    s = play(s, [2, 'check'], [3, 'check'], [1, 'check']);
    expect(s.board).toEqual(c('Ad 9c 5s 3h'));
    s = play(s, [2, 'check'], [3, 'check'], [1, 'check']);
    s = play(s, [2, 'check'], [3, 'check'], [1, 'check']);
    expect(s.phase).toBe('complete');
    expect(s.board).toEqual(c('Ad 9c 5s 3h Jd'));
    expect(s.result!.pots[0]!.handName).toBe('Three of a Kind');
    expect(s.result!.finalStacks).toEqual({ 1: 1200, 2: 900, 3: 900 });
    expect(s.result!.shown.map((x) => x.seat).sort()).toEqual([1, 2, 3]);
  });

  it('builds side pots for several all-ins and pays each to the right player', () => {
    let s = deal({
      stacks: [1000, 300, 600], // button 1000, SB 300, BB 600
      holes: { 1: 'Qc Qd', 2: 'As Ah', 3: 'Ks Kh' },
      board: '2c 7d 9h Js 4c',
    });
    s = play(s, [1, 'all_in'], [2, 'all_in'], [3, 'all_in']);
    expect(s.phase).toBe('complete'); // ran the board out by itself
    const r = s.result!;
    expect(r.refunds).toEqual([{ seat: 1, amount: 400 }]);
    expect(r.pots.map((p) => [p.amount, p.eligibleSeats])).toEqual([
      [900, [1, 2, 3]],
      [600, [1, 3]],
    ]);
    expect(r.pots[0]!.winners).toEqual([{ seat: 2, amount: 900 }]);
    expect(r.pots[1]!.winners).toEqual([{ seat: 3, amount: 600 }]);
    expect(r.finalStacks).toEqual({ 1: 400, 2: 900, 3: 600 });
  });

  it('keeps folded chips in the pot but not the folded player in it', () => {
    let s = deal({
      stacks: [1000, 1000, 1000],
      holes: { 1: '2c 3d', 2: 'As Ah', 3: 'Ks Kh' },
      board: '9c 8d 4h Js 6c',
    });
    s = play(s, [1, 'raise', 300], [2, 'call'], [3, 'call']);
    s = play(s, [2, 'bet', 200], [3, 'call'], [1, 'fold']);
    s = play(s, [2, 'check'], [3, 'check'], [2, 'check'], [3, 'check']);
    expect(s.result!.pots).toHaveLength(1);
    expect(s.result!.pots[0]!.eligibleSeats).toEqual([2, 3]);
    expect(s.result!.pots[0]!.amount).toBe(1300);
    expect(s.result!.finalStacks).toEqual({ 1: 700, 2: 1800, 3: 500 });
  });

  it('splits a tied pot and gives the odd chip to the first winner left of the button', () => {
    let s = deal({
      stacks: [1000, 1000, 1000],
      blinds: { smallBlind: 25, bigBlind: 50, ante: 0 },
      holes: { 1: '2c 3d', 2: '4c 5d', 3: '6c 7d' },
      board: 'As Ks Qs Js Ts',
    });
    s = play(s, [1, 'call'], [2, 'fold'], [3, 'check']);
    for (let i = 0; i < 3; i++) s = play(s, [3, 'check'], [1, 'check']);
    const pot = s.result!.pots[0]!;
    expect(pot.amount).toBe(125);
    expect(pot.handName).toBe('Royal Flush');
    expect(pot.winners).toEqual([
      { seat: 3, amount: 63 },
      { seat: 1, amount: 62 },
    ]);
  });

  it('runs out the board when everyone is all-in', () => {
    let s = deal({ stacks: [500, 500], button: 1 });
    s = play(s, [1, 'all_in'], [2, 'call']);
    expect(s.phase).toBe('complete');
    expect(s.board).toHaveLength(5);
    expect(s.result!.showdown).toBe(true);
  });

  it('keeps betting between the players who still have chips after one is all-in', () => {
    let s = deal({ stacks: [2000, 300, 1000], button: 1 });
    s = play(s, [1, 'call'], [2, 'all_in'], [3, 'call'], [1, 'call']);
    expect(s.phase).toBe('flop');
    expect(s.toAct).toBe(3);
    s = play(s, [3, 'bet', 200], [1, 'call']);
    expect(s.phase).toBe('turn');
  });
});

describe('timeouts', () => {
  it('folds a player facing a bet', () => {
    const s = applyTimeout(deal({ stacks: [1000, 1000, 1000] }));
    expect(s.players.find((p) => p.seat === 1)!.folded).toBe(true);
    expect(s.log.at(-1)!.type).toBe('timeout_fold');
  });

  it('checks when checking is free (big blind option)', () => {
    let s = deal({ stacks: [1000, 1000, 1000] });
    s = play(s, [1, 'call'], [2, 'call']);
    s = applyTimeout(s);
    expect(s.players.find((p) => p.seat === 3)!.folded).toBe(false);
    expect(s.log.at(-1)!.type).toBe('timeout_check');
    expect(s.phase).toBe('flop');
  });
});

describe('what each client may see', () => {
  it('hides other players\' cards and the deck', () => {
    const s = deal({ stacks: [1000, 1000, 1000], holes: { 1: 'As Ah', 2: 'Ks Kh', 3: '2c 7d' } });
    const v = viewFor(s, 2);
    expect(v.players.find((p) => p.seat === 2)!.holeCards).toEqual(hole('Ks Kh'));
    expect(v.players.find((p) => p.seat === 1)!.holeCards).toBeNull();
    expect(v.players.find((p) => p.seat === 3)!.holeCards).toBeNull();
    expect(JSON.stringify(v)).not.toContain('As');
    expect(v).not.toHaveProperty('deck');
    expect(v.legal).toBeNull(); // not seat 2's turn
    expect(viewFor(s, 1).legal?.seat).toBe(1);
    expect(viewFor(s, null).players.every((p) => p.holeCards === null)).toBe(true);
  });

  it('shows cards revealed at showdown', () => {
    let s = deal({ stacks: [500, 500], holes: { 1: 'As Ah', 2: 'Ks Kh' }, board: '2c 7d 9h Js 4c' });
    s = play(s, [1, 'all_in'], [2, 'call']);
    expect(viewFor(s, null).players.every((p) => p.holeCards !== null)).toBe(true);
  });
});

describe('setup validation', () => {
  it('rejects bad hands', () => {
    const deck = shuffledDeck();
    const base = { handId: 'x', blinds: BLINDS, deck };
    expectError(() => startHand({ ...base, seats: [{ seat: 1, playerId: 'a', stack: 100 }], buttonSeat: 1 }), 'BAD_SETUP');
    expectError(() => startHand({ ...base, seats: [{ seat: 1, playerId: 'a', stack: 100 }, { seat: 2, playerId: 'b', stack: 0 }], buttonSeat: 1 }), 'BAD_SETUP');
    expectError(() => startHand({ ...base, seats: [{ seat: 1, playerId: 'a', stack: 100 }, { seat: 2, playerId: 'b', stack: 100 }], buttonSeat: 5 }), 'BAD_SETUP');
    expectError(() => startHand({ ...base, deck: deck.slice(1), seats: [{ seat: 1, playerId: 'a', stack: 100 }, { seat: 2, playerId: 'b', stack: 100 }], buttonSeat: 1 }), 'BAD_SETUP');
  });
});


describe('show cards (after a hand with no showdown)', () => {
  it('lets the winner or a folder show once, with a hand name after the flop', () => {
    let s = deal({ stacks: [1000, 1000, 1000], holes: { 1: 'As Ah', 2: 'Ks Kh', 3: '2c 7d' }, board: 'Ad 9c 5s 3h Jd' });
    s = play(s, [1, 'call'], [2, 'call'], [3, 'check'], [2, 'bet', 200], [3, 'fold'], [1, 'fold']);
    expect(s.result!.showdown).toBe(false);
    expectError(() => showCards(deal({ stacks: [1000, 1000] }), 1), 'HAND_NOT_COMPLETE');
    const shown = showCards(s, 2);
    expect(shown.result!.shown).toEqual([{ seat: 2, cards: hole('Ks Kh'), handName: 'One Pair', best5: expect.any(Array) }]);
    expect(viewFor(shown, 1).players.find((p) => p.seat === 2)!.holeCards).toEqual(hole('Ks Kh'));
    expect(viewFor(shown, 1).players.find((p) => p.seat === 3)!.holeCards).toBeNull();
    expectError(() => showCards(shown, 2), 'CANNOT_SHOW');
    expectError(() => showCards(s, 7), 'CANNOT_SHOW');
    expect(s.result!.shown).toEqual([]); // original untouched
  });

  it('has no hand name when the hand ended preflop', () => {
    const s = play(deal({ stacks: [1000, 1000] }), [1, 'fold']);
    expect(showCards(s, 2).result!.shown[0]!.handName).toBe('');
  });
});

describe('bomb pots', () => {
  it('takes the bomb from everyone and starts on the flop, left of the button', () => {
    const bomb = startHand({ handId: 'b', seats: [1, 2, 3].map((seat) => ({ seat, playerId: `p${seat}`, stack: 1000 })), buttonSeat: 1, blinds: BLINDS, deck: riggedDeck([2, 3, 1], { 1: hole('As Ah'), 2: hole('Ks Kh'), 3: hole('2c 7d') }, c('Ad 9c 5s 3h Jd')), bombPot: 200 });
    expect(bomb.bombPot).toBe(200);
    expect(bomb.phase).toBe('flop');
    expect(bomb.board).toEqual(c('Ad 9c 5s'));
    expect(bomb.toAct).toBe(2);
    expect(bomb.currentBet).toBe(0);
    expect(stacks(bomb)).toEqual({ 1: 800, 2: 800, 3: 800 });
    expect(bomb.log.filter((l) => l.type === 'post_bomb')).toHaveLength(3);
    expect(bomb.log.some((l) => l.type === 'post_sb' || l.type === 'post_bb')).toBe(false);
    const done = play(bomb, [2, 'check'], [3, 'check'], [1, 'check'], [2, 'check'], [3, 'check'], [1, 'check'], [2, 'check'], [3, 'check'], [1, 'check']);
    expect(done.result!.pots[0]!.amount).toBe(600);
    expect(done.result!.finalStacks[1]).toBe(1400);
  });

  it('runs out the board when the bomb puts a short stack all-in', () => {
    const bomb = startHand({
      handId: 'b2',
      seats: [{ seat: 1, playerId: 'a', stack: 150 }, { seat: 2, playerId: 'b', stack: 150 }],
      buttonSeat: 1,
      blinds: BLINDS,
      deck: shuffledDeck(),
      bombPot: 200,
    });
    expect(bomb.phase).toBe('complete');
    expect(bomb.board).toHaveLength(5);
    expect(Object.values(bomb.result!.finalStacks).reduce((a, b) => a + b, 0)).toBe(300);
  });
});
