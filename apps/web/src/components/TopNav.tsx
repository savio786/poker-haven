import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { useMe } from '../lib/me';
import { Logo } from './art';

interface Note {
  id: string;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  read: boolean;
  at: number;
}

function ago(t: number) {
  const m = Math.round((Date.now() - t) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}

function Bell() {
  const { session, me, refresh } = useMe();
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState<Note[] | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open || !session) return;
    void api<{ notifications: Note[] }>('/me/notifications', { token: session.token }).then((r) => setNotes(r.notifications));
    void api('/me/notifications/read', { token: session.token, body: {} }).then(refresh);
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const unread = me?.unreadNotifications ?? 0;
  return (
    <div className="relative" ref={ref}>
      <button type="button" className="btn btn-dark relative h-10 w-10 text-lg" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`} onClick={() => setOpen(!open)}>
        <span aria-hidden>🔔</span>
        {unread > 0 && <span className="absolute -right-1 -top-1 min-w-5 rounded-full bg-magenta px-1 text-xs font-bold leading-5 text-white">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div className="fade-up absolute right-0 top-12 z-50 w-[min(92vw,360px)] overflow-hidden rounded-2xl border border-gold-500/50 bg-wine-950/98 shadow-2xl">
          <div className="border-b border-white/10 px-4 py-2 font-display text-xl text-gold-300">Notifications</div>
          <div className="max-h-96 overflow-y-auto">
            {!notes && <p className="p-4 text-cream/60">Loading…</p>}
            {notes?.length === 0 && <p className="p-4 text-cream/60">Nothing yet. Tournament reminders and results show up here.</p>}
            {notes?.map((n) => (
              <a key={n.id} href={n.link ?? '#'} onClick={() => setOpen(false)} className={`block border-b border-white/5 px-4 py-3 hover:bg-white/5 ${n.read ? '' : 'bg-gold-500/10'}`}>
                <div className="font-semibold text-cream">{n.title}</div>
                <div className="text-sm text-cream/75">{n.body}</div>
                <div className="mt-0.5 text-xs text-cream/45">{ago(n.at)}</div>
              </a>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Header for the lobby and account pages. */
export function TopNav() {
  const { session, me, signOut } = useMe();
  const [menu, setMenu] = useState(false);
  const links = [
    { href: '#/', label: 'Lobby' },
    { href: '#/leaderboard', label: 'Leaderboard' },
    ...(session ? [{ href: '#/me', label: 'Profile' }] : []),
    ...(me?.user.role === 'admin' ? [{ href: '#/admin', label: 'Admin' }] : []),
  ];
  return (
    <header className="relative z-30 border-b-2 border-gold-500/70 bg-gradient-to-b from-[#3a0812] to-[#24050c]">
      <div className="mx-auto flex max-w-6xl items-center gap-2 px-3 py-2 sm:gap-4 sm:px-4">
        <a href="#/" aria-label="Poker Haven lobby"><Logo className="whitespace-nowrap text-xl sm:text-3xl" /></a>
        <nav className="ml-2 hidden gap-1 md:flex">
          {links.map((l) => (
            <a key={l.href} href={l.href} className={`rounded-lg px-3 py-1.5 font-display text-lg tracking-wider hover:bg-white/10 ${location.hash === l.href || (l.href === '#/' && !location.hash) ? 'text-gold-300' : 'text-cream/85'}`}>
              {l.label}
            </a>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          {session && <Bell />}
          {session ? (
            <>
              <span className="hidden text-sm text-cream/80 lg:inline">
                {me?.user.isGuest ? 'Guest: ' : ''}<b className="text-gold-300">{me?.user.name ?? session.user.name}</b>
              </span>
              <button type="button" className="btn btn-dark hidden px-3 py-1.5 text-base md:block" onClick={signOut}>Sign out</button>
            </>
          ) : (
            <a href="#/signin" className="btn btn-gold whitespace-nowrap px-4 py-1.5 text-lg">Sign in</a>
          )}
          <button type="button" className="btn btn-dark h-10 w-10 text-xl md:hidden" aria-label="Menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>☰</button>
        </div>
      </div>
      {menu && (
        <nav className="flex flex-col border-t border-white/10 px-3 pb-3 md:hidden">
          {links.map((l) => (
            <a key={l.href} href={l.href} onClick={() => setMenu(false)} className="rounded-lg px-3 py-2 font-display text-xl tracking-wider text-cream hover:bg-white/10">{l.label}</a>
          ))}
          {session && <button type="button" onClick={signOut} className="rounded-lg px-3 py-2 text-left font-display text-xl tracking-wider text-cream/80 hover:bg-white/10">Sign out</button>}
        </nav>
      )}
      {me?.user.isGuest && (
        <div className="bg-gold-400/95 px-3 py-1.5 text-center text-sm text-wine-900">
          You're playing as a guest. <a href="#/signin?mode=register" className="font-bold underline">Add an email</a> to keep your progress, badges and results on any device.
        </div>
      )}
      {me && !me.user.isGuest && !me.user.emailVerified && (
        <div className="bg-[#2f7fc4] px-3 py-1.5 text-center text-sm text-white">
          Check your inbox to confirm {me.user.email}. <a href="#/me" className="font-bold underline">Resend the email</a>
        </div>
      )}
    </header>
  );
}

/** Page shell with the night backdrop and the top nav. */
export function Page({ children, wide = false }: { children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="relative min-h-full overflow-x-hidden">
      <BackdropLayer />
      <TopNav />
      <main className={`relative z-10 mx-auto px-4 py-6 ${wide ? 'max-w-6xl' : 'max-w-5xl'}`}>{children}</main>
    </div>
  );
}

import { Backdrop } from './art';
function BackdropLayer() {
  return (
    <div className="pointer-events-none fixed inset-0" aria-hidden>
      <Backdrop />
      <div className="absolute inset-0 bg-gradient-to-b from-transparent via-[#2a0710]/50 to-[#14040a]" />
    </div>
  );
}
