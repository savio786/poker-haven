import { DurableObject } from 'cloudflare:workers';
import { deckCommitment, randomSalt, shuffledDeck, type BlindConfig } from '@poker-haven/engine';
import { writeHands } from './hand-writer.js';
import { newRoomState, TableRoom, type Effects, type HandReport, type RoomState, type TableConfig, type User } from './room.js';
import { TABLES } from './tables.js';
import type { Env } from './env.js';

const MAX_MESSAGE_BYTES = 4_096;
const RATE_LIMIT_PER_SEC = 20;

interface Attachment extends User {
  connectedAt: number;
}

type SeatIn = { userId: string; name: string; seat: number; stack: number; bankMs: number };

/**
 * One Durable Object per table (ring game or tournament). It owns the sockets
 * (hibernation API, so idle tables cost nothing), the table clock (one alarm), and the saved state.
 * Tournament tables are created and controlled by their TournamentDO over RPC.
 */
export class TableDO extends DurableObject<Env> {
  private room: TableRoom | null = null;
  private rate = new Map<string, { windowStart: number; count: number }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Answer keep-alive pings without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  private makeRoom(state: RoomState): TableRoom {
    this.room = new TableRoom(state, { deck: () => shuffledDeck(), salt: randomSalt, commit: deckCommitment });
    return this.room;
  }

  /** Ring tables come from the TABLES list; tournament tables from what initTournamentTable saved. */
  private async load(tableId?: string): Promise<TableRoom> {
    if (this.room) return this.room;
    const saved = await this.ctx.storage.get<RoomState>('room');
    if (saved) {
      const fixed = TABLES[saved.config.tableId];
      if (fixed) saved.config = fixed; // pick up ring-table config changes on deploy
      return this.makeRoom(saved);
    }
    const id = tableId ?? (await this.ctx.storage.get<string>('tableId'));
    const config = id ? TABLES[id] : undefined;
    if (!config) throw new Error(`unknown table ${id}`);
    await this.ctx.storage.put('tableId', config.tableId);
    return this.makeRoom(newRoomState(config));
  }

  /* ---------- sockets ---------- */

