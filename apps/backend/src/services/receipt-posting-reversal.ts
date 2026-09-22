/**
 * Receipt itemized-posting reversal (product-budget-item-mapping + tracked-posting
 * plan, section 5.4, Step 3; balance reversal added in the itemized-association
 * plan, slice 3c / D8).
 *
 * Remove the transactions a receipt posted whose event is still OPEN
 * (in_history=false), and drop their hash guards so a re-confirm / re-parse can
 * post again. A transaction already resolved into history is immutable: the user
 * must undo that resolve first (mirrors today's Record-mode detach).
 *
 * Balance (D8): receipt postings now move the bank balance like manual
 * transactions, so reversing them REVERSES that balance - EXCEPT for a row whose
 * post was balance-inert (a bank-matched receipt, where the Plaid feed already
 * moved the balance). Each posted transaction RECORDS that decision at apply time
 * in its own `balance_applied` column (slice 3c / migration 097): true = its
 * impact was applied (cash/unsynced), false = balance-inert (bank-matched). The
 * reversal reads that PER-TRANSACTION flag off the rows it deletes, so it reverses
 * balance for exactly the rows that moved it.
 *
 * Why a per-row flag and not a re-read of the receipt's `matched_transaction_hash`
 * at reverse time: that column is a receipt-level property and is MUTABLE across a
 * posting's lifecycle (an attach can set it, a detach can clear it), and resolve/
 * undo move a posting between in_history states without touching the receipt row.
 * Across a resolve -> attach/detach -> undo round trip a reverse-time read of the
 * receipt column could disagree with the apply-time decision, silently stranding a
 * moved balance (or phantom-reversing one that never moved). The flag is captured
 * on the transaction at apply time and is immune to any later receipt-column
 * mutation, so apply and reverse can never diverge. The sign per item comes from
 * the shared `applyTransactionBalanceImpact` (category type), so receipt reversal
 * and manual transaction deletion update accounts identically.
 *
 * NOTE: transactions posted under the pre-3c balance-inert model never moved a
 * balance and predate the `balance_applied` column, so they read NULL (not true)
 * and the reversal correctly skips reversing a balance they never moved. The
 * pre-ship test-data reset (plan section 7) removes those receipt-derived rows
 * before the new flow is exercised regardless.
 *
 * It also drops the per-line composition snapshots (slice 3d / Q-b',
 * `receipt_transaction_lines`) for exactly the items whose open postings it
 * removes, so a re-confirm / detach leaves no orphan composition while a resolved
 * item's composition (its transaction still lives in history) stays intact.
 *
 * This is a LEAF module (its own `sql`, plus a lazy import of the account
 * repository ONLY when a balance is reversed) so the receipt repository can call
 * it on delete / detach without a static import cycle through the posting service
 * (which pulls in the item/history repositories). Pass the caller's transaction
 * `sql` so the whole reversal - rows, hashes, composition, and balance - runs in
 * one ACID transaction.
 */

import { sql as defaultSql } from '../db/config';
import type postgres from 'postgres';
import type { DataChangeEvent } from '../types/events';
import type { AccountBalanceChange } from '../repositories/account.repository';

type Sql = postgres.Sql | postgres.TransactionSql;

