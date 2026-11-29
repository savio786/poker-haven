import { DurableObject } from 'cloudflare:workers';
import { DEFAULT_TIMER, secureRandomInt, type TimerConfig } from '@poker-haven/engine';
import { finishPlaces, planAfterHand, seatDraw, type Level, type Move } from './director.js';
import type { Env } from './env.js';
import type { HandReport, TableConfig, User } from './room.js';
import { awardTournament } from './rewards.js';
import { notifyResults } from './notify.js';

/* ------------------------------------------------------------------ */
/* Types                                                                */
/* ------------------------------------------------------------------ */

export interface TournamentMeta {
  id: string;
  name: string;
  startsAt: number;
  regOpensAt: number;
  startingStack: number;
  tableSize: number;
  maxPlayers: number;
  minPlayers: number;
  /** Late registration stays open through this level number (0 = none). */
  lateRegLevels: number;
  structure: Level[];
  timer?: TimerConfig;
  handDelayMs?: number;
  showdownDelayMs?: number;
}

type Status = 'registering' | 'running' | 'finished' | 'cancelled';

interface Entry {
  userId: string;
  name: string;
  status: 'registered' | 'playing' | 'eliminated' | 'winner';
  place: number | null;
  tableId: string | null;
  seat: number | null;
  stack: number;
  bankMs: number;
  registeredAt: number;
  /** Knockout bookkeeping: players out before this one's hand, how many went out in it, and the order within it. */
  outBefore?: number;
  groupSize?: number;
  groupOffset?: number;
}

interface TTable {
  tableId: string;
  tableNo: number;
  seats: Record<number, string>;
  closed: boolean;
}

interface TState {
  meta: TournamentMeta;
  status: Status;
  levelIndex: number;
  levelEndsAt: number | null;
  entries: Record<string, Entry>;
  tables: Record<string, TTable>;
  nextTableNo: number;
  remaining: number;
  totalEntrants: number;
  /** Players knocked out so far. */
  outCount: number;
  startedAt: number | null;
  finishedAt: number | null;
  finalTableAnnounced: boolean;
  cancelReason: string | null;
  summaryDirtyAt: number | null;
  lastSummaryAt: number;
}

export interface DirectorReply {
  /** Take these players off the reporting table (they were moved elsewhere). */
  removeUserIds: string[];
  /** Seat these players at the reporting table (moved in from a broken table). */
  seatHere: { userId: string; name: string; seat: number; stack: number; bankMs: number }[];
  hold: boolean;
  close: boolean;
}

const SUMMARY_EVERY_MS = 3_000;
const LEADERBOARD_SIZE = 50;

/* ------------------------------------------------------------------ */
/* The tournament director                                              */
/* ------------------------------------------------------------------ */

/**
 * One Durable Object per tournament: registration, the blind clock (alarms),
 * the seat draw, balancing and breaking tables, eliminations and results.
 * Tables are TableDOs it controls over RPC.
 */
export class TournamentDO extends DurableObject<Env> {
  private st: TState | null = null;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  /** Runs one operation at a time, so table reports, the clock and registrations never interleave. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async load(): Promise<TState | null> {
    if (!this.st) this.st = (await this.ctx.storage.get<TState>('state')) ?? null;
    return this.st;
  }

  private async save() {
    await this.ctx.storage.put('state', this.st!);
    await this.scheduleAlarm();
  }

  private async scheduleAlarm() {
    const s = this.st!;
    const times: number[] = [];
    if (s.status === 'registering') times.push(s.meta.startsAt);
    if (s.status === 'running' && s.levelEndsAt) times.push(s.levelEndsAt);
    if (s.summaryDirtyAt !== null) times.push(Math.max(s.summaryDirtyAt, s.lastSummaryAt + SUMMARY_EVERY_MS));
    if (times.length) await this.ctx.storage.setAlarm(Math.min(...times));
    else await this.ctx.storage.deleteAlarm();
  }

  private table(tableId: string) {
    return this.env.TABLE.get(this.env.TABLE.idFromName(tableId));
  }

  private level(): Level | null {
    const s = this.st!;
    return s.levelIndex >= 0 ? (s.meta.structure[Math.min(s.levelIndex, s.meta.structure.length - 1)] ?? null) : null;
  }

  private lateRegOpen(): boolean {
    const s = this.st!;
    const l = this.level();
    return s.status === 'running' && !!l && l.level <= s.meta.lateRegLevels && s.totalEntrants < s.meta.maxPlayers;
  }

  /* ---------- setup ---------- */

