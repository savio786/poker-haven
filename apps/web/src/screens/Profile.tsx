import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { CARD_BACKS, FELTS, useMe, type Cosmetic } from '../lib/me';
import { Avatar } from '../components/art';
import { Page } from '../components/TopNav';
import { ordinal } from './TournamentScreen';

interface ProfileData {
  player: { id: string; name: string; since: number; guest: boolean; frame: string };
  season: { id: string; name: string; points: number; events_played: number; wins: number; best_finish: number | null; rank: number | null };
  badges: { id: string; name: string; description: string; icon_key: string; times: number }[];
  results: { id: string; name: string; starts_at: number; place: number; points: number; entrants: number }[];
}

export const BADGE_ICONS: Record<string, string> = { crown: '👑', table: '🎯', star: '⭐', cards: '🃏', fist: '🥊', calendar: '📅' };

const FRAME_RING: Record<string, string> = {
  none: 'ring-2 ring-gold-700',
  gold: 'ring-4 ring-[#f8dd94] shadow-[0_0_18px_rgba(248,221,148,0.75)]',
  diamond: 'ring-4 ring-[#bfefff] shadow-[0_0_20px_rgba(191,239,255,0.9)]',
};

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-xl border border-white/10 bg-black/30 px-3 py-2">
      <div className="text-xs uppercase tracking-wider text-cream/55">{label}</div>
      <div className="font-display text-2xl text-cream">{value}</div>
    </div>
  );
}

