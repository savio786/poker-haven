import { useEffect, useState } from 'react';
import { api, type Session } from '../lib/api';
import { useMe } from '../lib/me';
import { ChipStack } from '../components/art';
import { Page } from '../components/TopNav';
import { clearInvite, pendingInvite } from '../lib/home';
import { GetApp } from '../components/GetApp';
import { isInstalledApp } from '../lib/install';

type Mode = 'signin' | 'register' | 'guest' | 'forgot';

const input = 'w-full rounded-xl border border-gold-500/50 bg-black/40 px-4 py-3 text-lg text-cream placeholder:text-cream/40 focus:border-gold-300 focus:outline-none';

function Field({ id, label, ...rest }: { id: string; label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm text-cream/75">{label}</label>
      <input id={id} className={input} {...rest} />
    </div>
  );
}

/** Sign in, create an account (or upgrade a guest), play as a guest, or reset a password. */
export function AuthCard({ initialMode = 'signin', onDone }: { initialMode?: Mode; onDone?: () => void }) {
  const { session, me, setSession, refresh } = useMe();
  const upgrading = !!me?.user.isGuest;
  const [mode, setMode] = useState<Mode>(upgrading ? 'register' : initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [adult, setAdult] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [google, setGoogle] = useState(false);

  useEffect(() => {
    void api<{ google: boolean }>('/auth/config').then((r) => setGoogle(r.google)).catch(() => undefined);
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      if (mode === 'forgot') {
        await api('/auth/password/forgot', { body: { email } });
        setInfo('If that email has an account, a reset link is on its way. It works for 1 hour.');
        return;
      }
      const s =
        mode === 'signin'
          ? await api<Session>('/auth/login', { body: { email, password } })
          : mode === 'register'
            ? await api<Session>('/auth/register', { token: upgrading ? session?.token : undefined, body: { email, password, name, confirmed18: adult, invite: pendingInvite() } })
            : await api<Session>('/guest', { body: { name } });
      setSession(s);
      if (mode === 'register') clearInvite();
      await refresh();
      onDone?.();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const tabs: [Mode, string][] = upgrading ? [['register', 'Add an email']] : [['signin', 'Sign in'], ['register', 'Create account'], ['guest', 'Guest']];

  return (
    <div className="fade-up relative w-full max-w-lg rounded-3xl border border-gold-500/50 bg-gradient-to-b from-[#5a0f26]/95 to-[#2a0710]/95 p-6 shadow-[0_20px_50px_rgba(0,0,0,0.6)]">
      <div className="absolute -left-6 -top-8 hidden rotate-[-12deg] sm:block"><ChipStack amount={50_000} size={3.2} /></div>
      <h2 className="text-center font-display text-4xl text-gold-300">
        {upgrading ? 'Keep your progress' : mode === 'forgot' ? 'Reset your password' : 'Free chips on your first sign-in!'}
      </h2>
      <p className="mb-4 text-center text-cream/80">
        {upgrading ? `Add an email to ${me!.user.name}: your results, badges and hand history stay with you.` : 'Play chips only. Never real money.'}
      </p>

      {mode !== 'forgot' && (
        <div className="mb-5 flex rounded-xl bg-black/40 p-1" role="tablist">
          {tabs.map(([m, label]) => (
            <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => { setMode(m); setError(null); }} className={`flex-1 whitespace-nowrap rounded-lg py-2 font-display text-base tracking-wider sm:text-lg ${mode === m ? 'bg-gold-400 text-wine-900' : 'text-cream/80 hover:text-cream'}`}>
              {label}
            </button>
          ))}
        </div>
      )}

      <form onSubmit={submit} className="flex flex-col gap-3">
        {(mode === 'register' || mode === 'guest') && (
          <Field id="name" label={mode === 'guest' ? 'Your table name' : upgrading ? 'Table name (leave blank to keep yours)' : 'Table name'} value={name} onChange={(e) => setName(e.target.value)} maxLength={20} placeholder="e.g. RiverQueen" autoComplete="nickname" />
        )}
        {mode !== 'guest' && <Field id="email" label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />}
        {(mode === 'signin' || mode === 'register') && (
          <Field id="password" label={mode === 'register' ? 'Password (8 or more characters)' : 'Password'} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'register' ? 'new-password' : 'current-password'} required />
        )}
        {mode === 'register' && (
          <label className="flex cursor-pointer items-start gap-2 text-sm text-cream/85">
            <input type="checkbox" className="mt-0.5 h-5 w-5 accent-[#efc35e]" checked={adult} onChange={(e) => setAdult(e.target.checked)} />
            I am 18 or older. I understand Poker Haven uses play chips only, with no real money.
          </label>
        )}
        <button type="submit" disabled={busy} className="btn btn-gold mt-1 w-full py-3 text-2xl">
          {busy ? 'One moment…' : mode === 'signin' ? 'Sign in' : mode === 'register' ? (upgrading ? 'Save my account' : 'Create account') : mode === 'guest' ? 'Play as guest' : 'Email me a reset link'}
        </button>
        {error && <p role="alert" className="text-center text-sm text-red-300">{error}</p>}
        {info && <p className="text-center text-sm text-[#8ff0b0]">{info}</p>}
      </form>

      {google && (mode === 'signin' || (mode === 'register' && !upgrading)) && (
        <>
          <div className="my-4 flex items-center gap-3 text-xs uppercase tracking-wider text-cream/50"><span className="h-px flex-1 bg-white/15" />or<span className="h-px flex-1 bg-white/15" /></div>
          <a href="/api/v1/auth/google" className="flex w-full items-center justify-center gap-3 rounded-xl bg-white py-3 font-semibold text-[#1f1f1f] shadow hover:bg-[#f2f2f2]">
            <svg viewBox="0 0 48 48" className="h-5 w-5" aria-hidden><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.6l6.7-6.7C35.6 2.5 30.2 0 24 0 14.6 0 6.6 5.4 2.7 13.2l7.8 6C12.4 13.4 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4 7.1-10 7.1-17.5z"/><path fill="#FBBC05" d="M10.5 28.8c-.5-1.4-.8-3-.8-4.8s.3-3.3.8-4.8l-7.8-6C1 16.5 0 20.1 0 24s1 7.5 2.7 10.8l7.8-6z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.4 2.3-6.3 0-11.6-3.9-13.5-9.7l-7.8 6C6.6 42.6 14.6 48 24 48z"/></svg>
            Continue with Google
          </a>
        </>
      )}

      <div className="mt-4 text-center text-sm text-cream/60">
        {mode === 'signin' && <button type="button" className="underline hover:text-cream" onClick={() => setMode('forgot')}>Forgot your password?</button>}
        {mode === 'forgot' && <button type="button" className="underline hover:text-cream" onClick={() => setMode('signin')}>Back to sign in</button>}
        {mode === 'guest' && 'Guests keep their name on this device. Add an email any time to keep your progress.'}
      </div>
    </div>
  );
}

/** Spade Haven-style welcome page: logo, hostesses, and three big buttons that open the sign-in card. */
export function SignInScreen() {
  const q = new URLSearchParams(location.hash.split('?')[1] ?? '');
  const asked = q.get('mode');
  const error = q.get('error');
  const { me } = useMe();
  const [mode, setMode] = useState<Mode | null>(me?.user.isGuest ? 'register' : asked === 'register' ? 'register' : asked === 'signin' ? 'signin' : null);
  const invited = !!pendingInvite();
  const [app, setApp] = useState(false);
  return (
    <div className="sh-screen items-center justify-center">
      <img src="/brand/hostess-left.webp" alt="" className="hostess-l pointer-events-none absolute bottom-0 left-0 hidden h-[88%] max-w-[34%] object-contain object-left-bottom md:block" />
      <img src="/brand/hostess-right.webp" alt="" className="hostess-r pointer-events-none absolute bottom-0 right-0 hidden h-[88%] max-w-[34%] object-contain object-right-bottom md:block" />
      <div className="welcome-col relative z-[2] flex max-h-full w-full max-w-lg flex-col items-center gap-[clamp(6px,1.8vh,16px)] overflow-y-auto px-4 py-[clamp(8px,2.5vh,24px)]">
        {mode ? (
          <>
            <AuthCard key={mode} initialMode={mode} onDone={() => (location.hash = '#/')} />
            {!me?.user.isGuest && <button className="text-sm text-white/75 underline" onClick={() => setMode(null)}>‹ Back</button>}
          </>
        ) : (
          <>
            <svg viewBox="0 0 64 64" className="h-[clamp(56px,13vh,128px)] w-[clamp(56px,13vh,128px)] flex-none drop-shadow-[0_0_18px_rgba(255,200,61,.6)]" aria-hidden>
              <circle cx="32" cy="32" r="29" fill="#7a1430" stroke="#efc35e" strokeWidth="4" />
              {Array.from({ length: 8 }, (_, i) => <rect key={i} x="30" y="3" width="4" height="8" fill="#fbf1dc" transform={`rotate(${i * 45} 32 32)`} />)}
              <path d="M32 17c-5 8-13 12-13 19a7 7 0 0 0 12 4l-3 8h8l-3-8a7 7 0 0 0 12-4c0-7-8-11-13-19z" fill="#fbf1dc" />
            </svg>
            <h1 className="gold-text text-center text-[clamp(48px,min(13vw,13vh),120px)] leading-[.85] drop-shadow-[0_6px_0_#5a2c00]">POKER<br />HAVEN</h1>
            <p className="text-center text-lg text-white/85">Texas Hold'em with friends. Free coins every day.<br /><span className="text-sm text-white/65">Play money only, never real money.</span></p>
            {invited && <p className="rounded-full bg-[#34d86b]/20 px-4 py-1 text-center text-sm text-[#b9ffd0]">You were invited! Create an account to get your welcome coins.</p>}
            {error && <p role="alert" className="rounded-xl bg-red-900/70 px-4 py-2 text-red-100">{error}</p>}
            <div className="mt-2 flex w-full max-w-sm flex-col gap-3">
              <button className="sh-pill w-full" style={{ minHeight: 'clamp(46px, 7.5vh, 62px)', fontSize: 'clamp(22px, 3.6vh, 30px)' }} onClick={() => setMode('signin')}>✉ SIGN IN WITH EMAIL</button>
              <button className="sh-pill gold w-full" style={{ minHeight: 'clamp(46px, 7.5vh, 62px)', fontSize: 'clamp(22px, 3.6vh, 30px)' }} onClick={() => setMode('register')}>NEW PLAYER? REGISTER</button>
              <button className="mt-1 font-display text-2xl tracking-widest text-white/85 underline decoration-white/40 underline-offset-4 hover:text-white" onClick={() => setMode('guest')}>CONTINUE AS GUEST</button>
              {!isInstalledApp() && <button className="sh-getapp mx-auto mt-2" onClick={() => setApp(true)}><span aria-hidden>⬇</span> GET THE APP</button>}
            </div>
          </>
        )}
      </div>
      {app && <GetApp onClose={() => setApp(false)} />}
    </div>
  );
}

function TokenScreen({ title, run }: { title: string; run: (token: string) => Promise<string> }) {
  const token = new URLSearchParams(location.hash.split('?')[1] ?? '').get('token') ?? '';
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    run(token).then(setMsg).catch((e) => setError((e as Error).message));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Page>
      <div className="mx-auto max-w-md rounded-3xl border border-gold-500/50 bg-wine-900/90 p-6 text-center">
        <h1 className="font-display text-4xl text-gold-300">{title}</h1>
        <p className={`mt-3 ${error ? 'text-red-300' : 'text-cream/85'}`}>{error ?? msg ?? 'One moment…'}</p>
        <a href="#/" className="btn btn-gold mt-5 inline-block px-6 py-2 text-xl">To the lobby</a>
      </div>
    </Page>
  );
}

