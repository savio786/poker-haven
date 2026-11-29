import type { HandRecord, TableConfig } from './room.js';

/** Writes finished hands to D1 in one batch per hand (the audit trail for disputes). */
export async function writeHands(db: D1Database, table: TableConfig, records: HandRecord[]): Promise<void> {
  if (records.length === 0) return;
  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT OR IGNORE INTO tables (id, kind, tournament_id, table_no, seats, small_blind, big_blind, status, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'running', ?8)`,
      )
      .bind(table.tableId, table.mode === 'tournament' ? 'tournament' : 'ring', table.tournamentId ?? null, table.tableNo ?? null,
        table.maxSeats, table.blinds.smallBlind, table.blinds.bigBlind, Date.now()),
  ];
  for (const r of records) {
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO hands (id, table_id, tournament_id, hand_no, level, button_seat, small_blind, big_blind, ante,
             deck_commitment, deck_reveal, board, pots_json, started_at, ended_at)
           VALUES (?1, ?2, ?14, ?3, ?15, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`,
        )
        .bind(r.handId, r.tableId, r.handNo, r.buttonSeat, r.blinds.smallBlind, r.blinds.bigBlind, r.bombPot || r.blinds.ante,
          r.deckCommitment, r.deckReveal, r.board.join(''), r.potsJson, r.startedAt, r.endedAt, r.tournamentId, r.level),
    );
    for (const p of r.players) {
      stmts.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO hand_players (hand_id, user_id, seat, start_stack, end_stack, hole_cards, showed, net)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
          )
          .bind(r.handId, p.userId, p.seat, p.startStack, p.endStack, p.holeCards, p.showed ? 1 : 0, p.net),
      );
    }
    for (const a of r.actions) {
      stmts.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO hand_actions (hand_id, seq, street, user_id, action, amount, to_amount, ms_to_act, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
          )
          .bind(r.handId, a.seq, a.street, a.userId, a.type, a.amount, a.toAmount, a.msToAct, a.at),
      );
    }
  }
  await db.batch(stmts);
}
