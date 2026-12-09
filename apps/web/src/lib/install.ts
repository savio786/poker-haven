import { useEffect, useState } from 'react';

/** Chrome / Edge / Android hand us this event when the game can be installed as an app. */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((f) => f());

/** Call once at start-up: registers the service worker and listens for the install offer. */
export function setupInstall() {
  if (typeof window === 'undefined') return;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // we show our own button instead of the browser's mini bar
    deferred = e as InstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    try { localStorage.setItem('ph-installed', '1'); } catch { /* ignore */ }
    notify();
  });
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
  }
}

export type Platform = 'ios' | 'android' | 'mac' | 'windows' | 'linux' | 'other';
export function platform(): Platform {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  if (/Windows/.test(ua)) return 'windows';
  if (/Macintosh|Mac OS X/.test(ua)) return 'mac';
  if (/Linux|CrOS/.test(ua)) return 'linux';
  return 'other';
}

/** Running as the installed app (its own window, no browser bar)? */
export function isInstalledApp(): boolean {
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
}

export function useInstall() {
  const [, force] = useState(0);
  useEffect(() => {
    const f = () => force((n) => n + 1);
    listeners.add(f);
    return () => { listeners.delete(f); };
  }, []);
  return {
    canPrompt: !!deferred,
    installed: isInstalledApp(),
    platform: platform(),
    async prompt(): Promise<boolean> {
      if (!deferred) return false;
      const d = deferred;
      deferred = null;
      notify();
      await d.prompt();
      const r = await d.userChoice.catch(() => ({ outcome: 'dismissed' as const }));
      return r.outcome === 'accepted';
    },
  };
}

/** Download a desktop shortcut file that opens Poker Haven in the browser (works without installing). */
export function downloadShortcut(p: Platform = platform()) {
  const url = `${location.origin}/`;
  let name: string, body: string, type: string;
  if (p === 'mac' || p === 'ios') {
    name = 'Poker Haven.webloc';
    type = 'application/x-apple-plist';
    body = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>URL</key><string>${url}</string></dict></plist>\n`;
  } else if (p === 'linux') {
    name = 'poker-haven.desktop';
    type = 'application/x-desktop';
    body = `[Desktop Entry]\nType=Link\nName=Poker Haven\nURL=${url}\nIcon=applications-games\n`;
  } else {
    name = 'Poker Haven.url';
    type = 'application/internet-shortcut';
    body = `[InternetShortcut]\r\nURL=${url}\r\nIconFile=${location.origin}/favicon.ico\r\nIconIndex=0\r\n`;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body], { type }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
