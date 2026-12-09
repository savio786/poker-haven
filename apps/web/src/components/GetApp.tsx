import { useEffect, useState } from 'react';
import { downloadShortcut, useInstall } from '../lib/install';

/** "Put Poker Haven on your desktop": install it as an app, or download a shortcut file. */
export function GetApp({ onClose }: { onClose: () => void }) {
  const ins = useInstall();
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  const phone = ins.platform === 'ios' || ins.platform === 'android';
  const os = ins.platform === 'mac' ? 'Mac' : ins.platform === 'windows' ? 'PC' : 'computer';

  return (
    <div className="sh-modal-back" onClick={onClose}>
      <div className="sh-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Get the app">
        <button className="sh-modal-close" onClick={onClose} aria-label="Close">✕</button>
        <h2 className="sh-modal-title">{phone ? 'ADD TO HOME SCREEN' : `ADD TO YOUR ${os.toUpperCase()}`}</h2>
        <div className="sh-modal-body flex flex-col items-center gap-3 text-center">
          <img src="/icons/icon-192.png" alt="" className="h-20 w-20 rounded-2xl shadow-[0_6px_16px_rgba(0,0,0,.6)]" />
          {ins.installed ? (
            <p className="text-white/85">You're already playing in the Poker Haven app. 🎉</p>
          ) : (
            <>
              {ins.canPrompt && (
                <>
                  <p className="text-white/85">Install Poker Haven as an app: it opens in its own window, with an icon on your {phone ? 'home screen' : 'desktop, taskbar and Start menu'}.</p>
                  <button className="sh-pill gold" onClick={async () => setDone((await ins.prompt()) ? 'Installed! Look for the Poker Haven icon.' : null)}>INSTALL THE APP</button>
                </>
              )}
              {ins.platform === 'ios' && (
                <ol className="w-full list-decimal space-y-1 rounded-xl border-2 border-white/20 bg-black/25 py-3 pl-9 pr-3 text-left text-white/90">
                  <li>Open this page in <b>Safari</b>.</li>
                  <li>Tap the <b>Share</b> button (the square with an arrow ↑).</li>
                  <li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li>
                </ol>
              )}
              {ins.platform === 'android' && !ins.canPrompt && (
                <ol className="w-full list-decimal space-y-1 rounded-xl border-2 border-white/20 bg-black/25 py-3 pl-9 pr-3 text-left text-white/90">
                  <li>Tap the browser menu <b>⋮</b> (top right).</li>
                  <li>Choose <b>Add to Home screen</b> or <b>Install app</b>.</li>
                </ol>
              )}
              {!phone && (
                <>
                  <p className="text-white/85">{ins.canPrompt ? 'Or download' : 'Download'} a shortcut, then drag it from your Downloads folder onto your desktop. Double-click it any time to play.</p>
                  <button className="sh-pill" onClick={() => { downloadShortcut(ins.platform); setDone('Shortcut downloaded: drag "Poker Haven" from Downloads to your desktop.'); }}>DOWNLOAD DESKTOP SHORTCUT</button>
                  {!ins.canPrompt && ins.platform === 'mac' && <p className="text-sm text-white/65">Using Safari? You can also choose <b>File → Add to Dock</b>.</p>}
                  {!ins.canPrompt && ins.platform !== 'mac' && <p className="text-sm text-white/65">Tip: in Chrome or Edge, an <b>Install</b> button appears here for the full app.</p>}
                </>
              )}
              {done && <p role="status" className="rounded-xl bg-[#34d86b]/20 px-3 py-2 text-[#b9ffd0]">{done}</p>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