  /** Creates the tournament once; calling again is harmless (used by the weekly scheduler). */
  async init(meta: TournamentMeta): Promise<{ created: boolean }> {
    return this.serial(async () => {
      if (await this.load()) {
        await this.scheduleAlarm();
        return { created: false };
      }
      this.st = {
        meta,
        status: 'registering',
        levelIndex: -1,
        levelEndsAt: null,
        entries: {},
        tables: {},
        nextTableNo: 1,
        remaining: 0,
        totalEntrants: 0,
        outCount: 0,
        startedAt: null,
        finishedAt: null,
        finalTableAnnounced: false,
        cancelReason: null,
        summaryDirtyAt: null,
        lastSummaryAt: 0,
      };
      await this.save();
      return { created: true };
    });
  }

  /* ---------- registration ---------- */

  async register(user: User): Promise<{ ok: boolean; error?: string; tableId?: string }> {
    return this.serial(async () => {
      const s = await this.load();
      if (!s) return { ok: false, error: 'unknown tournament' };
      const now = Date.now();
      const existing = s.entries[user.id];
      if (existing && existing.status !== 'eliminated') return { ok: true, tableId: existing.tableId ?? undefined };
      if (existing) return { ok: false, error: 'you have already played in this tournament (freezeout: no re-entry)' };

      if (s.status === 'registering') {
        if (now < s.meta.regOpensAt) return { ok: false, error: 'registration is not open yet' };
        if (Object.keys(s.entries).length >= s.meta.maxPlayers) return { ok: false, error: 'the tournament is full' };
        s.entries[user.id] = this.newEntry(user, 'registered', now);
        await this.env.DB.prepare(
          `INSERT INTO tournament_entries (tournament_id, user_id, status, registered_at) VALUES (?1, ?2, 'registered', ?3)
           ON CONFLICT(tournament_id, user_id) DO UPDATE SET status = 'registered', registered_at = excluded.registered_at`,
        ).bind(s.meta.id, user.id, now).run();
        this.markDirty(now);
        await this.save();
        return { ok: true };
      }

      if (!this.lateRegOpen()) return { ok: false, error: s.status === 'running' ? 'late registration has closed' : `the tournament is ${s.status}` };
      // Late registration: seat at the shortest table with room, or open a new one.
      const entry = this.newEntry(user, 'playing', now);
      s.entries[user.id] = entry;
      s.totalEntrants += 1;
      s.remaining += 1;
      this.recomputePlaces(); // a bigger field pushes earlier knockouts down
      const open = Object.values(s.tables).filter((t) => !t.closed && Object.keys(t.seats).length < s.meta.tableSize);
      const target = open.length
        ? open.reduce((a, b) => (Object.keys(b.seats).length < Object.keys(a.seats).length ? b : a))
        : await this.openTable();
      const free = Array.from({ length: s.meta.tableSize }, (_, i) => i + 1).filter((n) => !target.seats[n]);
      const seat = free[secureRandomInt(free.length)]!;
      target.seats[seat] = user.id;
      Object.assign(entry, { tableId: target.tableId, seat });
      await this.table(target.tableId).seatPlayers([{ userId: user.id, name: user.name, seat, stack: entry.stack, bankMs: entry.bankMs }]);
      await this.env.DB.prepare(
        `INSERT INTO tournament_entries (tournament_id, user_id, status, table_id, seat, registered_at) VALUES (?1, ?2, 'playing', ?3, ?4, ?5)
         ON CONFLICT(tournament_id, user_id) DO UPDATE SET status = 'playing', table_id = excluded.table_id, seat = excluded.seat`,
      ).bind(s.meta.id, user.id, target.tableId, seat, now).run();
      this.sendTo(user.id, { t: 'seated', tableId: target.tableId, seat });
      this.markDirty(now);
      await this.save();
      return { ok: true, tableId: target.tableId };
    });
  }

