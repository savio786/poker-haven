/**
 * TableRoom: everything one live table does, with no Cloudflare APIs.
 * The TableDO feeds it events (connect, message, alarm) and carries out the
 * effects it returns (send messages, set the next alarm, save hand records).
 * Keeping it pure makes every rule here unit-testable with a fake clock.
 */
import {
  applyAction,
  applyTimeout,
  bankAfterAction,
  EngineError,
  nextButton,
  onDeadline,
  showCards,
  startHand,
  startTurn,
  topUpBank,
  viewFor,
  type ActionType,
  type BlindConfig,
  type Card,
  type HandState,
  type TimerConfig,
  type TurnClock,
} from '@poker-haven/engine';

/* ------------------------------------------------------------------ */
/* Types                                                                */
/* ------------------------------------------------------------------ */

export interface User {
  id: string;
  name: string;
}

export interface TableConfig {
  tableId: string;
  name: string;
  maxSeats: number;
  blinds: BlindConfig;
  minBuyIn: number;
  maxBuyIn: number;
  timer: TimerConfig;
  /** Top up each seated player's time bank every this many hands. */
  bankTopUpEveryHands: number;
  /** 0 = no bomb pots; otherwise every Nth hand is a bomb pot. */
  bombPotEvery: number;
  /** Bomb pot size in big blinds. */
  bombPotBBs: number;
  /** Pause before the next hand after a hand won without a showdown. */
  nextHandDelayMs: number;
  /** Longer pause after a showdown, so players can see the cards. */
  showdownDelayMs: number;
  /** Consecutive timeouts before a player is sat out automatically. */
  timeoutsBeforeSitOut: number;
  /** A player sitting out this long loses the seat (frees seats held by people who walked away). */
  sitOutLimitMs: number;
}

export interface SeatState {
  seat: number;
  userId: string;
  name: string;
  stack: number;
  sittingOut: boolean;
  /** Asked to leave during a hand: auto-folds, then leaves when the hand ends. */
  leaving: boolean;
  connected: boolean;
  bankMs: number;
  timeouts: number;
  /** When this player started sitting out; null while playing. */
  sittingOutSince?: number | null;
}

export interface ServerMsg {
  t: string;
  seq?: number;
  [key: string]: unknown;
}

/** A message for everyone (to = null) or one user. */
export interface Outbound {
  to: string | null;
  msg: ServerMsg;
}

export interface HandRecord {
  handId: string;
  tableId: string;
  handNo: number;
  buttonSeat: number;
  blinds: BlindConfig;
  bombPot: number;
  deckCommitment: string;
  deckReveal: string;
  board: Card[];
  potsJson: string;
  startedAt: number;
  endedAt: number;
  players: { userId: string; seat: number; startStack: number; endStack: number; holeCards: string; showed: boolean; net: number }[];
  actions: { seq: number; street: string; userId: string | null; type: string; amount: number; toAmount: number | null; msToAct: number | null; at: number }[];
}

interface Processed {
  actionId: string;
  userId: string;
  reply: ServerMsg;
}

export interface RoomState {
  config: TableConfig;
  seats: Record<number, SeatState>;
  button: number | null;
  handNo: number;
  hand: HandState | null;
  handStartedAt: number | null;
  deck: Card[] | null;
  salt: string | null;
  commitment: string | null;
  /** Per log entry seq: when it happened and how long the player took. */
  actionTimes: Record<number, { at: number; ms: number | null }>;
  clock: TurnClock | null;
  nextHandAt: number | null;
  handsUntilBomb: number;
  seq: number;
  /** Recent sequenced messages, for replay on reconnect. */
  buffer: { to: string | null; msg: ServerMsg }[];
  processed: Processed[];
  pendingRecords: HandRecord[];
}

export interface RoomDeps {
  deck(): Card[];
  salt(): string;
  commit(deck: Card[], salt: string): Promise<string>;
}

export interface Effects {
  out: Outbound[];
  /** When to wake the table next; null = no alarm needed. */
  alarmAt: number | null;
  records: HandRecord[];
}

export const BUFFER_SIZE = 200;
const PROCESSED_SIZE = 300;

