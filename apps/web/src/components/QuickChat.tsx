import { useEffect, useState } from 'react';

/** Preset phrases and reactions. Players can only pick from these, so the table stays friendly. */
export const PHRASES: { key: string; text: string }[] = [
  { key: 'gl', text: 'Good luck!' },
  { key: 'nh', text: 'Nice hand!' },
  { key: 'gg', text: 'Good game!' },
  { key: 'ty', text: 'Thank you!' },
  { key: 'wow', text: 'Wow!' },
  { key: 'oops', text: 'Oops!' },
  { key: 'think', text: 'Let me think…' },
  { key: 'hurry', text: 'Your move!' },
];
export const REACTIONS: { key: string; emoji: string; label: string }[] = [
  { key: 'laugh', emoji: '😂', label: 'Laughing' },
  { key: 'fire', emoji: '🔥', label: 'On fire' },
  { key: 'clap', emoji: '👏', label: 'Applause' },
  { key: 'cool', emoji: '😎', label: 'Cool' },
  { key: 'cry', emoji: '😢', label: 'Sad' },
  { key: 'angry', emoji: '😤', label: 'Frustrated' },
  { key: 'heart', emoji: '❤️', label: 'Love' },
  { key: 'party', emoji: '🎉', label: 'Party' },
];
export const emoteText = (key: string) => PHRASES.find((p) => p.key === key)?.text;
export const emoteEmoji = (key: string) => REACTIONS.find((r) => r.key === key)?.emoji;
export const emoteWords = (key: string) => emoteText(key) ?? REACTIONS.find((r) => r.key === key)?.label ?? key;

/** The 💬 button and its pop-up of phrases and reactions. */
export function QuickChatButton({ onSend }: { onSend: (key: string) => void }) {
  const [open, setOpen] = useState(false);
  const [cool, setCool] = useState(false);
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open]);
  const send = (k: string) => {
    onSend(k);
    setOpen(false);
    setCool(true);
    setTimeout(() => setCool(false), 2_500);
  };
  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} disabled={cool} aria-expanded={open} aria-label="Quick chat"
        className="grid h-12 w-12 place-items-center rounded-full border-2 border-gold-300/80 bg-gradient-to-b from-[#3a3f5c] to-[#14162a] text-2xl shadow-[0_4px_12px_rgba(0,0,0,.6)] hover:brightness-125 disabled:opacity-50">
        💬
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-[55]" onClick={() => setOpen(false)} />
          <div className="pop absolute bottom-[calc(100%+8px)] left-0 z-[56] w-[300px] rounded-2xl border-2 border-gold-300/80 bg-gradient-to-b from-[#3a0a16] to-[#14040a] p-2 shadow-[0_10px_30px_rgba(0,0,0,.8)]" role="dialog" aria-label="Quick chat">
            <div className="grid grid-cols-2 gap-1.5">
              {PHRASES.map((p) => (
                <button key={p.key} type="button" onClick={() => send(p.key)} className="rounded-xl border border-white/15 bg-black/40 px-2 py-2 text-sm text-cream hover:border-gold-300 hover:bg-[#5a1424]">{p.text}</button>
              ))}
            </div>
            <div className="mt-2 grid grid-cols-8 gap-1">
              {REACTIONS.map((r) => (
                <button key={r.key} type="button" onClick={() => send(r.key)} aria-label={r.label} title={r.label} className="rounded-lg py-1 text-2xl hover:scale-125 hover:bg-white/10">{r.emoji}</button>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
