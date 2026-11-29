import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useMe } from '../lib/me';
import { Avatar } from '../components/art';
import { Page } from '../components/TopNav';
import { ordinal } from './TournamentScreen';

interface Row {
  rank: number;
  user_id: string;
  name: string;
  points: number;
  events_played: number;
  wins: number;
  best_finish: number | null;
  frame: string | null;
}

const MEDAL = ['🥇', '🥈', '🥉'];
const FRAME_RING: Record<string, string> = { gold: 'ring-2 ring-[#f8dd94]', diamond: 'ring-2 ring-[#bfefff]' };

export function LeaderboardScreen() {
  const { session } = useMe();
  const [seasons, setSeasons] = useState<{ id: string; name: string }[]>([]);
  const [seasonId, setSeasonId] = useState('current');
  const [data, setData] = useState<{ season: { name: string; ends_at?: number }; total: number; standings: Row[] } | null>(null);

  useEffect(() => {
    void api<{ current: string; seasons: { id: string; name: string }[] }>('/seasons').then((r) => {
      setSeasons(r.seasons);
      setSeasonId(r.current);
    });
  }, []);
  useEffect(() => {
    setData(null);
    void api<typeof data>(`/seasons/${seasonId}/leaderboard`).then(setData);
  }, [seasonId]);

  return (
    <Page>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-5xl leading-none text-cream">Season leaderboard</h1>
          <p className="mt-1 text-cream/70">Points from every tournament this season. The top 15% of each event score; everyone who plays gets 5.</p>
        </div>
        {seasons.length > 1 && (
          <select aria-label="Season" value={seasonId} onChange={(e) => setSeasonId(e.target.value)} className="rounded-xl border border-gold-500/50 bg-black/50 px-3 py-2 text-cream">
            {seasons.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
      </div>

      {data && data.standings.length >= 3 && (
        <div className="mt-6 grid grid-cols-3 items-end gap-3">
          {[1, 0, 2].map((i) => {
            const r = data.standings[i]!;
            return (
              <a key={r.user_id} href={`#/player/${r.user_id}`} className={`fade-up flex flex-col items-center rounded-2xl border border-gold-500/50 bg-gradient-to-b from-[#6a0b1f] to-[#2a0710] p-3 text-center shadow-xl ${i === 0 ? 'pb-6 pt-5' : ''}`}>
                <div className="text-3xl" aria-hidden>{MEDAL[i]}</div>
                <div className={`mt-1 h-14 w-14 overflow-hidden rounded-full sm:h-16 sm:w-16 ${FRAME_RING[r.frame ?? ''] ?? ''}`}><Avatar userId={r.user_id} name={r.name} /></div>
                <div className="mt-2 max-w-full truncate font-display text-xl text-cream">{r.name}</div>
                <div className="font-display text-2xl text-gold-300">{r.points.toLocaleString()}</div>
                <div className="text-xs text-cream/60">{r.wins} {r.wins === 1 ? "win" : "wins"} · {r.events_played} {r.events_played === 1 ? "event" : "events"}</div>
              </a>
            );
          })}
        </div>
      )}

      <section className="mt-6 overflow-hidden rounded-2xl border border-white/10 bg-black/40">
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-2">
          <span className="font-display text-2xl text-gold-300">{data?.season.name ?? 'Loading…'}</span>
          {data && <span className="text-sm text-cream/60">{data.total} players</span>}
        </div>
        {data && data.standings.length === 0 && <p className="p-6 text-center text-cream/65">No results yet this season. Win the first weekly tournament to top the board!</p>}
        {data && data.standings.length > 0 && (
          <table className="w-full text-left text-sm">
            <thead className="bg-black/30 text-xs uppercase tracking-wider text-cream/55">
              <tr><th className="px-4 py-2">#</th><th className="px-4 py-2">Player</th><th className="px-4 py-2 text-right">Points</th><th className="hidden px-4 py-2 text-right sm:table-cell">Events</th><th className="hidden px-4 py-2 text-right sm:table-cell">Wins</th><th className="px-4 py-2 text-right">Best</th></tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {data.standings.map((r) => (
                <tr key={r.user_id} className={r.user_id === session?.user.id ? 'bg-gold-500/15' : ''}>
                  <td className="px-4 py-2 font-display text-lg text-cream/80">{r.rank <= 3 ? MEDAL[r.rank - 1] : r.rank}</td>
                  <td className="px-4 py-2"><a href={`#/player/${r.user_id}`} className="flex items-center gap-2 text-cream hover:text-gold-300"><span className={`h-7 w-7 shrink-0 overflow-hidden rounded-full ${FRAME_RING[r.frame ?? ''] ?? ''}`}><Avatar userId={r.user_id} name={r.name} /></span>{r.name}</a></td>
                  <td className="px-4 py-2 text-right font-display text-lg text-gold-300">{r.points.toLocaleString()}</td>
                  <td className="hidden px-4 py-2 text-right text-cream/80 sm:table-cell">{r.events_played}</td>
                  <td className="hidden px-4 py-2 text-right text-cream/80 sm:table-cell">{r.wins}</td>
                  <td className="px-4 py-2 text-right text-cream/80">{r.best_finish ? ordinal(r.best_finish) : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </Page>
  );
}