export function newRoomState(config: TableConfig): RoomState {
  return {
    config,
    seats: {},
    button: null,
    handNo: 0,
    hand: null,
    handStartedAt: null,
    deck: null,
    salt: null,
    commitment: null,
    actionTimes: {},
    clock: null,
    nextHandAt: null,
    handsUntilBomb: config.bombPotEvery,
    seq: 0,
    buffer: [],
    processed: [],
    pendingRecords: [],
  };
}

const err = (code: string, message: string, extra: Record<string, unknown> = {}): ServerMsg => ({ t: 'error', code, message, ...extra });

/* ------------------------------------------------------------------ */
/* The room                                                             */
/* ------------------------------------------------------------------ */

export class TableRoom {
  private out: Outbound[] = [];
  private records: HandRecord[] = [];

  constructor(
    public state: RoomState,
    private deps: RoomDeps,
  ) {}

  /* ---------- entry points (each returns the effects to carry out) ---------- */

  connect(user: User, now: number): Effects {
    const seat = this.seatOf(user.id);
    if (seat && !seat.connected) {
      seat.connected = true;
      this.broadcast({ t: 'seat_update', status: 'reconnected', ...this.publicSeat(seat) });
    }
    return this.flush(now);
  }

  disconnect(user: User, now: number): Effects {
    const seat = this.seatOf(user.id);
    if (seat && seat.connected) {
      seat.connected = false;
      this.broadcast({ t: 'seat_update', status: 'disconnected', ...this.publicSeat(seat) });
    }
    return this.flush(now);
  }

  async message(user: User, raw: unknown, now: number): Promise<Effects> {
    const msg = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    switch (msg.t) {
      case 'hello':
        this.hello(user, msg.lastSeq, now);
        break;
      case 'sit':
        this.sit(user, msg.seat, msg.buyIn, now);
        break;
      case 'leave':
        this.leave(user, now);
        break;
      case 'sit_out':
      case 'sit_in':
        this.toggleSitOut(user, msg.t === 'sit_out', now);
        break;
      case 'action':
        this.action(user, msg, now);
        break;
      case 'show':
        this.show(user, msg.handId);
        break;
      case 'ping':
        this.send(user.id, { t: 'pong', ts: msg.ts ?? null, now }, false);
        break;
      default:
        this.send(user.id, err('bad_message', `unknown message type ${String(msg.t)}`), false);
    }
    this.removeAwayPlayers(now);
    await this.maybeStartHand(now);
    return this.flush(now);
  }

  async alarm(now: number): Promise<Effects> {
    const s = this.state;
    this.removeAwayPlayers(now);
    if (s.clock && now >= s.clock.deadline && s.hand && s.hand.phase !== 'complete') this.expire(now);
    await this.maybeStartHand(now);
    return this.flush(now);
  }

  /* ---------- messages ---------- */

  private hello(user: User, lastSeq: unknown, now: number) {
    const s = this.state;
    const oldest = s.buffer[0]?.msg.seq ?? s.seq + 1;
    if (typeof lastSeq === 'number' && Number.isInteger(lastSeq) && lastSeq >= oldest - 1 && lastSeq <= s.seq) {
      // Short gap: replay just what this user missed.
      const missed = s.buffer.filter((b) => (b.msg.seq ?? 0) > lastSeq && (b.to === null || b.to === user.id)).map((b) => b.msg);
      this.send(user.id, { t: 'replay', fromSeq: lastSeq, seq: s.seq, messages: missed }, false);
      return;
    }
    this.send(user.id, this.snapshot(user, now), false);
  }

  private sit(user: User, seatNo: unknown, buyIn: unknown, now: number) {
    const s = this.state;
    const c = s.config;
    if (this.seatOf(user.id)) return this.send(user.id, err('already_seated', 'you already have a seat'), false);
    if (typeof seatNo !== 'number' || !Number.isInteger(seatNo) || seatNo < 1 || seatNo > c.maxSeats) {
      return this.send(user.id, err('bad_seat', `seat must be 1-${c.maxSeats}`), false);
    }
    if (s.seats[seatNo]) return this.send(user.id, err('seat_taken', 'that seat is taken'), false);
    if (typeof buyIn !== 'number' || !Number.isInteger(buyIn) || buyIn < c.minBuyIn || buyIn > c.maxBuyIn) {
      return this.send(user.id, err('bad_buy_in', `buy-in must be ${c.minBuyIn}-${c.maxBuyIn}`), false);
    }
    const seat: SeatState = {
      seat: seatNo,
      userId: user.id,
      name: user.name,
      stack: buyIn,
      sittingOut: false,
      leaving: false,
      connected: true,
      bankMs: c.timer.initialBankMs,
      timeouts: 0,
    };
    s.seats[seatNo] = seat;
    this.broadcast({ t: 'seat_update', status: 'joined', ...this.publicSeat(seat) });
    this.scheduleNextHand(now, c.nextHandDelayMs);
  }

