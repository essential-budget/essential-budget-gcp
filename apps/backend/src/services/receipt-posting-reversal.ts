/**
 * Receipt itemized-posting reversal (product-budget-item-mapping + tracked-posting
 * plan, section 5.4, Step 3).
 *
 * Remove the transactions a receipt posted whose event is still OPEN
 * (in_history=false), and drop their hash guards so a re-parse can post again. A
 * transaction already resolved into history is immutable: the user must undo that
 * resolve first (mirrors today's Record-mode detach). No balance to reverse -
 * itemized posting deliberately skips balance impact.
 *
 * This is a LEAF module (only `sql` + the postgres type) so the receipt
 * repository can call it on delete / detach without an import cycle through the
 * posting service (which pulls in the item/history repositories). Pass the
 * caller's transaction `sql` so the reversal runs in the same ACID transaction.
 */

import { sql as defaultSql } from '../db/config';
import type postgres from 'postgres';

type Sql = postgres.Sql | postgres.TransactionSql;

export async function reverseReceiptPostings(opts: {
  pgUserId: string;
  budgetId: string;
  receiptId: string;
  sql?: Sql;
}): Promise<{ removed: number }> {
  const sql = opts.sql ?? defaultSql;
  const { pgUserId, budgetId, receiptId } = opts;
  // toctou-ignore: DELETE with atomic RLS EXISTS; open-event rows only.
  const deleted = await sql<Array<{ item_id: string; hash: string | null }>>`
    DELETE FROM transactions t
    WHERE t.budget_id = ${budgetId}::uuid
      AND t.receipt_id = ${receiptId}::uuid
      AND t.in_history = false
      AND EXISTS (
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = t.budget_id
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
      )
    RETURNING t.item_id, t.hash
  `;
  if (deleted.length === 0) return { removed: 0 };
  const hashed = deleted.filter(
    (r): r is { item_id: string; hash: string } => r.hash !== null,
  );
  if (hashed.length > 0) {
    // row-security-ignore: item ids come from rows deleted under RLS above.
    await sql`
      DELETE FROM transaction_hashes th
      WHERE (th.item_id, th.hash) IN (
        SELECT unnest(${hashed.map((r) => r.item_id)}::uuid[]),
               unnest(${hashed.map((r) => r.hash)}::text[])
      )
    `;
  }
  return { removed: deleted.length };
}
