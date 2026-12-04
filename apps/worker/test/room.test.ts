import { describe, expect, it } from 'vitest';
import { deckCommitment, newDeck, seededRandomInt, shuffle, type ActionType } from '@poker-haven/engine';
import { BUFFER_SIZE, newRoomState, TableRoom, type Effects, type ServerMsg, type TableConfig, type User } from '../src/room.js';
import { TABLES } from '../src/tables.js';

const A: User = { id: 'user-a', name: 'Alice' };
const B: User = { id: 'user-b', name: 'Bob' };
const C: User = { id: 'user-c', name: 'Cara' };

let ids = 0;
const nextId = () => `action-${String(++ids).padStart(6, '0')}`;

function makeRoom(over: Partial<TableConfig> = {}) {
  const rand = seededRandomInt(42);
  const room = new TableRoom(newRoomState({ ...TABLES['haven-1']!, houseBot: undefined, ...over }), {
    deck: () => shuffle(newDeck(), rand),
    salt: () => 'test-salt',
    commit: deckCommitment,
  });
  return room;
}

/** Everything a given user would have received. */
const inbox = (e: Effects, u: User) => e.out.filter((o) => o.to === null || o.to === u.id).map((o) => o.msg);
const ofType = (msgs: ServerMsg[], t: string) => msgs.filter((m) => m.t === t);
const userOfSeat = (room: TableRoom, seat: number, users: User[]) => users.find((u) => u.id === room.state.seats[seat]!.userId)!;

async function seat(room: TableRoom, now: number, ...players: [User, number][]) {
  for (const [u, s] of players) {
    room.connect(u, now);
    await room.message(u, { t: 'sit', seat: s, buyIn: 5_000 }, now);
  }
}

/** Fires the alarm at the next scheduled moment and returns its effects. */
async function tick(room: TableRoom): Promise<{ effects: Effects; at: number }> {
  const s = room.state;
  const at = Math.min(...[s.nextHandAt, s.clock?.deadline].filter((x): x is number => typeof x === 'number'));
  return { effects: await room.alarm(at), at };
}

async function act(room: TableRoom, u: User, kind: ActionType, now: number, amount?: number, actionId = nextId()) {
  return room.message(u, { t: 'action', actionId, handId: room.state.hand!.handId, kind, ...(amount !== undefined ? { amount } : {}) }, now);
}

const toActUser = (room: TableRoom, users: User[]) => userOfSeat(room, room.state.hand!.toAct!, users);

describe('seating', () => {
  it('validates seat and buy-in', async () => {
    const room = makeRoom();
    const bad = async (msg: object) => ofType((await room.message(A, msg, 0)).out.map((o) => o.msg), 'error')[0]?.code;
    expect(await bad({ t: 'sit', seat: 0, buyIn: 5000 })).toBe('bad_seat');
    expect(await bad({ t: 'sit', seat: 10, buyIn: 5000 })).toBe('bad_seat');
    expect(await bad({ t: 'sit', seat: 1, buyIn: 100 })).toBe('bad_buy_in');
    expect(await bad({ t: 'sit', seat: 1, buyIn: 5000.5 })).toBe('bad_buy_in');
    expect(await bad({ t: 'sit', seat: 1, buyIn: 5000 })).toBeUndefined();
    expect(await bad({ t: 'sit', seat: 2, buyIn: 5000 })).toBe('already_seated');
    expect(ofType((await room.message(B, { t: 'sit', seat: 1, buyIn: 5000 }, 0)).out.map((o) => o.msg), 'error')[0]?.code).toBe('seat_taken');
  });

  it('starts a hand once two players are seated', async () => {
    const room = makeRoom();
    await seat(room, 0, [A, 1]);
    expect(room.state.nextHandAt).toBeNull();
    const e = await room.message(B, { t: 'sit', seat: 4, buyIn: 5000 }, 1000);
    expect(e.alarmAt).toBe(1000 + TABLES['haven-1']!.nextHandDelayMs);
    const { effects } = await tick(room);
    expect(ofType(inbox(effects, A), 'hand_start')).toHaveLength(1);
    expect(room.state.hand?.phase).toBe('preflop');
  });
});

