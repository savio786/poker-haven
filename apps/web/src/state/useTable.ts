import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { ActionType } from '@poker-haven/engine';
import { api, type Session } from '../lib/api';
import { play } from '../lib/sound';
import { initialTableState, reduce, type ServerMsg, type TableState } from './table';

export type Connection = 'connecting' | 'open' | 'reconnecting' | 'closed';

type Act = { type: 'msg'; msg: ServerMsg; now: number } | { type: 'reset' };

/** Sounds for a message, decided before it is applied so we can compare with the old state. */
function soundFor(s: TableState, m: ServerMsg) {
  switch (m.t) {
    case 'hole_cards':
      return play('deal');
    case 'street':
      return play('flip');
    case 'player_action':
      if (String(m.kind).includes('fold')) return play('fold');
      if (String(m.kind).includes('check')) return play('check');
      return play('chip');
    case 'action_request':
      if (m.seat === s.mySeat) return play('turn');
      return;
    case 'hand_end':
      if (s.mySeat !== null && (m.pots as { winners: { seat: number }[] }[]).some((p) => p.winners.some((w) => w.seat === s.mySeat))) play('win');
      return;
  }
}

export function useTable(tableId: string, session: Session) {
  const me = { userId: session.user.id, name: session.user.name };
  const [state, dispatch] = useReducer((s: TableState, a: Act) => (a.type === 'reset' ? initialTableState(me) : reduce(s, a.msg, a.now)), null, () => initialTableState(me));
  const [connection, setConnection] = useState<Connection>('connecting');
  const [pending, setPending] = useState(false);
  const ws = useRef<WebSocket | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    let closed = false;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function connect() {
      try {
        const { ticket } = await api<{ ticket: string }>('/ws-ticket', { token: session.token, body: { tableId } });
        if (closed) return;
        const proto = location.protocol === 'https:' ? 'wss' : 'ws';
        const sock = new WebSocket(`${proto}://${location.host}/api/v1/tables/${encodeURIComponent(tableId)}/ws?ticket=${encodeURIComponent(ticket)}`);
        ws.current = sock;
        sock.onopen = () => {
          retry = 0;
          setConnection('open');
          const last = stateRef.current.lastSeq;
          // First connect: full snapshot. Reconnect: ask only for what we missed.
          sock.send(JSON.stringify({ t: 'hello', ...(last > 0 ? { lastSeq: last } : {}) }));
        };
        sock.onmessage = (ev) => {
          if (ev.data === 'pong') return; // keep-alive reply, answered by the server without waking the table
          let msg: ServerMsg;
          try {
            msg = JSON.parse(ev.data as string) as ServerMsg;
          } catch {
            return;
          }
          if (msg.t === 'ack') setPending(false);
          soundFor(stateRef.current, msg);
          dispatch({ type: 'msg', msg, now: Date.now() });
        };
        sock.onclose = () => {
          if (closed) return;
          setConnection('reconnecting');
          timer = setTimeout(connect, Math.min(8000, 500 * 2 ** retry++));
        };
      } catch {
        if (closed) return;
        setConnection('reconnecting');
        timer = setTimeout(connect, Math.min(8000, 500 * 2 ** retry++));
      }
    }

    void connect();
    const ping = setInterval(() => ws.current?.readyState === WebSocket.OPEN && ws.current.send('ping'), 25_000);
    return () => {
      closed = true;
      clearTimeout(timer);
      clearInterval(ping);
      ws.current?.close();
      setConnection('closed');
      dispatch({ type: 'reset' });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tableId, session.token]);

  const send = useCallback((m: object) => {
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(m));
  }, []);

  const act = useCallback(
    (kind: ActionType, amount?: number) => {
      const hand = stateRef.current.hand;
      if (!hand) return;
      setPending(true);
      send({ t: 'action', actionId: crypto.randomUUID(), handId: hand.handId, kind, ...(amount !== undefined ? { amount } : {}) });
      setTimeout(() => setPending(false), 4000); // never leave buttons stuck if an ack is lost
    },
    [send],
  );

  return {
    state,
    connection,
    pending,
    act,
    sit: (seat: number, buyIn: number) => send({ t: 'sit', seat, buyIn }),
    leave: () => send({ t: 'leave' }),
    sitOut: () => send({ t: 'sit_out' }),
    sitIn: () => send({ t: 'sit_in' }),
    addBot: () => send({ t: 'add_bot' }),
    emote: (key: string) => send({ t: 'emote', key }),
    removeBot: (seat: number) => send({ t: 'remove_bot', seat }),
    show: () => state.hand && send({ t: 'show', handId: state.hand.handId }),
  };
}