  private leave(user: User, now: number) {
    const seat = this.seatOf(user.id);
    if (!seat) return this.send(user.id, err('not_seated', 'you are not seated'), false);
    const hand = this.state.hand;
    const inLiveHand = hand && hand.phase !== 'complete' && hand.players.some((p) => p.seat === seat.seat && !p.folded);
    if (!inLiveHand) {
      this.removeSeat(seat, 'left');
      return;
    }
    seat.leaving = true;
    this.broadcast({ t: 'seat_update', status: 'leaving', ...this.publicSeat(seat) });
    if (hand.toAct === seat.seat) this.applyAndAnnounce(applyAction(hand, { seat: seat.seat, type: 'fold' }), now);
  }

  private toggleSitOut(user: User, out: boolean, now: number) {
    const seat = this.seatOf(user.id);
    if (!seat) return this.send(user.id, err('not_seated', 'you are not seated'), false);
    seat.sittingOut = out;
    seat.sittingOutSince = out ? (seat.sittingOutSince ?? now) : null;
    if (!out) seat.timeouts = 0;
    this.broadcast({ t: 'seat_update', status: out ? 'sitting_out' : 'sitting_in', ...this.publicSeat(seat) });
    if (!out) this.scheduleNextHand(now, this.state.config.nextHandDelayMs);
    // Sitting out on your turn means folding (or checking) now rather than waiting for the clock.
    const hand = this.state.hand;
    if (out && hand && hand.phase !== 'complete' && hand.toAct === seat.seat) this.applyAndAnnounce(applyTimeout(hand), now);
  }

  private action(user: User, msg: Record<string, unknown>, now: number) {
    const s = this.state;
    const actionId = msg.actionId;
    if (typeof actionId !== 'string' || actionId.length < 8 || actionId.length > 64) {
      return this.send(user.id, err('bad_action_id', 'actionId must be a unique string of 8-64 characters'), false);
    }
    // Idempotency: the same actionId always gets the same answer and never acts twice.
    const seen = s.processed.find((p) => p.actionId === actionId && p.userId === user.id);
    if (seen) return this.send(user.id, { ...seen.reply, duplicate: true }, false);

    const reply = (r: ServerMsg) => {
      s.processed.push({ actionId, userId: user.id, reply: r });
      if (s.processed.length > PROCESSED_SIZE) s.processed.splice(0, s.processed.length - PROCESSED_SIZE);
      this.send(user.id, r, false);
    };

    const seat = this.seatOf(user.id);
    if (!seat) return reply({ t: 'ack', actionId, ok: false, code: 'NOT_SEATED' });
    const hand = s.hand;
    if (!hand || hand.handId !== msg.handId || hand.phase === 'complete') return reply({ t: 'ack', actionId, ok: false, code: 'STALE_HAND' });

    let next: HandState;
    try {
      next = applyAction(hand, {
        seat: seat.seat,
        type: msg.kind as ActionType,
        ...(typeof msg.amount === 'number' ? { amount: msg.amount } : {}),
      });
    } catch (e) {
      if (e instanceof EngineError) return reply({ t: 'ack', actionId, ok: false, code: e.code, message: e.message });
      throw e;
    }
    if (s.clock?.seat === seat.seat) seat.bankMs = bankAfterAction(s.clock, seat.bankMs, now, s.config.timer);
    seat.timeouts = 0;
    reply({ t: 'ack', actionId, ok: true });
    this.applyAndAnnounce(next, now);
  }

  private show(user: User, handId: unknown) {
    const s = this.state;
    const seat = this.seatOf(user.id);
    const hand = s.hand;
    if (!seat || !hand || hand.handId !== handId) return this.send(user.id, err('cannot_show', 'nothing to show'), false);
    try {
      s.hand = showCards(hand, seat.seat);
    } catch (e) {
      if (e instanceof EngineError) return this.send(user.id, err('cannot_show', e.message), false);
      throw e;
    }
    const shown = s.hand.result!.shown.at(-1)!;
    this.broadcast({ t: 'shown', handId, seat: shown.seat, cards: shown.cards, handName: shown.handName });
  }