export function VerifyScreen() {
  const { refresh } = useMe();
  return (
    <TokenScreen
      title="Confirm email"
      run={async (token) => {
        await api('/auth/verify-email', { body: { token } });
        await refresh();
        return 'Thanks! Your email is confirmed. You will get tournament reminders and results.';
      }}
    />
  );
}

export function ResetScreen() {
  const token = new URLSearchParams(location.hash.split('?')[1] ?? '').get('token') ?? '';
  const [pw, setPw] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Page>
      <form
        className="mx-auto flex max-w-md flex-col gap-3 rounded-3xl border border-gold-500/50 bg-wine-900/90 p-6"
        onSubmit={async (e) => {
          e.preventDefault();
          setError(null);
          try {
            await api('/auth/password/reset', { body: { token, password: pw } });
            setDone(true);
          } catch (err) {
            setError((err as Error).message);
          }
        }}
      >
        <h1 className="text-center font-display text-4xl text-gold-300">Choose a new password</h1>
        {done ? (
          <>
            <p className="text-center text-cream/85">Password changed. You can sign in with it now.</p>
            <a href="#/signin" className="btn btn-gold mt-2 py-2 text-center text-xl">Sign in</a>
          </>
        ) : (
          <>
            <Field id="newpw" label="New password (8 or more characters)" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" required />
            <button type="submit" className="btn btn-gold py-3 text-2xl">Save password</button>
            {error && <p role="alert" className="text-center text-sm text-red-300">{error}</p>}
          </>
        )}
      </form>
    </Page>
  );
}

/** Google sign-in lands here with the session in a cookie; swap it for a token the app keeps. */
export function OAuthLanding() {
  const { setSession, refresh } = useMe();
  useEffect(() => {
    api<Session>('/auth/session', { body: {} })
      .then(async (s) => {
        setSession(s);
        await refresh();
        location.hash = '#/';
      })
      .catch(() => (location.hash = '#/signin?error=Sign-in%20did%20not%20finish.%20Please%20try%20again.'));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <Page><p className="py-20 text-center font-display text-2xl text-cream/70">Signing you in…</p></Page>;
}