export async function reverseReceiptPostings(opts: {
  pgUserId: string;
  budgetId: string;
  receiptId: string;
  sql?: Sql;
  // Slice 7b-3 / D9: when present, the reversed bank-balance change is broadcast
  // as account-update SSE so the mobile before/after balance toast shows the money
  // coming back (delete / detach) or moving between accounts (cross-account
  // re-confirm). firebaseUid routes the event + gates the broadcast; correlationId
  // drives the own-action toast filter; eventQueue keeps the event in the caller's
  // transaction so a rolled-back reversal publishes nothing. Omit them (a pure
  // balance reversal, e.g. a direct test call) to reverse the DB balance silently.
  firebaseUid?: string;
  correlationId?: string;
  eventQueue?: DataChangeEvent[];
}): Promise<{
  removed: number;
  balanceChanges: AccountBalanceChange[];
  /**
   * The (item, position) event tuples whose transactions were removed. The
   * caller must tell clients about the ones it does NOT re-post (the vacated
   * events), or their UIs keep showing the deleted transaction - the posting
   * engine's composite only carries the events it posts to.
   */
  reversedEvents: Array<{ flowId: string; position: number }>;
  /** True when any removed row had already moved the account balance. */
  applied: boolean;
}> {
  const sql = opts.sql ?? defaultSql;
  const { pgUserId, budgetId, receiptId } = opts;
  // toctou-ignore: DELETE with atomic RLS EXISTS; open-event rows only.
  const deleted = await sql<
    Array<{
      flow_id: string;
      position: number;
      hash: string | null;
      amount: number;
      balance_applied: boolean | null;
    }>
  >`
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
    RETURNING t.flow_id, t.position, t.hash, t.amount, t.balance_applied
  `;
  if (deleted.length === 0)
    return {
      removed: 0,
      balanceChanges: [],
      reversedEvents: [],
      applied: false,
    };
  const hashed = deleted.filter(
    (
      r,
    ): r is {
      flow_id: string;
      position: number;
      hash: string;
      amount: number;
      balance_applied: boolean | null;
    } => r.hash !== null,
  );
  if (hashed.length > 0) {
    // row-security-ignore: item ids come from rows deleted under RLS above.
    await sql`
      DELETE FROM transaction_hashes th
      WHERE (th.flow_id, th.hash) IN (
        SELECT unnest(${hashed.map((r) => r.flow_id)}::uuid[]),
               unnest(${hashed.map((r) => r.hash)}::text[])
      )
    `;
  }

  // Slice 3d (Q-b'): drop the per-line composition snapshots for exactly the items
  // whose OPEN postings we just removed (re-confirm / detach). Scoping to the
  // reversed item ids leaves a resolved item's composition intact (its transaction
  // still exists in history). A full receipt delete clears the rest via the
  // receipt_id ON DELETE CASCADE.
  // row-security-ignore: item ids come from rows deleted under RLS above.
  await sql`
    DELETE FROM receipt_transaction_lines rtl
    WHERE rtl.budget_id = ${budgetId}::uuid
      AND rtl.receipt_id = ${receiptId}::uuid
      AND rtl.flow_id = ANY(${deleted.map((r) => r.flow_id)}::uuid[])
  `;

  // D8: reverse the bank-balance impact of the removed transactions - but ONLY
  // for the rows whose impact was actually applied at post time. Each row carries
  // that decision in its own `balance_applied` flag (true = cash/unsynced post
  // moved the balance; false = bank-matched balance-inert post; null for any
  // non-receipt row, which the receipt_id filter above already excludes). Reading
  // the per-row flag - captured at apply time - keeps reverse and apply in lockstep
  // regardless of any later mutation to the receipt's matched_transaction_hash or
  // any resolve/undo in_history flip (see the file header).
  const balanceMoved = deleted.filter((r) => r.balance_applied === true);
  let balanceChanges: AccountBalanceChange[] = [];
  if (balanceMoved.length > 0) {
    // Negative magnitude = "transaction removed -> reverse impact"; the helper
    // derives the per-flow sign from the category type. Lazy import keeps the
    // static module graph acyclic (the leaf-module guarantee above).
    const { createAccountRepository } = await import(
      '../repositories/account.repository'
    );
    const accountRepository = createAccountRepository({
      transactionClient: sql as postgres.TransactionSql,
      correlationId: opts.correlationId,
      firebaseUid: opts.firebaseUid,
      eventQueue: opts.eventQueue,
    });
    const impact = await accountRepository.applyTransactionBalanceImpact(
      pgUserId,
      budgetId,
      balanceMoved.map((r) => ({
        flowId: r.flow_id,
        amount: -Math.abs(r.amount),
      })),
    );
    balanceChanges = impact.balanceChanges;
    // Slice 7b-3 / D9: tell the UI the reversed balance moved (money back on
    // delete/detach, or out of the vacated account on a cross-account re-confirm),
    // tagged 'receipt'. Only when the caller wired SSE (firebaseUid present); a
    // direct reversal with no SSE context reverses the balance silently.
    if (opts.firebaseUid) {
      await accountRepository.broadcastBalanceChanges(
        pgUserId,
        budgetId,
        impact.balanceChanges,
        'receipt',
      );
    }
  }
  return {
    removed: deleted.length,
    balanceChanges,
    reversedEvents: deleted.map((r) => ({
      flowId: r.flow_id,
      position: r.position,
    })),
    applied: balanceMoved.length > 0,
  };
}