  /** Admin edits before the start (name, time, format, blind structure). */
  async update(patch: Partial<Omit<TournamentMeta, 'id'>>): Promise<{ ok: boolean; error?: string }> {
    return this.serial(async () => {
      const s = await this.load();
      if (!s) return { ok: false, error: 'unknown tournament' };
      if (s.status !== 'registering') return { ok: false, error: 'only tournaments that have not started can be edited' };
      const registered = Object.values(s.entries).filter((e) => e.status === 'registered').length;
      if (patch.maxPlayers !== undefined && patch.maxPlayers < registered) return { ok: false, error: `${registered} are already registered` };
      s.meta = { ...s.meta, ...patch, id: s.meta.id };
      if (patch.startingStack !== undefined) for (const e of Object.values(s.entries)) e.stack = patch.startingStack;
      this.markDirty(Date.now());
      await this.save();
      return { ok: true };
    });
  }

  async unregister(user: User): Promise<{ ok: boolean; error?: string }> {
    return this.serial(async () => {
      const s = await this.load();
      if (!s) return { ok: false, error: 'unknown tournament' };
      if (s.status !== 'registering') return { ok: false, error: 'the tournament has started' };
      if (!s.entries[user.id]) return { ok: true };
      delete s.entries[user.id];
      await this.env.DB.prepare(`UPDATE tournament_entries SET status = 'unregistered' WHERE tournament_id = ?1 AND user_id = ?2`).bind(s.meta.id, user.id).run();
      this.markDirty(Date.now());
      await this.save();
      return { ok: true };
    });
  }

  private newEntry(user: User, status: Entry['status'], now: number): Entry {
    const s = this.st!;
    return {
      userId: user.id, name: user.name, status, place: null, tableId: null, seat: null,
      stack: s.meta.startingStack, bankMs: (s.meta.timer ?? DEFAULT_TIMER).initialBankMs, registeredAt: now,
    };
  }

  /* ---------- tables ---------- */

  private tableConfig(tableId: string, tableNo: number): TableConfig {
    const s = this.st!;
    const l = this.level() ?? s.meta.structure[0]!;
    return {
      tableId,
      name: `${s.meta.name} · Table ${tableNo}`,
      maxSeats: s.meta.tableSize,
      blinds: { smallBlind: l.smallBlind, bigBlind: l.bigBlind, ante: l.ante },
      minBuyIn: 0,
      maxBuyIn: 0,
      timer: s.meta.timer ?? DEFAULT_TIMER,
      bankTopUpEveryHands: 0,
      bombPotEvery: 0,
      bombPotBBs: 0,
      nextHandDelayMs: s.meta.handDelayMs ?? 2_500,
      showdownDelayMs: s.meta.showdownDelayMs ?? 5_000,
      timeoutsBeforeSitOut: 2,
      sitOutLimitMs: 1e12,
      mode: 'tournament',
      tournamentId: s.meta.id,
      tournamentName: s.meta.name,
      tableNo,
    };
  }

  private async openTable(): Promise<TTable> {
    const s = this.st!;
    const tableNo = s.nextTableNo++;
    const tableId = `${s.meta.id}-t${tableNo}`;
    const t: TTable = { tableId, tableNo, seats: {}, closed: false };
    s.tables[tableId] = t;
    const stub = this.table(tableId);
    await stub.initTournamentTable(this.tableConfig(tableId, tableNo));
    const l = this.level();
    if (l) {
      await stub.setLevel(l.level, { smallBlind: l.smallBlind, bigBlind: l.bigBlind, ante: l.ante }, false);
      if (!l.isBreak) await stub.setHold(false, 'start');
    }
    await this.env.DB.prepare(
      `INSERT OR IGNORE INTO tables (id, kind, tournament_id, table_no, seats, status, created_at) VALUES (?1, 'tournament', ?2, ?3, ?4, 'running', ?5)`,
    ).bind(tableId, s.meta.id, tableNo, s.meta.tableSize, Date.now()).run();
    return t;
  }