describe('privacy', () => {
  it('sends each player only their own hole cards', async () => {
    const room = makeRoom();
    await seat(room, 0, [A, 1], [B, 2], [C, 3]);
    const { effects } = await tick(room);
    for (const u of [A, B, C]) {
      const mine = ofType(inbox(effects, u), 'hole_cards');
      expect(mine).toHaveLength(1);
      const p = room.state.hand!.players.find((x) => x.playerId === u.id)!;
      expect(mine[0]!.cards).toEqual(p.holeCards);
    }
    // Nothing broadcast to everyone contains anyone's hole cards.
    const publicText = JSON.stringify(effects.out.filter((o) => o.to === null));
    for (const p of room.state.hand!.players) expect(publicText).not.toContain(`"${p.holeCards[0]}","${p.holeCards[1]}"`);
  });

  it('a snapshot shows only the viewer\'s cards', async () => {
    const room = makeRoom();
    await seat(room, 0, [A, 1], [B, 2]);
    const { at } = await tick(room);
    const welcome = ofType((await room.message(A, { t: 'hello' }, at)).out.map((o) => o.msg), 'welcome')[0]!;
    const hand = welcome.hand as { players: { playerId: string; holeCards: unknown }[] };
    expect(hand.players.find((p) => p.playerId === A.id)!.holeCards).not.toBeNull();
    expect(hand.players.find((p) => p.playerId === B.id)!.holeCards).toBeNull();
    expect(JSON.stringify(welcome)).not.toContain('"deck"');
  });
});

describe('actions', () => {
  it('applies a valid action once, even if the same actionId arrives twice', async () => {
    const room = makeRoom();
    await seat(room, 0, [A, 1], [B, 2], [C, 3]);
    const { at } = await tick(room);
    const u = toActUser(room, [A, B, C]);
    const id = nextId();
    const first = await act(room, u, 'call', at + 100, undefined, id);
    expect(ofType(first.out.map((o) => o.msg), 'ack')[0]).toMatchObject({ ok: true, actionId: id });
    expect(ofType(first.out.map((o) => o.msg), 'player_action')).toHaveLength(1);
    const logLength = room.state.hand!.log.length;
    const again = await act(room, u, 'call', at + 200, undefined, id);
    expect(ofType(again.out.map((o) => o.msg), 'ack')[0]).toMatchObject({ ok: true, duplicate: true });
    expect(ofType(again.out.map((o) => o.msg), 'player_action')).toHaveLength(0);
    expect(room.state.hand!.log.length).toBe(logLength);
  });

  it('rejects out-of-turn actions, stale hands and bad ids', async () => {
    const room = makeRoom();
    await seat(room, 0, [A, 1], [B, 2], [C, 3]);
    const { at } = await tick(room);
    const notMe = [A, B, C].find((u) => u.id !== toActUser(room, [A, B, C]).id)!;
    const ack = async (e: Promise<Effects>) => ofType((await e).out.map((o) => o.msg), 'ack')[0];
    expect(await ack(act(room, notMe, 'call', at))).toMatchObject({ ok: false, code: 'NOT_YOUR_TURN' });
    expect(await ack(room.message(toActUser(room, [A, B, C]), { t: 'action', actionId: nextId(), handId: 'old', kind: 'call' }, at))).toMatchObject({ ok: false, code: 'STALE_HAND' });
    const badId = await room.message(A, { t: 'action', actionId: 'x', handId: room.state.hand!.handId, kind: 'call' }, at);
    expect(ofType(badId.out.map((o) => o.msg), 'error')[0]!.code).toBe('bad_action_id');
    expect(await ack(act(room, toActUser(room, [A, B, C]), 'raise', at, 150))).toMatchObject({ ok: false, code: 'ILLEGAL_AMOUNT' });
  });

  it('plays a hand through to the end and writes a hand record that matches the commitment', async () => {
    const room = makeRoom();
    await seat(room, 0, [A, 1], [B, 2]);
    let { at } = await tick(room);
    const start = ofType(room.state.buffer.map((b) => b.msg), 'hand_start').at(-1)!;
    const users = [A, B];
    let effects: Effects | null = null;
    while (room.state.hand!.phase !== 'complete') {
      at += 500;
      const u = toActUser(room, users);
      const legal = (room.state.hand!.currentBet - room.state.hand!.players.find((p) => p.playerId === u.id)!.committed) > 0 ? 'call' : 'check';
      effects = await act(room, u, legal, at);
    }
    const end = ofType(effects!.out.map((o) => o.msg), 'hand_end')[0]!;
    expect(end.showdown).toBe(true);
    expect(ofType(room.state.buffer.map((b) => b.msg), 'street').map((m) => m.street)).toEqual(['flop', 'turn', 'river']);
    expect(await deckCommitment(end.deck as never, end.salt as string)).toBe(start.deckCommitment);
    expect(effects!.records).toHaveLength(1);
    const rec = effects!.records[0]!;
    expect(rec.players.map((p) => p.userId).sort()).toEqual([A.id, B.id].sort());
    expect(rec.actions.some((a) => a.msToAct !== null)).toBe(true);
    expect(rec.players.reduce((n, p) => n + p.net, 0)).toBe(0);
    // Stacks carried back to the seats, next hand scheduled.
    expect(Object.values(room.state.seats).reduce((n, s) => n + s.stack, 0)).toBe(10_000);
    expect(room.state.nextHandAt).toBe(at + TABLES['haven-1']!.showdownDelayMs);
  });
});

