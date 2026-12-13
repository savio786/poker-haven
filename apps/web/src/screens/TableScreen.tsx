import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Session } from '../lib/api';
import { setSoundEnabled, soundEnabled, unlockAudio } from '../lib/sound';
import { useTable } from '../state/useTable';
import { chips } from '../state/table';
import { ActionBar, toCallNow, type PreAct } from '../components/ActionBar';
import { QuickChatButton, emoteWords } from '../components/QuickChat';
import { ComfortModal } from '../components/Comfort';
import { usePrefs } from '../lib/prefs';
import { localAlert } from '../lib/alerts';
import { cardName } from '../components/PlayingCard';
import { CasinoBackdrop, Logo } from '../components/art';
import { LANDSCAPE, PORTRAIT } from '../components/geometry';
import { BuyInDialog, HistoryPanel, Toast } from '../components/Panels';
import { TableStage } from '../components/TableStage';
import { api } from '../lib/api';
import { PracticeCoach } from '../components/Coach';

function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), active ? 100 : 500);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

/** Largest stage that fits the space for the chosen layout. */
function useStageSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBox({ w: e!.contentRect.width, h: e!.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const portrait = box.w > 0 && box.w / box.h < 0.95;
  const L = portrait ? PORTRAIT : LANDSCAPE;
  const width = Math.min(box.w, box.h * L.aspect);
  return { ref, L, width };
}

/**
 * Keeps the footer at the tallest height it has needed (it never shrinks back),
 * so the table above it stays the same size. Resets when the window is resized.
 */
function useSteadyHeight() {
  const footerRef = useRef<HTMLElement>(null);
  const [footerMin, setFooterMin] = useState(0);
  useLayoutEffect(() => {
    const el = footerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const h = Math.ceil(e!.borderBoxSize?.[0]?.blockSize ?? e!.contentRect.height);
      setFooterMin((m) => (h > m ? h : m));
    });
    ro.observe(el);
    const reset = () => setFooterMin(0);
    window.addEventListener('resize', reset);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', reset);
    };
  }, []);
  return { footerRef, footerMin };
}

