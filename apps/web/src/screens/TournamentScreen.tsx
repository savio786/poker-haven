import { useEffect, useState } from 'react';
import type { Session } from '../lib/api';
import { chips } from '../state/table';
import { useTournament, type Knockout, type TournamentSummary } from '../state/useTournament';
import { Backdrop, ChipStack, Logo } from '../components/art';
import { TableScreen } from './TableScreen';

/* ---------- helpers ---------- */

export function useClock(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

export function countdown(ms: number): string {
  if (ms <= 0) return '0:00';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

export function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
}

const when = (t: number) =>
  new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(t);
const whenET = (t: number) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(t);

/* ---------- the tournament bar shown on tournament tables ---------- */

export function TournamentBar({ s, skew, onLobby }: { s: TournamentSummary; skew: number; onLobby: () => void }) {
  const now = useClock(500) + skew;
  const l = s.level;
  const left = l?.endsAt ? l.endsAt - now : 0;
  return (
    <div className="relative z-20 flex flex-wrap items-center justify-center gap-x-4 gap-y-0.5 border-b border-gold-500/40 bg-black/55 px-3 py-1 text-sm text-cream/85 backdrop-blur">
      <button type="button" onClick={onLobby} className="hidden font-semibold text-gold-300 underline-offset-2 hover:underline sm:inline">{s.name}</button>
      {l && (
        <span className={l.isBreak ? 'font-semibold text-[#8ff0b0]' : ''}>
          {l.isBreak ? 'Break' : `Level ${l.level} · ${chips(l.smallBlind)}/${chips(l.bigBlind)}${l.ante ? ` (ante ${chips(l.ante)})` : ''}`}
          <span className="ml-1.5 font-display text-base text-gold-300">{countdown(left)}</span>
        </span>
      )}
      <span>Players <b className="text-cream">{s.remaining}</b>/{s.entrants}</span>
      <span className="hidden sm:inline">Avg {chips(s.averageStack)}</span>
      {s.you?.rank && <span>Your rank <b className="text-gold-300">{s.you.rank}</b></span>}
      {s.finalTable && <span className="rounded-full bg-magenta px-2 font-display text-white">Final table</span>}
    </div>
  );
}

function KnockoutModal({ k, name, onClose }: { k: Knockout; name: string; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-labelledby="ko-title">
      <div className="fade-up w-full max-w-sm rounded-3xl border border-gold-500/60 bg-gradient-to-b from-wine-700 to-wine-950 p-6 text-center shadow-2xl">
        {k.winner ? (
          <>
            <div className="mx-auto mb-2 w-24"><ChipStack amount={500_000} size={4} /></div>
            <h2 id="ko-title" className="font-display text-5xl text-gold-300">Champion!</h2>
            <p className="mt-2 text-cream/85">You won {name} against {k.of - 1} other players.</p>
          </>
        ) : (
          <>
            <h2 id="ko-title" className="font-display text-4xl text-gold-300">You finished {ordinal(k.place)}</h2>
            <p className="mt-2 text-cream/85">
              of {k.of} players{k.knockedOutBy ? `, knocked out by ${k.knockedOutBy}` : ''}. Good game!
            </p>
          </>
        )}
        <button type="button" className="btn btn-gold mt-6 w-full py-2.5 text-xl" onClick={onClose}>Back to the tournament</button>
      </div>
    </div>
  );
}

/* ---------- the tournament page ---------- */

type Tab = 'standings' | 'structure' | 'tables';

export function TournamentScreen({ id, session, onExit }: { id: string; session: Session | null; onExit: () => void }) {
  const t = useTournament(id, session);
  const s = t.summary;
  const you = t.you;
  const [view, setView] = useState<'auto' | 'lobby' | { watch: string }>('auto');
  const [tab, setTab] = useState<Tab>('standings');
  const now = useClock() + t.skew;

  const myTable = you?.status === 'playing' || you?.status === 'winner' ? you.tableId : null;
  const tableToShow = typeof view === 'object' ? view.watch : view === 'auto' && session ? myTable : null;

  // A table move always brings you to your new table.
  useEffect(() => {
    if (t.moveNotice) setView('auto');
  }, [t.moveNotice]);

  if (tableToShow && session) {
    return (
      <>
        <TableScreen
          key={tableToShow}
          tableId={tableToShow}
          session={session}
          onExit={() => setView('lobby')}
          banner={s ? <TournamentBar s={s} skew={t.skew} onLobby={() => setView('lobby')} /> : null}
          notice={t.moveNotice ? { key: t.moveNotice.at, text: `You moved to table ${t.moveNotice.tableNo ?? ''}` } : null}
        />
        {t.knockout && <KnockoutModal k={t.knockout} name={s?.name ?? 'the tournament'} onClose={() => { t.clearKnockout(); setView('lobby'); }} />}
      </>
    );
  }

  const l = s?.level;
  const registered = you && you.status !== 'eliminated' && s?.status === 'registering';
  return (
    <div className="relative min-h-full overflow-x-hidden">
      <div className="pointer-events-none fixed inset-0" aria-hidden>
        <Backdrop />
        <div className="absolute inset-0 bg-gradient-to-b from-transparent via-[#2a0710]/50 to-[#14040a]" />
      </div>
      <header className="relative z-10 flex items-center gap-3 border-b-2 border-gold-500/70 bg-gradient-to-b from-[#3a0812] to-[#24050c] px-3 py-2">
        <button type="button" onClick={onExit} className="btn btn-dark h-10 w-10 shrink-0 rounded-full text-xl" aria-label="Back to lobby">«</button>
        <Logo className="text-2xl" />
      </header>

      <main className="relative z-10 mx-auto max-w-5xl px-4 py-6">
        {!s && <p className="py-20 text-center font-display text-2xl text-cream/70">{t.error ?? 'Loading tournament…'}</p>}
        {s && (
          <>
            <section className="fade-up rounded-3xl border border-gold-500/50 bg-gradient-to-b from-[#5a0f26]/95 to-[#2a0710]/95 p-5 shadow-[0_20px_50px_rgba(0,0,0,0.6)] sm:p-7">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <StatusChip s={s} />
                  <h1 className="mt-2 font-display text-4xl leading-none text-cream sm:text-5xl">{s.name}</h1>
                  <p className="mt-2 text-cream/80">{when(s.startsAt)} <span className="text-cream/55">({whenET(s.startsAt)})</span></p>
                  <p className="text-sm text-cream/60">Free entry · {chips(s.startingStack)} chips · {s.tableSize}-handed · freezeout{s.lateRegLevels ? ` · late registration through level ${s.lateRegLevels}` : ''}</p>
                </div>
                <div className="text-right">
                  {s.status === 'registering' && (
                    <>
                      <div className="text-sm uppercase tracking-wider text-cream/60">Starts in</div>
                      <div className="font-display text-5xl text-gold-300">{countdown(s.startsAt - now)}</div>
                    </>
                  )}
                  {s.status === 'running' && l && (
                    <>
                      <div className="text-sm uppercase tracking-wider text-cream/60">{l.isBreak ? 'On break' : `Level ${l.level}`}</div>
                      <div className="font-display text-5xl text-gold-300">{countdown((l.endsAt ?? now) - now)}</div>
                      {!l.isBreak && <div className="text-cream/80">{chips(l.smallBlind)}/{chips(l.bigBlind)}{l.ante ? ` · ante ${chips(l.ante)}` : ''}</div>}
                    </>
                  )}
                  {s.status === 'finished' && s.standings[0] && (
                    <>
                      <div className="text-sm uppercase tracking-wider text-cream/60">Winner</div>
                      <div className="font-display text-4xl text-gold-300">{s.standings[0].name}</div>
                    </>
                  )}
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-3">
                {!session && <p className="text-cream/80">Sign in from the lobby to register.</p>}
                {session && s.status === 'registering' && !registered && (
                  <button type="button" className="btn btn-gold px-8 py-3 text-2xl" onClick={t.register} disabled={now < s.regOpensAt}>
                    {now < s.regOpensAt ? `Registration opens ${when(s.regOpensAt)}` : 'Register free'}
                  </button>
                )}
                {session && registered && (
                  <>
                    <span className="rounded-xl bg-[#1f7d45]/80 px-4 py-2 font-semibold text-white">✓ You're registered</span>
                    <button type="button" className="btn btn-dark px-4 py-2 text-lg" onClick={t.unregister}>Unregister</button>
                  </>
                )}
                {session && s.status === 'running' && s.lateRegOpen && (!you || you.status === 'registered') && (
                  <button type="button" className="btn btn-gold px-8 py-3 text-2xl" onClick={t.register}>Late register</button>
                )}
                {myTable && (
                  <button type="button" className="btn btn-gold px-8 py-3 text-2xl" onClick={() => setView('auto')}>Go to my table</button>
                )}
                {you?.place && <span className="rounded-xl bg-black/40 px-4 py-2 text-cream">You finished <b className="text-gold-300">{ordinal(you.place)}</b> of {s.entrants}</span>}
                {s.status === 'cancelled' && <span className="text-red-300">Cancelled{s.cancelReason ? `: ${s.cancelReason}` : ''}</span>}
                {t.error && <span className="text-sm text-red-300">{t.error}</span>}
              </div>

              <dl className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  [s.status === 'registering' ? 'Registered' : 'Entrants', `${s.entrants}`],
                  ['Players left', s.status === 'registering' ? '–' : `${s.remaining}`],
                  ['Average stack', s.status === 'registering' ? chips(s.startingStack) : chips(s.averageStack)],
                  ['Next level', s.nextLevel ? `${chips(s.nextLevel.smallBlind)}/${chips(s.nextLevel.bigBlind)}` : '–'],
                ].map(([k, v]) => (
                  <div key={k} className="rounded-xl border border-white/10 bg-black/30 px-3 py-2">
                    <dt className="text-xs uppercase tracking-wider text-cream/55">{k}</dt>
                    <dd className="font-display text-2xl text-cream">{v}</dd>
                  </div>
                ))}
              </dl>
            </section>

            <nav className="mt-6 flex flex-wrap gap-2" role="tablist">
              {(['standings', 'structure', 'tables'] as Tab[]).map((k) => (
                <button key={k} type="button" role="tab" aria-selected={tab === k} className={`btn whitespace-nowrap px-3 py-1.5 text-base sm:px-4 sm:py-2 sm:text-lg ${tab === k ? 'btn-gold' : 'btn-dark'}`} onClick={() => setTab(k)}>
                  {k === 'standings' ? (s.status === 'registering' ? 'Players' : 'Standings') : k === 'structure' ? 'Blind structure' : `Tables (${s.tables.length})`}
                </button>
              ))}
            </nav>

            <section className="mt-3 overflow-hidden rounded-2xl border border-white/10 bg-black/35">
              {tab === 'standings' && <Standings s={s} meId={session?.user.id} />}
              {tab === 'structure' && <Structure s={s} />}
              {tab === 'tables' && (
                <ul className="divide-y divide-white/10">
                  {s.tables.length === 0 && <li className="p-4 text-cream/60">Tables are drawn when the tournament starts.</li>}
                  {s.tables.map((x) => (
                    <li key={x.tableId} className="flex items-center justify-between px-4 py-3">
                      <span className="text-cream">Table {x.tableNo} <span className="text-cream/60">· {x.players} players</span></span>
                      {session && <button type="button" className="btn btn-dark px-3 py-1 text-base" onClick={() => setView({ watch: x.tableId })}>{x.tableId === myTable ? 'My table' : 'Watch'}</button>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </main>
      {t.knockout && <KnockoutModal k={t.knockout} name={s?.name ?? 'the tournament'} onClose={t.clearKnockout} />}
    </div>
  );
}

function StatusChip({ s }: { s: TournamentSummary }) {
  const map: Record<TournamentSummary['status'], [string, string]> = {
    registering: ['Registering', 'bg-[#1f7d45]'],
    running: [s.lateRegOpen ? 'Running · late registration open' : 'Running', 'bg-magenta'],
    finished: ['Finished', 'bg-black/60'],
    cancelled: ['Cancelled', 'bg-black/60'],
  };
  const [label, cls] = map[s.status];
  return <span className={`inline-block rounded-full px-3 py-0.5 font-display text-sm tracking-wider text-white ${cls}`}>{label}</span>;
}

function Standings({ s, meId }: { s: TournamentSummary; meId?: string }) {
  if (s.standings.length === 0) return <p className="p-4 text-cream/60">No one has registered yet. Be the first!</p>;
  return (
    <table className="w-full text-left text-sm">
      <thead className="bg-black/30 text-xs uppercase tracking-wider text-cream/55">
        <tr><th className="px-4 py-2">#</th><th className="px-4 py-2">Player</th><th className="px-4 py-2 text-right">{s.status === 'registering' ? '' : 'Chips / place'}</th></tr>
      </thead>
      <tbody className="divide-y divide-white/5">
        {s.standings.map((r, i) => (
          <tr key={r.userId} className={r.userId === meId ? 'bg-gold-500/15' : ''}>
            <td className="px-4 py-2 font-display text-lg text-cream/80">{s.status === 'registering' ? i + 1 : (r.status === 'playing' ? r.rank : r.place)}</td>
            <td className="px-4 py-2 text-cream">{r.name}{r.status === 'winner' && <span className="ml-2 rounded bg-gold-400 px-1.5 font-display text-wine-900">Winner</span>}</td>
            <td className="px-4 py-2 text-right font-display text-lg">
              {r.status === 'playing' && <span className="text-gold-300">{chips(r.stack ?? 0)}</span>}
              {r.status === 'eliminated' && <span className="text-cream/60">{ordinal(r.place!)}</span>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Structure({ s }: { s: TournamentSummary }) {
  return (
    <div className="max-h-[420px] overflow-y-auto">
      <table className="w-full text-left text-sm">
        <thead className="sticky top-0 bg-wine-900 text-xs uppercase tracking-wider text-cream/55">
          <tr><th className="px-4 py-2">Level</th><th className="px-4 py-2">Blinds</th><th className="px-4 py-2">Ante</th><th className="px-4 py-2">Minutes</th></tr>
        </thead>
        <tbody className="divide-y divide-white/5">
          {s.structure.map((x, i) => {
            const current = s.level && x.level === s.level.level && !!x.isBreak === !!s.level.isBreak;
            return x.isBreak ? (
              <tr key={i} className={`text-[#8ff0b0] ${current ? 'bg-gold-500/15' : ''}`}><td className="px-4 py-1.5" colSpan={3}>Break</td><td className="px-4 py-1.5">{Math.round(x.durationSec / 60) || '<1'}</td></tr>
            ) : (
              <tr key={i} className={current ? 'bg-gold-500/20 font-semibold text-gold-300' : 'text-cream/85'}>
                <td className="px-4 py-1.5">{x.level}</td>
                <td className="px-4 py-1.5">{chips(x.smallBlind)}/{chips(x.bigBlind)}</td>
                <td className="px-4 py-1.5">{x.ante ? chips(x.ante) : '–'}</td>
                <td className="px-4 py-1.5">{Math.round(x.durationSec / 60) || '<1'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