/**
 * Queue a composite SSE refresh for VACATED events: (flow, position) tuples
 * whose receipt-posted transactions were just removed (reversal on re-confirm /
 * detach / delete) or unlinked (delete keepTransactions) and that nothing
 * re-posts to. The posting engine's own composite only carries the events it
 * posts to, so without this every connected client keeps showing the removed
 * (or still receipt-locked) transaction until a full refetch.
 *
 * The event mirrors the bulk-resolve composite the client already applies
 * (`SSEBatchSync`): `data.flows` + `data.updatedChangeRecords` upsert, and a
 * bare `affectedEntities.changeRecords` key ("flowId|pos") removes a record
 * that no longer exists. Own-action only (firebaseUid gates it, like the
 * balance broadcast above); queued into the caller's transaction so a rollback
 * publishes nothing. Lazy repository imports keep this module a leaf (see the
 * file header).
 */
export async function queueVacatedEventsComposite(opts: {
  pgUserId: string;
  budgetId: string;
  receiptId: string;
  sql: Sql;
  firebaseUid?: string;
  correlationId?: string;
  eventQueue?: DataChangeEvent[];
  vacated: Array<{ flowId: string; position: number }>;
}): Promise<void> {
  const { pgUserId, budgetId, receiptId, vacated } = opts;
  if (vacated.length === 0 || !opts.eventQueue || !opts.firebaseUid) return;

  const repoOptions = {
    transactionClient: opts.sql as postgres.TransactionSql,
    correlationId: opts.correlationId,
    firebaseUid: opts.firebaseUid,
    eventQueue: opts.eventQueue,
  };
  const [
    { createFlowRepository },
    { createFlowEventChangeRepository },
    { createCompositeChangeEvent },
  ] = await Promise.all([
    import('../repositories/flow.repository'),
    import('../repositories/flow-event-change.repository'),
    import('../types/events'),
  ]);

  const vacatedFlowIds = [...new Set(vacated.map((v) => v.flowId))];
  const itemRepository = createFlowRepository(repoOptions);
  const items = (
    await Promise.all(
      vacatedFlowIds.map((id) =>
        itemRepository.findById(pgUserId, id, budgetId),
      ),
    )
  ).filter(Boolean);
  const changeRepository = createFlowEventChangeRepository(repoOptions);
  const changeRecords = await changeRepository.findByFlowPositions(
    pgUserId,
    budgetId,
    vacated.map((v) => ({ flowId: v.flowId, position: v.position })),
  );
  // FlowEventChange's wire field is `itemId` (recorded accepted debt); its
  // value is the flow id, so the keys line up with `vacated`'s flowId keys.
  const returnedKeys = new Set(
    changeRecords.map((r) => `${r.itemId}|${r.pos}`),
  );
  const removedKeys = vacated
    .map((v) => `${v.flowId}|${v.position}`)
    .filter((k) => !returnedKeys.has(k));

  const event = createCompositeChangeEvent(
    'updated',
    { flows: vacatedFlowIds, changeRecords: removedKeys, history: [] },
    {
      action: 'receipt-reverse',
      primaryEntityId: receiptId,
      description: `Receipt change vacated ${vacated.length} event(s)`,
    },
    opts.firebaseUid,
    budgetId,
    undefined,
    opts.correlationId,
  );
  (
    event as typeof event & {
      data: { flows: unknown[]; updatedChangeRecords: unknown[] };
    }
  ).data = { flows: items, updatedChangeRecords: changeRecords };
  opts.eventQueue.push(event);
}