  /* ---------- the clock ---------- */

  override async alarm(): Promise<void> {
    await this.serial(async () => {
      const s = await this.load();
      if (!s) return;
      const now = Date.now();
      if (s.status === 'registering' && now >= s.meta.startsAt) await this.start(now);
      else if (s.status === 'running' && s.levelEndsAt !== null && now >= s.levelEndsAt) await this.nextLevel(now);
      if (s.summaryDirtyAt !== null && now >= s.lastSummaryAt + SUMMARY_EVERY_MS) this.broadcastSummary(now);
      await this.save();
    });
  }

  private async start(now: number) {
    const s = this.st!;
    const entrants = Object.values(s.entries).filter((e) => e.status === 'registered');
    if (entrants.length < s.meta.minPlayers) {
      await this.cancelNow(`only ${entrants.length} registered; ${s.meta.minPlayers} needed`);
      return;
    }
    s.status = 'running';
    s.startedAt = now;
    s.levelIndex = 0;
    const first = this.level()!;
    s.levelEndsAt = now + first.durationSec * 1000;
    s.totalEntrants = entrants.length;
    s.remaining = entrants.length;

    const draw = seatDraw(entrants, s.meta.tableSize, secureRandomInt);
    const byTable = new Map<number, typeof draw>();
    for (const a of draw) byTable.set(a.tableNo, [...(byTable.get(a.tableNo) ?? []), a]);
    for (const [, list] of [...byTable.entries()].sort((a, b) => a[0] - b[0])) {
      const t = await this.openTableHeld();
      for (const a of list) {
        const e = s.entries[a.userId]!;
        Object.assign(e, { status: 'playing', tableId: t.tableId, seat: a.seat });
        t.seats[a.seat] = a.userId;
      }
      await this.table(t.tableId).seatPlayers(list.map((a) => ({ userId: a.userId, name: a.name, seat: a.seat, stack: s.meta.startingStack, bankMs: s.entries[a.userId]!.bankMs })));
    }
    // Everyone is seated: start the clock on every table at once.
    for (const t of this.openTables()) {
      await this.table(t.tableId).setLevel(first.level, { smallBlind: first.smallBlind, bigBlind: first.bigBlind, ante: first.ante }, false);
      await this.table(t.tableId).setHold(false, 'start');
    }

    const stmts = [
      this.env.DB.prepare(`UPDATE tournaments SET status = ?2, started_at = ?3, current_level = 1 WHERE id = ?1`).bind(s.meta.id, s.meta.lateRegLevels > 0 ? 'late_reg' : 'running', now),
      ...entrants.map((e) => this.env.DB.prepare(`UPDATE tournament_entries SET status = 'playing', table_id = ?3, seat = ?4 WHERE tournament_id = ?1 AND user_id = ?2`).bind(s.meta.id, e.userId, e.tableId, e.seat)),
    ];
    await this.batch(stmts);
    for (const e of entrants) this.sendTo(e.userId, { t: 'seated', tableId: e.tableId, seat: e.seat });
    this.broadcast({ t: 'started' });
    this.broadcastSummary(now);
  }

  /** Opens a table and leaves it held (used at the start so every table begins together). */
  private async openTableHeld(): Promise<TTable> {
    const s = this.st!;
    const tableNo = s.nextTableNo++;
    const tableId = `${s.meta.id}-t${tableNo}`;
    const t: TTable = { tableId, tableNo, seats: {}, closed: false };
    s.tables[tableId] = t;
    await this.table(tableId).initTournamentTable(this.tableConfig(tableId, tableNo));
    await this.env.DB.prepare(
      `INSERT OR IGNORE INTO tables (id, kind, tournament_id, table_no, seats, status, created_at) VALUES (?1, 'tournament', ?2, ?3, ?4, 'running', ?5)`,
    ).bind(tableId, s.meta.id, tableNo, s.meta.tableSize, Date.now()).run();
    return t;
  }

  private openTables(): TTable[] {
    return Object.values(this.st!.tables).filter((t) => !t.closed);
  }

