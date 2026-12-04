import { useCallback, useEffect, useState } from 'react';
import { api, type Session } from '../lib/api';
import { cityArt, PlayerPic, short } from '../lib/home';
import { ProfileCard } from '../components/ProfileCard';

interface LobbySeat { seat: number; userId: string; name: string; bot: boolean; avatar: string | null; stack: number }
interface LobbyRow {
  tableId: string;
  name: string;
  city: string | null;
  maxSeats: number;
  blinds: { smallBlind: number; bigBlind: number };
  practice: boolean;
  custom: boolean;
  mine: boolean;
  seats: LobbySeat[];
  handNo: number;
}
interface Stake { sb: number; bb: number; min: number; max: number }

/** Seat spots around a mini table, as % of the box (top-left origin), clockwise from the bottom. */
function spots(n: number): [number, number][] {
  return Array.from({ length: n }, (_, i) => {
    const a = Math.PI / 2 + (i / n) * Math.PI * 2;
    return [50 + Math.cos(a) * 44, 50 + Math.sin(a) * 38];
  });
}

function MiniTable({ t, onPlayer }: { t: LobbyRow; onPlayer: (id: string) => void }) {
  const bySeat = new Map(t.seats.map((s) => [s.seat, s]));
  const felt = t.practice ? 'radial-gradient(ellipse at 50% 40%, #2fae63, #0b4a26 75%)' : 'radial-gradient(ellipse at 50% 40%, #b3163a, #5a0a1f 75%)';
  return (
    <div className="relative mx-auto aspect-[16/10] w-full">
      <div className="absolute inset-[16%_12%] rounded-[999px] border-[6px] border-[#8a4a1c] shadow-[0_0_0_3px_#e8c46a,0_10px_20px_rgba(0,0,0,.6),inset_0_0_24px_rgba(0,0,0,.6)]" style={{ background: felt }}>
        <div className="grid h-full place-items-center">
          <span className="font-display text-[clamp(14px,2.4vw,22px)] leading-none tracking-widest text-white/80">{t.blinds.smallBlind}/{t.blinds.bigBlind}</span>
        </div>
      </div>
      {spots(t.maxSeats).map(([x, y], i) => {
        const s = bySeat.get(i);
        return (
          <div key={i} className="absolute h-[22%] w-[14%] -translate-x-1/2 -translate-y-1/2" style={{ left: `${x}%`, top: `${y}%` }}>
            {s ? (
              <button onClick={(e) => { e.stopPropagation(); onPlayer(s.userId); }} title={`${s.name}${s.bot ? ' (house bot)' : ''}`}
                className="aspect-square w-full overflow-hidden rounded-full border-[3px] border-white bg-[#1b2a8f] shadow-[0_0_0_2px_#1a1030]">
                <PlayerPic userId={s.userId} name={s.name} avatar={s.avatar} bot={s.bot} />
              </button>
            ) : (
              <img src="/ui/seat-empty.webp" alt="" className="aspect-square w-full rounded-full opacity-70" />
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Spade Haven-style online lobby: every table drawn small with who is sitting there, plus Create Table. */
export function OnlineLobby({ session }: { session: Session }) {
  const [rows, setRows] = useState<LobbyRow[] | null>(null);
  const [stakes, setStakes] = useState<Stake[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [create, setCreate] = useState(false);
  const [player, setPlayer] = useState<string | null>(null);

  const load = useCallback(() => {
    api<{ tables: LobbyRow[]; stakes: Stake[] }>('/lobby', { token: session.token })
      .then((r) => { setRows(r.tables); setStakes(r.stakes); setError(null); })
      .catch((e) => setError((e as Error).message));
  }, [session.token]);
  useEffect(() => {
    load();
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, [load]);

  const go = (id: string) => (location.hash = `/table/${id}`);
  const humans = (t: LobbyRow) => t.seats.filter((s) => !s.bot).length;
  const sorted = [...(rows ?? [])].sort((a, b) => Number(b.practice) - Number(a.practice) || Number(b.mine) - Number(a.mine) || humans(b) - humans(a) || b.seats.length - a.seats.length);
  const quiet = rows !== null && !rows.some((t) => !t.practice && humans(t) > 0);

  return (
    <div className="sh-screen">
      <header className="sh-topbar">
        <button className="sh-roundbtn" onClick={() => (location.hash = '')} aria-label="Back to the start page">‹</button>
        <h1 className="gold-text text-[clamp(30px,4.6vw,56px)] leading-none">ONLINE LOBBY</h1>
        <button className="sh-free ml-auto" style={{ animation: 'none' }} onClick={() => setCreate(true)}>+ CREATE<span className="hidden sm:inline"> TABLE</span></button>
      </header>
      <main className="relative z-[1] flex-1 overflow-y-auto px-3 pb-8 pt-6 sm:px-6">
        {error && <p role="alert" className="mb-3 text-center text-red-300">{error}</p>}
        {rows === null && !error && <p className="gold-text py-16 text-center text-4xl">LOADING TABLES…</p>}
        {quiet && (
          <div className="mx-auto mb-6 flex max-w-3xl flex-col items-center gap-3 rounded-3xl border-4 border-[#e8e2ff] bg-gradient-to-b from-[#2a1470] to-[#150a40] p-5 text-center shadow-[0_0_0_3px_#1a1030,0_10px_24px_rgba(0,0,0,.6)] sm:flex-row sm:text-left">
            <img src="/ui/lobby/ol-empty.webp" alt="" className="h-24 flex-none" />
            <div className="flex-1">
              <div className="font-display text-3xl tracking-wider">NO ONE IS PLAYING RIGHT NOW…</div>
              <p className="text-white/80">Create a table and share it, sit with the house bots, or warm up at the practice table.</p>
            </div>
            <button className="sh-pill" onClick={() => setCreate(true)}>CREATE A TABLE</button>
          </div>
        )}
        <div className="mx-auto grid max-w-7xl gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {sorted.map((t) => {
            const full = t.seats.length >= t.maxSeats;
            return (
              <div key={t.tableId} className={`relative overflow-hidden rounded-3xl border-4 shadow-[0_0_0_3px_#1a1030,0_10px_24px_rgba(0,0,0,.6)] ${t.practice ? 'border-[#5fe39a] bg-gradient-to-b from-[#0f5e35] to-[#05200f]' : 'border-[#e8e2ff] bg-gradient-to-b from-[#1c2ba8] to-[#0b1158]'}`}>
                <div className="relative flex h-16 items-center gap-3 overflow-hidden px-4">
                  {!t.practice && <img src={cityArt(t.city)} alt="" className="absolute inset-0 h-full w-full object-cover opacity-45" />}
                  <div className="relative min-w-0 flex-1">
                    <div className="truncate font-display text-3xl leading-none tracking-wider drop-shadow-[0_2px_0_rgba(0,0,0,.7)]">{t.practice ? 'PRACTICE TABLE' : (t.city ?? t.name).toUpperCase()}</div>
                    <div className="truncate text-xs text-white/85 drop-shadow">{t.practice ? 'Bots, a coach and tips as you play' : t.name}{t.mine ? ' · your table' : ''}</div>
                  </div>
                  <span className="relative rounded-full border-2 border-white/80 bg-black/50 px-3 py-0.5 font-display text-lg tracking-wider">{t.seats.length}/{t.maxSeats}</span>
                </div>
                <div className="px-3 pt-1"><MiniTable t={t} onPlayer={setPlayer} /></div>
                <div className="flex items-center justify-between gap-2 px-4 pb-4">
                  <div className="font-display text-xl leading-tight tracking-wider">
                    <div>BLINDS {short(t.blinds.smallBlind)}/{short(t.blinds.bigBlind)}</div>
                    <div className="text-sm text-[#8ff0b0]">FREE SEAT{t.handNo ? ` · HAND #${t.handNo}` : ''}</div>
                  </div>
                  <div className="flex gap-2">
                    {t.seats.length > 0 && !t.practice && <button className="sh-pill blue" style={{ minHeight: 44, fontSize: 22, padding: '0 18px' }} onClick={() => go(t.tableId)}>WATCH</button>}
                    {!full && <button className="sh-pill" style={{ minHeight: 44, fontSize: 22, padding: '0 18px' }} onClick={() => go(t.tableId)}>{t.practice ? 'PRACTISE' : 'JOIN'}</button>}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </main>
      {create && <CreateTable stakes={stakes} token={session.token} onClose={() => setCreate(false)} onMade={go} />}
      {player && <ProfileCard playerId={player} onClose={() => setPlayer(null)} />}
    </div>
  );
}

function CreateTable({ stakes, token, onClose, onMade }: { stakes: Stake[]; token: string; onClose: () => void; onMade: (id: string) => void }) {
  const [pick, setPick] = useState(1);
  const [seats, setSeats] = useState<6 | 9>(6);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function make() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ tableId: string }>('/tables', { token, body: { stakes: pick, seats } });
      onMade(r.tableId);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="sh-modal-back" onClick={onClose}>
      <div className="sh-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Create a table">
        <button className="sh-modal-close" onClick={onClose} aria-label="Close">✕</button>
        <h2 className="sh-modal-title">CREATE TABLE</h2>
        <div className="sh-modal-body flex flex-col gap-4">
          <img src="/ui/lobby/ol-create.webp" alt="" className="mx-auto h-24" />
          <div>
            <div className="mb-2 font-display text-2xl tracking-widest text-[#ffd75e]">STAKES (BLINDS)</div>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {stakes.map((s, i) => (
                <button key={i} onClick={() => setPick(i)} aria-pressed={pick === i}
                  className={`rounded-xl border-[3px] py-2 font-display text-xl tracking-wider ${pick === i ? 'border-[#ffc83d] bg-gradient-to-b from-[#34d86b] to-[#0c7a30] shadow-[0_0_12px_#ffc83d]' : 'border-white/40 bg-black/30'}`}>
                  {short(s.sb)}/{short(s.bb)}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="mb-2 font-display text-2xl tracking-widest text-[#ffd75e]">SEATS</div>
            <div className="grid grid-cols-2 gap-2">
              {([6, 9] as const).map((n) => (
                <button key={n} onClick={() => setSeats(n)} aria-pressed={seats === n}
                  className={`rounded-xl border-[3px] py-2 font-display text-2xl tracking-wider ${seats === n ? 'border-[#ffc83d] bg-gradient-to-b from-[#4b7dff] to-[#1a2fa8] shadow-[0_0_12px_#ffc83d]' : 'border-white/40 bg-black/30'}`}>
                  {n} PLAYERS
                </button>
              ))}
            </div>
          </div>
          <p className="text-center text-sm text-white/75">Your table gets a city name and shows in the lobby for everyone. Seats are free.</p>
          {error && <p role="alert" className="text-center text-sm text-red-300">{error}</p>}
          <button className="sh-pill gold mx-auto" disabled={busy} onClick={make}>{busy ? 'ONE MOMENT…' : 'CREATE & SIT DOWN'}</button>
        </div>
      </div>
    </div>
  );
}
