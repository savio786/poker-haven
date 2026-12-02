/**
 * The poker coach: plain-English advice from two numbers.
 *
 *  - Win chance: how often your hand wins from here (a Monte Carlo estimate from the engine,
 *    using only your cards and the board, never anyone else's).
 *  - The price: when you have to call, the share of the final pot you're paying for.
 *    Calling 100 into a 300 pot costs 100 of 400 = 25%, so you need to win more than 25% of the time.
 *
 * Everything here runs in the browser for free. An AI model can optionally reword the
 * review afterwards (see polishReview), but the advice itself always comes from this file.
 */
import { estimateEquity, type Card } from '@poker-haven/engine';

export type Street = 'preflop' | 'flop' | 'turn' | 'river';
export type Verdict = 'good' | 'ok' | 'mistake';

export const pct = (x: number) => `${Math.round(x * 100)}%`;

/** "about 1 in 3" style phrasing for chances, which reads more naturally than a percentage alone. */
export function oneIn(x: number): string {
  if (x >= 0.95) return 'almost always';
  if (x <= 0.04) return 'hardly ever';
  if (x >= 0.5) return `${pct(x)} of the time`;
  const n = Math.round(1 / x);
  return `about 1 time in ${n}`;
}

export function winChance(hole: Card[], board: Card[], opponents: number, iterations = 300): number {
  return estimateEquity(hole, board, Math.max(1, opponents), iterations);
}

/** The win chance you need for a call to pay off over time. */
/** A hand that should bet: well above a fair share of the pot (capped so heads-up isn't too strict). */
const strongBar = (opponents: number) => Math.max(0.55, Math.min(0.7, 1.6 / (opponents + 1)));

export const priceOf = (toCall: number, pot: number) => (toCall > 0 ? toCall / (pot + toCall) : 0);

/* ---------- live hint (practice tables) ---------- */

export interface LiveTip {
  tone: 'go' | 'careful' | 'neutral';
  text: string;
}

export function liveTip(equity: number, toCall: number, pot: number, opponents: number, canRaise: boolean): LiveTip {
  const fair = 1 / (opponents + 1);
  if (toCall <= 0) {
    if (equity > strongBar(opponents)) return { tone: 'go', text: `Strong hand: you win ${oneIn(equity)}. Betting builds the pot.` };
    if (equity > fair * 1.1) return { tone: 'neutral', text: `Decent hand. A small bet or a check are both fine.` };
    return { tone: 'neutral', text: `Nothing to call. Check and see the next card for free.` };
  }
  const need = priceOf(toCall, pot);
  if (equity >= need + 0.15 && canRaise && equity > strongBar(opponents)) {
    return { tone: 'go', text: `You need ${pct(need)} to call and you have ${pct(equity)}. Raising is a strong move.` };
  }
  if (equity >= need) return { tone: 'go', text: `Calling costs ${pct(need)} of the pot and you win ${pct(equity)}: worth calling.` };
  if (equity >= need - 0.05) return { tone: 'neutral', text: `Close call: you need ${pct(need)}, you have ${pct(equity)}. Either is fine.` };
  return { tone: 'careful', text: `You need ${pct(need)} to call but win only ${pct(equity)}. Folding saves chips.` };
}

/* ---------- hand review (after the hand) ---------- */

/** One row of the server's hand record (GET /api/v1/hands/:id). */
export interface HandRecord {
  hand: { id: string; hand_no: number; board: string | null; big_blind: number };
  players: { user_id: string; display_name: string; seat: number; hole_cards: string | null; net: number }[];
  actions: { seq: number; street: Street; user_id: string | null; action: string; amount: number; to_amount: number | null }[];
}

export interface ReviewNote {
  street: Street;
  action: string;
  verdict: Verdict;
  equity: number;
  need: number;
  text: string;
}

export interface Review {
  handNo: number;
  cards: Card[];
  net: number;
  notes: ReviewNote[];
  /** One-line takeaway for the whole hand. */
  summary: string;
  tip: string;
}

const parseCards = (s: string | null | undefined): Card[] => (s ? (s.match(/[2-9TJQKA][shdc]/g) as Card[] | null) ?? [] : []);
const BOARD_AT: Record<Street, number> = { preflop: 0, flop: 3, turn: 4, river: 5 };
const STREET_NAME: Record<Street, string> = { preflop: 'Before the flop', flop: 'On the flop', turn: 'On the turn', river: 'On the river' };

/**
 * Replays the hand and looks at each of your decisions with the information you had then:
 * your cards, the board so far, how many players were still in, the pot and the price.
 */