  private async nextLevel(now: number) {
    const s = this.st!;
    const prev = this.level();
    if (s.levelIndex < s.meta.structure.length - 1) s.levelIndex += 1;
    const l = this.level()!;
    s.levelEndsAt = now + l.durationSec * 1000;
    const blinds = { smallBlind: l.smallBlind, bigBlind: l.bigBlind, ante: l.ante };
    for (const t of this.openTables()) {
      const stub = this.table(t.tableId);
      if (l.isBreak) {
        await stub.setHold(true, 'break');
      } else {
        await stub.setLevel(l.level, blinds, true);
        if (prev?.isBreak) await stub.setHold(false, 'break over');
      }
    }
    const lateRegJustClosed = prev && prev.level <= s.meta.lateRegLevels && l.level > s.meta.lateRegLevels;
    await this.env.DB.prepare(
      `UPDATE tournaments SET current_level = ?2${lateRegJustClosed ? ", status = 'running'" : ''} WHERE id = ?1`,
    ).bind(s.meta.id, l.level).run();
    this.broadcast({ t: l.isBreak ? 'break' : 'level', level: l.level, blinds, endsAt: s.levelEndsAt, lateRegOpen: this.lateRegOpen() });
    this.broadcastSummary(now);
  }

  /* ---------- after each hand ---------- */

  async reportHand(r: HandReport): Promise<DirectorReply> {
    return this.serial(async () => {
      const s = await this.load();
      const none: DirectorReply = { removeUserIds: [], seatHere: [], hold: true, close: false };
      if (!s) return { ...none, close: true };
      const t = s.tables[r.tableId];
      if (!t || t.closed) return { ...none, close: true };
      if (s.status !== 'running') return none;
      const now = Date.now();

      for (const x of r.stacks) {
        const e = s.entries[x.userId];
        if (e && e.tableId === r.tableId) Object.assign(e, { stack: x.stack, bankMs: x.bankMs });
      }

      // Knockouts, in finishing order.
      const busted = r.busted.filter((b) => s.entries[b.userId]?.status === 'playing');
      if (busted.length) {
        // Places come from knockout order, so they stay right if late registration grows the field.
        const offsets = finishPlaces(busted, busted.length);
        const outBefore = s.outCount;
        s.outCount += busted.length;
        const stmts: D1PreparedStatement[] = [];
        for (const o of offsets) {
          const e = s.entries[o.userId]!;
          if (e.seat !== null && t.seats[e.seat] === e.userId) delete t.seats[e.seat];
          Object.assign(e, { status: 'eliminated', stack: 0, tableId: null, seat: null, outBefore, groupSize: busted.length, groupOffset: o.place });
          const p = { userId: e.userId, place: this.placeOf(e) };
          e.place = p.place;
          s.remaining -= 1;
          const by = busted.find((b) => b.userId === p.userId)?.knockedOutBy ?? null;
          stmts.push(
            this.env.DB.prepare(
              `UPDATE tournament_entries SET status = 'eliminated', finish_position = ?3, eliminated_at = ?4, eliminated_by_user_id = ?5, eliminated_in_hand_id = ?6
               WHERE tournament_id = ?1 AND user_id = ?2`,
            ).bind(s.meta.id, p.userId, p.place, now, by, r.handId),
          );
          this.sendTo(p.userId, { t: 'eliminated', place: p.place, of: s.totalEntrants, knockedOutBy: by ? (s.entries[by]?.name ?? null) : null });
        }
        await this.batch(stmts);
        this.broadcast({ t: 'players_left', remaining: s.remaining, entrants: s.totalEntrants });
      }

      if (s.remaining <= 1) {
        await this.finish(now);
        this.markDirty(now);
        return { ...none, hold: true };
      }

      // Balance tables / break a table.
      const plan = planAfterHand(
        this.openTables().map((x) => ({ tableId: x.tableId, tableNo: x.tableNo, seats: x.seats, free: x.tableId === r.tableId || Object.keys(x.seats).length < 2 })),
        r.tableId,
        r.moveOrder,
        s.meta.tableSize,
        secureRandomInt,
      );
      const reply: DirectorReply = { removeUserIds: [], seatHere: [], hold: !!this.level()?.isBreak, close: false };
      await this.applyMoves(plan.moves, r.tableId, reply);
      if (plan.breakTableId) {
        s.tables[plan.breakTableId]!.closed = true;
        await this.env.DB.prepare(`UPDATE tables SET status = 'broken', closed_at = ?2 WHERE id = ?1`).bind(plan.breakTableId, now).run();
        if (plan.breakTableId === r.tableId) reply.close = true;
        else await this.table(plan.breakTableId).close();
      }
      if (this.openTables().length === 1 && !s.finalTableAnnounced) {
        s.finalTableAnnounced = true;
        this.broadcast({ t: 'final_table', tableId: this.openTables()[0]!.tableId });
      }
      this.markDirty(now);
      await this.save();
      return reply;
    });
  }

