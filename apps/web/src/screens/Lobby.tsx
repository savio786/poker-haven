import { useEffect, useState } from 'react';
import { api, type LobbyTable, type Session } from '../lib/api';
import { useMe } from '../lib/me';
import { Page } from '../components/TopNav';
import { AuthCard } from './Auth';
import { chips } from '../state/table';
import { ChipStack } from '../components/art';
import { countdown, useClock } from './TournamentScreen';

interface TournamentRow {
  id: string;
  name: string;
  status: 'scheduled' | 'registering' | 'late_reg' | 'running' | 'finished' | 'cancelled';
  starts_at: number;
  reg_opens_at: number;
  starting_stack: number;
  max_players: number;
  entrants: number;
  my_status: string | null;
}

function TournamentList({ session }: { session: Session | null }) {
  const [rows, setRows] = useState<TournamentRow[] | null>(null);
  const [skew, setSkew] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const now = useClock() + skew;
  const load = () =>
    api<{ tournaments: TournamentRow[]; now: number }>('/tournaments', { token: session?.token })
      .then((r) => {
        setRows(r.tournaments);
        setSkew(r.now - Date.now());
      })
      .catch(() => setRows([]));
  useEffect(() => {
    void load();
    const id = setInterval(load, 20_000);
    return () => clearInterval(id);
  }, [session?.token]); // eslint-disable-line react-hooks/exhaustive-deps

  async function register(id: string) {
    if (!session) return;
    setBusy(id);
    try {
      await api(`/tournaments/${id}/register`, { token: session.token, body: {} });
    } catch {
      /* the details page shows the reason */
    }
    await load();
    setBusy(null);
  }

  if (!rows) return null;
  return (
    <section className="fade-up w-full">
      <h2 className="mb-3 font-display text-3xl text-gold-300">Tournaments</h2>
      {rows.length === 0 && <p className="rounded-2xl border border-white/10 bg-black/30 p-5 text-cream/75">The next weekly tournament appears here a week before it starts (Saturdays, 8 PM Eastern).</p>}
      <div className="grid gap-4 md:grid-cols-2">
        {rows.map((t) => {
          const running = t.status === 'running' || t.status === 'late_reg';
          const mine = t.my_status && t.my_status !== 'unregistered';
          return (
            <div key={t.id} className="relative overflow-hidden rounded-2xl border border-gold-500/50 bg-gradient-to-br from-[#5a0f26] via-[#3a0812] to-[#1c040b] p-5 shadow-xl">
              <div className="absolute -right-6 -top-6 opacity-80"><ChipStack amount={100_000} size={3} /></div>
              <span className={`inline-block rounded-full px-2.5 py-0.5 font-display text-sm tracking-wider text-white ${running ? 'bg-magenta' : t.status === 'registering' ? 'bg-[#1f7d45]' : 'bg-black/60'}`}>
                {t.status === 'late_reg' ? 'Running · late reg open' : t.status === 'registering' ? 'Registering' : t.status[0]!.toUpperCase() + t.status.slice(1)}
              </span>
              <h3 className="mt-2 pr-16 font-display text-3xl leading-none text-cream">{t.name}</h3>
              <p className="mt-1 text-sm text-cream/70">
                {new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(t.starts_at)}
                {' · '}Free · {chips(t.starting_stack)} chips · {t.entrants}/{t.max_players} players
              </p>
              {t.status === 'registering' && (
                <p className="mt-3 font-display text-2xl text-gold-300">Starts in {countdown(t.starts_at - now)}</p>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                {session && t.status === 'registering' && !mine && (
                  <button type="button" disabled={busy === t.id || now < t.reg_opens_at} className="btn btn-gold px-5 py-2 text-xl" onClick={() => register(t.id)}>Register free</button>
                )}
                {mine && t.status === 'registering' && <span className="rounded-xl bg-[#1f7d45]/80 px-3 py-2 font-semibold text-white">✓ Registered</span>}
                <a href={`#/t/${t.id}`} className="btn btn-dark px-5 py-2 text-xl">{running && mine ? 'Go to my table' : running ? 'Watch / late register' : 'Details'}</a>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function Lobby({ onJoin }: { onJoin: (tableId: string) => void }) {
  const { session } = useMe();
  const [tables, setTables] = useState<LobbyTable[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ tables: LobbyTable[] }>('/tables').then((r) => setTables(r.tables)).catch(() => setError('Could not load tables. Is the server running?'));
  }, []);

  return (
    <Page>
      <div className="flex flex-col items-center gap-8 py-4">
        <div className="text-center">
          <h1 className="font-display text-6xl leading-none text-cream drop-shadow-[0_4px_8px_rgba(0,0,0,0.7)] sm:text-7xl">
            <span className="text-gold-400">POKER</span> HAVEN
          </h1>
          <p className="mt-2 text-lg text-cream/85">Texas Hold'em with friends. Weekly tournaments. Play chips only, never real money.</p>
        </div>

        {!session ? (
          <AuthCard initialMode="register" />
        ) : (
          <section className="fade-up w-full">
            <h2 className="mb-3 font-display text-3xl text-gold-300">Choose a table</h2>
            {error && <p className="text-red-300">{error}</p>}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {[...tables].sort((a, b) => Number(!!b.practice) - Number(!!a.practice)).map((t) => (
                <button
                  key={t.tableId}
                  type="button"
                  onClick={() => onJoin(t.tableId)}
                  className={`group relative overflow-hidden rounded-2xl border p-5 text-left shadow-xl transition hover:-translate-y-0.5 hover:border-gold-300 ${t.practice ? 'border-[#5fe39a]/60 bg-gradient-to-b from-[#0f5e35] to-[#072a18] sm:col-span-2 lg:col-span-1' : 'border-gold-500/40 bg-gradient-to-b from-[#6a0b1f] to-[#2a0710]'}`}
                >
                  <div className={`absolute -right-8 -top-8 h-28 w-40 rounded-[50%] opacity-60 ring-4 ring-gold-500/40 ${t.practice ? 'bg-[radial-gradient(ellipse,#2fae63,#0b4a26)]' : 'bg-[radial-gradient(ellipse,#c8213f,#6a0b1f)]'}`} />
                  <div className="relative">
                    <div className="font-display text-2xl text-cream">{t.name}</div>
                    <div className="mt-1 text-cream/75">
                      Blinds <b className="text-gold-300">{chips(t.blinds.smallBlind)}/{chips(t.blinds.bigBlind)}</b> · {t.maxSeats === 2 ? 'Heads-up' : `${t.maxSeats} seats`}
                    </div>
                    <div className="text-sm text-cream/60">Buy-in {chips(t.minBuyIn)} to {chips(t.maxBuyIn)}</div>
                    {t.practice && (
                      <p className="mt-2 text-sm leading-snug text-cream/85">
                        <span className="mr-1 inline-block rounded-full bg-[#5fe39a] px-2 py-0.5 font-display text-xs text-[#06301a]">NEW TO POKER?</span>
                        Bots join you, and a coach shows your chance of winning and gives tips as you play.
                      </p>
                    )}
                    {t.bombPotEvery > 0 && (
                      <span className="mt-2 inline-block rounded-full bg-magenta px-2.5 py-0.5 font-display text-sm text-white">Bomb pot every {t.bombPotEvery} hands</span>
                    )}
                    <div className="mt-4 font-display text-xl text-gold-400 group-hover:text-gold-300">{t.practice ? 'Practise now →' : 'Take a seat →'}</div>
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}
        <TournamentList session={session} />
      </div>
    </Page>
  );
}

/** The tournament page (TOURNAMENT on the start page). */
export function TournamentsScreen() {
  const { session } = useMe();
  return (
    <Page>
      <div className="flex flex-col items-center gap-6 py-4">
        <h1 className="gold-text text-center text-6xl leading-none">WEEKLY TOURNAMENT</h1>
        <p className="max-w-2xl text-center text-cream/85">Free to enter, every Saturday at 8 PM Eastern. Everyone starts with the same stack; the last player standing wins the week.</p>
        <TournamentList session={session} />
      </div>
    </Page>
  );
}

