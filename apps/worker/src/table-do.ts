import { DurableObject } from 'cloudflare:workers';
import { deckCommitment, randomSalt, shuffledDeck } from '@poker-haven/engine';
import { writeHands } from './hand-writer.js';
import { newRoomState, TableRoom, type Effects, type RoomState, type User } from './room.js';
import { TABLES } from './tables.js';
import type { Env } from './env.js';

const MAX_MESSAGE_BYTES = 4_096;
const RATE_LIMIT_PER_SEC = 20;

interface Attachment extends User {
  connectedAt: number;
}

/**
 * One Durable Object per table. It owns the sockets (hibernation API, so idle
 * tables cost nothing), the table clock (one alarm), and the saved state.
 */
export class TableDO extends DurableObject<Env> {
  private room: TableRoom | null = null;
  private rate = new Map<string, { windowStart: number; count: number }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Answer keep-alive pings without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  private async load(tableId: string): Promise<TableRoom> {
    if (this.room) return this.room;
    const config = TABLES[tableId];
    if (!config) throw new Error(`unknown table ${tableId}`);
    const saved = await this.ctx.storage.get<RoomState>('room');
    const state = saved ?? newRoomState(config);
    state.config = config; // pick up config changes on deploy
    if (!saved) await this.ctx.storage.put('tableId', tableId);
    this.room = new TableRoom(state, { deck: () => shuffledDeck(), salt: randomSalt, commit: deckCommitment });
    return this.room;
  }

  private async roomFromStorage(): Promise<TableRoom> {
    const tableId = await this.ctx.storage.get<string>('tableId');
    if (!tableId) throw new Error('table not initialised');
    return this.load(tableId);
  }

  /** The Worker has already checked the ticket; this receives the user in headers. */
  override async fetch(req: Request): Promise<Response> {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    const tableId = req.headers.get('x-table-id')!;
    const user: User = { id: req.headers.get('x-user-id')!, name: req.headers.get('x-user-name')! };
    const nonce = req.headers.get('x-ticket-nonce')!;
    const exp = Number(req.headers.get('x-ticket-exp'));
    const room = await this.load(tableId);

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
    const room = await this.roomFromStorage();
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
    const room = await this.roomFromStorage();
    await this.apply(room.disconnect(user, Date.now()));
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws, 1011);
  }

  override async alarm(): Promise<void> {
    const room = await this.roomFromStorage();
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

  /** Save first, then send: a crash between the two never loses an action players saw. */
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

    if (room.state.pendingRecords.length > 0) {
      try {
        await writeHands(this.env.DB, room.state.config, room.state.pendingRecords);
        room.state.pendingRecords = [];
        await this.ctx.storage.put('room', room.state);
      } catch (e) {
        // Kept in storage and retried after the next event.
        console.error('hand history write failed', e);
      }
    }
  }
}