  private async applyMoves(moves: Move[], reportingTableId: string, reply: DirectorReply) {
    const s = this.st!;
    if (!moves.length) return;
    // Take players off idle source tables first (the reporting table removes its own).
    const fromIdle = new Map<string, string[]>();
    for (const m of moves) if (m.fromTableId !== reportingTableId) fromIdle.set(m.fromTableId, [...(fromIdle.get(m.fromTableId) ?? []), m.userId]);
    for (const [tableId, ids] of fromIdle) {
      const removed = await this.table(tableId).removePlayers(ids);
      for (const x of removed) Object.assign(s.entries[x.userId]!, { stack: x.stack, bankMs: x.bankMs });
    }
    const byDest = new Map<string, Move[]>();
    for (const m of moves) {
      byDest.set(m.toTableId, [...(byDest.get(m.toTableId) ?? []), m]);
      const from = s.tables[m.fromTableId]!;
      const fromSeat = Object.entries(from.seats).find(([, u]) => u === m.userId)?.[0];
      if (fromSeat !== undefined) delete from.seats[Number(fromSeat)];
      s.tables[m.toTableId]!.seats[m.toSeat] = m.userId;
      if (m.fromTableId === reportingTableId) reply.removeUserIds.push(m.userId);
    }
    const stmts: D1PreparedStatement[] = [];
    for (const [tableId, list] of byDest) {
      const players = list.map((m) => {
        const e = s.entries[m.userId]!;
        Object.assign(e, { tableId, seat: m.toSeat });
        stmts.push(this.env.DB.prepare(`UPDATE tournament_entries SET table_id = ?3, seat = ?4 WHERE tournament_id = ?1 AND user_id = ?2`).bind(s.meta.id, m.userId, tableId, m.toSeat));
        return { userId: m.userId, name: e.name, seat: m.toSeat, stack: e.stack, bankMs: e.bankMs };
      });
      // Never call back into the table that is waiting on this reply: it seats them itself.
      if (tableId === reportingTableId) reply.seatHere.push(...players);
      else await this.table(tableId).seatPlayers(players);
      for (const p of players) this.sendTo(p.userId, { t: 'table_move', tableId, seat: p.seat, tableNo: s.tables[tableId]!.tableNo });
    }
    await this.batch(stmts);
  }

  private placeOf(e: Entry): number {
    return this.st!.totalEntrants - e.outBefore! - e.groupSize! + e.groupOffset!;
  }

  private recomputePlaces() {
    for (const e of Object.values(this.st!.entries)) if (e.status === 'eliminated' && e.outBefore !== undefined) e.place = this.placeOf(e);
  }

