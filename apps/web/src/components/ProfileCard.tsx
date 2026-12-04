import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { cityArt, Coin, fmt, PlayerPic, type PlayerCard } from '../lib/home';
import { useMe } from '../lib/me';

/** Spade Haven-style player popup: coins, level, city rings, statistics and (for you) the avatar picker. */
export function ProfileCard({ playerId, avatars = [], onClose, onChanged }: { playerId: string; avatars?: string[]; onClose: () => void; onChanged?: () => void }) {
  const { session, me } = useMe();
  const [card, setCard] = useState<PlayerCard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const mine = me?.user.id === playerId;

  useEffect(() => {
    api<PlayerCard>(`/players/${playerId}/card`, { token: session?.token }).then(setCard).catch((e) => setError((e as Error).message));
  }, [playerId, session?.token]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  async function choose(key: string | null) {
    if (!session) return;
    setSaving(key ?? 'none');
    try {
      await api('/me/avatar', { token: session.token, method: 'PUT', body: { avatar: key } });
      setCard((c) => (c ? { ...c, avatar: key } : c));
      setPicking(false);
      onChanged?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(null);
    }
  }

  const s = card?.stats;
  return (
    <div className="sh-modal-back" onClick={onClose}>
      <div className="sh-modal wide" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Player profile">
        <button className="sh-modal-close" onClick={onClose} aria-label="Close">✕</button>
        {!card ? (
          <p className="py-10 text-center text-white/80">{error ?? 'Loading…'}</p>
        ) : picking ? (
          <>
            <h2 className="sh-modal-title">CHOOSE YOUR AVATAR</h2>
            <div className="sh-modal-body grid grid-cols-4 gap-3 p-1 sm:grid-cols-5">
              {avatars.map((k) => (
                <button key={k} onClick={() => choose(k)} disabled={!!saving} aria-label={`Avatar ${k}`}
                  className={`aspect-square overflow-hidden rounded-full border-4 transition hover:scale-105 ${card.avatar === k ? 'border-[#ffc83d] shadow-[0_0_16px_#ffc83d]' : 'border-white/70'}`}>
                  <img src={`/avatars/${k}.webp`} alt="" className={`h-full w-full object-cover ${saving === k ? 'opacity-50' : ''}`} />
                </button>
              ))}
            </div>
            <div className="mt-4 flex justify-center gap-3">
              <button className="sh-pill blue" onClick={() => choose(null)} disabled={!!saving}>USE MY INITIALS</button>
              <button className="sh-pill gold" onClick={() => setPicking(false)}>BACK</button>
            </div>
          </>
        ) : (
          <div className="sh-modal-body flex flex-col gap-4 md:flex-row">
            {/* left: identity */}
            <div className="flex flex-col items-center gap-3 md:w-[38%]">
              <div className="relative">
                <div className="h-36 w-36 overflow-hidden rounded-full border-[5px] border-[#e8ecff] bg-[#1b2a8f] shadow-[0_0_0_3px_#1a1030,0_0_20px_rgba(110,140,255,.6)]">
                  <PlayerPic userId={card.id} name={card.name} avatar={card.avatar} bot={card.bot} />
                </div>
                {mine && (
                  <button onClick={() => setPicking(true)} className="absolute -bottom-1 -right-1 grid h-11 w-11 place-items-center rounded-full border-[3px] border-white bg-gradient-to-b from-[#34d86b] to-[#0c7a30] text-xl shadow" aria-label="Change avatar">✎</button>
                )}
              </div>
              <div className="text-center font-display text-4xl leading-none tracking-wider">{card.name}{card.bot && <span className="ml-2 align-middle text-base text-[#9fd0ff]">HOUSE BOT</span>}</div>
              <div className="flex items-center gap-2 rounded-full border-[3px] border-[#6b7cff] bg-gradient-to-b from-[#1c2a9a] to-[#0b1260] px-4 py-1 font-display text-3xl tracking-wider">
                <Coin size={28} /> {fmt(card.coins)}
              </div>
              <div className="w-full">
                <div className="mb-1 flex justify-between font-display text-xl tracking-wider"><span>LEVEL {card.level}</span><span className="text-white/70">{card.pct}%</span></div>
                <div className="h-5 overflow-hidden rounded-full bg-black/50 shadow-[inset_0_2px_6px_rgba(0,0,0,.8),0_0_0_3px_#3a3f66]">
                  <div className="h-full rounded-full bg-gradient-to-b from-[#c39bff] via-[#8f5bff] to-[#5320d0]" style={{ width: `${Math.max(4, card.pct)}%` }} />
                </div>
              </div>
            </div>
            {/* right: rings and stats */}
            <div className="flex flex-1 flex-col gap-4">
              <div>
                <h3 className="mb-2 font-display text-2xl tracking-widest text-[#ffd75e]">CITY RINGS</h3>
                <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
                  {card.rings.map((r) => (
                    <div key={r.city} className={`flex flex-col items-center ${r.wins ? '' : 'opacity-40 grayscale'}`} title={`${r.city}: ${r.wins} win${r.wins === 1 ? '' : 's'}`}>
                      <div className="relative aspect-square w-full overflow-hidden rounded-full border-[3px] border-[#ffc83d] bg-black/40">
                        <img src={cityArt(r.city)} alt="" className="h-full w-full object-cover" />
                      </div>
                      <span className="mt-0.5 font-display text-base leading-none tracking-wide">×{r.wins}</span>
                      <span className="text-[10px] leading-tight text-white/70">{r.city}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <h3 className="mb-2 font-display text-2xl tracking-widest text-[#ffd75e]">STATISTICS</h3>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <Stat label="Last 5">
                    <span className="flex gap-1">
                      {s!.last5.length === 0 && <span className="text-white/60">—</span>}
                      {s!.last5.map((x, i) => (
                        <span key={i} className={`grid h-6 w-6 place-items-center rounded-full text-sm font-bold ${x === 'W' ? 'bg-[#22c55e]' : x === 'L' ? 'bg-[#e0334a]' : 'bg-[#6b7280]'}`}>{x}</span>
                      ))}
                    </span>
                  </Stat>
                  <Stat label="Hands played">{fmt(s!.played)}</Stat>
                  <Stat label="Hands won">{fmt(s!.won)}</Stat>
                  <Stat label="Win rate">{s!.winRate}%</Stat>
                  <Stat label="Biggest pot won"><span className="flex items-center gap-1"><Coin size={18} />{fmt(s!.biggestWin)}</span></Stat>
                </div>
              </div>
              {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border-2 border-white/25 bg-black/30 px-3 py-2">
      <div className="text-xs uppercase tracking-wider text-white/65">{label}</div>
      <div className="font-display text-2xl tracking-wide">{children}</div>
    </div>
  );
}
