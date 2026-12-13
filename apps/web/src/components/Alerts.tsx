import { useEffect, useState } from 'react';
import { alertState, turnAlertsOff, turnAlertsOn, type AlertState } from '../lib/alerts';
import { api } from '../lib/api';
import { useMe } from '../lib/me';

const NOTE: Record<AlertState, string> = {
  on: 'On for this device: tournament reminders, your mega spin and your turn when the game is in the background.',
  off: 'Get a reminder before the tournament, when your mega spin is ready, and when it is your turn.',
  blocked: 'Alerts are blocked for this site. Allow notifications in your browser settings (the padlock next to the address), then come back.',
  unsupported: "This browser can't show alerts. Try Chrome, Edge, Firefox or Safari.",
  'needs-install': 'On iPhone and iPad, first add Poker Haven to your Home Screen (GET THE APP), then open it from there to turn alerts on.',
};

/** The "Alerts" row in Settings. */
export function AlertsToggle() {
  const { session } = useMe();
  const [state, setState] = useState<AlertState | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { void alertState().then(setState); }, []);
  if (!state) return null;
  async function toggle() {
    if (!session) return;
    setBusy(true);
    setMsg(null);
    try {
      const next = state === 'on' ? await turnAlertsOff() : await turnAlertsOn(session.token);
      setState(next);
      if (next === 'on') {
        const r = await api<{ sent: number }>('/push/test', { token: session.token, body: {} });
        setMsg(r.sent ? 'Sent you a test alert.' : 'Alerts are on.');
      }
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const can = state === 'on' || state === 'off';
  return (
    <div className="flex items-center gap-3 rounded-xl border-2 border-white/20 bg-black/25 px-3 py-2">
      <span className="min-w-0 flex-1">
        <span className="block font-display text-xl leading-tight tracking-wider">ALERTS</span>
        <span className="block text-sm leading-snug text-white/70">{NOTE[state]}</span>
        {msg && <span role="status" className="block text-sm text-[#b9ffd0]">{msg}</span>}
      </span>
      {can && (
        <button type="button" onClick={toggle} disabled={busy || !session} className={`sh-pill ${state === 'on' ? 'blue' : ''}`} style={{ minHeight: 40, fontSize: 18, padding: '0 14px' }}>
          {busy ? '…' : state === 'on' ? 'TURN OFF' : 'TURN ON'}
        </button>
      )}
    </div>
  );
}
