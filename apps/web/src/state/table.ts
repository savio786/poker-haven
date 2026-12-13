import type { BlindConfig, Card, LegalActions } from '@poker-haven/engine';

/* ------------------------------------------------------------------ */
/* State shown on screen                                                */
/* ------------------------------------------------------------------ */

export interface SeatInfo {
  seat: number;
  userId: string;
  name: string;
  stack: number;
  sittingOut: boolean;
  connected: boolean;
  leaving: boolean;
  /** Avatar frame cosmetic: 'none', 'gold' or 'diamond'. */
  frame?: string | null;
  /** A house bot. */
  bot?: boolean;
  avatar?: string | null;
}

export interface HandPlayer {
  seat: number;
  userId: string;
  stack: number;
  committed: number;
  folded: boolean;
  allIn: boolean;
  /** Own cards, or cards shown at showdown / with the Show button. */
  cards: Card[] | null;
  handName?: string;
  /** The five cards that made the hand, when shown at showdown. */
  best5?: Card[];
  lastAction?: { kind: string; amount: number; toAmount: number | null };
  won?: number;
}

export interface PotResult {
  amount: number;
  eligibleSeats: number[];
  winners: { seat: number; amount: number }[];
  handName?: string;
}

export interface HandView {
  handId: string;
  handNo: number;
  button: number;
  sbSeat: number;
  bbSeat: number;
  blinds: BlindConfig;
  bombPot: number;
  board: Card[];
  potTotal: number;
  currentBet: number;
  players: Record<number, HandPlayer>;
  result: { showdown: boolean; pots: PotResult[]; finalStacks: Record<number, number> } | null;
  deckCommitment: string | null;
  /** Client time the hand started, used to stagger the deal animation. */
  dealtAt: number;
}

export interface Turn {
  seat: number;
  deadline: number;
  /** Client clock time this turn began, for the countdown ring. */
  startedAt: number;
  usingBank: boolean;
  bankMs: number;
  legal: LegalActions | null;
}

export interface HistoryHand {
  handId: string;
  handNo: number;
  lines: string[];
  summary?: string;
}

export interface TableInfo {
  tableId: string;
  name: string;
  maxSeats: number;
  blinds: BlindConfig;
  minBuyIn: number;
  maxBuyIn: number;
  handsUntilBomb: number | null;
  mode: 'ring' | 'tournament';
  /** Practice table: bots fill it, and the coach shows your win chance. */
  practice: boolean;
  tournamentId: string | null;
  tableNo: number | null;
  level: number | null;
  /** Tournament: hands paused (start, break, tournament over). */
  hold: boolean;
  holdReason: string | null;
  closed: boolean;
}

export interface TableState {
  me: { userId: string; name: string } | null;
  mySeat: number | null;
  table: TableInfo | null;
  seats: Record<number, SeatInfo>;
  hand: HandView | null;
  turn: Turn | null;
  lastSeq: number;
  /** serverTime - clientTime, so server deadlines can be shown on the client clock. */
  skew: number;
  history: HistoryHand[];
  notice: { id: number; text: string; tone: 'info' | 'error' | 'win' } | null;
  /** Recent tips and gifts, for their animations. */
  fx: FxEvent[];
  /** Recent quick-chat bubbles. */
  emotes: { id: string; seat: number; key: string; at: number }[];
}

export interface FxEvent {
  id: string;
  at: number;
  kind: 'tip' | 'gift';
  fromId: string;
  from: string;
  toId?: string;
  gift?: 'drink' | 'rose' | 'chips';
  amount?: number;
}

export const initialTableState = (me: TableState['me']): TableState => ({
  me,
  mySeat: null,
  table: null,
  seats: {},
  hand: null,
  turn: null,
  lastSeq: 0,
  skew: 0,
  history: [],
  notice: null,
  fx: [],
  emotes: [],
});

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */

