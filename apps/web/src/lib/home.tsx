import { Avatar, BotAvatar } from '../components/art';

export interface PlayerCard {
  id: string;
  name: string;
  avatar: string | null;
  bot: boolean;
  coins: number;
  level: number;
  xp: number;
  pct: number;
  stats: { played: number; won: number; winRate: number; biggestWin: number; last5: ('W' | 'L')[] | string[] };
  rings: { city: string; wins: number }[];
}

export interface HomeData {
  now: number;
  me: PlayerCard;
  bonus: {
    spinReadyAt: number;
    spinEvery: number;
    wheel: number[];
    hourlyReadyAt: number;
    hourlyCoins: number;
    daily: { canClaim: boolean; streak: number; nextReward: number; rewards: number[] };
  };
  invite: { code: string | null; coins: number; invited: number; cap: number };
  avatars: string[];
  unreadNotifications: number;
}

export const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
export const short = (n: number) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M` : n >= 10_000 ? `${+(n / 1000).toFixed(1)}K` : fmt(n));

/** Time left as 3:59:12 or 12:04. */
export function clock(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const p = (x: number) => String(x).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(r)}` : `${m}:${p(r)}`;
}

/** Spade Haven's gold coin. */
export function Coin({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className="coin-svg" style={{ flex: 'none' }}>
      <defs>
        <radialGradient id="cg" cx="35%" cy="30%" r="75%"><stop offset="0" stopColor="#fff6c2" /><stop offset=".45" stopColor="#ffc83d" /><stop offset="1" stopColor="#b86a00" /></radialGradient>
      </defs>
      <circle cx="16" cy="16" r="15" fill="url(#cg)" stroke="#8a4b00" strokeWidth="1.2" />
      <circle cx="16" cy="16" r="11" fill="none" stroke="#fff3b0" strokeOpacity=".6" strokeWidth="1.2" />
      <path d="M16 7.5c-2 3-6 4.8-6 8a3.2 3.2 0 0 0 5.3 2.4l-1 3.1h3.4l-1-3.1A3.2 3.2 0 0 0 22 15.5c0-3.2-4-5-6-8z" fill="#9a5600" />
    </svg>
  );
}

/** A player's picture: their chosen cartoon avatar, a bot portrait, or initials. */
export function PlayerPic({ userId, name, avatar, bot }: { userId: string; name: string; avatar?: string | null; bot?: boolean }) {
  if (avatar && /^c\d\d$/.test(avatar)) return <img src={`/avatars/${avatar}.webp`} alt="" draggable={false} className="h-full w-full object-cover" />;
  if (bot || userId.startsWith('bot-')) return <BotAvatar userId={userId} />;
  return <Avatar userId={userId} name={name} />;
}

/** City artwork for a table (falls back to Las Vegas). */
const CITY_ART: Record<string, string> = {
  'Las Vegas': 'lasvegas', Monaco: 'monaco', Miami: 'miami', 'New York': 'newyork', London: 'london', Chicago: 'chicago', Seattle: 'seattle',
};
export const cityArt = (city?: string | null) => `/ui/city/${CITY_ART[city ?? ''] ?? 'lasvegas'}.webp`;

const INVITE_KEY = 'ph-invite';
/** Remember an invite code from a ?invite=CODE link until the player registers. */
export function captureInvite() {
  try {
    const m = location.href.match(/[?&]invite=([A-Za-z0-9]{4,16})/);
    if (m) localStorage.setItem(INVITE_KEY, m[1]!.toUpperCase());
  } catch { /* storage unavailable */ }
}
export function pendingInvite(): string | undefined {
  try { return localStorage.getItem(INVITE_KEY) ?? undefined; } catch { return undefined; }
}
export function clearInvite() {
  try { localStorage.removeItem(INVITE_KEY); } catch { /* ignore */ }
}
