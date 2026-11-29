import { useEffect, useState } from 'react';
import { api, saveSession, type LobbyTable, type Session } from '../lib/api';
import { chips } from '../state/table';
import { Backdrop, ChipStack, Logo } from '../components/art';

export function Lobby({ session, setSession, onJoin }: { session: Session | null; setSession: (s: Session | null) => void; onJoin: (tableId: string) => void }) {
  const [tables, setTables] = useState<LobbyTable[]>([]);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ tables: LobbyTable[] }>('/tables').then((r) => setTables(r.tables)).catch(() => setError('Could not load tables. Is the server running?'));
  }, []);

  async function signIn(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const s = await api<Session>('/guest', { body: { name } });
      saveSession(s);
      setSession(s);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative min-h-full overflow-x-hidden">
      <Backdrop />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-transparent via-[#2a0710]/40 to-[#14040a]" />
      <header className="relative z-10 flex items-center justify-between border-b-2 border-gold-500/70 bg-gradient-to-b from-[#3a0812] to-[#24050c] px-4 py-2">
        <Logo className="text-3xl" />
        {session && (
          <div className="flex items-center gap-3 text-sm">
            <span className="hidden text-cream/80 sm:inline">Playing as <b className="text-gold-300">{session.user.name}</b></span>
            <button type="button" className="btn btn-dark px-3 py-1 text-base" onClick={() => { saveSession(null); setSession(null); }}>
              Sign out
            </button>
          </div>
        )}
      </header>

      <main className="relative z-10 mx-auto flex max-w-5xl flex-col items-center gap-8 px-4 py-10">
        <div className="text-center">
          <h1 className="font-display text-6xl leading-none text-cream drop-shadow-[0_4px_8px_rgba(0,0,0,0.7)] sm:text-7xl">
            <span className="text-gold-400">POKER</span> HAVEN
          </h1>
          <p className="mt-2 text-lg text-cream/85">Texas Hold'em with friends. Weekly tournaments. Play chips only, never real money.</p>
        </div>

        {!session ? (
          <form onSubmit={signIn} className="fade-up relative w-full max-w-lg rounded-3xl border border-gold-500/50 bg-gradient-to-b from-[#5a0f26]/95 to-[#2a0710]/95 p-6 shadow-[0_20px_50px_rgba(0,0,0,0.6)]">
            <div className="absolute -left-6 -top-8 hidden rotate-[-12deg] sm:block"><ChipStack amount={50_000} size={3.2} /></div>
            <h2 className="text-center font-display text-4xl text-gold-300">Free chips on your first sign-in!</h2>
            <p className="mb-5 text-center text-cream/80">Pick a table name and jump straight in.</p>
            <label htmlFor="name" className="mb-1 block text-sm text-cream/70">Your table name</label>
            <input
              id="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={20}
              placeholder="e.g. RiverQueen"
              autoComplete="nickname"
              className="mb-4 w-full rounded-xl border border-gold-500/50 bg-black/40 px-4 py-3 text-lg text-cream placeholder:text-cream/40 focus:border-gold-300 focus:outline-none"
            />
            <button type="submit" disabled={busy || name.trim().length < 2} className="btn btn-gold w-full py-3 text-2xl">
              {busy ? 'Signing in…' : 'Play as guest'}
            </button>
            {error && <p className="mt-3 text-center text-sm text-red-300">{error}</p>}
            <p className="mt-4 text-center text-xs text-cream/55">Email and Google sign-in are coming. Guests keep their name on this device.</p>
          </form>
        ) : (
          <section className="fade-up w-full">
            <h2 className="mb-3 font-display text-3xl text-gold-300">Choose a table</h2>
            {error && <p className="text-red-300">{error}</p>}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {tables.map((t) => (
                <button
                  key={t.tableId}
                  type="button"
                  onClick={() => onJoin(t.tableId)}
                  className="group relative overflow-hidden rounded-2xl border border-gold-500/40 bg-gradient-to-b from-[#6a0b1f] to-[#2a0710] p-5 text-left shadow-xl transition hover:-translate-y-0.5 hover:border-gold-300"
                >
                  <div className="absolute -right-8 -top-8 h-28 w-40 rounded-[50%] bg-[radial-gradient(ellipse,#c8213f,#6a0b1f)] opacity-60 ring-4 ring-gold-500/40" />
                  <div className="relative">
                    <div className="font-display text-2xl text-cream">{t.name}</div>
                    <div className="mt-1 text-cream/75">
                      Blinds <b className="text-gold-300">{chips(t.blinds.smallBlind)}/{chips(t.blinds.bigBlind)}</b> · {t.maxSeats === 2 ? 'Heads-up' : `${t.maxSeats} seats`}
                    </div>
                    <div className="text-sm text-cream/60">Buy-in {chips(t.minBuyIn)} to {chips(t.maxBuyIn)}</div>
                    {t.bombPotEvery > 0 && (
                      <span className="mt-2 inline-block rounded-full bg-magenta px-2.5 py-0.5 font-display text-sm text-white">Bomb pot every {t.bombPotEvery} hands</span>
                    )}
                    <div className="mt-4 font-display text-xl text-gold-400 group-hover:text-gold-300">Take a seat →</div>
                  </div>
                </button>
              ))}
            </div>
            <div className="mt-8 rounded-2xl border border-white/10 bg-black/30 p-5 text-cream/80">
              <h3 className="font-display text-2xl text-gold-300">Weekly tournament</h3>
              <p>Every Saturday at 8 PM ET. Free entry, 10,000-chip stacks, badges and leaderboard points for the winners. Registration opens in a later update.</p>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