  private async finish(now: number) {
    const s = this.st!;
    // Final places for everyone knocked out (late registration may have moved them).
    this.recomputePlaces();
    await this.batch(
      Object.values(s.entries)
        .filter((e) => e.status === 'eliminated')
        .map((e) => this.env.DB.prepare(`UPDATE tournament_entries SET finish_position = ?3 WHERE tournament_id = ?1 AND user_id = ?2`).bind(s.meta.id, e.userId, e.place)),
    );
    const winner = Object.values(s.entries).find((e) => e.status === 'playing');
    if (winner) {
      Object.assign(winner, { status: 'winner', place: 1 });
      await this.env.DB.prepare(`UPDATE tournament_entries SET status = 'winner', finish_position = 1 WHERE tournament_id = ?1 AND user_id = ?2`).bind(s.meta.id, winner.userId).run();
      this.sendTo(winner.userId, { t: 'eliminated', place: 1, of: s.totalEntrants, knockedOutBy: null, winner: true });
    }
    s.status = 'finished';
    s.finishedAt = now;
    s.levelEndsAt = null;
    for (const t of this.openTables()) {
      t.closed = true;
      await this.table(t.tableId).setHold(true, 'tournament over');
    }
    await this.env.DB.prepare(`UPDATE tournaments SET status = 'finished', finished_at = ?2 WHERE id = ?1`).bind(s.meta.id, now).run();
    await this.env.DB.prepare(`UPDATE tables SET status = 'closed', closed_at = ?2 WHERE tournament_id = ?1 AND status = 'running'`).bind(s.meta.id, now).run();
    this.broadcast({ t: 'tournament_end', standings: this.standings(20) });
    // Prizes and result notices. If this fails, the cron picks it up (awarding runs only once either way).
    try {
      const r = await awardTournament(this.env, s.meta.id);
      if (r) await notifyResults(this.env, s.meta.id, r.name, r.seasonName, r.awards);
    } catch (e) {
      console.error('awarding prizes failed; the cron will retry', e);
    }
  }

  async cancel(reason: string): Promise<{ ok: boolean; error?: string }> {
    return this.serial(async () => {
      const s = await this.load();
      if (!s) return { ok: false, error: 'unknown tournament' };
      if (s.status === 'finished' || s.status === 'cancelled') return { ok: false, error: `already ${s.status}` };
      await this.cancelNow(reason);
      await this.save();
      return { ok: true };
    });
  }

  private async cancelNow(reason: string) {
    const s = this.st!;
    s.status = 'cancelled';
    s.cancelReason = reason;
    s.levelEndsAt = null;
    for (const t of this.openTables()) {
      t.closed = true;
      await this.table(t.tableId).close();
    }
    await this.env.DB.prepare(`UPDATE tournaments SET status = 'cancelled' WHERE id = ?1`).bind(s.meta.id).run();
    this.broadcast({ t: 'cancelled', reason });
  }

  /* ---------- views ---------- */

  private standings(limit: number) {
    const s = this.st!;
    const live = Object.values(s.entries).filter((e) => e.status === 'playing').sort((a, b) => b.stack - a.stack);
    const done = Object.values(s.entries).filter((e) => e.status === 'eliminated' || e.status === 'winner').sort((a, b) => a.place! - b.place!);
    const winner = done.filter((e) => e.status === 'winner');
    const out = done.filter((e) => e.status !== 'winner');
    const row = (e: Entry, rank: number) => ({ rank, userId: e.userId, name: e.name, status: e.status, stack: e.status === 'playing' ? e.stack : null, place: e.place });
    if (s.status === 'registering') {
      // Before the start: everyone registered, in sign-up order.
      return Object.values(s.entries).sort((a, b) => a.registeredAt - b.registeredAt).slice(0, limit).map((e, i) => row(e, i + 1));
    }
    return [...winner.map((e) => row(e, 1)), ...live.map((e, i) => row(e, i + 1)), ...out.map((e) => row(e, e.place!))].slice(0, limit);
  }

  async summary(userId: string | null): Promise<unknown> {
    const s = await this.load();
    if (!s) return null;
    return this.buildSummary(userId, Date.now());
  }

  async leaderboard(): Promise<unknown> {
    const s = await this.load();
    if (!s) return null;
    return { standings: this.standings(10_000) };
  }