  /** The Worker has already checked the ticket; this receives the user in headers. */
  override async fetch(req: Request): Promise<Response> {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    const tableId = req.headers.get('x-table-id')!;
    const user: User = { id: req.headers.get('x-user-id')!, name: req.headers.get('x-user-name')!, frame: req.headers.get('x-user-frame') ?? 'none', avatar: req.headers.get('x-user-avatar') || null };
    const nonce = req.headers.get('x-ticket-nonce')!;
    const exp = Number(req.headers.get('x-ticket-exp'));
    let room: TableRoom;
    try {
      room = await this.load(tableId);
    } catch {
      return new Response('no such table', { status: 404 });
    }

    // Tickets are single-use: remember each nonce until it would have expired anyway.
    const used = (await this.ctx.storage.get<Record<string, number>>('nonces')) ?? {};
    const nowSec = Math.floor(Date.now() / 1000);
    for (const [n, e] of Object.entries(used)) if (e < nowSec) delete used[n];
    if (used[nonce]) return new Response('ticket already used', { status: 401 });
    used[nonce] = exp;
    await this.ctx.storage.put('nonces', used);

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server, [user.id]);
    server.serializeAttachment({ ...user, connectedAt: Date.now() } satisfies Attachment);
    await this.apply(room.connect(user, Date.now()));
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const user = ws.deserializeAttachment() as Attachment;
    if (typeof data !== 'string' || data.length > MAX_MESSAGE_BYTES) {
      ws.send(JSON.stringify({ t: 'error', code: 'bad_message', message: 'text messages under 4 KB only' }));
      return;
    }
    if (!this.allow(user.id)) {
      ws.send(JSON.stringify({ t: 'error', code: 'rate_limited', message: 'slow down' }));
      return;
    }
    let msg: unknown;
    try {
      msg = JSON.parse(data);
    } catch {
      ws.send(JSON.stringify({ t: 'error', code: 'bad_json', message: 'messages must be JSON' }));
      return;
    }
    const room = await this.load();
    await this.apply(await room.message(user, msg, Date.now()));
  }

  override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    const user = ws.deserializeAttachment() as Attachment;
    try {
      ws.close(code === 1005 ? 1000 : code, 'closing');
    } catch {
      /* already closed */
    }
    const stillOpen = this.ctx.getWebSockets(user.id).some((s) => s !== ws && s.readyState === WebSocket.OPEN);
    if (stillOpen) return;
    const room = await this.load();
    await this.apply(room.disconnect(user, Date.now()));
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws, 1011);
  }

  override async alarm(): Promise<void> {
    const room = await this.load();
    await this.apply(await room.alarm(Date.now()));
  }

  private allow(userId: string): boolean {
    const now = Date.now();
    const r = this.rate.get(userId);
    if (!r || now - r.windowStart > 1_000) {
      this.rate.set(userId, { windowStart: now, count: 1 });
      return true;
    }
    r.count += 1;
    return r.count <= RATE_LIMIT_PER_SEC;
  }

  /* ---------- tips and gifts (the Worker has already taken the coins) ---------- */

  /** Is this person at the table (watching or seated), and is the other one seated here? */
  async presence(userId: string, otherId?: string): Promise<{ here: boolean; otherSeated: boolean; otherBot: boolean; name: string | null }> {
    const room = await this.load();
    const here = this.ctx.getWebSockets(userId).some((w) => w.readyState === WebSocket.OPEN);
    const other = otherId ? Object.values(room.state.seats).find((x) => x.userId === otherId) : undefined;
    const me = Object.values(room.state.seats).find((x) => x.userId === userId);
    return { here, otherSeated: !!other, otherBot: !!other?.bot, name: me?.name ?? null };
  }

  /** Show a tip or gift to everyone at the table. Not part of the hand log. */
  async fx(event: { kind: 'tip' | 'gift'; fromId: string; from: string; toId?: string; gift?: string; amount?: number }): Promise<void> {
    const msg = JSON.stringify({ t: 'fx', id: crypto.randomUUID(), at: Date.now(), ...event });
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.send(msg); } catch { /* closing */ }
    }
  }

  /* ---------- tournament director RPC ---------- */

  /** Player-made tables: the Worker sends the settings before the first socket connects. Idempotent. */
  async initCustomTable(config: TableConfig): Promise<void> {
    if (this.room || (await this.ctx.storage.get('room'))) return;
    await this.ctx.storage.put('tableId', config.tableId);
    const room = this.makeRoom(newRoomState(config));
    await this.ctx.storage.put('room', room.state);
  }

  async initTournamentTable(config: TableConfig): Promise<void> {
    if (this.room || (await this.ctx.storage.get('room'))) return;
    await this.ctx.storage.put('tableId', config.tableId);
    const room = this.makeRoom(newRoomState(config));
    await this.ctx.storage.put('room', room.state);
  }

  async seatPlayers(players: SeatIn[]): Promise<void> {
    const room = await this.load();
    const effects = room.seatPlayers(players, Date.now());
    this.markConnected(room, players.map((p) => p.userId));
    await this.apply(effects);
  }

  async removePlayers(userIds: string[]): Promise<{ userId: string; stack: number; bankMs: number }[]> {
    const room = await this.load();
    const { removed, effects } = room.removePlayers(userIds, Date.now());
    await this.apply(effects);
    return removed;
  }

  async setLevel(level: number, blinds: BlindConfig, topUpBanks: boolean): Promise<void> {
    const room = await this.load();
    await this.apply(room.setLevel(level, blinds, topUpBanks, Date.now()));
  }

  async setHold(hold: boolean, reason: string): Promise<void> {
    const room = await this.load();
    await this.apply(room.setHold(hold, reason, Date.now()));
  }

  async close(): Promise<void> {
    const room = await this.load();
    await this.apply(room.close(Date.now()));
  }

  async status() {
    return (await this.load()).status();
  }

  /** Players already watching this table (e.g. waiting for a move) show as connected when seated. */
  private markConnected(room: TableRoom, userIds: string[]) {
    for (const id of userIds) {
      if (this.ctx.getWebSockets(id).length === 0) continue;
      const seat = Object.values(room.state.seats).find((x) => x.userId === id);
      if (seat) seat.connected = true;
    }
  }

  /** After a tournament hand: tell the director, then do what it says. */
  private async reportToDirector(report: HandReport) {
    const room = this.room!;
    const tid = room.state.config.tournamentId!;
    try {
      const reply = await this.env.TOURNAMENT.get(this.env.TOURNAMENT.idFromName(tid)).reportHand(report);
      const now = Date.now();
      if (reply.removeUserIds.length) await this.apply(room.removePlayers(reply.removeUserIds, now).effects);
      if (reply.seatHere.length) {
        const e = room.seatPlayers(reply.seatHere, now);
        this.markConnected(room, reply.seatHere.map((p) => p.userId));
        await this.apply(e);
      }
      await this.apply(room.directorDone(Date.now(), { hold: reply.hold, close: reply.close }));
    } catch (e) {
      console.error('director report failed; carrying on', e);
      await this.apply(room.directorDone(Date.now()));
    }
  }

  /* ---------- effects ---------- */

  /** Save first, then send: a crash between the two never loses an action players saw. */
  /** Tells the lobby who is sitting here (only when the seats actually change). */
  private lastPresence = '';
  private async writePresence(room: TableRoom): Promise<void> {
    const seats = Object.values(room.state.seats)
      .sort((a, b) => a.seat - b.seat)
      .map((x) => ({ seat: x.seat, userId: x.userId, name: x.name, bot: !!x.bot, avatar: x.avatar ?? null, stack: x.stack }));
    const sig = JSON.stringify(seats.map((x) => [x.seat, x.userId, x.avatar]));
    if (sig === this.lastPresence) return;
    this.lastPresence = sig;
    try {
      await this.env.DB.prepare(
        `INSERT INTO table_presence (table_id, seats_json, hand_no, updated_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (table_id) DO UPDATE SET seats_json = ?2, hand_no = ?3, updated_at = ?4`,
      ).bind(room.state.config.tableId, JSON.stringify(seats), room.state.handNo, Date.now()).run();
    } catch (e) {
      this.lastPresence = '';
      console.warn('presence write failed', e);
    }
  }

  private async apply(effects: Effects): Promise<void> {
    const room = this.room!;
    room.state.pendingRecords.push(...effects.records);
    await this.ctx.storage.put('room', room.state);

    for (const { to, msg } of effects.out) {
      const text = JSON.stringify(msg);
      for (const ws of to === null ? this.ctx.getWebSockets() : this.ctx.getWebSockets(to)) {
        try {
          ws.send(text);
        } catch {
          /* socket closing; it will resync on reconnect */
        }
      }
    }

    if (effects.alarmAt === null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(effects.alarmAt);

    // Hand history first, so the director's knockout records can point at the hand.
    if (room.state.pendingRecords.length > 0) {
      try {
        await writeHands(this.env.DB, room.state.config, room.state.pendingRecords);
        room.state.pendingRecords = [];
        await this.ctx.storage.put('room', room.state);
      } catch (e) {
        console.error('hand history write failed', e);
      }
    }

    if (room.state.config.mode !== 'tournament') this.ctx.waitUntil(this.writePresence(room));
    if (effects.report) await this.reportToDirector(effects.report);
  }
}
