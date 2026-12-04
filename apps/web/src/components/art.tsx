/**
 * Original Poker Haven artwork, drawn as SVG so it stays sharp at any size and needs no downloads.
 * Mood: a high-floor casino lounge at night, crimson and gold, a lit skyline through tall windows.
 */
import { memo } from 'react';
import type React from 'react';

/* ---------- Night skyline through lounge windows ---------- */

const BUILDINGS: [number, number, number, string][] = [
  // x, width, height, colour
  [0, 70, 210, '#2b1238'], [60, 46, 290, '#341544'], [100, 80, 180, '#2a1036'], [175, 38, 330, '#3d1a4f'],
  [210, 90, 240, '#2f133e'], [295, 54, 380, '#46205a'], [345, 70, 200, '#2a1036'], [410, 44, 300, '#3a184b'],
  [450, 96, 260, '#2f133e'], [540, 60, 420, '#4b2260'], [596, 80, 230, '#2c1139'], [670, 40, 310, '#3b194d'],
  [706, 92, 190, '#2a1036'], [792, 58, 360, '#44205a'], [846, 76, 250, '#2f133e'], [918, 44, 300, '#3a184b'],
  [958, 90, 210, '#2b1238'], [1044, 62, 340, '#41205a'], [1102, 98, 220, '#2f133e'], [1196, 50, 280, '#3a184b'],
  [1240, 80, 200, '#2b1238'], [1316, 60, 260, '#341544'], [1372, 90, 190, '#2a1036'], [1458, 60, 300, '#3d1a4f'],
  [1514, 86, 230, '#2f133e'],
];

function windows(x: number, w: number, h: number, seed: number) {
  const out: JSX.Element[] = [];
  const cols = Math.max(2, Math.floor(w / 13));
  const rows = Math.floor((h - 20) / 16);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const on = ((seed * 31 + r * 17 + c * 7) % 11) < 6;
      if (!on) continue;
      const warm = (seed + r + c) % 4 === 0;
      out.push(
        <rect key={`${r}-${c}`} x={x + 5 + c * ((w - 10) / cols)} y={600 - h + 14 + r * 16} width={(w - 10) / cols - 4} height={7} rx={1}
          fill={warm ? '#ffcf7a' : '#ffb3d4'} opacity={warm ? 0.85 : 0.55} />,
      );
    }
  }
  return out;
}

export const Backdrop = memo(function Backdrop() {
  return (
    <svg className="absolute inset-0 h-full w-full" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#0b0624" />
          <stop offset="0.45" stopColor="#2a0c3e" />
          <stop offset="0.75" stopColor="#6b1a4f" />
          <stop offset="1" stopColor="#b03a52" />
        </linearGradient>
        <radialGradient id="glow" cx="0.5" cy="0.62" r="0.6">
          <stop offset="0" stopColor="#ff7aa8" stopOpacity="0.35" />
          <stop offset="1" stopColor="#ff7aa8" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="room" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2a0710" stopOpacity="0" />
          <stop offset="0.35" stopColor="#1c040b" stopOpacity="0.92" />
          <stop offset="1" stopColor="#0d0206" />
        </linearGradient>
        <linearGradient id="column" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#3b0d18" />
          <stop offset="0.5" stopColor="#7a3a2a" />
          <stop offset="1" stopColor="#3b0d18" />
        </linearGradient>
        <linearGradient id="curtain" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#4a0716" />
          <stop offset="0.25" stopColor="#8e1a32" />
          <stop offset="0.5" stopColor="#5a0a1c" />
          <stop offset="0.75" stopColor="#8e1a32" />
          <stop offset="1" stopColor="#4a0716" />
        </linearGradient>
      </defs>
      <rect width="1600" height="900" fill="url(#sky)" />
      {Array.from({ length: 60 }, (_, i) => (
        <circle key={i} cx={(i * 263) % 1600} cy={(i * 97) % 260} r={i % 5 === 0 ? 1.6 : 0.9} fill="#fff"
          style={{ animation: `twinkle ${3 + (i % 5)}s ease-in-out ${i % 7}s infinite` }} />
      ))}
      <rect width="1600" height="900" fill="url(#glow)" />
      {BUILDINGS.map(([x, w, h, c], i) => (
        <g key={i}>
          <rect x={x} y={600 - h} width={w} height={h + 300} fill={c} />
          {i % 4 === 1 && <rect x={x + w / 2 - 2} y={600 - h - 40} width={4} height={40} fill={c} />}
          {i % 4 === 1 && <circle cx={x + w / 2} cy={600 - h - 42} r={3} fill="#ff5c8a" />}
          {windows(x, w, h, i)}
        </g>
      ))}
      {/* A tall gold-crowned tower as the skyline's centrepiece */}
      <path d="M760 600 V250 L800 190 L840 250 V600 Z" fill="#5a2a5e" />
      <path d="M770 250 L800 205 L830 250 Z" fill="#f2c25a" opacity="0.9" />
      {windows(770, 60, 340, 99)}
      {/* Window frames and columns of the lounge */}
      {[0, 400, 800, 1200, 1600].map((x) => (
        <rect key={x} x={x - 26} y={0} width={52} height={900} fill="url(#column)" />
      ))}
      <rect x="0" y="0" width="1600" height="26" fill="#3b0d18" />
      <rect x="0" y="22" width="1600" height="4" fill="#d9a23a" opacity="0.6" />
      {/* Curtains */}
      <path d="M0 0 H150 C130 200 160 420 120 900 H0 Z" fill="url(#curtain)" />
      <path d="M1600 0 H1450 C1470 200 1440 420 1480 900 H1600 Z" fill="url(#curtain)" />
      {/* The room in front of the windows */}
      <rect x="0" y="420" width="1600" height="480" fill="url(#room)" />
    </svg>
  );
});

