import { useCallback, useEffect, useState } from 'react';
import { MegaWheel, WheelArt } from '../components/MegaWheel';
import { ProfileCard } from '../components/ProfileCard';
import { GlobeOrbit } from '../components/GlobeOrbit';
import { GetApp } from '../components/GetApp';
import { useInstall } from '../lib/install';
import { ComfortSettings } from '../components/Comfort';
import { api, type Session } from '../lib/api';
import { clock, Coin, fmt, PlayerPic, short, type HomeData } from '../lib/home';
import { useMe } from '../lib/me';
import { play, setSoundEnabled, soundEnabled } from '../lib/sound';

type Modal = null | 'wheel' | 'free' | 'profile' | 'help' | 'settings' | 'invite' | 'app';

/** Ticks once a second so countdowns move. */
function useNow(offset: number) {
  const [now, setNow] = useState(() => Date.now() + offset);
  useEffect(() => {
    setNow(Date.now() + offset);
    const t = setInterval(() => setNow(Date.now() + offset), 1000);
    return () => clearInterval(t);
  }, [offset]);
  return now;
}

const PROMOS = [
  { img: '/ui/trophy.webp', title: 'WEEKLY', sub: 'Free tournament, Saturdays 8 PM ET', href: '#/tournaments' },
  { img: '/ui/lobby/coins.webp', title: 'FREE', sub: 'Spin the mega wheel every 4 hours', modal: 'wheel' as const },
  { img: '/ui/lobby/invite.webp', title: 'INVITE', sub: 'Bring a friend, you both get 2,500', modal: 'invite' as const },
];