  /* ---------- hand lifecycle ---------- */

  private eligibleSeats(): SeatState[] {
    return Object.values(this.state.seats)
      .filter((x) => !x.sittingOut && !x.leaving && x.stack > 0)
      .sort((a, b) => a.seat - b.seat);
  }

  private scheduleNextHand(now: number, delay: number) {
    const s = this.state;
    const running = s.hand && s.hand.phase !== 'complete';
    if (running || s.nextHandAt !== null) return;
    if (this.eligibleSeats().length >= 2) s.nextHandAt = now + delay;
  }

  private async maybeStartHand(now: number) {
    const s = this.state;
    if (s.nextHandAt === null || now < s.nextHandAt) return;
    s.nextHandAt = null;
    if (s.hand && s.hand.phase !== 'complete') return;
    const players = this.eligibleSeats();
    if (players.length < 2) return;

    const c = s.config;
    s.handNo += 1;
    s.button = nextButton(players.map((p) => p.seat), s.button);
    if (c.bankTopUpEveryHands > 0 && s.handNo % c.bankTopUpEveryHands === 0) {
      for (const p of players) p.bankMs = topUpBank(p.bankMs, c.timer);
    }
    const bomb = c.bombPotEvery > 0 && s.handsUntilBomb === 0;
    s.handsUntilBomb = bomb ? c.bombPotEvery : Math.max(0, s.handsUntilBomb - 1);

    const deck = this.deps.deck();
    const salt = this.deps.salt();
    const commitment = await this.deps.commit(deck, salt);
    const handId = `${c.tableId}-${s.handNo}`;
    const hand = startHand({
      handId,
      seats: players.map((p) => ({ seat: p.seat, playerId: p.userId, stack: p.stack })),
      buttonSeat: s.button,
      blinds: c.blinds,
      deck,
      bombPot: bomb ? c.bombPotBBs * c.blinds.bigBlind : 0,
    });
    Object.assign(s, { deck, salt, commitment, handStartedAt: now, actionTimes: {} });

    this.broadcast({
      t: 'hand_start',
      handId,
      handNo: s.handNo,
      button: hand.buttonSeat,
      sbSeat: hand.sbSeat,
      bbSeat: hand.bbSeat,
      blinds: c.blinds,
      bombPot: hand.bombPot,
      deckCommitment: commitment,
      seats: hand.players.map((p) => ({ seat: p.seat, userId: p.playerId, stack: p.startStack })),
      handsUntilBomb: c.bombPotEvery > 0 ? s.handsUntilBomb : null,
    });
    for (const p of hand.players) this.send(p.playerId, { t: 'hole_cards', handId, seat: p.seat, cards: p.holeCards });

    const forced = hand.log.map((l) => ({ seat: l.seat, kind: l.type, amount: l.amount }));
    for (const l of hand.log) s.actionTimes[l.seq] = { at: now, ms: null };
    this.broadcast({ t: 'blinds_posted', handId, posts: forced });

    const empty: HandState = { ...hand, log: hand.log, board: [], phase: 'preflop' };
    s.hand = empty; // so the diff below announces a bomb pot's flop
    this.applyAndAnnounce(hand, now);
  }

  /** Swaps in a new hand state and tells everyone what changed. */
  private applyAndAnnounce(next: HandState, now: number) {
    const s = this.state;
    const prev = s.hand!;
    s.hand = next;
    const turnMs = s.clock ? now - s.clock.startedAt : null;

    for (const l of next.log.slice(prev.log.length)) {
      s.actionTimes[l.seq] = { at: now, ms: l.type.startsWith('timeout') ? null : turnMs };
      const p = next.players.find((x) => x.seat === l.seat)!;
      this.broadcast({
        t: 'player_action',
        handId: next.handId,
        seat: l.seat,
        kind: l.type,
        amount: l.amount,
        toAmount: l.toAmount ?? null,
        stack: p.stack,
        committed: p.committed,
        potTotal: potTotal(next),
      });
    }
    const streets = ['flop', 'turn', 'river'] as const;
    for (let n = prev.board.length; n < next.board.length; ) {
      const size = n === 0 ? 3 : 1;
      const street = streets[n === 0 ? 0 : n - 2]!;
      this.broadcast({ t: 'street', handId: next.handId, street, cards: next.board.slice(n, n + size), board: next.board.slice(0, n + size) });
      n += size;
    }

    if (next.phase === 'complete') {
      this.finishHand(now);
      return;
    }
    this.startTurnOrAutoAct(now);
  }