const SUIT: Record<string, string> = { s: '♠', h: '♥', d: '♦', c: '♣' };
export const cardText = (c: Card) => `${c[0] === 'T' ? '10' : c[0]}${SUIT[c[1]!]}`;
export const chips = (n: number) => n.toLocaleString('en-US');

const ACTION_WORDS: Record<string, (amt: number, to: number | null) => string> = {
  post_sb: (a) => `posts small blind ${chips(a)}`,
  post_bb: (a) => `posts big blind ${chips(a)}`,
  post_ante: (a) => `posts ante ${chips(a)}`,
  post_bomb: (a) => `puts ${chips(a)} in the bomb pot`,
  fold: () => 'folds',
  timeout_fold: () => 'runs out of time and folds',
  check: () => 'checks',
  timeout_check: () => 'runs out of time and checks',
  call: (a) => `calls ${chips(a)}`,
  bet: (_a, to) => `bets ${chips(to ?? 0)}`,
  raise: (_a, to) => `raises to ${chips(to ?? 0)}`,
  all_in: (a, to) => `is all-in${to ? ` for ${chips(to)}` : ` (${chips(a)})`}`,
};

export function describeAction(kind: string, amount: number, toAmount: number | null): string {
  return (ACTION_WORDS[kind] ?? (() => kind))(amount, toAmount);
}

function nameOf(s: TableState, seat: number): string {
  return s.seats[seat]?.name ?? `Seat ${seat}`;
}

function addHistory(s: TableState, handId: string, line: string): HistoryHand[] {
  return s.history.map((h) => (h.handId === handId ? { ...h, lines: [...h.lines, line] } : h));
}

let noticeId = 0;
const notice = (text: string, tone: 'info' | 'error' | 'win' = 'info') => ({ id: ++noticeId, text, tone });

/* ------------------------------------------------------------------ */
/* Reducer                                                              */
/* ------------------------------------------------------------------ */

// Messages are JSON from the server; fields are checked by use, not by a schema.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ServerMsg = { t: string; seq?: number; [k: string]: any };

