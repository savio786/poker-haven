import { describe, expect, it } from 'vitest';
import {
  applyAction,
  applyTimeout,
  EngineError,
  legalActions,
  nextButton,
  seededRandomInt,
  shuffle,
  newDeck,
  startHand,
  type HandState,
  type PlayerAction,
} from '../src/index.js';

/** Picks a random legal action, so thousands of strange lines get played. */
function randomAction(state: HandState, rand: (n: number) => number): PlayerAction | 'timeout' {
  const l = legalActions(state)!;
  const options: (PlayerAction | 'timeout')[] = [{ seat: l.seat, type: 'fold' }, { seat: l.seat, type: 'all_in' }, 'timeout'];
  if (l.canCheck) options.push({ seat: l.seat, type: 'check' }, { seat: l.seat, type: 'check' });
  else options.push({ seat: l.seat, type: 'call' }, { seat: l.seat, type: 'call' }, { seat: l.seat, type: 'call' });
  if (l.canBet || l.canRaise) {
    const span = l.maxTo - l.minTo;
    const to = l.minTo + (span > 0 ? rand(span + 1) : 0);
    options.push({ seat: l.seat, type: l.canBet ? 'bet' : 'raise', amount: to });
  }
  return options[rand(options.length)]!;
}

/** Applies the action; an all-in that would be an illegal re-raise becomes a call, as the UI would offer. */
function step(state: HandState, a: PlayerAction | 'timeout'): HandState {
  if (a === 'timeout') return applyTimeout(state);
  try {
    return applyAction(state, a);
  } catch (e) {
    if (a.type === 'all_in' && e instanceof EngineError && e.code === 'RAISE_NOT_ALLOWED') {
      return applyAction(state, { seat: a.seat, type: legalActions(state)!.canCheck ? 'check' : 'call' });
    }
    throw e;
  }
}

describe('random play (property test)', () => {
  it('conserves chips, never goes negative and always finishes the hand (200 tournaments)', () => {
    const rand = seededRandomInt(20261129);
    let hands = 0;
    let showdowns = 0;
    let sidePots = 0;
    let splits = 0;
    for (let t = 0; t < 200; t++) {
    let seats = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((seat) => ({ seat, playerId: `p${seat}`, stack: 10_000 }));
    const startingTotal = seats.reduce((n, s) => n + s.stack, 0);
    let button: number | null = null;
    let tHands = 0;

    while (seats.length > 1 && tHands < 3000) {
      button = nextButton(seats.map((s) => s.seat), button);
      const level = Math.floor(tHands / 25);
      const bb = 100 * 2 ** Math.min(level, 6);
      let state = startHand({
        handId: `t${t}h${tHands}`,
        seats,
        buttonSeat: button,
        blinds: { smallBlind: bb / 2, bigBlind: bb, ante: level >= 2 ? bb : 0 },
        deck: shuffle(newDeck(), rand),
      });

      let steps = 0;
      while (state.phase !== 'complete') {
        const a = randomAction(state, rand);
        state = step(state, a);
        for (const p of state.players) {
          expect(p.stack).toBeGreaterThanOrEqual(0);
          expect(p.committed).toBeGreaterThanOrEqual(0);
        }
        const inPlay = state.players.reduce((n, p) => n + p.stack + p.totalCommitted, 0) + state.deadMoney;
        if (state.phase !== 'complete') expect(inPlay).toBe(seats.reduce((n, s) => n + s.stack, 0));
        expect(++steps).toBeLessThan(500);
      }

      const r = state.result!;
      const after = Object.values(r.finalStacks).reduce((n, v) => n + v, 0);
      expect(after).toBe(seats.reduce((n, s) => n + s.stack, 0));
      if (r.showdown) {
        showdowns++;
        expect(state.board).toHaveLength(5);
      }
      if (r.pots.length > 1) sidePots++;
      if (r.pots.some((p) => p.winners.length > 1)) splits++;

      seats = seats.map((s) => ({ ...s, stack: r.finalStacks[s.seat]! })).filter((s) => s.stack > 0);
      hands++;
      tHands++;
    }

    expect(seats).toHaveLength(1);
    expect(seats[0]!.stack).toBe(startingTotal);
    }
    // Make sure the random play actually reached the interesting cases.
    expect(hands).toBeGreaterThan(1000);
    expect(showdowns).toBeGreaterThan(200);
    expect(sidePots).toBeGreaterThan(50);
    expect(splits).toBeGreaterThan(5);
  });
});