/* ---------- The dealer: an original character ---------- */

export const Dealer = memo(function Dealer({ className = '', style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg className={className} style={style} viewBox="0 0 200 190" aria-label="Dealer" role="img">
      <defs>
        <linearGradient id="vest" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8e1a32" />
          <stop offset="1" stopColor="#4a0716" />
        </linearGradient>
        <linearGradient id="hair" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#3a2416" />
          <stop offset="1" stopColor="#1e120a" />
        </linearGradient>
        <radialGradient id="skin" cx="0.45" cy="0.4" r="0.7">
          <stop offset="0" stopColor="#f1c7a0" />
          <stop offset="1" stopColor="#c98f66" />
        </radialGradient>
      </defs>
      {/* shoulders, shirt, vest */}
      <path d="M30 190 C34 140 62 122 100 120 C138 122 166 140 170 190 Z" fill="#f6efe6" />
      <path d="M30 190 C34 142 60 126 84 122 L100 170 L116 122 C140 126 166 142 170 190 Z" fill="url(#vest)" />
      <path d="M84 122 L100 170 L116 122" fill="none" stroke="#efc35e" strokeWidth="2" />
      {/* name badge */}
      <rect x="122" y="150" width="26" height="8" rx="2" fill="#efc35e" />
      {/* neck and bow tie */}
      <path d="M88 104 H112 V124 C106 128 94 128 88 124 Z" fill="#d9a27b" />
      <path d="M86 124 L100 131 L86 138 Z M114 124 L100 131 L114 138 Z" fill="#efc35e" />
      <circle cx="100" cy="131" r="3.5" fill="#b98422" />
      {/* head */}
      <ellipse cx="100" cy="78" rx="30" ry="35" fill="url(#skin)" />
      {/* hair: sleek bob with a side part */}
      <path d="M66 82 C60 40 84 30 104 31 C130 32 142 50 136 86 C134 98 132 104 128 108 C130 88 128 66 118 56 C104 64 86 62 74 58 C70 70 70 90 72 108 C68 102 66 92 66 82 Z" fill="url(#hair)" />
      {/* face */}
      <path d="M86 77 q5 -4 10 0" stroke="#3a2416" strokeWidth="2.4" fill="none" strokeLinecap="round" />
      <path d="M106 77 q5 -4 10 0" stroke="#3a2416" strokeWidth="2.4" fill="none" strokeLinecap="round" />
      <path d="M100 82 q-2 8 1 10" stroke="#b07552" strokeWidth="1.6" fill="none" strokeLinecap="round" />
      <path d="M90 98 q10 7 21 0" stroke="#8e1a32" strokeWidth="3" fill="none" strokeLinecap="round" />
      <ellipse cx="84" cy="90" rx="5" ry="3" fill="#e88a8a" opacity="0.35" />
      <ellipse cx="117" cy="90" rx="5" ry="3" fill="#e88a8a" opacity="0.35" />
      {/* earrings */}
      <circle cx="70" cy="92" r="2.5" fill="#efc35e" />
      <circle cx="131" cy="92" r="2.5" fill="#efc35e" />
      {/* hands holding the deck */}
      <ellipse cx="80" cy="182" rx="13" ry="8" fill="#d9a27b" />
      <ellipse cx="120" cy="182" rx="13" ry="8" fill="#d9a27b" />
      <rect x="88" y="170" width="24" height="16" rx="2" fill="#5a0a1c" stroke="#efc35e" strokeWidth="1.5" />
    </svg>
  );
});