  private startTurnOrAutoAct(now: number) {
    const s = this.state;
    const hand = s.hand!;
    const seat = s.seats[hand.toAct!];
    // Players who are leaving or sitting out don't get a clock: act for them at once.
    if (!seat || seat.leaving || seat.sittingOut) {
      s.clock = null;
      this.applyAndAnnounce(applyTimeout(hand), now);
      return;
    }
    s.clock = startTurn(seat.seat, now, s.config.timer);
    const legal = viewFor(hand, seat.seat).legal;
    this.broadcast({ t: 'action_request', handId: hand.handId, seat: seat.seat, deadline: s.clock.deadline, bankMs: seat.bankMs, legal });
  }

  private expire(now: number) {
    const s = this.state;
    const clock = s.clock!;
    const seat = s.seats[clock.seat];
    if (!seat) return;
    const outcome = onDeadline(clock, seat.bankMs, now);
    if (outcome.kind === 'use_bank') {
      s.clock = outcome.clock;
      this.broadcast({ t: 'time_bank', handId: s.hand!.handId, seat: seat.seat, deadline: outcome.clock.deadline });
      return;
    }
    seat.bankMs = clock.usingBank ? 0 : seat.bankMs;
    seat.timeouts += 1;
    if (seat.timeouts >= s.config.timeoutsBeforeSitOut && !seat.sittingOut) {
      seat.sittingOut = true;
      seat.sittingOutSince = now;
      this.broadcast({ t: 'seat_update', status: 'sitting_out', reason: 'timeouts', ...this.publicSeat(seat) });
    }
    this.applyAndAnnounce(applyTimeout(s.hand!), now);
  }

  private finishHand(now: number) {
    const s = this.state;
    const hand = s.hand!;
    const result = hand.result!;
    s.clock = null;

    this.broadcast({
      t: 'hand_end',
      handId: hand.handId,
      showdown: result.showdown,
      refunds: result.refunds,
      pots: result.pots,
      shown: result.shown,
      finalStacks: result.finalStacks,
      board: hand.board,
      // Fairness check: SHA-256(deck.join('') + ':' + salt) must equal the commitment from hand_start.
      deck: s.deck,
      salt: s.salt,
    });

    this.records.push(this.buildRecord(now));

    for (const p of hand.players) {
      const seat = s.seats[p.seat];
      if (seat && seat.userId === p.playerId) seat.stack = result.finalStacks[p.seat]!;
    }
    for (const seat of Object.values(s.seats)) {
      if (seat.leaving) this.removeSeat(seat, 'left');
      else if (seat.stack === 0) this.removeSeat(seat, 'busted');
    }
    this.scheduleNextHand(now, result.showdown ? s.config.showdownDelayMs : s.config.nextHandDelayMs);
  }

  private buildRecord(now: number): HandRecord {
    const s = this.state;
    const hand = s.hand!;
    const r = hand.result!;
    const userBySeat = new Map(hand.players.map((p) => [p.seat, p.playerId]));
    return {
      handId: hand.handId,
      tableId: s.config.tableId,
      handNo: s.handNo,
      buttonSeat: hand.buttonSeat,
      blinds: hand.blinds,
      bombPot: hand.bombPot,
      deckCommitment: s.commitment!,
      deckReveal: `${s.deck!.join('')}:${s.salt}`,
      board: hand.board,
      potsJson: JSON.stringify({ refunds: r.refunds, pots: r.pots }),
      startedAt: s.handStartedAt!,
      endedAt: now,
      players: hand.players.map((p) => ({
        userId: p.playerId,
        seat: p.seat,
        startStack: p.startStack,
        endStack: r.finalStacks[p.seat]!,
        holeCards: p.holeCards.join(''),
        showed: r.shown.some((x) => x.seat === p.seat),
        net: r.finalStacks[p.seat]! - p.startStack,
      })),
      actions: hand.log.map((l) => ({
        seq: l.seq,
        street: l.street,
        userId: userBySeat.get(l.seat) ?? null,
        type: l.type,
        amount: l.amount,
        toAmount: l.toAmount ?? null,
        msToAct: s.actionTimes[l.seq]?.ms ?? null,
        at: s.actionTimes[l.seq]?.at ?? now,
      })),
    };
  }

