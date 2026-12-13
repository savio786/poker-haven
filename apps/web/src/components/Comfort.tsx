import { setPref, usePrefs, type Prefs } from '../lib/prefs';
import { AlertsToggle } from './Alerts';

const ROWS: { key: keyof Prefs; title: string; note: string }[] = [
  { key: 'bigText', title: 'Larger text', note: 'Bigger names, chip counts, cards and buttons at the table.' },
  { key: 'fourColor', title: 'Four-colour cards', note: 'Diamonds blue and clubs green, so every suit is easy to tell apart.' },
  { key: 'vibrate', title: 'Vibrate on my turn', note: 'A short buzz on phones that allow it (most Android phones).' },
  { key: 'turnAlert', title: 'Turn reminder', note: "A pop-up when it's your turn and the game is in the background." },
  { key: 'chat', title: 'Chat bubbles', note: "Show other players' quick chat and reactions." },
];

/** The comfort settings list (used in Settings on the start page and at the table). */
export function ComfortSettings() {
  const p = usePrefs();
  return (
    <div className="flex flex-col gap-2">
      {ROWS.map((r) => (
        <label key={r.key} className="flex cursor-pointer items-center gap-3 rounded-xl border-2 border-white/20 bg-black/25 px-3 py-2">
          <span className="min-w-0 flex-1">
            <span className="block font-display text-xl leading-tight tracking-wider">{r.title.toUpperCase()}</span>
            <span className="block text-sm leading-snug text-white/70">{r.note}</span>
          </span>
          <input type="checkbox" className="h-6 w-6 flex-none accent-[#34d86b]" checked={p[r.key]} onChange={(e) => setPref(r.key, e.target.checked)} />
        </label>
      ))}
      <AlertsToggle />
    </div>
  );
}

/** A pop-up with just the comfort settings, for the table. */
export function ComfortModal({ onClose }: { onClose: () => void }) {
  return (
    <div className="sh-modal-back" onClick={onClose}>
      <div className="sh-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Settings">
        <button className="sh-modal-close" onClick={onClose} aria-label="Close">✕</button>
        <h2 className="sh-modal-title">SETTINGS</h2>
        <div className="sh-modal-body"><ComfortSettings /></div>
      </div>
    </div>
  );
}