/* ---------- Logo ---------- */

export function Logo({ className = '' }: { className?: string }) {
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <svg viewBox="0 0 64 64" className="h-[1.6em] w-[1.6em]" aria-hidden>
        <circle cx="32" cy="32" r="29" fill="#7a1430" stroke="#efc35e" strokeWidth="4" />
        {Array.from({ length: 8 }, (_, i) => (
          <rect key={i} x="30" y="3" width="4" height="8" fill="#fbf1dc" transform={`rotate(${i * 45} 32 32)`} />
        ))}
        <path d="M32 17c-5 8-13 12-13 19a7 7 0 0 0 12 4l-3 8h8l-3-8a7 7 0 0 0 12-4c0-7-8-11-13-19z" fill="#fbf1dc" />
      </svg>
      <span className="whitespace-nowrap font-display leading-none">
        <span className="text-gold-400">POKER</span> <span className="text-cream">HAVEN</span>
      </span>
    </div>
  );
}

/* ---------- Chips ---------- */

const CHIP_COLOURS = [
  { min: 100_000, face: '#1f1f1f', edge: '#efc35e' },
  { min: 25_000, face: '#6a2c91', edge: '#f3e6ff' },
  { min: 5_000, face: '#c0392b', edge: '#fbf1dc' },
  { min: 1_000, face: '#e8ad35', edge: '#3a1a02' },
  { min: 500, face: '#2f7fc4', edge: '#eef6ff' },
  { min: 100, face: '#1f7d45', edge: '#f0fff5' },
  { min: 0, face: '#f4f1ea', edge: '#9c1530' },
];

export function ChipStack({ amount, size = 1 }: { amount: number; size?: number }) {
  const n = Math.min(5, Math.max(1, Math.ceil(Math.log10(Math.max(amount, 10)) - 0.5)));
  const colour = CHIP_COLOURS.find((c) => amount >= c.min)!;
  return (
    <svg viewBox={`0 0 24 ${16 + n * 3}`} style={{ width: `calc(var(--u) * ${2.2 * size})` }} aria-hidden>
      {Array.from({ length: n }, (_, i) => {
        const y = 4 + (n - 1 - i) * 3;
        return (
          <g key={i}>
            <ellipse cx="12" cy={y + 7} rx="10.5" ry="5" fill="#00000055" />
            <ellipse cx="12" cy={y + 5} rx="10.5" ry="5" fill={colour.face} stroke={colour.edge} strokeWidth="1.1" strokeDasharray="3 2.2" />
            <ellipse cx="12" cy={y + 5} rx="5.5" ry="2.6" fill="none" stroke={colour.edge} strokeWidth="0.8" />
          </g>
        );
      })}
    </svg>
  );
}

/* ---------- Avatars: generated from the user id, no photos ---------- */

