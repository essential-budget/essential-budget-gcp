/**
 * Shared structure-apply helpers for the sync apply
 * (`receipt-budget-sync-apply.service.ts`): the explicit paying-account
 * resolution and the per-entity sort-order allocation, both run inside the
 * apply's budget-locked transaction.
 *
 * (Survivors of the deleted deterministic apply, `receipt-budget-apply
 * .service.ts`: the v1 engine went with v2 E1, these generic helpers stayed
 * because the sync apply keeps the exact same paying-account contract and
 * sort conventions.)
 */

import type postgres from 'postgres';
import type { ApplyProposalAccount } from '@my-eb-app/shared/schemas/budget-tracker';
import type { RepositoryOptions } from '../repositories/base.repository';
import { createAccountRepository } from '../repositories/account.repository';
import { ReceiptProposalApplyError } from '../errors/receipt.errors';

type Tx = postgres.TransactionSql;

/**
 * Injectable deps (the AtomicOperations deps-holder pattern, D-035): read at
 * CALL time so unit suites stub the account-repository factory here instead
 * of mock.module-ing its module.
 */
export const receiptBudgetApplyDeps = {
  createAccountRepository,
};

export interface NextSortOrders {
  nextCategorySort: number;
  nextFlowSort: number;
  nextAccountSort: number;
}

/** Next sort_order per entity, one round trip. 99 floors the first value at
 * the conventional 100. */
export async function nextSortOrders(
  tx: Tx,
  budgetId: string,
): Promise<NextSortOrders> {
  // row-security-ignore: MAX(sort_order) reads run under the apply's budget
  // FOR UPDATE lock, which already embedded the budget_access edit check.
  const [row] = await tx<
    Array<{
      cat_max: number | string;
      flow_max: number | string;
      account_max: number | string;
    }>
  >`
    SELECT
      (SELECT COALESCE(MAX(c.sort_order), 99) FROM categories c
        WHERE c.budget_id = ${budgetId}::uuid) AS cat_max,
      (SELECT COALESCE(MAX(i.sort_order), 99) FROM flows i
        WHERE i.budget_id = ${budgetId}::uuid) AS flow_max,
      (SELECT COALESCE(MAX(a.sort_order), 99) FROM accounts a
        WHERE a.budget_id = ${budgetId}::uuid) AS account_max
  `;
  return {
    nextCategorySort: Number(row?.cat_max ?? 99) + 1,
    nextFlowSort: Number(row?.flow_max ?? 99) + 1,
    nextAccountSort: Number(row?.account_max ?? 99) + 1,
  };
}

/** Resolve the explicit paying account: verify an existing account belongs
 * to THIS budget, or create the manual account (reusing a same-name one so
 * re-applying the same payload stays idempotent). The account is never
 * inferred. */
export async function resolvePayingAccount(
  tx: Tx,
  txOptions: RepositoryOptions,
  pgUserId: string,
  budgetId: string,
  account: ApplyProposalAccount,
  sorts: NextSortOrders,
): Promise<{ id: string; created: boolean }> {
  if (account.kind === 'existing') {
    const [row] = await tx<Array<{ id: string }>>`
      SELECT a.id FROM accounts a
      WHERE a.id = ${account.id}::uuid
        AND a.budget_id = ${budgetId}::uuid
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = a.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
    `;
    if (!row) {
      throw new ReceiptProposalApplyError(
        'The selected account is not in this budget.',
        400,
      );
    }
    return { id: row.id, created: false };
  }

  const [existing] = await tx<Array<{ id: string }>>`
    SELECT a.id FROM accounts a
    WHERE a.budget_id = ${budgetId}::uuid
      AND LOWER(TRIM(a.name)) = ${account.nm.trim().toLowerCase()}
      AND EXISTS (
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = a.budget_id
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
      )
  `;
  if (existing) return { id: existing.id, created: false };

  const accountRepo = receiptBudgetApplyDeps.createAccountRepository(txOptions);
  const created = await accountRepo.create(pgUserId, {
    bgt: budgetId,
    nm: account.nm,
    des: '',
    bal: account.balCents,
    icn: 'wallet-outline',
    sort: sorts.nextAccountSort++,
    typ: 'checking',
  });
  return { id: created.id, created: true };
}
