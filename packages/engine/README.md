# @poker-haven/engine

The No-Limit Texas Hold'em rules engine for Poker Haven. Pure TypeScript: no I/O, no Cloudflare imports, no clock. The `TableDO` calls these functions; the tests run anywhere.

```bash
npm install
npm test            # 68 tests, about 5 s
npm run typecheck
npm run coverage
```

## API

```ts
import { nextButton, shuffledDeck, startHand, applyAction, applyTimeout, legalActions, viewFor } from '@poker-haven/engine';

const button = nextButton(seats.map(s => s.seat), previousButton);
let hand = startHand({ handId, seats, buttonSeat: button, blinds: { smallBlind: 50, bigBlind: 100, ante: 0 }, deck: shuffledDeck() });

hand = applyAction(hand, { seat: 4, type: 'raise', amount: 300 }); // amount = raise-TO total for the street
hand = applyTimeout(hand);                                          // check if free, else fold

viewFor(hand, viewerSeat);  // the ONLY thing ever sent to a client
hand.result;                // set when hand.phase === 'complete'
```

| File | What it does |
| --- | --- |
| `deck.ts` | 52-card deck, Fisher–Yates shuffle with an unbiased WebCrypto random integer, SHA-256 deck commitment |
| `evaluator.ts` | Best 5 of 7, every category, wheel straights, kickers, exact ties |
| `engine.ts` | Blinds, button, heads-up rules, betting rounds, min-raise, side pots, showdown, odd chips, client views |
| `timer.ts` | Action time, time bank, level top-ups (deadline arithmetic only) |
| `testing.ts` | `riggedDeck` for tests and replays, seeded PRNG for simulations |

## Rules implemented

- **Button:** moving button (the next occupied seat clockwise).
- **Blinds:** SB and BB left of the button. Heads-up, the button posts the SB, acts first preflop and last on later streets. A short blind posts what it can and is all-in, but the others must still call the full big blind.
- **Ante:** big-blind ante, paid by the BB after the blind, as dead money in the main pot.
- **Betting:** `bet` / `raise` amounts are raise-to totals. The minimum opening bet is one BB. A raise must add at least the last full bet or raise.
- **Incomplete all-ins:** they don't reopen betting for anyone who already acted, unless several add up to a full raise.
- **Pots:** uncalled chips are returned first. Side pots are built from each player's total, and folded chips stay in the pot.
- **Showdown:** live hands are revealed and each pot is paid separately. Ties split evenly, with odd chips going one at a time clockwise from the button.
- **Run-outs:** when nobody can act, the remaining board is dealt automatically.
- **Errors:** an illegal action throws `EngineError` with one of the codes `NOT_YOUR_TURN`, `ILLEGAL_ACTION`, `ILLEGAL_AMOUNT`, `RAISE_NOT_ALLOWED`, `HAND_COMPLETE` or `BAD_SETUP`. State is never mutated: every call returns a new state.

Not here on purpose: duplicate-action handling (idempotency) and wall-clock timers live in the `TableDO` (step 3). The dead-button rule is not used.