function Results({ data }: { data: ProfileData }) {
  if (data.results.length === 0) return <p className="p-4 text-cream/60">No finished tournaments yet. The next weekly one is in the lobby.</p>;
  return (
    <table className="w-full text-left text-sm">
      <thead className="bg-black/30 text-xs uppercase tracking-wider text-cream/55">
        <tr><th className="px-4 py-2">Tournament</th><th className="px-4 py-2">Place</th><th className="px-4 py-2 text-right">Points</th></tr>
      </thead>
      <tbody className="divide-y divide-white/5">
        {data.results.map((r) => (
          <tr key={r.id}>
            <td className="px-4 py-2"><a href={`#/t/${r.id}`} className="text-cream hover:text-gold-300">{r.name}</a><div className="text-xs text-cream/50">{new Date(r.starts_at).toLocaleDateString()}</div></td>
            <td className="px-4 py-2 font-display text-lg text-cream">{ordinal(r.place)} <span className="text-sm text-cream/50">of {r.entrants}</span></td>
            <td className="px-4 py-2 text-right font-display text-lg text-gold-300">+{r.points}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function CosmeticPreview({ c }: { c: Cosmetic }) {
  if (c.kind === 'card_back') {
    const b = CARD_BACKS[c.asset_key] ?? CARD_BACKS.crimson!;
    return (
      <svg viewBox="0 0 50 70" className="h-20 w-14 rounded-md shadow" aria-hidden>
        <rect width="50" height="70" rx="5" fill={b.base} />
        <rect x="3" y="3" width="44" height="64" rx="4" fill="none" stroke={b.trim} strokeWidth="1.2" />
        {Array.from({ length: 6 }, (_, r) => Array.from({ length: 4 }, (_, k) => <path key={`${r}${k}`} d={`M${10 + k * 10} ${10 + r * 10} l3 -3 l3 3 l-3 3 z`} fill={b.pattern} />))}
      </svg>
    );
  }
  if (c.kind === 'table_felt') return <div className="h-14 w-24 rounded-[50%] border-4 border-[#c9973c]" style={{ background: FELTS[c.asset_key] }} />;
  return <div className={`h-16 w-16 overflow-hidden rounded-full ${FRAME_RING[c.asset_key] ?? FRAME_RING.none}`}><Avatar userId="preview" name="You" /></div>;
}

const HOW_TO_UNLOCK: Record<string, string> = {
  'back-midnight': 'Finish in the top 10%', 'back-gold': 'Win a tournament', 'felt-emerald': 'Reach a final table',
  'felt-sapphire': 'Play 5 tournaments in a season', 'frame-gold': 'Win a tournament', 'frame-diamond': 'Knock out 3 players in one tournament',
};

export function ProfileScreen({ playerId }: { playerId?: string }) {
  const { session, me, refresh } = useMe();
  const own = !playerId || playerId === session?.user.id;
  const [data, setData] = useState<ProfileData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  const load = () =>
    (own && session ? api<ProfileData>('/me/results', { token: session.token }) : api<ProfileData>(`/players/${playerId}`))
      .then((d) => { setData(d); setName(d.player.name); })
      .catch((e) => setError((e as Error).message));
  useEffect(() => { void load(); }, [playerId, session?.token]); // eslint-disable-line react-hooks/exhaustive-deps

  if (own && !session) return <Page><p className="py-16 text-center text-cream/80"><a className="text-gold-300 underline" href="#/signin">Sign in</a> to see your profile.</p></Page>;

  const say = (m: string) => { setMsg(m); setTimeout(() => setMsg(null), 3000); };
  async function call(path: string, body: unknown, method: 'PUT' | 'PATCH' | 'POST', ok: string) {
    try {
      await api(path, { token: session!.token, body, method });
      await refresh();
      await load();
      say(ok);
    } catch (e) {
      say((e as Error).message);
    }
  }

  const earned = new Set((data?.badges ?? []).map((b) => b.id));
  const allBadges = own && me ? me.badges : data?.badges ?? [];

  return (
    <Page>
      {error && <p className="text-red-300">{error}</p>}
      {data && (
        <div className="flex flex-col gap-6">
          <section className="fade-up flex flex-wrap items-center gap-5 rounded-3xl border border-gold-500/50 bg-gradient-to-b from-[#5a0f26]/95 to-[#2a0710]/95 p-6">
            <div className={`h-24 w-24 shrink-0 overflow-hidden rounded-full ${FRAME_RING[(own ? me?.equipped.frame : data.player.frame) ?? 'none']}`}><Avatar userId={data.player.id} name={data.player.name} /></div>
            <div className="min-w-0 flex-1">
              <h1 className="break-words font-display text-4xl leading-none text-cream sm:text-5xl">{data.player.name}</h1>
              <p className="mt-1 text-cream/65">Playing since {new Date(data.player.since).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}{data.player.guest ? ' · guest' : ''}</p>
              {own && me?.user.email && (
                <p className="mt-1 text-sm text-cream/75">
                  {me.user.email} · {me.user.emailVerified ? <span className="text-[#8ff0b0]">confirmed</span> : (
                    <button type="button" className="text-gold-300 underline" onClick={() => call('/auth/verify-email/resend', {}, 'POST', 'Confirmation email sent. Check your inbox.')}>not confirmed: resend email</button>
                  )}
                </p>
              )}
            </div>
            <div className="grid w-full grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label={`${data.season.name} rank`} value={data.season.rank ?? '–'} />
              <Stat label="Season points" value={data.season.points.toLocaleString()} />
              <Stat label="Events" value={data.season.events_played} />
              <Stat label="Wins" value={data.season.wins} />
            </div>
          </section>
          {msg && <p role="status" className="rounded-xl bg-black/60 px-4 py-2 text-center text-cream">{msg}</p>}

          <section>
            <h2 className="mb-3 font-display text-3xl text-gold-300">Badges</h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {allBadges.map((b) => {
                const has = own ? b.times > 0 : earned.has(b.id);
                return (
                  <div key={b.id} title={b.description} className={`flex flex-col items-center rounded-2xl border p-3 text-center ${has ? 'border-gold-400/70 bg-gradient-to-b from-[#6a4a10]/70 to-black/40' : 'border-white/10 bg-black/30 opacity-50 grayscale'}`}>
                    <div className="text-4xl" aria-hidden>{BADGE_ICONS[b.icon_key] ?? '🏅'}</div>
                    <div className="mt-1 font-display text-lg leading-tight text-cream">{b.name}</div>
                    <div className="text-xs leading-snug text-cream/65">{b.description}</div>
                    {has && b.times > 1 && <div className="mt-1 text-xs text-gold-300">×{b.times}</div>}
                  </div>
                );
              })}
            </div>
          </section>

          {own && me && (
            <section>
              <h2 className="mb-1 font-display text-3xl text-gold-300">Your look</h2>
              <p className="mb-3 text-sm text-cream/65">Card backs and felt change how the table looks to you. Your frame shows to everyone at your table.</p>
              {(['card_back', 'table_felt', 'chip_set'] as const).map((kind) => (
                <div key={kind} className="mb-4">
                  <h3 className="mb-2 text-sm uppercase tracking-wider text-cream/60">{kind === 'card_back' ? 'Card backs' : kind === 'table_felt' ? 'Table felt' : 'Avatar frame'}</h3>
                  <div className="flex flex-wrap gap-3">
                    {me.cosmetics.filter((c) => c.kind === kind).map((c) => {
                      const equipped = (kind === 'card_back' ? me.equipped.cardBack : kind === 'table_felt' ? me.equipped.felt : me.equipped.frame) === c.asset_key;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          disabled={!c.owned || equipped}
                          onClick={() => call('/me/cosmetics/equip', { cosmeticId: c.id }, 'PUT', `${c.name} equipped`)}
                          className={`flex w-36 flex-col items-center gap-2 rounded-2xl border p-3 transition ${equipped ? 'border-gold-300 bg-gold-500/20' : c.owned ? 'border-white/15 bg-black/30 hover:border-gold-400' : 'cursor-not-allowed border-white/10 bg-black/20 opacity-55'}`}
                        >
                          <CosmeticPreview c={c} />
                          <span className="text-sm font-semibold text-cream">{c.name}</span>
                          <span className="text-xs text-cream/60">{equipped ? 'Equipped' : c.owned ? 'Tap to use' : `🔒 ${HOW_TO_UNLOCK[c.id] ?? 'Locked'}`}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </section>
          )}

          <section>
            <h2 className="mb-3 font-display text-3xl text-gold-300">Tournament results</h2>
            <div className="overflow-hidden rounded-2xl border border-white/10 bg-black/35"><Results data={data} /></div>
          </section>

          {own && me && (
            <section className="grid gap-4 md:grid-cols-2">
              <form
                className="rounded-2xl border border-white/10 bg-black/35 p-4"
                onSubmit={(e) => { e.preventDefault(); void call('/me', { name }, 'PATCH', 'Name updated'); }}
              >
                <h2 className="mb-2 font-display text-2xl text-gold-300">Table name</h2>
                <div className="flex gap-2">
                  <input aria-label="Table name" className="min-w-0 flex-1 rounded-xl border border-gold-500/50 bg-black/40 px-3 py-2 text-cream" value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
                  <button type="submit" className="btn btn-gold px-4 text-lg">Save</button>
                </div>
              </form>
              <div className="rounded-2xl border border-white/10 bg-black/35 p-4">
                <h2 className="mb-2 font-display text-2xl text-gold-300">Emails</h2>
                {me.user.isGuest ? (
                  <p className="text-cream/75"><a className="text-gold-300 underline" href="#/signin?mode=register">Add an email</a> to get reminders and results.</p>
                ) : (
                  <div className="flex flex-col gap-2 text-cream/90">
                    <label className="flex items-center gap-2"><input type="checkbox" className="h-5 w-5 accent-[#efc35e]" checked={me.prefs.emailEnabled}
                      onChange={(e) => call('/me/notification-prefs', { emailEnabled: e.target.checked, weeklyEnabled: me.prefs.weeklyEnabled && e.target.checked }, 'PUT', 'Saved')} />
                      Reminders before tournaments I've registered for, and my results</label>
                    <label className="flex items-center gap-2"><input type="checkbox" className="h-5 w-5 accent-[#efc35e]" checked={me.prefs.weeklyEnabled} disabled={!me.prefs.emailEnabled}
                      onChange={(e) => call('/me/notification-prefs', { emailEnabled: me.prefs.emailEnabled, weeklyEnabled: e.target.checked }, 'PUT', 'Saved')} />
                      Tell me when registration opens for each weekly tournament</label>
                  </div>
                )}
              </div>
            </section>
          )}
        </div>
      )}
    </Page>
  );
}
