/**
 * Receipt-posted transaction composition repository (itemized-association plan,
 * Q-b' / slice 3d).
 *
 * Persists, per posted transaction, the per-line snapshot that composed it: the
 * receipt's product lines for that Flow plus the single synthetic
 * "Receipt taxes/fees" line (slice 1 allocation). The row is keyed by
 * (budget_id, receipt_id, flow_id) - 1:1 with each posted transaction because the
 * posting rule is hash(receipt_id, flow_id) - which is STABLE across resolve/undo
 * (those flip the transaction's in_history in place, never touching this table), so
 * the composition survives an event resolving to history AND an undo unchanged.
 *
 * The write is an upsert (a re-confirm reverses + reposts, then upserts the new
 * composition in place); the reversal (`reverseReceiptPostings`) deletes exactly
 * the reversed flows' rows, and a full receipt delete removes them via the
 * receipt_id ON DELETE CASCADE. No SSE: this is supporting provenance read on
 * demand by the receipt detail view, not a live-synced entity (the confirm already
 * broadcasts the transaction + account changes).
 *
 * Every query carries an atomic `budget_access` RLS check: the read needs any
 * accepted access, the upsert needs 'edit'/'owner'. pgUserId is used for ALL DB
 * ops; firebaseUid is SSE-only and never reaches a query here.
 */

import { BaseRepository, type RepositoryOptions } from './base.repository';

/** One product line inside a stored composition (cents). */
export interface CompositionProductLine {
  lineId: string;
  nm?: string;
  prod?: string;
  amt: number;
}

/** The JSONB payload stored per posted transaction. */
export interface StoredComposition {
  lines: CompositionProductLine[];
  fee: { label: string; amt: number };
  prodSub: number;
}

/** What `upsertCompositions` writes for one posted transaction. */
export interface CompositionEntry {
  flowId: string;
  schId: string;
  pos: number;
  amountCents: number;
  composition: StoredComposition;
}

/** What `getForReceipt` returns for one posted transaction. */
export interface ReceiptFlowComposition {
  flowId: string;
  schId: string | null;
  pos: number | null;
  amt: number;
  lines: CompositionProductLine[];
  fee: { label: string; amt: number };
  prodSub: number;
}

interface CompositionRow {
  flow_id: string;
  schedule_id: string | null;
  position: number | null;
  amount: number;
  // This postgres.js connection returns jsonb columns as their raw JSON string
  // (not auto-parsed), so the composition is parsed on read.
  composition: string;
}

function rowToComposition(row: CompositionRow): ReceiptFlowComposition {
  const composition = JSON.parse(row.composition) as StoredComposition;
  return {
    flowId: row.flow_id,
    schId: row.schedule_id,
    pos: row.position,
    amt: row.amount,
    lines: composition.lines,
    fee: composition.fee,
    prodSub: composition.prodSub,
  };
}

export class ReceiptTransactionLinesRepository extends BaseRepository<ReceiptFlowComposition> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }

  /**
   * Snapshot the per-line composition for each of a receipt's posted
   * transactions, called at confirm time AFTER the transactions post. Upsert keyed
   * by (budget_id, receipt_id, flow_id) so a re-confirm overwrites in place; the
   * atomic RLS ('edit'/'owner') is embedded in the INSERT's WHERE, so no access
   * yields no row and the whole burst commits or rolls back together. An empty
   * batch is a no-op.
   */
  async upsertCompositions(
    pgUserId: string,
    budgetId: string,
    receiptId: string,
    entries: CompositionEntry[],
  ): Promise<void> {
    if (entries.length === 0) return;
    await this.executeInTransaction(async () => {
      for (const e of entries) {
        // toctou-ignore: atomic upsert; RLS embedded in the WHERE EXISTS.
        await this.sqlClient`
          INSERT INTO receipt_transaction_lines
            (budget_id, receipt_id, flow_id, schedule_id, "position", amount, composition)
          SELECT ${budgetId}::uuid, ${receiptId}::uuid, ${e.flowId}::uuid,
                 ${e.schId}::uuid, ${e.pos}, ${e.amountCents},
                 ${JSON.stringify(e.composition)}::jsonb
          WHERE EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = ${budgetId}::uuid
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
          ON CONFLICT (budget_id, receipt_id, flow_id)
          DO UPDATE SET
            schedule_id = EXCLUDED.schedule_id,
            "position" = EXCLUDED."position",
            amount = EXCLUDED.amount,
            composition = EXCLUDED.composition,
            updated_at = now()
        `;
      }
    });
  }

  /**
   * Whether this receipt currently has ANY posted transaction (its split was
   * confirmed and not since reversed). One composition row exists per posted
   * transaction - written at confirm, dropped by the reversal for un-posted flows -
   * so an existing row is the "this receipt is in the budget" signal the detail
   * view uses to show a settled state instead of re-inviting a confirm. Read-level
   * RLS via budget_access (any accepted access).
   */
  async hasForReceipt(
    pgUserId: string,
    budgetId: string,
    receiptId: string,
  ): Promise<boolean> {
    const rows = await this.sqlClient<Array<{ exists: boolean }>>`
      SELECT EXISTS (
        SELECT 1
        FROM receipt_transaction_lines rtl
        INNER JOIN budget_access ba ON ba.budget_id = rtl.budget_id
        WHERE rtl.budget_id = ${budgetId}::uuid
          AND rtl.receipt_id = ${receiptId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
      ) AS exists
    `;
    return rows[0]?.exists ?? false;
  }

  /**
   * The persisted compositions for a receipt's posted transactions (the durable
   * "which products composed each event's spend" record). Read-level RLS via
   * budget_access; ordered by amount for a stable display.
   */
  async getForReceipt(
    pgUserId: string,
    budgetId: string,
    receiptId: string,
  ): Promise<ReceiptFlowComposition[]> {
    const rows = await this.sqlClient<CompositionRow[]>`
      SELECT rtl.flow_id, rtl.schedule_id, rtl."position", rtl.amount::int AS amount,
             rtl.composition
      FROM receipt_transaction_lines rtl
      INNER JOIN budget_access ba ON ba.budget_id = rtl.budget_id
      WHERE rtl.budget_id = ${budgetId}::uuid
        AND rtl.receipt_id = ${receiptId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
      ORDER BY rtl.amount
    `;
    return rows.map(rowToComposition);
  }
}

export function createReceiptTransactionLinesRepository(
  options?: RepositoryOptions,
): ReceiptTransactionLinesRepository {
  return new ReceiptTransactionLinesRepository(options);
}
