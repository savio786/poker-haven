import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type Session } from '../lib/api';

export interface LevelInfo {
  level: number;
  smallBlind: number;
  bigBlind: number;
  ante: number;
  isBreak?: boolean;
  endsAt?: number | null;
}

export interface Standing {
  rank: number | null;
  userId: string;
  name: string;
  status: 'registered' | 'playing' | 'eliminated' | 'winner';
  stack: number | null;
  place: number | null;
}

export interface You {
  status: 'registered' | 'playing' | 'eliminated' | 'winner';
  place: number | null;
  tableId: string | null;
  seat: number | null;
  stack: number;
  rank: number | null;
}

export interface TournamentSummary {
  id: string;
  name: string;
  status: 'registering' | 'running' | 'finished' | 'cancelled';
  cancelReason: string | null;
  now: number;
  startsAt: number;
  regOpensAt: number;
  startingStack: number;
  tableSize: number;
  maxPlayers: number;
  lateRegLevels: number;
  lateRegOpen: boolean;
  entrants: number;
  remaining: number;
  averageStack: number;
  level: LevelInfo | null;
  nextLevel: LevelInfo | null;
  structure: (LevelInfo & { durationSec: number; isBreak: boolean })[];
  tables: { tableId: string; tableNo: number; players: number }[];
  finalTable: boolean;
  standings: Standing[];
  you: You | null;
}

export interface Knockout {
  place: number;
  of: number;
  knockedOutBy: string | null;
  winner?: boolean;
}

/**
 * Live tournament state: the summary (clock, players, standings) over the tournament socket,
 * plus personal events: where you're seated, table moves, your finishing place.
 */
export function useTournament(id: string, session: Session | null) {
  const [summary, setSummary] = useState<TournamentSummary | null>(null);
  const [you, setYou] = useState<You | null>(null);
  const [skew, setSkew] = useState(0);
  const [knockout, setKnockout] = useState<Knockout | null>(null);
  const [moveNotice, setMoveNotice] = useState<{ tableNo: number | null; at: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ws = useRef<WebSocket | null>(null);

  const refresh = useCallback(async () => {
    try {
      const s = await api<TournamentSummary>(`/tournaments/${encodeURIComponent(id)}`, { token: session?.token });
      setSummary(s);
      setSkew(s.now - Date.now());
      setYou(s.you);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id, session?.token]);

  useEffect(() => {
    void refresh();
    // Signed-out visitors (and a fallback if the socket drops) poll every 15 s.
    const poll = setInterval(refresh, 15_000);
    return () => clearInterval(poll);
  }, [refresh]);

  useEffect(() => {
    if (!session) return;
    let closed = false;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function connect() {
      try {
        const { ticket } = await api<{ ticket: string }>('/ws-ticket', { token: session!.token, body: { tournamentId: id } });
        if (closed) return;
        const proto = location.protocol === 'https:' ? 'wss' : 'ws';
        const sock = new WebSocket(`${proto}://${location.host}/api/v1/tournaments/${encodeURIComponent(id)}/ws?ticket=${encodeURIComponent(ticket)}`);
        ws.current = sock;
        sock.onopen = () => {
          retry = 0;
        };
        sock.onmessage = (ev) => {
          if (ev.data === 'pong') return;
          let m: Record<string, unknown>;
          try {
            m = JSON.parse(ev.data as string);
          } catch {
            return;
          }
          switch (m.t) {
            case 'summary': {
              const s = m as unknown as TournamentSummary;
              setSummary((prev) => ({ ...s, you: s.you ?? prev?.you ?? null }));
              setSkew(s.now - Date.now());
              if (s.you) setYou(s.you);
              break;
            }
            case 'you':
              setYou(m.you as You);
              break;
            case 'seated':
            case 'table_move':
              setYou((y) => ({ ...(y ?? { status: 'playing', place: null, stack: 0, rank: null }), status: 'playing', tableId: m.tableId as string, seat: m.seat as number }));
              if (m.t === 'table_move') setMoveNotice({ tableNo: (m.tableNo as number) ?? null, at: Date.now() });
              break;
            case 'eliminated':
              setKnockout(m as unknown as Knockout);
              setYou((y) => (y ? { ...y, status: m.winner ? 'winner' : 'eliminated', place: m.place as number, tableId: m.winner ? y.tableId : null } : y));
              break;
            case 'started':
            case 'tournament_end':
            case 'cancelled':
            case 'final_table':
              void refresh();
              break;
          }
        };
        sock.onclose = () => {
          if (closed) return;
          timer = setTimeout(connect, Math.min(8000, 500 * 2 ** retry++));
        };
      } catch {
        if (!closed) timer = setTimeout(connect, Math.min(8000, 500 * 2 ** retry++));
      }
    }
    void connect();
    const ping = setInterval(() => ws.current?.readyState === WebSocket.OPEN && ws.current.send('ping'), 25_000);
    return () => {
      closed = true;
      clearTimeout(timer);
      clearInterval(ping);
      ws.current?.close();
    };
  }, [id, session, refresh]);

  const register = useCallback(async () => {
    if (!session) return;
    try {
      const r = await api<{ ok: boolean; error?: string; tableId?: string }>(`/tournaments/${encodeURIComponent(id)}/register`, { token: session.token, body: {} });
      if (!r.ok) setError(r.error ?? 'could not register');
    } catch (e) {
      setError((e as Error).message);
    }
    await refresh();
  }, [id, session, refresh]);

  const unregister = useCallback(async () => {
    if (!session) return;
    try {
      await fetch(`/api/v1/tournaments/${encodeURIComponent(id)}/register`, { method: 'DELETE', headers: { authorization: `Bearer ${session.token}` } });
    } finally {
      await refresh();
    }
  }, [id, session, refresh]);

  return { summary, you, skew, knockout, clearKnockout: () => setKnockout(null), moveNotice, error, register, unregister, refresh };
}