export function reduce(s: TableState, m: ServerMsg, clientNow: number): TableState {
  if (m.t === 'replay') {
    let next = s;
    for (const inner of m.messages as ServerMsg[]) next = reduce(next, inner, clientNow);
    return { ...next, lastSeq: Math.max(next.lastSeq, m.seq ?? 0) };
  }
  if (typeof m.seq === 'number' && m.t !== 'welcome') {
    if (m.seq <= s.lastSeq) return s; // already applied (replay overlap)
    s = { ...s, lastSeq: m.seq };
  }

  switch (m.t) {
    case 'welcome':
      return fromSnapshot(s, m, clientNow);

    case 'seat_update': {
      const seats = { ...s.seats };
      let mySeat = s.mySeat;
      if (m.status === 'left' || m.status === 'busted' || m.status === 'moved') {
        delete seats[m.seat];
        if (m.userId === s.me?.userId) mySeat = null;
      } else {
        seats[m.seat] = {
          seat: m.seat,
          userId: m.userId,
          name: m.name,
          stack: m.stack,
          sittingOut: !!m.sittingOut,
          connected: m.connected !== false,
          leaving: !!m.leaving,
          frame: m.frame ?? null,
          bot: !!m.bot,
        };
        if (m.userId === s.me?.userId) mySeat = m.seat;
      }
      const n = m.status === 'busted' && m.userId === s.me?.userId ? notice('You are out of chips. Pick a seat to buy in again.', 'error') : s.notice;
      return { ...s, seats, mySeat, notice: n };
    }

    case 'hand_start': {
      const players: Record<number, HandPlayer> = {};
      for (const p of m.seats as { seat: number; userId: string; stack: number }[]) {
        players[p.seat] = { seat: p.seat, userId: p.userId, stack: p.stack, committed: 0, folded: false, allIn: false, cards: null };
      }
      const hand: HandView = {
        handId: m.handId,
        handNo: m.handNo,
        button: m.button,
        sbSeat: m.sbSeat,
        bbSeat: m.bbSeat,
        blinds: m.blinds,
        bombPot: m.bombPot,
        board: [],
        potTotal: 0,
        currentBet: 0,
        players,
        result: null,
        deckCommitment: m.deckCommitment,
        dealtAt: clientNow,
      };
      const table = s.table ? { ...s.table, handsUntilBomb: m.handsUntilBomb ?? null } : s.table;
      const entry: HistoryHand = {
        handId: m.handId,
        handNo: m.handNo,
        lines: [`Hand #${m.handNo}${m.bombPot ? ' · BOMB POT' : ''} · dealer: ${nameOf(s, m.button)}`],
      };
      return { ...s, hand, table, turn: null, history: [entry, ...s.history].slice(0, 30) };
    }

    case 'hole_cards': {
      if (!s.hand || s.hand.handId !== m.handId) return s;
      const p = s.hand.players[m.seat];
      if (!p) return s;
      return withPlayer(s, m.seat, { cards: m.cards });
    }

    case 'blinds_posted': {
      if (!s.hand || s.hand.handId !== m.handId) return s;
      let next = s;
      let currentBet = 0;
      for (const post of m.posts as { seat: number; kind: string; amount: number }[]) {
        const p = next.hand!.players[post.seat]!;
        const live = post.kind === 'post_sb' || post.kind === 'post_bb';
        next = withPlayer(next, post.seat, {
          stack: p.stack - post.amount,
          committed: p.committed + (live ? post.amount : 0),
          allIn: p.stack - post.amount === 0,
          lastAction: { kind: post.kind, amount: post.amount, toAmount: null },
        });
        next = { ...next, hand: { ...next.hand!, potTotal: next.hand!.potTotal + post.amount } };
        if (live) currentBet = Math.max(currentBet, post.amount);
        next = { ...next, history: addHistory(next, m.handId, `${nameOf(next, post.seat)} ${describeAction(post.kind, post.amount, null)}`) };
      }
      const bb = m.posts.some((p: { kind: string }) => p.kind === 'post_bb') ? next.hand!.blinds.bigBlind : currentBet;
      return { ...next, hand: { ...next.hand!, currentBet: bb } };
    }

    case 'player_action': {
      if (!s.hand || s.hand.handId !== m.handId) return s;
      const folded = String(m.kind).includes('fold');
      let next = withPlayer(s, m.seat, {
        stack: m.stack,
        committed: m.committed,
        folded: s.hand.players[m.seat]?.folded || folded,
        allIn: !folded && m.stack === 0,
        lastAction: { kind: m.kind, amount: m.amount, toAmount: m.toAmount },
      });
      next = {
        ...next,
        hand: { ...next.hand!, potTotal: m.potTotal, currentBet: Math.max(next.hand!.currentBet, m.committed) },
        turn: next.turn?.seat === m.seat ? null : next.turn,
        history: addHistory(next, m.handId, `${nameOf(next, m.seat)} ${describeAction(m.kind, m.amount, m.toAmount)}`),
      };
      return next;
    }

    case 'street': {
      if (!s.hand || s.hand.handId !== m.handId) return s;
      const players: Record<number, HandPlayer> = {};
      for (const [k, p] of Object.entries(s.hand.players)) {
        // New street: bets are gathered into the pot; keep only folds and all-ins as labels.
        const keep = p.folded || p.allIn ? p.lastAction : undefined;
        players[+k] = { ...p, committed: 0, lastAction: keep };
      }
      const label = String(m.street).replace(/^./, (c: string) => c.toUpperCase());
      return {
        ...s,
        hand: { ...s.hand, board: m.board, players, currentBet: 0 },
        history: addHistory(s, m.handId, `${label}: ${(m.board as Card[]).map(cardText).join(' ')}`),
      };
    }

    case 'action_request':
      if (!s.hand || s.hand.handId !== m.handId) return s;
      return {
        ...s,
        turn: { seat: m.seat, deadline: m.deadline - s.skew, startedAt: clientNow, usingBank: false, bankMs: m.bankMs, legal: m.legal ?? null },
      };

    case 'time_bank':
      if (!s.turn || s.turn.seat !== m.seat) return s;
      return { ...s, turn: { ...s.turn, deadline: m.deadline - s.skew, startedAt: clientNow, usingBank: true } };

    case 'hand_end': {
      if (!s.hand || s.hand.handId !== m.handId) return s;
      const players: Record<number, HandPlayer> = {};
      const won: Record<number, number> = {};
      for (const pot of m.pots as PotResult[]) for (const w of pot.winners) won[w.seat] = (won[w.seat] ?? 0) + w.amount;
      for (const [k, p] of Object.entries(s.hand.players)) {
        const seat = +k;
        const shown = (m.shown as { seat: number; cards: Card[]; handName: string; best5?: Card[] }[]).find((x) => x.seat === seat);
        players[seat] = {
          ...p,
          stack: m.finalStacks[seat] ?? p.stack,
          committed: 0,
          cards: shown ? shown.cards : p.cards,
          handName: shown?.handName,
          best5: shown?.best5,
          won: won[seat],
        };
      }
      const seats = { ...s.seats };
      for (const [k, v] of Object.entries(m.finalStacks as Record<string, number>)) if (seats[+k]) seats[+k] = { ...seats[+k]!, stack: v };

      const winLines = (m.pots as PotResult[]).flatMap((pot, i) =>
        pot.winners.map((w) => `${nameOf(s, w.seat)} wins ${chips(w.amount)}${i > 0 ? ' (side pot)' : ''}${pot.handName ? ` with ${pot.handName}` : ''}`),
      );
      const iWon = s.mySeat !== null && won[s.mySeat];
      let history = s.history;
      for (const l of winLines) history = addHistory({ ...s, history }, m.handId, l);
      history = history.map((h) => (h.handId === m.handId ? { ...h, summary: winLines[0] } : h));
      return {
        ...s,
        seats,
        turn: null,
        history,
        hand: { ...s.hand, board: m.board, players, potTotal: 0, result: { showdown: m.showdown, pots: m.pots, finalStacks: m.finalStacks } },
        notice: iWon ? notice(`You win ${chips(won[s.mySeat!]!)}!`, 'win') : s.notice,
      };
    }

    case 'shown': {
      if (!s.hand || s.hand.handId !== m.handId) return s;
      const next = withPlayer(s, m.seat, { cards: m.cards, handName: m.handName || undefined });
      return { ...next, history: addHistory(next, m.handId, `${nameOf(s, m.seat)} shows ${(m.cards as Card[]).map(cardText).join(' ')}`) };
    }

    case 'level':
      if (!s.table) return s;
      return { ...s, table: { ...s.table, level: m.level, blinds: m.blinds } };

    case 'hold':
      if (!s.table) return s;
      return { ...s, table: { ...s.table, hold: m.hold, holdReason: m.hold ? m.reason : null } };

    case 'emote':
      return { ...s, emotes: [...s.emotes.filter((e) => clientNow - e.at < 6_000 && e.seat !== m.seat), { id: `${m.seat}-${clientNow}`, seat: m.seat as number, key: m.key as string, at: clientNow }] };

    case 'fx':
      return { ...s, fx: [...s.fx.filter((e) => clientNow - e.at < 120_000), { ...(m as unknown as FxEvent), at: clientNow }].slice(-12) };

    case 'table_closed':
      if (!s.table) return s;
      return { ...s, table: { ...s.table, closed: true, hold: true } };

    case 'ack':
      return m.ok ? s : { ...s, notice: notice(ackText(m.code, m.message), 'error') };

    case 'error':
      return { ...s, notice: notice(m.message ?? m.code, 'error') };

    default:
      return s;
  }
}