/** The Spade Haven-style start page: coins, bonuses, the prize wheel and the three big ways to play. */
export function Home({ session }: { session: Session }) {
  const { me, signOut } = useMe();
  const [data, setData] = useState<HomeData | null>(null);
  const [offset, setOffset] = useState(0);
  const [modal, setModal] = useState<Modal>(null);
  const [promo, setPromo] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const now = useNow(offset);
  const install = useInstall();

  const load = useCallback(async () => {
    try {
      const d = await api<HomeData>('/home', { token: session.token });
      setOffset(d.now - Date.now());
      setData(d);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [session.token]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const t = setInterval(() => setPromo((p) => (p + 1) % PROMOS.length), 5000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  const setCoins = (coins: number) => setData((d) => (d ? { ...d, me: { ...d.me, coins } } : d));

  async function claim(kind: 'hourly' | 'daily') {
    try {
      const r = await api<{ prize: number; coins: number }>(`/bonus/${kind}`, { token: session.token, body: {} });
      setCoins(r.coins);
      play('win');
      setToast(`+${fmt(r.prize)} coins!`);
      void load();
    } catch (e) {
      setToast((e as Error).message);
    }
  }

  async function playNow() {
    try {
      const r = await api<{ tables: { tableId: string; practice: boolean; maxSeats: number; seats: { bot: boolean }[] }[] }>('/lobby', { token: session.token });
      const open = r.tables.filter((t) => !t.practice && t.seats.length < t.maxSeats);
      open.sort((a, b) => b.seats.filter((s) => !s.bot).length - a.seats.filter((s) => !s.bot).length);
      location.hash = `/table/${open[0]?.tableId ?? 'haven-1'}`;
    } catch {
      location.hash = '/table/haven-1';
    }
  }

  if (!data) {
    return (
      <div className="sh-screen items-center justify-center">
        <p className="gold-text text-5xl">{error ? 'COULD NOT LOAD' : 'LOADING…'}</p>
        {error && <button className="sh-pill gold mt-4" onClick={load}>TRY AGAIN</button>}
      </div>
    );
  }

  const b = data.bonus;
  const spinReady = now >= b.spinReadyAt;
  const hourlyReady = now >= b.hourlyReadyAt;
  const spinPct = spinReady ? 100 : Math.max(0, Math.min(100, 100 - ((b.spinReadyAt - now) / b.spinEvery) * 100));
  const gifts = (hourlyReady ? 1 : 0) + (b.daily.canClaim ? 1 : 0) + (spinReady ? 1 : 0);
  const p = PROMOS[promo]!;
  const name = me?.user.name ?? session.user.name;

  return (
    <div className="sh-screen">
      {/* ---------- top bar ---------- */}
      <header className="sh-topbar">
        <button className="sh-avatar" onClick={() => setModal('profile')} aria-label="Your profile">
          <PlayerPic userId={data.me.id} name={name} avatar={data.me.avatar} />
        </button>
        <button className="sh-coins" onClick={() => setModal('free')} aria-label={`${fmt(data.me.coins)} coins. Get free coins`}>
          <Coin size={40} /> <span>{short(data.me.coins)}</span>
          <span className="sh-plus" aria-hidden>+</span>
        </button>
        <button className="sh-free hidden sm:block" onClick={() => setModal('free')}>FREE COINS</button>
        <div className="sh-level" title={`${data.me.pct}% to level ${data.me.level + 1}`}>
          <span className="sh-level-fill" style={{ width: `${Math.max(18, data.me.pct)}%` }} />
          <img src="/ui/lobby/crown.webp" alt="" className="h-[80%]" /> LEVEL {data.me.level}
        </div>
        <div className="ml-auto flex items-center gap-2">
          {!install.installed && (
            <button className="sh-getapp" onClick={() => setModal('app')} aria-label="Put Poker Haven on your desktop or home screen">
              <span aria-hidden>⬇</span><span className="hidden md:inline">GET THE APP</span>
            </button>
          )}
          <button className="sh-roundbtn" onClick={() => setModal('help')} aria-label="Help">?</button>
          <button className="sh-roundbtn" onClick={() => setModal('settings')} aria-label="Settings">⚙</button>
        </div>
      </header>

      {me?.user.isGuest && (
        <div className="relative z-[4] bg-[#ffc83d] px-3 py-1 text-center text-sm text-[#3a1d00]">
          Playing as a guest. <a href="#/signin?mode=register" className="font-bold underline">Add an email</a> to keep your coins and results on any device.
        </div>
      )}

      {/* ---------- middle ---------- */}
      <main className="sh-main">
        <div className="sh-left">
          <button className="sh-promo" onClick={() => (p.modal ? setModal(p.modal) : (location.hash = p.href!.slice(1)))} aria-label={p.sub}>
            <span className="sh-sparkles" aria-hidden>
              <i style={{ top: '12%', left: '14%' }}>✦</i><i style={{ top: '22%', right: '12%', animationDelay: '.7s' }}>✦</i><i style={{ bottom: '24%', left: '10%', animationDelay: '1.3s' }}>✦</i>
            </span>
            <img key={p.img} src={p.img} alt="" style={{ animation: 'fadeSoft .6s ease-out' }} />
            <div className="sh-promo-title gold-text">{p.title}</div>
            <div className="sh-promo-sub">{p.sub}</div>
            <span className="sh-dots">{PROMOS.map((_, i) => <i key={i} className={i === promo ? 'on' : ''} />)}</span>
          </button>
          <div className="sh-chips">
            <button className="sh-chip red" onClick={() => (hourlyReady ? claim('hourly') : setModal('free'))}>
              <img src="/ui/lobby/coins.webp" alt="" />
              <b>+{b.hourlyCoins}</b>
              <small>{hourlyReady ? 'COLLECT' : clock(b.hourlyReadyAt - now)}</small>
              {hourlyReady && <span className="sh-tag ready">READY</span>}
            </button>
            <button className="sh-chip purple" onClick={() => (b.daily.canClaim ? claim('daily') : setModal('free'))}>
              <img src="/ui/lobby/gift.webp" alt="" />
              <b>DAY {Math.min(7, b.daily.streak + (b.daily.canClaim ? 1 : 0))}</b>
              <small>{b.daily.canClaim ? `+${short(b.daily.nextReward)}` : 'TOMORROW'}</small>
              {b.daily.canClaim && <span className="sh-tag ready">READY</span>}
            </button>
            <button className="sh-chip green" onClick={() => setModal('invite')}>
              <img src="/ui/lobby/invite.webp" alt="" />
              <b>INVITE</b>
              <small>+{short(data.invite.coins)}</small>
            </button>
          </div>
        </div>

        <div className="sh-rings">
          <button className="ring-btn green" onClick={playNow}>
            <div className="ring"><div className="ring-inner"><img className="ring-art" src="/ui/lobby/play.webp" alt="" /></div>{[0, 1, 2, 3].map((k) => <i key={k} className={`ring-bolt b${k}`}><span>{'\u2660\uFE0E'}</span></i>)}</div>
            <span className="ring-label">PLAY NOW</span>
          </button>
          <button className="ring-btn blue" onClick={() => (location.hash = '/lobby')}>
            <div className="ring"><div className="ring-inner"><GlobeOrbit /></div>{[0, 1, 2, 3].map((k) => <i key={k} className={`ring-bolt b${k}`}><span>{'\u2660\uFE0E'}</span></i>)}</div>
            <span className="ring-label">ONLINE LOBBY</span>
          </button>
          <button className="ring-btn purple" onClick={() => (location.hash = '/tournaments')}>
            <div className="ring"><div className="ring-inner"><img className="ring-art" src="/ui/trophy.webp" alt="" /></div>{[0, 1, 2, 3].map((k) => <i key={k} className={`ring-bolt b${k}`}><span>{'\u2660\uFE0E'}</span></i>)}</div>
            <span className="ring-label">TOURNAMENT</span>
            <span className="ring-badge">SATURDAYS 8 PM</span>
          </button>
        </div>
      </main>

      {/* ---------- bottom nav ---------- */}
      <nav className="sh-bottom" aria-label="More">
        <button onClick={() => (location.hash = '/leaderboard')}><img src="/ui/lobby/podium.webp" alt="" />LEADERS</button>
        <button onClick={() => setModal('profile')}><img src="/ui/trophy.webp" alt="" />TROPHY</button>
        <button className={`sh-mega ${spinReady ? 'ready' : ''}`} onClick={() => setModal('wheel')} aria-label={spinReady ? 'Spin the mega wheel' : `Mega wheel in ${clock(b.spinReadyAt - now)}`}>
          {spinReady ? (
            <>
              <span className="mega-peek-half" aria-hidden><WheelArt rotClass="mega-peek-rot" /></span>
              <span className="sh-mega-spin">SPIN!</span>
            </>
          ) : (
            <>
              <span className="sh-mega-title">MEGA SPIN IN <b>{clock(b.spinReadyAt - now)}</b></span>
              <span className="sh-mega-bar"><span className="sh-mega-fill" style={{ width: `${spinPct}%` }} /></span>
            </>
          )}
        </button>
        <button onClick={() => setModal('free')}><img src="/ui/lobby/gift.webp" alt="" />GIFTS{gifts > 0 && <span className="sh-badge">{gifts}</span>}</button>
        <button onClick={() => setModal('invite')}><img src="/ui/lobby/friends.webp" alt="" />FRIENDS</button>
      </nav>

      {toast && (
        <div role="status" className="fixed left-1/2 top-24 z-[90] -translate-x-1/2 rounded-full border-[3px] border-[#fff1a8] bg-gradient-to-b from-[#ffd75e] to-[#c97800] px-6 py-2 font-display text-3xl tracking-widest text-[#3a1d00] shadow-[0_8px_24px_rgba(0,0,0,.6)]" style={{ animation: 'pop .25s' }}>
          {toast}
        </div>
      )}

      {/* ---------- popups ---------- */}
      {modal === 'wheel' && (
        <MegaWheel
          readyAt={b.spinReadyAt}
          now={now}
          onSpin={async () => {
            const r = await api<{ index: number; prize: number; coins: number; nextAt: number }>('/bonus/spin', { token: session.token, body: {} });
            setTimeout(() => setData((d) => (d ? { ...d, me: { ...d.me, coins: r.coins }, bonus: { ...d.bonus, spinReadyAt: r.nextAt } } : d)), 5800);
            return r;
          }}
          onClose={() => { setModal(null); void load(); }}
        />
      )}
      {modal === 'free' && <FreeCoins data={data} now={now} onClose={() => setModal(null)} onClaim={claim} onWheel={() => setModal('wheel')} onInvite={() => setModal('invite')} />}
      {modal === 'invite' && <Invite data={data} onClose={() => setModal(null)} />}
      {modal === 'profile' && <ProfileCard playerId={data.me.id} avatars={data.avatars} onClose={() => setModal(null)} onChanged={load} />}
      {modal === 'help' && <Help onClose={() => setModal(null)} />}
      {modal === 'app' && <GetApp onClose={() => setModal(null)} />}
      {modal === 'settings' && <Settings admin={me?.user.role === 'admin'} guest={!!me?.user.isGuest} onClose={() => setModal(null)} onSignOut={signOut} onApp={() => setModal('app')} />}
    </div>
  );
}

function Shell({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="sh-modal-back" onClick={onClose}>
      <div className={`sh-modal ${wide ? 'wide' : ''}`} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
        <button className="sh-modal-close" onClick={onClose} aria-label="Close">✕</button>
        <h2 className="sh-modal-title">{title}</h2>
        <div className="sh-modal-body">{children}</div>
      </div>
    </div>
  );
}

function Row({ img, title, note, children }: { img: string; title: string; note: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-3 rounded-2xl border-2 border-white/25 bg-black/25 p-3">
      <img src={img} alt="" className="h-12 w-12 flex-none object-contain sm:h-14 sm:w-14" />
      <div className="min-w-[160px] flex-1">
        <div className="font-display text-2xl leading-none tracking-wider">{title}</div>
        <div className="text-sm text-white/75">{note}</div>
      </div>
      {children}
    </div>
  );
}

/** Every free way to get coins, in one place. */
function FreeCoins({ data, now, onClose, onClaim, onWheel, onInvite }: {
  data: HomeData; now: number; onClose: () => void; onClaim: (k: 'hourly' | 'daily') => void; onWheel: () => void; onInvite: () => void;
}) {
  const b = data.bonus;
  const day = b.daily.streak + (b.daily.canClaim ? 1 : 0);
  return (
    <Shell title="FREE COINS" onClose={onClose}>
      <div className="flex flex-col gap-3">
        <Row img="/ui/lobby/coins.webp" title={`+${b.hourlyCoins} EVERY HOUR`} note="Pop back in every hour for a top-up.">
          <button className="sh-pill" disabled={now < b.hourlyReadyAt} onClick={() => onClaim('hourly')}>{now < b.hourlyReadyAt ? clock(b.hourlyReadyAt - now) : 'COLLECT'}</button>
        </Row>
        <div className="rounded-2xl border-2 border-white/25 bg-black/25 p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div>
              <div className="font-display text-2xl leading-none tracking-wider">DAILY GIFT</div>
              <div className="text-sm text-white/75">Come back each day: the gift grows for 7 days in a row.</div>
            </div>
            <button className="sh-pill purple" disabled={!b.daily.canClaim} onClick={() => onClaim('daily')}>{b.daily.canClaim ? 'CLAIM' : 'TOMORROW'}</button>
          </div>
          <div className="grid grid-cols-7 gap-1">
            {b.daily.rewards.map((r, i) => {
              const done = i < b.daily.streak;
              const today = b.daily.canClaim && i === day - 1;
              return (
                <div key={i} className={`flex flex-col items-center rounded-lg border-2 py-1 ${today ? 'border-[#ffc83d] bg-[#5a2ed8] shadow-[0_0_12px_#ffc83d]' : done ? 'border-[#34d86b] bg-[#0c7a30]/60' : 'border-white/20 bg-black/30'}`}>
                  <span className="font-display text-xs tracking-wider text-white/75">DAY {i + 1}</span>
                  <Coin size={18} />
                  <span className="font-display text-sm">{short(r)}</span>
                  {done && <span className="text-xs">✓</span>}
                </div>
              );
            })}
          </div>
        </div>
        <Row img="/ui/lobby/coins.webp" title="MEGA WHEEL" note="Spin every 4 hours for up to 10,000 coins.">
          <button className="sh-pill gold" onClick={onWheel}>{now >= b.spinReadyAt ? 'SPIN' : clock(b.spinReadyAt - now)}</button>
        </Row>
        <Row img="/ui/lobby/invite.webp" title={`INVITE: +${fmt(data.invite.coins)}`} note="You and your friend both get coins when they sign up.">
          <button className="sh-pill blue" onClick={onInvite}>INVITE</button>
        </Row>
        <p className="text-center text-xs text-white/60">Coins are play money only. They can't be bought, sold or cashed out.</p>
      </div>
    </Shell>
  );
}

function Invite({ data, onClose }: { data: HomeData; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const link = data.invite.code ? `${location.origin}/?invite=${data.invite.code}#/signin?mode=register` : null;
  async function share() {
    if (!link) return;
    const text = `Come play Texas Hold'em with me on Poker Haven. Free play chips, no real money. We both get ${fmt(data.invite.coins)} coins:`;
    try {
      if (navigator.share) { await navigator.share({ title: 'Poker Haven', text, url: link }); return; }
    } catch { /* fall back to copy */ }
    try {
      await navigator.clipboard.writeText(`${text} ${link}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard unavailable */ }
  }
  return (
    <Shell title="INVITE FRIENDS" onClose={onClose}>
      <div className="flex flex-col items-center gap-3 text-center">
        <img src="/ui/lobby/friends.webp" alt="" className="h-24" />
        <p className="text-white/85">When a friend creates an account with your link, <b>you both get {fmt(data.invite.coins)} coins</b>.</p>
        {link ? (
          <>
            <div className="w-full break-all rounded-xl border-2 border-white/30 bg-black/40 px-3 py-2 font-mono text-sm">{link}</div>
            <div className="font-display text-xl tracking-widest text-[#ffd75e]">YOUR CODE: {data.invite.code}</div>
            <button className="sh-pill" onClick={share}>{copied ? 'COPIED!' : 'SHARE MY LINK'}</button>
          </>
        ) : (
          <p className="text-white/70">Your invite link is on its way. Try again in a moment.</p>
        )}
        <p className="text-sm text-white/65">Friends invited: {data.invite.invited} of {data.invite.cap}</p>
      </div>
    </Shell>
  );
}

function Help({ onClose }: { onClose: () => void }) {
  const items: [string, string][] = [
    ['Play now', 'Jumps straight into the busiest open table. Seats are free: coins are never taken to sit down.'],
    ['Online lobby', 'See every table and who is sitting there. Watch a game, join one, or create your own city table.'],
    ['Tournament', 'A free weekly tournament every Saturday at 8 PM Eastern. Register in advance from the tournament page.'],
    ['Free coins', 'Collect +100 every hour, a daily gift that grows for 7 days, and a mega wheel spin every 4 hours.'],
    ['Practice', 'The practice table has a coach that explains your options. Find it at the top of the online lobby.'],
    ['Get the app', 'Tap GET THE APP at the top to put Poker Haven on your desktop or phone home screen, so it opens with one click.'],
    ['Play money only', 'Coins and chips are for fun. They have no cash value and can never be bought, sold or withdrawn.'],
  ];
  return (
    <Shell title="HOW IT WORKS" onClose={onClose}>
      <div className="flex flex-col gap-2">
        {items.map(([t, d]) => (
          <div key={t} className="rounded-xl border-2 border-white/20 bg-black/25 px-3 py-2">
            <div className="font-display text-xl tracking-wider text-[#ffd75e]">{t}</div>
            <div className="text-sm text-white/85">{d}</div>
          </div>
        ))}
      </div>
    </Shell>
  );
}

function Settings({ admin, guest, onClose, onSignOut, onApp }: { admin: boolean; guest: boolean; onClose: () => void; onSignOut: () => void; onApp: () => void }) {
  const [sound, setSound] = useState(soundEnabled());
  return (
    <Shell title="SETTINGS" onClose={onClose}>
      <div className="flex flex-col gap-3">
        <label className="flex cursor-pointer items-center justify-between rounded-xl border-2 border-white/20 bg-black/25 px-4 py-3">
          <span className="font-display text-2xl tracking-wider">SOUND</span>
          <input type="checkbox" className="h-6 w-6 accent-[#34d86b]" checked={sound} onChange={(e) => { setSound(e.target.checked); setSoundEnabled(e.target.checked); }} />
        </label>
        <ComfortSettings />
        <a href="#/me" className="sh-pill blue">MY ACCOUNT &amp; HISTORY</a>
        <button className="sh-pill purple" onClick={onApp}>ADD TO DESKTOP / HOME SCREEN</button>
        {guest && <a href="#/signin?mode=register" className="sh-pill">ADD AN EMAIL</a>}
        {admin && <a href="#/admin" className="sh-pill purple">ADMIN</a>}
        <button className="sh-pill gold" onClick={() => { onClose(); onSignOut(); }}>SIGN OUT</button>
      </div>
    </Shell>
  );
}