describe('timer', () => {
  it('uses the time bank, then auto-folds, and sits out a player after repeated timeouts', async () => {
    const room = makeRoom({ timeoutsBeforeSitOut: 1 });
    await seat(room, 0, [A, 1], [B, 2], [C, 3]);
    await tick(room);
    const slow = toActUser(room, [A, B, C]);
    const slowSeat = room.state.seats[room.state.hand!.toAct!]!;
    const first = await tick(room);
    expect(ofType(first.effects.out.map((o) => o.msg), 'time_bank')).toHaveLength(1);
    const second = await tick(room);
    const msgs = second.effects.out.map((o) => o.msg);
    expect(ofType(msgs, 'player_action')[0]).toMatchObject({ kind: 'timeout_fold' });
    expect(ofType(msgs, 'seat_update')[0]).toMatchObject({ status: 'sitting_out', reason: 'timeouts', userId: slow.id });
    expect(slowSeat.bankMs).toBe(0);
  });

  it('acts at once for a player who is sitting out', async () => {
    const room = makeRoom();
    await seat(room, 0, [A, 1], [B, 2], [C, 3]);
    const { at } = await tick(room);
    // Seat 3 (big blind) sits out before its turn; when the action reaches it, it checks or folds immediately.
    const bb = userOfSeat(room, room.state.hand!.bbSeat, [A, B, C]);
    await room.message(bb, { t: 'sit_out' }, at);
    let now = at;
    while (room.state.hand!.phase === 'preflop') {
      const u = toActUser(room, [A, B, C]);
      expect(u.id).not.toBe(bb.id);
      await act(room, u, 'call', (now += 100));
    }
    const bbLog = room.state.hand!.log.filter((l) => l.seat === room.state.hand!.bbSeat && l.type.startsWith('timeout'));
    expect(bbLog).toHaveLength(1);
  });
});

describe('leaving and showing', () => {
  it('folds a player who leaves on their turn and frees the seat when the hand ends', async () => {
    const room = makeRoom();
    await seat(room, 0, [A, 1], [B, 2]);
    const { at } = await tick(room);
    const leaver = toActUser(room, [A, B]);
    const e = await room.message(leaver, { t: 'leave' }, at + 10);
    expect(room.state.hand!.phase).toBe('complete');
    expect(Object.values(room.state.seats).map((s) => s.userId)).toEqual([[A, B].find((u) => u !== leaver)!.id]);
    expect(ofType(e.out.map((o) => o.msg), 'seat_update').some((m) => m.status === 'left')).toBe(true);
    expect(room.state.nextHandAt).toBeNull(); // only one player left
  });

  it('lets a player show their cards after winning without a showdown', async () => {
    const room = makeRoom();
    await seat(room, 0, [A, 1], [B, 2]);
    const { at } = await tick(room);
    const folder = toActUser(room, [A, B]);
    const winner = [A, B].find((u) => u !== folder)!;
    await act(room, folder, 'fold', at + 10);
    const e = await room.message(winner, { t: 'show', handId: room.state.hand!.handId }, at + 20);
    const shown = ofType(e.out.map((o) => o.msg), 'shown')[0]!;
    expect(shown.cards).toEqual(room.state.hand!.players.find((p) => p.playerId === winner.id)!.holeCards);
    const twice = await room.message(winner, { t: 'show', handId: room.state.hand!.handId }, at + 30);
    expect(ofType(twice.out.map((o) => o.msg), 'error')[0]!.code).toBe('cannot_show');
  });
});

