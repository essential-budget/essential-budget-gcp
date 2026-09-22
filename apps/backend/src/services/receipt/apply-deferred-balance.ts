import type postgres from 'postgres';
import {
  createAccountRepository,
  type AccountBalanceChange,
} from '../../repositories/account.repository';
import type { DataChangeEvent } from '../../types/events';

type DeferredFilter =
  | { receiptId: string }
  | { scheduleId: string; position: number };

const noImpact = {
  affectedAccountIds: [] as string[],
  balanceChanges: [] as AccountBalanceChange[],
};

/**
 * Move still-waiting receipt rows into the account balance and stamp them
 * applied. Inert rows (balance_deferred false) are left alone. A second call
 * is a no-op because the stamp clears the flag inside the same statement
 * that would otherwise re-apply them. The returned impact is broadcast as an
 * account update when a Firebase uid is present, so the balance and the
 * before/after toast update.
 */

export async function applyDeferredBalance(
  sql: postgres.Sql,
  pgUserId: string,
  budgetId: string,
  filter: DeferredFilter,
  opts: {
    correlationId?: string;
    firebaseUid?: string;
    eventQueue?: DataChangeEvent[];
  },
): Promise<{
  affectedAccountIds: string[];
  balanceChanges: AccountBalanceChange[];
}> {
  const rows =
    'receiptId' in filter
      ? await sql<Array<{ id: string; flow_id: string; amount: number }>>`
          SELECT t.id, t.flow_id, t.amount::int AS amount
          FROM transactions t
          WHERE t.budget_id = ${budgetId}::uuid
            AND t.receipt_id = ${filter.receiptId}::uuid
            AND t.balance_deferred = true
            AND EXISTS (
              SELECT 1 FROM budget_access ba
              WHERE ba.budget_id = t.budget_id
                AND ba.shared_with_user_id = ${pgUserId}::uuid
                AND ba.accepted_at IS NOT NULL
                AND ba.permission IN ('edit', 'owner')
            )
          FOR UPDATE OF t
        `
      : await sql<Array<{ id: string; flow_id: string; amount: number }>>`
          SELECT t.id, t.flow_id, t.amount::int AS amount
          FROM transactions t
          WHERE t.budget_id = ${budgetId}::uuid
            AND t.schedule_id = ${filter.scheduleId}::uuid
            AND t.position = ${filter.position}
            AND t.balance_deferred = true
            AND EXISTS (
              SELECT 1 FROM budget_access ba
              WHERE ba.budget_id = t.budget_id
                AND ba.shared_with_user_id = ${pgUserId}::uuid
                AND ba.accepted_at IS NOT NULL
                AND ba.permission IN ('edit', 'owner')
            )
          FOR UPDATE OF t
        `;
  if (rows.length === 0) return noImpact;

  const accountRepository = createAccountRepository({
    transactionClient: sql as postgres.TransactionSql,
    correlationId: opts.correlationId,
    firebaseUid: opts.firebaseUid,
    eventQueue: opts.eventQueue,
  });
  const impact = await accountRepository.applyTransactionBalanceImpact(
    pgUserId,
    budgetId,
    rows.map((row) => ({
      flowId: row.flow_id,
      amount: Math.abs(row.amount),
    })),
  );

  const ids = rows.map((row) => row.id);
  await sql`
    UPDATE transactions
    SET balance_applied = true, balance_deferred = false
    WHERE budget_id = ${budgetId}::uuid
      AND id = ANY(${ids}::uuid[])
      AND balance_deferred = true
  `;

  if (opts.firebaseUid) {
    await accountRepository.broadcastBalanceChanges(
      pgUserId,
      budgetId,
      impact.balanceChanges,
      'receipt',
    );
  }
  return impact;
}
