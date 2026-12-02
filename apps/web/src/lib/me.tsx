import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError, saveSession, type Session } from './api';

export interface Cosmetic {
  id: string;
  kind: 'card_back' | 'table_felt' | 'chip_set';
  name: string;
  asset_key: string;
  owned: boolean;
  equipped: boolean;
}

export interface Badge {
  id: string;
  name: string;
  description: string;
  icon_key: string;
  times: number;
}

export interface Me {
  user: { id: string; name: string; role: 'player' | 'admin'; isGuest: boolean; email: string | null; emailVerified: boolean };
  cosmetics: Cosmetic[];
  equipped: { cardBack: string; felt: string; frame: string };
  badges: Badge[];
  prefs: { emailEnabled: boolean; weeklyEnabled: boolean };
  unreadNotifications: number;
}

interface Ctx {
  session: Session | null;
  me: Me | null;
  setSession: (s: Session | null) => void;
  refresh: () => Promise<void>;
  signOut: () => void;
}

const MeContext = createContext<Ctx>({ session: null, me: null, setSession: () => {}, refresh: async () => {}, signOut: () => {} });

export function MeProvider({ initial, children }: { initial: Session | null; children: ReactNode }) {
  const [session, setSessionState] = useState<Session | null>(initial);
  const [me, setMe] = useState<Me | null>(null);

  const setSession = useCallback((s: Session | null) => {
    saveSession(s);
    setSessionState(s);
    if (!s) setMe(null);
  }, []);

  const refresh = useCallback(async () => {
    if (!session) return;
    try {
      setMe(await api<Me>('/me', { token: session.token }));
    } catch (e) {
      // Expired or suspended session: sign out so the lobby shows the sign-in card.
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) setSession(null);
    }
  }, [session, setSession]);

  useEffect(() => {
    void refresh();
    const id = setInterval(refresh, 60_000);
    return () => clearInterval(id);
  }, [refresh]);

  const signOut = useCallback(() => {
    void fetch('/api/v1/auth/logout', { method: 'POST' });
    setSession(null);
    location.hash = '';
  }, [setSession]);

  return <MeContext.Provider value={{ session, me, setSession, refresh, signOut }}>{children}</MeContext.Provider>;
}

export const useMe = () => useContext(MeContext);

/** The viewer's own card back and felt (frames are per seat and come from the table). */
export function useCosmetics() {
  const { me } = useMe();
  return me?.equipped ?? { cardBack: 'crimson', felt: 'vegas', frame: 'none' };
}

export const CARD_BACKS: Record<string, { base: string; pattern: string; trim: string }> = {
  crimson: { base: '#5e0a1c', pattern: '#8e1a32', trim: '#efc35e' },
  midnight: { base: '#101a3d', pattern: '#22356f', trim: '#c8d6ff' },
  gold: { base: '#6b4a10', pattern: '#a77a1f', trim: '#fff1c1' },
};

export const FELTS: Record<string, string> = {
  vegas: 'radial-gradient(ellipse at 50% 42%, #a51f36 0%, #84142a 38%, #620c1e 72%, #430713 100%)',
  casino: 'radial-gradient(ellipse at 50% 40%, #2fae63 0%, #1d8c4b 35%, #136a37 72%, #0b4a26 100%)',
  crimson: 'radial-gradient(ellipse at 50% 42%, #c8213f 0%, #9c1530 38%, #6a0b1f 78%, #4a0716 100%)',
  emerald: 'radial-gradient(ellipse at 50% 42%, #1f9d5c 0%, #137a45 38%, #0b5230 78%, #073a22 100%)',
  sapphire: 'radial-gradient(ellipse at 50% 42%, #2f6fd6 0%, #1f4fa8 38%, #12336f 78%, #0b2450 100%)',
};

export const FRAMES: Record<string, string> = {
  none: '',
  gold: 'ring-[calc(var(--u)*0.45)] ring-[#f8dd94] shadow-[0_0_calc(var(--u)*1.6)_rgba(248,221,148,0.75)]',
  diamond: 'ring-[calc(var(--u)*0.45)] ring-[#bfefff] shadow-[0_0_calc(var(--u)*1.8)_rgba(191,239,255,0.9)]',
};