describe('players who walk away', () => {
  it('lose their seat after sitting out for the limit, but not before', async () => {
    const room = makeRoom({ sitOutLimitMs: 60_000 });
    await seat(room, 0, [A, 1], [B, 2], [C, 3]);
    const e = await room.message(C, { t: 'sit_out' }, 1_000);
    expect(e.alarmAt).toBeLessThanOrEqual(61_000);
    await room.alarm(30_000);
    expect(room.state.seats[3]).toBeDefined();
    const later = await room.alarm(61_000);
    expect(room.state.seats[3]).toBeUndefined();
    expect(later.out.map((o) => o.msg).some((m) => m.t === 'seat_update' && m.status === 'left' && m.userId === C.id)).toBe(true);
  });

  it('keep their seat if they sit back in', async () => {
    const room = makeRoom({ sitOutLimitMs: 60_000 });
    await seat(room, 0, [A, 1], [B, 2]);
    await room.message(B, { t: 'sit_out' }, 1_000);
    await room.message(B, { t: 'sit_in' }, 50_000);
    await room.alarm(200_000);
    expect(room.state.seats[2]).toBeDefined();
  });
});

describe('bomb pots', () => {
  it('runs every Nth hand as a bomb pot that starts on the flop', async () => {
    const room = makeRoom({ bombPotEvery: 2, bombPotBBs: 2 });
    await seat(room, 0, [A, 1], [B, 2]);
    const bombs: number[] = [];
    for (let h = 0; h < 6; h++) {
      const { effects, at } = await tick(room);
      const start = ofType(effects.out.map((o) => o.msg), 'hand_start')[0]!;
      bombs.push(start.bombPot as number);
      if (start.bombPot) expect(ofType(effects.out.map((o) => o.msg), 'street')[0]).toMatchObject({ street: 'flop' });
      // Finish the hand quickly: whoever acts folds.
      let now = at;
      while (room.state.hand!.phase !== 'complete') await act(room, toActUser(room, [A, B]), 'fold', (now += 10));
    }
    expect(bombs).toEqual([0, 0, 200, 0, 0, 200]);
  });
});

describe('reconnect', () => {
  it('replays only what this user missed, or sends a fresh snapshot if the gap is too old', async () => {
    const room = makeRoom();
    await seat(room, 0, [A, 1], [B, 2]);
    const { at } = await tick(room);
    const seqBefore = room.state.seq;
    await act(room, toActUser(room, [A, B]), 'call', at + 10);
    const r = (await room.message(B, { t: 'hello', lastSeq: seqBefore }, at + 20)).out[0]!.msg;
    expect(r.t).toBe('replay');
    const messages = r.messages as ServerMsg[];
    expect(messages.length).toBeGreaterThan(0);
    expect(messages.every((m) => (m.seq ?? 0) > seqBefore)).toBe(true);

    // Push the buffer past its limit, then a stale lastSeq gets a snapshot.
    for (let i = 0; i < BUFFER_SIZE + 5; i++) await room.message(A, { t: i % 2 ? 'sit_in' : 'sit_out' }, at + 30);
    const w = (await room.message(B, { t: 'hello', lastSeq: 1 }, at + 40)).out[0]!.msg;
    expect(w.t).toBe('welcome');
  });

  it('marks players disconnected and reconnected without touching their seat', async () => {
    const room = makeRoom();
    await seat(room, 0, [A, 1], [B, 2]);
    const d = room.disconnect(A, 5);
    expect(d.out[0]!.msg).toMatchObject({ t: 'seat_update', status: 'disconnected', seat: 1 });
    expect(room.state.seats[1]!.connected).toBe(false);
    const c = room.connect(A, 6);
    expect(c.out[0]!.msg).toMatchObject({ status: 'reconnected', seat: 1 });
  });
});