export function reviewHand(rec: HandRecord, myId: string, iterations = 300): Review | null {
  const me = rec.players.find((p) => p.user_id === myId);
  if (!me) return null;
  const cards = parseCards(me.hole_cards);
  if (cards.length !== 2) return null;
  const fullBoard = parseCards(rec.hand.board);

  const inHand = new Set(rec.players.map((p) => p.user_id));
  const committed = new Map<string, number>(); // this street
  let pot = 0;
  let currentBet = 0;
  let street: Street = 'preflop';
  const notes: ReviewNote[] = [];

  for (const a of [...rec.actions].sort((x, y) => x.seq - y.seq)) {
    if (a.street !== street) {
      street = a.street;
      committed.clear();
      currentBet = 0;
    }
    const who = a.user_id ?? '';
    const before = committed.get(who) ?? 0;

    if (who === myId && !a.action.startsWith('post')) {
      const board = fullBoard.slice(0, BOARD_AT[street]);
      const opponents = [...inHand].filter((id) => id !== myId).length;
      const toCall = Math.max(0, currentBet - before);
      const equity = winChance(cards, board, opponents, iterations);
      const need = priceOf(toCall, pot);
      notes.push(judge(street, a.action, equity, need, toCall, opponents));
    }

    const put = a.amount;
    pot += put;
    committed.set(who, before + put);
    currentBet = Math.max(currentBet, before + put);
    if (a.action === 'fold' || a.action === 'timeout_fold') inHand.delete(who);
  }

  const mistakes = notes.filter((n) => n.verdict === 'mistake');
  const summary =
    notes.length === 0 ? 'You didn’t have a decision to make this hand.'
    : mistakes.length === 0 ? (me.net > 0 ? 'Well played, and it paid off.' : 'Good decisions. Sometimes the cards just don’t fall your way.')
    : mistakes.length === 1 ? `One decision to look at: ${mistakes[0]!.street === 'preflop' ? 'before the flop' : `on the ${mistakes[0]!.street}`}.`
    : `${mistakes.length} decisions to look at.`;

  return { handNo: rec.hand.hand_no, cards, net: me.net, notes, summary, tip: tipFor(notes) };
}

function judge(street: Street, action: string, equity: number, need: number, toCall: number, opponents: number): ReviewNote {
  const when = STREET_NAME[street];
  const fair = 1 / (opponents + 1);
  const strong = equity > strongBar(opponents);
  const base = { street, action, equity, need };
  const chance = `you won ${oneIn(equity)}`;

  switch (action) {
    case 'fold':
    case 'timeout_fold':
      if (toCall === 0) return { ...base, verdict: 'mistake', text: `${when} you folded when you could have checked for free. Always check when it costs nothing.` };
      if (equity > need + 0.1) return { ...base, verdict: 'mistake', text: `${when} you folded, but ${chance} and only needed ${pct(need)} to call. That was a good price to stay in.` };
      if (equity > need) return { ...base, verdict: 'ok', text: `${when} you folded. It was close: you needed ${pct(need)} and had ${pct(equity)}.` };
      return { ...base, verdict: 'good', text: `${when} you folded. Good: you needed ${pct(need)} to call and had only ${pct(equity)}.` };
    case 'call':
      if (equity >= need) return { ...base, verdict: strong && equity > need + 0.25 ? 'ok' : 'good', text: `${when} you called. Good price: you needed ${pct(need)} and had ${pct(equity)}.${strong && equity > need + 0.25 ? ' With a hand that strong, a raise would win more.' : ''}` };
      // Before the flop more players usually join and the pot grows, so a cheap call is fine a bit more often.
      if (equity >= need - (street === 'preflop' ? 0.14 : 0.07)) return { ...base, verdict: 'ok', text: `${when} you called. A little expensive (you needed ${pct(need)}, had ${pct(equity)}), but close.` };
      return { ...base, verdict: 'mistake', text: `${when} you called, but you needed ${pct(need)} and had only ${pct(equity)}. Folding would have saved chips.` };
    case 'check':
    case 'timeout_check':
      if (strong) return { ...base, verdict: 'ok', text: `${when} you checked with a strong hand (${chance}). Betting would build a bigger pot for you.` };
      return { ...base, verdict: 'good', text: `${when} you checked. Sensible: a free look at the next card.` };
    case 'bet':
    case 'raise':
    case 'all_in':
      if (equity > Math.max(0.5, fair * 1.3)) return { ...base, verdict: 'good', text: `${when} you ${action === 'all_in' ? 'went all-in' : action === 'bet' ? 'bet' : 'raised'} with a strong hand (${chance}). Exactly right.` };
      if (equity > fair) return { ...base, verdict: 'ok', text: `${when} you ${action === 'all_in' ? 'went all-in' : action === 'bet' ? 'bet' : 'raised'} with a fair hand (${pct(equity)}). Fine, as long as you don’t do it with everything.` };
      if (action === 'all_in' && toCall > 0 && equity < need) return { ...base, verdict: 'mistake', text: `${when} you went all-in with ${pct(equity)} when calling needed ${pct(need)}. That’s a big risk with a weak hand.` };
      return { ...base, verdict: 'ok', text: `${when} you ${action === 'all_in' ? 'went all-in' : action === 'bet' ? 'bet' : 'raised'} with a weak hand (${pct(equity)}). A bluff: it works sometimes, but don’t overdo it.` };
    default:
      return { ...base, verdict: 'ok', text: `${when} you ${action}.` };
  }
}

function tipFor(notes: ReviewNote[]): string {
  const m = notes.find((n) => n.verdict === 'mistake') ?? notes.find((n) => n.verdict === 'ok');
  if (!m) return 'Tip: compare your win chance with the price of calling. If your chance is bigger, calling pays off over time.';
  if (m.action === 'fold' && m.need === 0) return 'Tip: when there’s nothing to call, check instead of folding.';
  if (m.action === 'fold') return 'Tip: a cheap call is often worth it. If your win chance beats the price, stay in.';
  if (m.action === 'call') return 'Tip: before calling, ask whether you win more often than the share of the pot you’re paying.';
  if (m.action === 'check') return 'Tip: with a strong hand, bet. Players with weaker hands will often pay you off.';
  return 'Tip: bluff now and then, not every hand. Strong hands are where your chips come from.';
}