function ackText(code: string, message?: string): string {
  switch (code) {
    case 'NOT_YOUR_TURN':
      return "It's not your turn.";
    case 'STALE_HAND':
      return 'That hand is already over.';
    case 'ILLEGAL_AMOUNT':
      return message ? `Amount not allowed: ${message}.` : 'Amount not allowed.';
    case 'RAISE_NOT_ALLOWED':
      return "You can't raise here; call or fold.";
    default:
      return message ?? code;
  }
}

function withPlayer(s: TableState, seat: number, patch: Partial<HandPlayer>): TableState {
  const p = s.hand!.players[seat];
  if (!p) return s;
  return { ...s, hand: { ...s.hand!, players: { ...s.hand!.players, [seat]: { ...p, ...patch } } } };
}

function fromSnapshot(s: TableState, m: ServerMsg, clientNow: number): TableState {
  const skew = typeof m.now === 'number' ? m.now - clientNow : 0;
  const seats: Record<number, SeatInfo> = {};
  for (const x of m.table.seats as SeatInfo[]) seats[x.seat] = x;
  let hand: HandView | null = null;
  if (m.hand) {
    const h = m.hand;
    const players: Record<number, HandPlayer> = {};
    const shown = new Map<number, string>((h.result?.shown ?? []).map((x: { seat: number; handName: string }) => [x.seat, x.handName]));
    for (const p of h.players) {
      players[p.seat] = {
        seat: p.seat,
        userId: p.playerId,
        stack: p.stack,
        committed: p.committed,
        folded: p.folded,
        allIn: p.allIn,
        cards: p.holeCards,
        handName: shown.get(p.seat) || undefined,
      };
    }
    hand = {
      handId: h.handId,
      handNo: Number(String(h.handId).split('-').at(-1)) || 0,
      button: h.buttonSeat,
      sbSeat: h.sbSeat,
      bbSeat: h.bbSeat,
      blinds: h.blinds,
      bombPot: h.bombPot,
      board: h.board,
      potTotal: h.phase === 'complete' ? 0 : h.potTotal,
      currentBet: h.currentBet,
      players,
      result: h.result ? { showdown: h.result.showdown, pots: h.result.pots, finalStacks: h.result.finalStacks } : null,
      deckCommitment: m.deckCommitment ?? null,
      dealtAt: clientNow - 10_000, // no deal animation when joining mid-hand
    };
  }
  const turn: Turn | null = m.turn
    ? {
        seat: m.turn.seat,
        deadline: m.turn.deadline - skew,
        startedAt: clientNow,
        usingBank: m.turn.usingBank,
        bankMs: 0,
        legal: m.hand?.legal && m.hand.legal.seat === m.turn.seat ? m.hand.legal : null,
      }
    : null;
  return {
    ...s,
    lastSeq: m.seq ?? 0,
    skew,
    mySeat: m.you.seat,
    table: {
      tableId: m.table.tableId,
      name: m.table.name,
      maxSeats: m.table.maxSeats,
      blinds: m.table.blinds,
      minBuyIn: m.table.minBuyIn,
      maxBuyIn: m.table.maxBuyIn,
      handsUntilBomb: m.table.handsUntilBomb,
      mode: m.table.mode ?? 'ring',
      practice: !!m.table.practice,
      tournamentId: m.table.tournamentId ?? null,
      tableNo: m.table.tableNo ?? null,
      level: m.table.level ?? null,
      hold: !!m.table.hold,
      holdReason: null,
      closed: !!m.table.closed,
    },
    seats,
    hand,
    turn,
  };
}

/* ------------------------------------------------------------------ */
/* Derived values for the action bar                                    */
/* ------------------------------------------------------------------ */

/** Raise-to total for a fraction of the pot (pot after calling, the standard way). */
export function potSizedTo(hand: HandView, legal: LegalActions, me: HandPlayer, fraction: number): number {
  const toCall = Math.max(0, hand.currentBet - me.committed);
  const potAfterCall = hand.potTotal + toCall;
  const to = hand.currentBet + Math.round(potAfterCall * fraction);
  return Math.max(legal.minTo, Math.min(legal.maxTo, to));
}