describe('tournament tables', () => {
  function tournamentRoom() {
    return makeRoom({ mode: 'tournament', tournamentId: 'wk1', tableId: 'wk1-t1', nextHandDelayMs: 1000, showdownDelayMs: 1000 });
  }
  const seatAll = (room: TableRoom, now: number, stacks: number[] = [10_000, 10_000, 10_000]) =>
    room.seatPlayers([A, B, C].slice(0, stacks.length).map((u, i) => ({ userId: u.id, name: u.name, seat: i + 1, stack: stacks[i]!, bankMs: 30_000 })), now);

  it('only the director seats players, and hands wait until the table is released', async () => {
    const room = tournamentRoom();
    const e = await room.message(A, { t: 'sit', seat: 1, buyIn: 5000 }, 0);
    expect(ofType(e.out.map((o) => o.msg), 'error')[0]!.code).toBe('not_allowed');
    seatAll(room, 0);
    expect(room.state.nextHandAt).toBeNull(); // held
    room.setLevel(1, { smallBlind: 50, bigBlind: 100, ante: 0 }, false, 0);
    const released = room.setHold(false, 'start', 0);
    expect(released.alarmAt).toBe(1000);
    await room.alarm(1000);
    expect(room.state.hand?.phase).toBe('preflop');
    expect(room.state.hand?.blinds.bigBlind).toBe(100);
  });

  it('reports each hand to the director and waits before dealing the next', async () => {
    const room = tournamentRoom();
    seatAll(room, 0, [10_000, 10_000, 300]);
    room.setLevel(3, { smallBlind: 100, bigBlind: 200, ante: 0 }, false, 0);
    room.setHold(false, 'start', 0);
    let { at } = await tick(room);
    let last: Effects | null = null;
    // The short stack shoves; the others call and check it down.
    while (room.state.hand!.phase !== 'complete') {
      const u = toActUser(room, [A, B, C]);
      const h = room.state.hand!;
      const me = h.players.find((p) => p.playerId === u.id)!;
      last = await act(room, u, u === C ? 'all_in' : me.committed < h.currentBet ? 'call' : 'check', (at += 50));
    }
    const report = last!.report!;
    expect(report).toMatchObject({ tableId: 'wk1-t1', level: 3 });
    expect(report.stacks.reduce((n, x) => n + x.stack, 0)).toBe(20_300);
    for (const b of report.busted) expect(room.state.seats[[A, B, C].findIndex((u) => u.id === b.userId) + 1]).toBeUndefined();
    expect(report.moveOrder).toEqual(report.stacks.map((x) => x.userId).sort((a, b) => report.moveOrder.indexOf(a) - report.moveOrder.indexOf(b)));
    expect(room.state.awaitingDirector).toBe(true);
    expect(room.state.nextHandAt).toBeNull();
    room.directorDone(at);
    expect(room.state.nextHandAt).toBe(at + 1000);
  });

  it('moves players off the table only between hands', async () => {
    const room = tournamentRoom();
    seatAll(room, 0);
    room.setHold(false, 'start', 0);
    const { at } = await tick(room);
    expect(room.removePlayers([A.id], at).removed).toEqual([]); // mid-hand: refused
    let now = at;
    while (room.state.hand!.phase !== 'complete') await act(room, toActUser(room, [A, B, C]), 'fold', (now += 10));
    const { removed, effects } = room.removePlayers([A.id], now);
    expect(removed).toEqual([{ userId: A.id, stack: expect.any(Number), bankMs: expect.any(Number) }]);
    expect(effects.out.map((o) => o.msg)).toContainEqual(expect.objectContaining({ t: 'seat_update', status: 'moved', userId: A.id }));
  });

  it('keeps dealing in players who sit out: they post blinds and fold', async () => {
    const room = tournamentRoom();
    seatAll(room, 0);
    await room.message(C, { t: 'sit_out' }, 0);
    room.setHold(false, 'start', 0);
    await tick(room);
    expect(room.state.hand!.players.map((p) => p.playerId)).toContain(C.id);
  });

  it('closes when the director breaks the table', async () => {
    const room = tournamentRoom();
    seatAll(room, 0);
    const e = room.close(5);
    expect(e.out.map((o) => o.msg)).toContainEqual(expect.objectContaining({ t: 'table_closed' }));
    room.setHold(false, 'x', 6);
    expect(room.state.nextHandAt).toBeNull();
  });
});