  /** Frees seats held by players who have been sitting out too long (not mid-hand). */
  private removeAwayPlayers(now: number) {
    const s = this.state;
    const hand = s.hand;
    for (const seat of Object.values(s.seats)) {
      if (!seat.sittingOut) continue;
      seat.sittingOutSince ??= now;
      if (now - seat.sittingOutSince < s.config.sitOutLimitMs) continue;
      const inLiveHand = hand && hand.phase !== 'complete' && hand.players.some((p) => p.seat === seat.seat && !p.folded);
      if (!inLiveHand) this.removeSeat(seat, 'left');
    }
  }

  private removeSeat(seat: SeatState, status: 'left' | 'busted') {
    delete this.state.seats[seat.seat];
    this.broadcast({ t: 'seat_update', seat: seat.seat, userId: seat.userId, name: seat.name, status, stack: seat.stack });
  }

  /* ---------- views ---------- */

  private snapshot(user: User, now: number): ServerMsg {
    const s = this.state;
    const mine = this.seatOf(user.id);
    const c = s.config;
    return {
      t: 'welcome',
      seq: s.seq,
      now,
      you: { userId: user.id, seat: mine?.seat ?? null },
      table: {
        tableId: c.tableId,
        name: c.name,
        maxSeats: c.maxSeats,
        blinds: c.blinds,
        minBuyIn: c.minBuyIn,
        maxBuyIn: c.maxBuyIn,
        button: s.button,
        handsUntilBomb: c.bombPotEvery > 0 ? s.handsUntilBomb : null,
        nextHandAt: s.nextHandAt,
        seats: Object.values(s.seats).map((x) => this.publicSeat(x)),
      },
      hand: s.hand ? viewFor(s.hand, mine?.seat ?? null) : null,
      deckCommitment: s.hand ? s.commitment : null,
      turn: s.clock && s.hand?.phase !== 'complete' ? { seat: s.clock.seat, deadline: s.clock.deadline, usingBank: s.clock.usingBank } : null,
    };
  }

  private publicSeat(x: SeatState) {
    return { seat: x.seat, userId: x.userId, name: x.name, stack: x.stack, sittingOut: x.sittingOut, connected: x.connected, leaving: x.leaving };
  }

  private seatOf(userId: string): SeatState | undefined {
    return Object.values(this.state.seats).find((x) => x.userId === userId);
  }

  /* ---------- output ---------- */

  /** Sequenced messages go in the replay buffer; acks, errors and snapshots don't. */
  private send(to: string, msg: ServerMsg, sequenced = true) {
    if (sequenced) this.sequence(to, msg);
    this.out.push({ to, msg });
  }

  private broadcast(msg: ServerMsg) {
    this.sequence(null, msg);
    this.out.push({ to: null, msg });
  }

  private sequence(to: string | null, msg: ServerMsg) {
    const s = this.state;
    msg.seq = ++s.seq;
    s.buffer.push({ to, msg });
    if (s.buffer.length > BUFFER_SIZE) s.buffer.splice(0, s.buffer.length - BUFFER_SIZE);
  }

  private flush(_now: number): Effects {
    const s = this.state;
    const away = Object.values(s.seats)
      .filter((x) => x.sittingOut && typeof x.sittingOutSince === 'number')
      .map((x) => x.sittingOutSince! + s.config.sitOutLimitMs);
    const deadlines = [s.clock && s.hand?.phase !== 'complete' ? s.clock.deadline : null, s.nextHandAt, ...away].filter((x): x is number => x !== null);
    const effects: Effects = { out: this.out, alarmAt: deadlines.length ? Math.min(...deadlines) : null, records: this.records };
    this.out = [];
    this.records = [];
    return effects;
  }
}

function potTotal(h: HandState): number {
  return h.players.reduce((n, p) => n + p.totalCommitted, 0) + h.deadMoney;
}