  private buildSummary(userId: string | null, now: number) {
    const s = this.st!;
    const l = this.level();
    const next = s.levelIndex >= 0 ? s.meta.structure.slice(s.levelIndex + 1).find((x) => !x.isBreak) : s.meta.structure[0];
    const live = Object.values(s.entries).filter((e) => e.status === 'playing');
    const registered = Object.values(s.entries).filter((e) => e.status === 'registered').length;
    const me = userId ? s.entries[userId] : undefined;
    let rank: number | null = null;
    if (me?.status === 'playing') rank = live.filter((e) => e.stack > me.stack).length + 1;
    return {
      id: s.meta.id,
      name: s.meta.name,
      status: s.status,
      cancelReason: s.cancelReason,
      now,
      startsAt: s.meta.startsAt,
      regOpensAt: s.meta.regOpensAt,
      startingStack: s.meta.startingStack,
      tableSize: s.meta.tableSize,
      maxPlayers: s.meta.maxPlayers,
      lateRegLevels: s.meta.lateRegLevels,
      lateRegOpen: this.lateRegOpen(),
      entrants: s.status === 'registering' ? registered : s.totalEntrants,
      remaining: s.status === 'registering' ? registered : s.remaining,
      averageStack: live.length ? Math.round(live.reduce((n, e) => n + e.stack, 0) / live.length) : s.meta.startingStack,
      level: l ? { level: l.level, smallBlind: l.smallBlind, bigBlind: l.bigBlind, ante: l.ante, isBreak: l.isBreak, endsAt: s.levelEndsAt } : null,
      nextLevel: next ? { level: next.level, smallBlind: next.smallBlind, bigBlind: next.bigBlind, ante: next.ante } : null,
      structure: s.meta.structure,
      tables: this.openTables().map((t) => ({ tableId: t.tableId, tableNo: t.tableNo, players: Object.keys(t.seats).length })),
      finalTable: s.finalTableAnnounced,
      standings: this.standings(LEADERBOARD_SIZE),
      you: me ? { status: me.status, place: me.place, tableId: me.tableId, seat: me.seat, stack: me.stack, rank } : null,
    };
  }

  /* ---------- tournament sockets ---------- */

  override async fetch(req: Request): Promise<Response> {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    const userId = req.headers.get('x-user-id')!;
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [userId]);
    pair[1].serializeAttachment({ userId });
    if (await this.load()) pair[1].send(JSON.stringify({ t: 'summary', ...this.buildSummary(userId, Date.now()) }));
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  override async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    if (typeof data !== 'string' || data.length > 1024) return;
    const { userId } = ws.deserializeAttachment() as { userId: string };
    let msg: { t?: string } = {};
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    if (msg.t === 'hello' && (await this.load())) ws.send(JSON.stringify({ t: 'summary', ...this.buildSummary(userId, Date.now()) }));
  }

  override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    try {
      ws.close(code === 1005 ? 1000 : code, 'closing');
    } catch {
      /* already closed */
    }
  }

  private sendTo(userId: string, msg: object) {
    const text = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets(userId)) {
      try {
        ws.send(text);
      } catch {
        /* closing */
      }
    }
  }

  private broadcast(msg: object) {
    const text = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(text);
      } catch {
        /* closing */
      }
    }
  }

  /** Summaries are throttled to one every few seconds; each player also gets their own rank. */
  private markDirty(now: number) {
    const s = this.st!;
    if (now - s.lastSummaryAt >= SUMMARY_EVERY_MS) this.broadcastSummary(now);
    else s.summaryDirtyAt ??= now;
  }

  private broadcastSummary(now: number) {
    const s = this.st!;
    s.lastSummaryAt = now;
    s.summaryDirtyAt = null;
    const text = JSON.stringify({ t: 'summary', ...this.buildSummary(null, now) });
    // Ranks computed once, not per socket.
    const live = Object.values(s.entries).filter((e) => e.status === 'playing').sort((a, b) => b.stack - a.stack);
    const rank = new Map(live.map((e, i) => [e.userId, i + 1]));
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(text);
        const { userId } = ws.deserializeAttachment() as { userId: string };
        const me = s.entries[userId];
        if (me) ws.send(JSON.stringify({ t: 'you', you: { status: me.status, place: me.place, tableId: me.tableId, seat: me.seat, stack: me.stack, rank: rank.get(userId) ?? null } }));
      } catch {
        /* closing */
      }
    }
  }

  private async batch(stmts: D1PreparedStatement[]) {
    for (let i = 0; i < stmts.length; i += 50) await this.env.DB.batch(stmts.slice(i, i + 50));
  }
}
