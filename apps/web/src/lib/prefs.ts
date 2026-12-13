import { useEffect, useState } from 'react';

/** Comfort settings, kept on this device. */
export interface Prefs {
  /** Bigger names, chip counts, buttons and cards at the table. */
  bigText: boolean;
  /** Each suit its own colour: spades black, hearts red, diamonds blue, clubs green. */
  fourColor: boolean;
  /** Vibrate the phone when it's your turn (Android; iPhones don't allow it). */
  vibrate: boolean;
  /** Show other players' quick chat bubbles. */
  chat: boolean;
  /** Pop up a notice when it's your turn and the game is in the background. */
  turnAlert: boolean;
}

const KEY = 'ph-prefs-v1';
const DEFAULTS: Prefs = { bigText: false, fourColor: false, vibrate: true, chat: true, turnAlert: true };
const listeners = new Set<() => void>();

export function getPrefs(): Prefs {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>) };
  } catch {
    return DEFAULTS;
  }
}

export function setPref<K extends keyof Prefs>(k: K, v: Prefs[K]) {
  const next = { ...getPrefs(), [k]: v };
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage unavailable */ }
  applyPrefs(next);
  listeners.forEach((f) => f());
}

/** Reflect settings as classes on <html>, so the CSS can do the work. */
export function applyPrefs(p: Prefs = getPrefs()) {
  const el = document.documentElement;
  el.classList.toggle('big-text', p.bigText);
  el.classList.toggle('four-color', p.fourColor);
}

export function usePrefs(): Prefs {
  const [p, setP] = useState(getPrefs);
  useEffect(() => {
    const f = () => setP(getPrefs());
    listeners.add(f);
    return () => { listeners.delete(f); };
  }, []);
  return p;
}