export function TableScreen({
  tableId,
  session,
  onExit,
  banner = null,
  notice = null,
}: {
  tableId: string;
  session: Session;
  onExit: () => void;
  /** Extra bar under the header (the tournament clock on tournament tables). */
  banner?: React.ReactNode;
  /** A one-off message to show, e.g. "You moved to table 4". */
  notice?: { key: number; text: string } | null;
}) {
  /** Tips and gifts go over plain HTTP: the server takes the coins, then shows the moment to the whole table. */
  async function sendFx(kind: 'tip' | 'gift', body: Record<string, unknown>) {
    try {
      await api(`/tables/${tableId}/${kind}`, { token: session.token, body });
    } catch (e) {
      setMoveToast({ id: Date.now(), text: (e as Error).message, tone: 'error' });
    }
  }
  const t = useTable(tableId, session);
  const { state, connection } = t;
  const now = useNow(!!state.turn);
  const { ref, L, width } = useStageSize();
  const { footerRef, footerMin } = useSteadyHeight();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [sitAt, setSitAt] = useState<number | null>(null);
  const [sound, setSound] = useState(soundEnabled());
  const [pre, setPre] = useState<PreAct | null>(null);
  const [comfortOpen, setComfortOpen] = useState(false);
  const prefs = usePrefs();
  const announce = useAnnouncer(state, prefs.chat);

  // Your turn: a buzz on phones, and if the game is in the background, a pop-up and a blinking tab title.
  const myTurnNow = !!state.turn && state.turn.seat === state.mySeat;
  useEffect(() => {
    if (!myTurnNow) return;
    if (prefs.vibrate && 'vibrate' in navigator) navigator.vibrate?.([80, 60, 80]);
    if (!document.hidden) return;
    if (prefs.turnAlert) void localAlert("It's your turn", `${state.table?.name ?? 'Poker Haven'}: the action is on you.`, 'turn');
    const base = document.title;
    let on = false;
    const t = setInterval(() => { on = !on; document.title = on ? '▶ Your turn!' : base; }, 1_000);
    const stop = () => { if (!document.hidden) { clearInterval(t); document.title = base; document.removeEventListener('visibilitychange', stop); } };
    document.addEventListener('visibilitychange', stop);
    return () => { clearInterval(t); document.title = base; document.removeEventListener('visibilitychange', stop); };
  }, [myTurnNow, state.turn?.startedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  // Act ahead: do what was ticked the moment it's my turn.
  useEffect(() => {
    const legal = state.turn?.seat === state.mySeat ? state.turn?.legal : null;
    if (!pre || !legal) return;
    setPre(null);
    if (pre.kind === 'checkfold') t.act(legal.canCheck ? 'check' : 'fold');
    else if (pre.kind === 'check') { if (legal.canCheck) t.act('check'); }
    else if (pre.kind === 'callany') t.act(legal.canCheck ? 'check' : 'call');
    else if (pre.kind === 'call') {
      if (legal.canCheck && pre.amount === 0) t.act('check');
      else if (legal.callAmount === pre.amount) t.act('call');
    }
  }, [state.turn]); // eslint-disable-line react-hooks/exhaustive-deps
  // A raise cancels "Check" and "Call X"; a new hand or street clears everything.
  const owe = toCallNow(state);
  useEffect(() => {
    setPre((p) => (p && ((p.kind === 'check' && owe > 0) || (p.kind === 'call' && p.amount !== owe)) ? null : p));
  }, [owe]);
  useEffect(() => setPre(null), [state.hand?.handId, state.hand?.board.length]);

  const me = state.mySeat !== null ? state.seats[state.mySeat] : null;
  const isTournament = state.table?.mode === 'tournament';
  const [moveToast, setMoveToast] = useState<{ id: number; text: string; tone: 'info' | 'error' } | null>(null);
  useEffect(() => {
    if (notice) setMoveToast({ id: notice.key, text: notice.text, tone: 'info' });
  }, [notice?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const myPlayer = state.mySeat !== null ? state.hand?.players[state.mySeat] : undefined;
  const canShow = !!state.hand?.result && !state.hand.result.showdown && !!myPlayer && !myPlayer.handName && !state.hand.players[state.mySeat!]?.best5 && !!myPlayer.cards;

  return (
    <div className="relative flex h-full flex-col overflow-hidden" onPointerDown={unlockAudio}>
      <CasinoBackdrop />
      {/* Top bar */}
      <header className="relative z-20 flex items-center gap-2 border-b-2 border-gold-500/70 bg-gradient-to-b from-[#3a0812] to-[#24050c] px-2 py-1.5 sm:px-4">
        <button type="button" onClick={onExit} className="btn btn-dark h-10 w-10 shrink-0 rounded-full text-xl" aria-label="Back to lobby">«</button>
        <Logo className="hidden text-2xl sm:flex" />
        <div className="min-w-0 flex-1 px-2 sm:text-center">
          <div className="truncate font-display text-xl leading-none text-cream">{state.table?.name ?? 'Joining table…'}</div>
          {state.table && (
            <div className="truncate whitespace-nowrap text-xs text-cream/60">
              Blinds {chips(state.table.blinds.smallBlind)}/{chips(state.table.blinds.bigBlind)}
              {state.hand ? ` · Hand #${state.hand.handNo}` : ''}
            </div>
          )}
        </div>
        <button type="button" className="btn btn-dark h-10 px-3 text-lg" onClick={() => setHistoryOpen(true)} aria-label="Hand history">
          <span aria-hidden>📜</span><span className="hidden sm:inline"> History</span>
        </button>
        <button
          type="button"
          className="btn btn-dark hidden h-10 w-10 text-lg sm:block"
          aria-label={sound ? 'Turn sound off' : 'Turn sound on'}
          aria-pressed={sound}
          onClick={() => {
            setSoundEnabled(!sound);
            setSound(!sound);
          }}
        >
          {sound ? '🔊' : '🔇'}
        </button>
        <button type="button" className="btn btn-dark h-10 w-10 text-lg" aria-label="Settings: larger text, card colours, alerts" onClick={() => setComfortOpen(true)}>⚙</button>
        {me && (
          <>
            <button type="button" className="btn btn-dark hidden h-10 px-3 text-lg sm:block" onClick={me.sittingOut ? t.sitIn : t.sitOut}>
              {me.sittingOut ? 'Sit in' : 'Sit out'}
            </button>
            {!isTournament && (
              <button
                type="button"
                className="btn btn-dark h-10 px-3 text-lg"
                onClick={t.addBot}
                disabled={!state.table || Object.keys(state.seats).length >= state.table.maxSeats}
                title="Add a computer player to the next empty seat"
              >
                <span aria-hidden>🤖</span><span className="hidden sm:inline"> Add bot</span>
              </button>
            )}
            {!isTournament && <button type="button" className="btn btn-dark h-10 px-3 text-lg" onClick={t.leave}>Leave</button>}
          </>
        )}
      </header>

      {banner}
      {connection === 'reconnecting' && (
        <div className="relative z-30 bg-amber-500 py-1 text-center text-sm font-semibold text-black">Connection lost. Reconnecting…</div>
      )}

      {/* Table */}
      <main ref={ref} className="relative z-10 flex min-h-0 flex-1 items-center justify-center px-1 pt-2">
        <PracticeCoach state={state} />
        {width > 0 && state.table && <TableStage state={state} layout={L} width={width} now={now} onSit={setSitAt} onRemoveBot={t.removeBot} onTip={(amount) => sendFx('tip', { amount })} onGift={(to, gift) => sendFx('gift', { to, gift })} />}
        {!state.table && <p className="font-display text-2xl text-cream/70">Joining table…</p>}
        {me && !me.bot && (
          <div className="absolute bottom-2 left-2 z-30">
            <QuickChatButton onSend={t.emote} />
          </div>
        )}
        <div className="sr-only-live" aria-live="polite" aria-atomic="false">{announce}</div>
        {me?.sittingOut && (
          <div className="absolute bottom-4 left-1/2 z-20 -translate-x-1/2">
            <button type="button" className="btn btn-gold px-6 py-2 text-xl" onClick={t.sitIn}>I'm back: sit in</button>
          </div>
        )}
      </main>

      {comfortOpen && <ComfortModal onClose={() => setComfortOpen(false)} />}
      {/* Actions */}
      {/* Fixed height (the betting controls' height), so the table doesn't shrink and grow as they come and go */}
      <footer
        ref={footerRef}
        className="table-footer relative z-20 mx-auto flex min-h-[204px] w-full max-w-5xl flex-col justify-center px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:min-h-[118px]"
        style={footerMin ? { minHeight: footerMin } : undefined}
      >
        <ActionBar state={state} pending={t.pending} act={t.act} pre={pre} setPre={setPre} onShow={t.show} canShow={canShow} />
      </footer>

      {historyOpen && <HistoryPanel state={state} token={session.token} onClose={() => setHistoryOpen(false)} />}
      {sitAt !== null && state.table && (
        <BuyInDialog
          state={state}
          seat={sitAt}
          onCancel={() => setSitAt(null)}
          onSit={(buyIn) => {
            t.sit(sitAt, buyIn);
            setSitAt(null);
          }}
        />
      )}
      <Toast notice={state.notice} />
      <Toast notice={moveToast} />
    </div>
  );
}

/** Short spoken lines for screen readers: actions, new cards, winners and chat. */
function useAnnouncer(state: ReturnType<typeof useTable>['state'], chat: boolean): string {
  const [line, setLine] = useState('');
  const seen = useRef<{ acts: Record<number, string>; board: number; hand: string | null; result: boolean; emote: string | null }>({ acts: {}, board: 0, hand: null, result: false, emote: null });
  const { hand, seats, turn, mySeat, emotes } = state;
  useEffect(() => {
    const said: string[] = [];
    const s = seen.current;
    const name = (seat: number) => (seat === mySeat ? 'You' : (seats[seat]?.name ?? `Seat ${seat}`).replace(/ \(bot\)$/, ''));
    if (hand && hand.handId !== s.hand) {
      s.hand = hand.handId; s.acts = {}; s.board = 0; s.result = false;
      const mine = mySeat !== null ? hand.players[mySeat]?.cards : null;
      said.push(`New hand.${mine && mine.length === 2 ? ` Your cards: ${cardName(mine[0]!)} and ${cardName(mine[1]!)}.` : ''}`);
    }
    if (hand) {
      for (const p of Object.values(hand.players)) {
        const a = p.lastAction;
        const key = a ? `${a.kind}:${a.toAmount ?? a.amount}` : '';
        if (a && s.acts[p.seat] !== key) {
          s.acts[p.seat] = key;
          const what = a.kind === 'fold' ? 'folds' : a.kind === 'check' ? 'checks' : a.kind === 'call' ? `calls ${a.amount}` : a.kind === 'bet' ? `bets ${a.toAmount ?? a.amount}` : a.kind === 'raise' ? `raises to ${a.toAmount ?? a.amount}` : a.kind === 'all_in' ? 'goes all in' : a.kind.replace(/_/g, ' ');
          if (!/blind|ante/.test(a.kind)) said.push(`${name(p.seat)} ${what}.`);
        }
      }
      if (hand.board.length > s.board) {
        const fresh = hand.board.slice(s.board).map((c) => cardName(c));
        said.push(`${hand.board.length === 3 ? 'Flop' : hand.board.length === 4 ? 'Turn' : 'River'}: ${fresh.join(', ')}.`);
        s.board = hand.board.length;
      }
      if (hand.result && !s.result) {
        s.result = true;
        for (const pot of hand.result.pots) for (const w of pot.winners) said.push(`${name(w.seat)} ${w.seat === mySeat ? 'win' : 'wins'} ${w.amount}${pot.handName ? ` with ${pot.handName}` : ''}.`);
      }
    }
    if (turn && turn.seat === mySeat && turn.legal) said.push(`Your turn.${turn.legal.canCheck ? ' You can check.' : ` ${turn.legal.callAmount} to call.`}`);
    const last = emotes[emotes.length - 1];
    if (chat && last && last.id !== s.emote) { s.emote = last.id; said.push(`${name(last.seat)} ${last.seat === mySeat ? 'say' : 'says'}: ${emoteWords(last.key)}`); }
    if (said.length) setLine(said.join(' '));
  }, [hand, turn?.seat, turn?.startedAt, emotes]); // eslint-disable-line react-hooks/exhaustive-deps
  return line;
}

