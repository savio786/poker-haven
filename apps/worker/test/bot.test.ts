import { describe, expect, it } from 'vitest';
import { applyAction, deckCommitment, newDeck, seededRandomInt, shuffle, startHand, type HandState } from '@poker-haven/engine';
import { BOTS, botDecision, estimateEquity } from '../src/bot.js';
import { newRoomState, TableRoom, type Effects, type User } from '../src/room.js';
import { TABLES } from '../src/tables.js';

/** A small seeded random for repeatable tests. */
function seeded(seed: number) {
  let x = seed >>> 0;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

describe('bot strategy', () => {
  it('values aces far above 7-2 offsuit', () => {
    const r = seeded(1);
    const aces = estimateEquity(['As', 'Ad'], [], 1, 400, r);
    const junk = estimateEquity(['7c', '2d'], [], 1, 400, r);
    expect(aces).toBeGreaterThan(0.78);
    expect(junk).toBeLessThan(0.42);
  });

  it('knows a made flush on the river is strong', () => {
    const e = estimateEquity(['Ah', 'Kh'], ['2h', '7h', '9h', 'Js', '3c'], 2, 300, seeded(2));
    expect(e).toBeGreaterThan(0.85);
  });

  it('only ever makes legal moves, across many full hands', () => {
    const r = seeded(7);
    const ri = seededRandomInt(7);
    for (let h = 0; h < 40; h++) {
      const n = 2 + (h % 8);
      let hand: HandState = startHand({
        handId: `h${h}`,
        seats: Array.from({ length: n }, (_, i) => ({ seat: i + 1, playerId: `bot-${i + 1}`, stack: 200 + Math.floor(r() * 4000) })),
        buttonSeat: 1 + (h % n),
        blinds: { smallBlind: 25, bigBlind: 50, ante: 0 },
        deck: shuffle(newDeck(), ri),
        bombPot: 0,
      });
      let steps = 0;
      while (hand.phase !== 'complete') {
        const profile = BOTS[(hand.toAct! - 1) % BOTS.length]!;
        hand = applyAction(hand, botDecision(hand, profile, r)); // throws if illegal
        expect(++steps).toBeLessThan(200);
      }
    }
  });

  it('never peeks: the same visible situation gets the same move whatever the deck holds', () => {
    const base = {
      handId: 'peek',
      seats: [{ seat: 1, playerId: 'bot-1', stack: 5000 }, { seat: 2, playerId: 'u', stack: 5000 }],
      buttonSeat: 1,
      blinds: { smallBlind: 25, bigBlind: 50, ante: 0 },
      bombPot: 0,
    };
    // Same hole cards for the bot (seat 1 is dealt first), different cards for everyone else.
    const d1 = ['As', 'Kd', 'Ac', 'Kh', ...newDeck().filter((c) => !['As', 'Kd', 'Ac', 'Kh'].includes(c))];
    const h1 = startHand({ ...base, deck: d1 as never });
    const botCards = h1.players.find((p) => p.seat === h1.toAct)!.holeCards;
    const rest = newDeck().filter((c) => !botCards.includes(c));
    const d2 = h1.deck.length ? [...d1.slice(0, 4)] : [];
    const h2: HandState = { ...h1, deck: shuffle(rest, seededRandomInt(99)) as never, players: h1.players.map((p) => (p.seat === h1.toAct ? p : { ...p, holeCards: ['2c', '3c'] })) };
    void d2;
    const a = botDecision(h1, BOTS[0]!, seeded(5));
    const b = botDecision(h2, BOTS[0]!, seeded(5));
    expect(b).toEqual(a);
  });
});

describe('bots at a cash table', () => {
  const me: User = { id: 'user-a', name: 'Alice' };
  const other: User = { id: 'user-b', name: 'Bob' };

  function makeRoom(mode: 'ring' | 'tournament' = 'ring') {
    const ri = seededRandomInt(3);
    return new TableRoom(newRoomState({ ...TABLES['haven-1']!, houseBot: undefined, mode }), {
      deck: () => shuffle(newDeck(), ri),
      salt: () => 'salt',
      commit: deckCommitment,
      random: seeded(11),
    });
  }
  const errors = (e: Effects) => e.out.filter((o) => o.msg.t === 'error').map((o) => o.msg.code);
  const bots = (room: TableRoom) => Object.values(room.state.seats).filter((s) => s.bot);

  async function run(room: TableRoom, from: number, until: number, act?: (now: number) => Promise<void>) {
    let now = from;
    for (let i = 0; i < 2000; i++) {
      const s = room.state;
      // The person acts as soon as it's their turn; bots act when their think time runs out.
      const turn = s.clock && s.hand && s.hand.phase !== 'complete' ? s.seats[s.clock.seat] : null;
      if (turn && !turn.bot && act) {
        now = Math.max(now, s.clock!.startedAt) + 500;
        await act(now);
        continue;
      }
      const next = Math.min(...[s.nextHandAt, s.clock?.deadline].filter((x): x is number => typeof x === 'number'));
      if (!Number.isFinite(next) || next > until) break;
      now = next;
      await room.alarm(now);
    }
    return now;
  }

  it('lets a seated player fill the table with bots who then play', async () => {
    const room = makeRoom();
    room.connect(me, 0);
    expect(errors(await room.message(me, { t: 'add_bot' }, 0))).toEqual(['not_seated']);
    await room.message(me, { t: 'sit', seat: 1, buyIn: 5_000 }, 0);
    await room.message(me, { t: 'add_bot' }, 0);
    await room.message(me, { t: 'add_bot' }, 0);
    expect(bots(room).map((b) => b.seat)).toEqual([2, 3]);
    expect(bots(room)[0]!.name).toMatch(/\(bot\)$/);

    let n = 0;
    await run(room, 0, 10 * 60_000, async (now) => {
      const h = room.state.hand!;
      await room.message(me, { t: 'action', actionId: `a-${String(++n).padStart(8, '0')}`, handId: h.handId, kind: 'check' }, now).then(async (e) => {
        // Alice checks when she can and folds to bets, so she lasts long enough to watch the bots.
        if (e.out.some((o) => o.msg.t === 'ack' && o.msg.ok === false)) await room.message(me, { t: 'action', actionId: `a-${String(++n).padStart(8, '0')}`, handId: h.handId, kind: 'fold' }, now);
      });
    });
    expect(room.state.handNo).toBeGreaterThan(20);
    // Busted bots buy back in, so they're all still there.
    expect(bots(room).length).toBe(2);
    expect(bots(room).every((b) => b.stack > 0)).toBe(true);
  }, 30_000);

  it('stops dealing and sends the bots home when the last person leaves', async () => {
    const room = makeRoom();
    room.connect(me, 0);
    await room.message(me, { t: 'sit', seat: 1, buyIn: 5_000 }, 0);
    await room.message(me, { t: 'add_bot' }, 0);
    await room.message(me, { t: 'add_bot' }, 0);
    await run(room, 0, 3_000); // a hand starts; bots act, Alice doesn't
    await room.message(me, { t: 'leave' }, 3_000);
    await run(room, 3_000, 10 * 60_000); // the hand finishes
    expect(Object.keys(room.state.seats)).toEqual([]);
    expect(room.state.nextHandAt).toBeNull();
  });

  it('does not let bots play on their own while the only person sits out', async () => {
    const room = makeRoom();
    room.connect(me, 0);
    await room.message(me, { t: 'sit', seat: 1, buyIn: 5_000 }, 0);
    await room.message(me, { t: 'sit_out' }, 0);
    await room.message(me, { t: 'add_bot' }, 0);
    await room.message(me, { t: 'add_bot' }, 0);
    await run(room, 0, 60_000);
    expect(room.state.handNo).toBe(0);
  });

  it('lets any seated player send a bot away, and refuses bots at tournament tables', async () => {
    const room = makeRoom();
    room.connect(me, 0);
    room.connect(other, 0);
    await room.message(me, { t: 'sit', seat: 1, buyIn: 5_000 }, 0);
    await room.message(other, { t: 'sit', seat: 5, buyIn: 5_000 }, 0);
    await room.message(me, { t: 'add_bot' }, 0);
    const botSeat = bots(room)[0]!.seat;
    expect(errors(await room.message(other, { t: 'remove_bot', seat: 1 }, 0))).toEqual(['not_a_bot']);
    await room.message(other, { t: 'remove_bot', seat: botSeat }, 0);
    expect(bots(room)).toEqual([]);

    const t = makeRoom('tournament');
    t.seatPlayers([{ userId: me.id, name: me.name, seat: 1, stack: 1000, bankMs: 0 }], 0);
    t.connect(me, 0);
    expect(errors(await t.message(me, { t: 'add_bot' }, 0))).toEqual(['not_allowed']);
  });
});

describe('house bot', () => {
  const people: User[] = ['ann', 'ben', 'cal', 'dee', 'eve'].map((n) => ({ id: `user-${n}`, name: n }));
  const makeRoom = (over: Partial<Parameters<typeof newRoomState>[0]> = {}) => {
    const ri = seededRandomInt(5);
    return new TableRoom(newRoomState({ ...TABLES['haven-1']!, ...over }), {
      deck: () => shuffle(newDeck(), ri),
      salt: () => 'salt',
      commit: deckCommitment,
      random: seeded(7),
    });
  };
  const bots = (room: TableRoom) => Object.values(room.state.seats).filter((s) => s.bot && !s.leaving);

  it('joins as soon as one person sits, so the game starts', async () => {
    const room = makeRoom();
    room.connect(people[0]!, 0);
    await room.message(people[0]!, { t: 'sit', seat: 1, buyIn: 5_000 }, 0);
    expect(bots(room)).toHaveLength(1);
    expect(room.state.nextHandAt).not.toBeNull();
  });

  it('stays for up to 3 people, then leaves when the 4th sits and comes back when people leave', async () => {
    const room = makeRoom();
    for (const [i, u] of people.slice(0, 3).entries()) {
      room.connect(u, 0);
      await room.message(u, { t: 'sit', seat: i * 3 + 1, buyIn: 5_000 }, 0);
    }
    expect(bots(room)).toHaveLength(1);
    room.connect(people[3]!, 0);
    await room.message(people[3]!, { t: 'sit', seat: 9, buyIn: 5_000 }, 0);
    expect(bots(room)).toHaveLength(0);
    // nobody can bring bots back while 4 people are playing
    const e = await room.message(people[0]!, { t: 'add_bot' }, 0);
    expect(e.out.some((o) => o.msg.t === 'error' && o.msg.code === 'not_allowed')).toBe(true);
    // the seat it used is free for another person
    expect(Object.values(room.state.seats).filter((s) => s.bot)).toHaveLength(0);
    // when people leave, a bot returns
    await room.message(people[3]!, { t: 'leave' }, 0);
    await room.message(people[2]!, { t: 'leave' }, 0);
    await room.message(people[1]!, { t: 'leave' }, 0);
    expect(bots(room)).toHaveLength(1);
  });

  it('is off at heads-up tables and when the setting is off', async () => {
    const hu = makeRoom({ ...TABLES['haven-hu']! });
    hu.connect(people[0]!, 0);
    await hu.message(people[0]!, { t: 'sit', seat: 1, buyIn: hu.state.config.minBuyIn }, 0);
    expect(bots(hu)).toHaveLength(0);
    const off = makeRoom({ houseBot: undefined });
    off.connect(people[0]!, 0);
    await off.message(people[0]!, { t: 'sit', seat: 1, buyIn: 5_000 }, 0);
    expect(bots(off)).toHaveLength(0);
  });
});