const AVATAR_BG = [
  ['#7a1430', '#d6246e'], ['#2a3f8f', '#5aa7e8'], ['#1f6b4a', '#49c27a'], ['#6a2c91', '#c084fc'],
  ['#8f4b14', '#efc35e'], ['#0f5c6e', '#38c6d9'], ['#5b1d1d', '#f97316'], ['#3b3b6d', '#a5b4fc'],
];
const SUIT_GLYPHS = ['♠', '♥', '♦', '♣'];

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function Avatar({ userId, name }: { userId: string; name: string }) {
  const h = hash(userId);
  const [a, b] = AVATAR_BG[h % AVATAR_BG.length]!;
  const initials = name.replace(/#\d+$/, '').split(/[\s_-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';
  const glyph = SUIT_GLYPHS[(h >> 4) % 4];
  return (
    <svg viewBox="0 0 100 100" className="h-full w-full" aria-hidden>
      <defs>
        <linearGradient id={`av-${h}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={a} />
          <stop offset="1" stopColor={b} />
        </linearGradient>
      </defs>
      <circle cx="50" cy="50" r="50" fill={`url(#av-${h})`} />
      <text x="72" y="36" fontSize="26" fill="#ffffff" opacity="0.25" textAnchor="middle">{glyph}</text>
      <text x="50" y="64" fontSize="38" fontWeight="700" fill="#fff" textAnchor="middle" fontFamily="system-ui, sans-serif">{initials}</text>
    </svg>
  );
}

/* ---------- House bots: a friendly robot face, tinted per bot ---------- */

const BOT_TINTS: [string, string][] = [
  ['#3b82f6', '#1e3a8a'], ['#10b981', '#065f46'], ['#f59e0b', '#92400e'], ['#a855f7', '#581c87'],
  ['#ef4444', '#7f1d1d'], ['#14b8a6', '#134e4a'], ['#64748b', '#1e293b'], ['#ec4899', '#831843'],
];

/** Spade Haven's bot portraits, one per house bot (files in public/bots). */
const BOT_PHOTOS: Record<string, string> = {
  'bot-1': '/bots/b1.webp', // Jasmine
  'bot-2': '/bots/b17.webp', // Mateo
  'bot-3': '/bots/b15.webp', // Kenji
  'bot-4': '/bots/b13.webp', // Darius
  'bot-5': '/bots/b9.webp', // Fiona
  'bot-6': '/bots/b8.webp', // Imani
  'bot-7': '/bots/b21.webp', // Giorgio
  'bot-8': '/bots/b6.webp', // Aiko
};

export function BotAvatar({ userId }: { userId: string }) {
  const src = BOT_PHOTOS[userId];
  if (src) return <img src={src} alt="" draggable={false} className="h-full w-full object-cover" />;
  return <RobotFace userId={userId} />;
}

/** Fallback robot face for any bot without a portrait. */
function RobotFace({ userId }: { userId: string }) {
  const n = Math.max(0, (parseInt(userId.replace(/\D/g, ''), 10) || 1) - 1) % BOT_TINTS.length;
  const [a, b] = BOT_TINTS[n]!;
  const id = `bot-${n}`;
  return (
    <svg viewBox="0 0 100 100" className="h-full w-full" aria-hidden>
      <defs>
        <linearGradient id={`${id}-bg`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={a} />
          <stop offset="1" stopColor={b} />
        </linearGradient>
        <linearGradient id={`${id}-head`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f4f1ea" />
          <stop offset="1" stopColor="#c9c3b6" />
        </linearGradient>
      </defs>
      <circle cx="50" cy="50" r="50" fill={`url(#${id}-bg)`} />
      {/* antenna */}
      <line x1="50" y1="14" x2="50" y2="26" stroke="#e9e4da" strokeWidth="3" strokeLinecap="round" />
      <circle cx="50" cy="12" r="4.5" fill="#f8dd94" />
      {/* ears */}
      <rect x="15" y="43" width="9" height="18" rx="4" fill="#bdb6a8" />
      <rect x="76" y="43" width="9" height="18" rx="4" fill="#bdb6a8" />
      {/* head */}
      <rect x="22" y="26" width="56" height="50" rx="16" fill={`url(#${id}-head)`} />
      {/* visor */}
      <rect x="29" y="37" width="42" height="20" rx="10" fill="#1b1020" />
      <circle cx="40" cy="47" r="5" fill={a} />
      <circle cx="60" cy="47" r="5" fill={a} />
      <circle cx="41.5" cy="45.5" r="1.6" fill="#fff" opacity="0.9" />
      <circle cx="61.5" cy="45.5" r="1.6" fill="#fff" opacity="0.9" />
      {/* smile */}
      <path d="M40 65 Q50 71 60 65" fill="none" stroke="#5b5348" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/* ---------- The casino lounge behind the table (an original scene) ---------- */

export const CasinoBackdrop = memo(function CasinoBackdrop() {
  // Soft out-of-focus lights, placed with a fixed pattern so they don't jump between renders.
  const bokeh = Array.from({ length: 46 }, (_, i) => ({
    x: (i * 337 + 90) % 1600,
    y: 120 + ((i * 151) % 520),
    r: 6 + ((i * 7) % 22),
    c: ['#ffcf7a', '#ff5c7a', '#6fa8ff', '#ffe9b8', '#b18cff'][i % 5]!,
    o: 0.08 + ((i * 13) % 10) / 70,
  }));
  return (
    <svg className="absolute inset-0 h-full w-full" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <defs>
        <radialGradient id="cb-room" cx="0.5" cy="0.25" r="0.85">
          <stop offset="0" stopColor="#2a1d4a" />
          <stop offset="0.45" stopColor="#14102c" />
          <stop offset="1" stopColor="#06050f" />
        </radialGradient>
        <linearGradient id="cb-ring" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#f6c56b" stopOpacity="0" />
          <stop offset="0.5" stopColor="#ffe3a3" />
          <stop offset="1" stopColor="#f6c56b" stopOpacity="0" />
        </linearGradient>
        <radialGradient id="cb-blue" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#3d6bff" stopOpacity="0.55" />
          <stop offset="1" stopColor="#3d6bff" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="cb-red" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#ff2a55" stopOpacity="0.5" />
          <stop offset="1" stopColor="#ff2a55" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="cb-spot" cx="0.5" cy="0" r="0.9">
          <stop offset="0" stopColor="#ffe6b0" stopOpacity="0.32" />
          <stop offset="1" stopColor="#ffe6b0" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="cb-floor" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#07060f" stopOpacity="0" />
          <stop offset="0.4" stopColor="#07060f" stopOpacity="0.85" />
          <stop offset="1" stopColor="#030208" />
        </linearGradient>
        <linearGradient id="cb-pillar" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#0c0a1c" />
          <stop offset="0.5" stopColor="#241a3c" />
          <stop offset="1" stopColor="#0c0a1c" />
        </linearGradient>
        <filter id="cb-blur" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="6" /></filter>
        <filter id="cb-soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3" /></filter>
      </defs>
      <rect width="1600" height="900" fill="url(#cb-room)" />

      {/* Ceiling: concentric light rings over the table */}
      {[0, 1, 2, 3].map((i) => (
        <ellipse key={i} cx="800" cy={70 + i * 14} rx={760 - i * 150} ry={120 - i * 22} fill="none" stroke="url(#cb-ring)" strokeWidth={i === 0 ? 5 : 3} opacity={0.75 - i * 0.12} />
      ))}
      {[0, 1, 2, 3].map((i) => (
        <ellipse key={`g${i}`} cx="800" cy={70 + i * 14} rx={760 - i * 150} ry={120 - i * 22} fill="none" stroke="#ffd98a" strokeWidth="14" opacity="0.12" filter="url(#cb-blur)" />
      ))}
      <ellipse cx="800" cy="40" rx="900" ry="420" fill="url(#cb-spot)" />

      {/* Side walls: tall panels with neon edges, blue on the left, red on the right */}
      {[90, 330, 1270, 1510].map((x, i) => (
        <g key={x}>
          <rect x={x - 45} y="150" width="90" height="750" fill="url(#cb-pillar)" />
          <rect x={x - 45} y="150" width="3" height="750" fill={i < 2 ? '#6f95ff' : '#ff5c7a'} opacity="0.55" filter="url(#cb-soft)" />
          <rect x={x + 42} y="150" width="3" height="750" fill={i < 2 ? '#6f95ff' : '#ff5c7a'} opacity="0.55" filter="url(#cb-soft)" />
        </g>
      ))}
      <ellipse cx="200" cy="420" rx="320" ry="360" fill="url(#cb-blue)" />
      <ellipse cx="1400" cy="420" rx="320" ry="360" fill="url(#cb-red)" />

      {/* Distant lounge: a row of warm lamps and screens, out of focus */}
      {[470, 610, 990, 1130].map((x) => (
        <rect key={x} x={x - 50} y="300" width="100" height="60" rx="6" fill="#3a5bd6" opacity="0.22" filter="url(#cb-soft)" />
      ))}
      {bokeh.map((b, i) => (
        <circle key={i} cx={b.x} cy={b.y} r={b.r} fill={b.c} opacity={b.o} filter="url(#cb-soft)" />
      ))}

      {/* Floor fading into the dark under the table */}
      <rect x="0" y="380" width="1600" height="520" fill="url(#cb-floor)" />
    </svg>
  );
});
