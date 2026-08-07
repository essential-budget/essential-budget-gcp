/**
 * Receipt budget proposal APPLY (receipt-first workflow, D10) - the one
 * mutation of the receipt-first feature. Turns the user's confirmed Build
 * review rows into real budget structure through the EXISTING repositories,
 * all inside ONE transaction:
 *
 * - 'category' selections create an expense category (or reuse a same-name
 *   one, never duplicating) plus a monthly flow due the 1st, paid from ONE
 *   explicit account: an existing account in this budget, or a new manual
 *   checking account with a starting balance. The account is never inferred.
 * - 'revision' selections change a matched flow's monthly amount through the
 *   canonical flow-update pipeline (schedule replaced in place with only the
 *   amount changed, flow version bumped, standard SSE), after re-verifying
 *   the plain-monthly chain server side.
 *
 * Concurrency: the budget row is locked (FOR UPDATE, with the edit
 * permission check embedded) before any read or write, so concurrent applies
 * serialize and the second sees the first's rows: idempotent skips instead
 * of duplicates. Nothing is created without confirmation; on any error the
 * whole transaction rolls back and the queued SSE events are discarded.
 *
 * NO AI anywhere (D9). Money is integer cents end to end (D11).
 */

import type postgres from 'postgres';
import { DateUtils, departmentLabel } from '@my-eb-app/shared';
import type {
  ApplyProposalAccount,
  ApplyProposalCategorySelection,
  ApplyProposalRevisionSelection,
  ApplyReceiptBudgetProposalRequest,
  ApplyReceiptBudgetProposalResult,
} from '@my-eb-app/shared/schemas/budget-tracker';
import {
  BaseRepository,
  type RepositoryOptions,
} from '../repositories/base.repository';
import { createAccountRepository } from '../repositories/account.repository';
import { createCategoryRepository } from '../repositories/category.repository';
import { createFlowRepository } from '../repositories/flow.repository';
import { ReceiptProposalApplyError } from '../errors/receipt.errors';
import { fetchBudgetStructure } from './receipt-budget.service';
import type { ExistingCategoryLite } from './receipt-budget.compute';

type Tx = postgres.TransactionSql;

/**
 * Injectable deps (the AtomicOperations deps-holder pattern, D-035): read at
 * CALL time so the unit suite stubs the transaction boundary and the
 * repository factories here instead of mock.module-ing their modules.
 */
export const receiptBudgetApplyDeps = {
  withTransaction: BaseRepository.withTransaction.bind(
    BaseRepository,
  ) as typeof BaseRepository.withTransaction,
  createAccountRepository,
  createCategoryRepository,
  createFlowRepository,
};

/**
 * The start date for created monthly-due-the-1st schedules: today when today
 * IS the 1st, otherwise the 1st of the NEXT month, at noon (DateUtils), so
 * the first planned event is never already overdue at creation time.
 */
export function firstMonthlyDueDate(now: Date = new Date()): Date {
  const target =
    now.getDate() === 1
      ? now
      : // JS Date rolls month 12 into January of the next year.
        new Date(now.getFullYear(), now.getMonth() + 1, 1);
  return DateUtils.toDateAtNoon(target);
}

/** Apply the confirmed Build-review selections to the budget, atomically. */
export async function applyBudgetProposal(
  pgUserId: string,
  budgetId: string,
  request: ApplyReceiptBudgetProposalRequest,
  options: Pick<RepositoryOptions, 'correlationId' | 'firebaseUid'> = {},
): Promise<ApplyReceiptBudgetProposalResult> {
  const categorySelections = request.selections.filter(
    (s): s is ApplyProposalCategorySelection => s.kind === 'category',
  );
  const revisionSelections = request.selections.filter(
    (s): s is ApplyProposalRevisionSelection => s.kind === 'revision',
  );
  if (categorySelections.length > 0 && !request.account) {
    throw new ReceiptProposalApplyError(
      'Choose a paying account before building your budget.',
      400,
    );
  }

  return receiptBudgetApplyDeps.withTransaction(async (tx, txOptions) => {
    // Serialize concurrent applies per budget AND re-check edit permission
    // atomically (TOCTOU): every later read and write happens under this
    // lock, so a second concurrent apply waits, then sees the first one's
    // rows and skips them instead of duplicating.
    const [lock] = await tx<Array<{ id: string }>>`
      SELECT b.id FROM budgets b
      WHERE b.id = ${budgetId}::uuid
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = b.id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
      FOR UPDATE OF b
    `;
    if (!lock) {
      throw new ReceiptProposalApplyError(
        'Budget not found or access denied.',
        404,
      );
    }

    const result: ApplyReceiptBudgetProposalResult = {
      accountCreated: false,
      createdCategories: 0,
      reusedCategories: 0,
      createdFlows: 0,
      revisedFlows: 0,
      skipped: [],
    };

    if (categorySelections.length > 0) {
      await applyCategorySelections(
        tx,
        txOptions,
        pgUserId,
        budgetId,
        categorySelections,
        request.account!,
        result,
      );
    }
    for (const selection of revisionSelections) {
      await applyRevisionSelection(
        tx,
        txOptions,
        pgUserId,
        budgetId,
        selection,
        result,
      );
    }
    return result;
  }, options);
}

// --- category selections ----------------------------------------------------

async function applyCategorySelections(
  tx: Tx,
  txOptions: RepositoryOptions,
  pgUserId: string,
  budgetId: string,
  selections: ApplyProposalCategorySelection[],
  account: ApplyProposalAccount,
  result: ApplyReceiptBudgetProposalResult,
): Promise<void> {
  // The structure read under the lock decides reuse vs create vs skip.
  const structure = await fetchBudgetStructure(pgUserId, budgetId, tx);
  const sorts = await nextSortOrders(tx, budgetId);
  result.accountId = await resolvePayingAccount(
    tx,
    txOptions,
    pgUserId,
    budgetId,
    account,
    sorts,
    result,
  );

  const catByName = new Map<string, ExistingCategoryLite>();
  for (const cat of structure.categories) {
    const key = cat.nm.trim().toLowerCase();
    if (!catByName.has(key)) catByName.set(key, cat);
  }
  const budgetedCategoryIds = new Set(structure.flows.map((f) => f.catId));
  const flowNames = new Set(
    structure.flows.map((f) => f.nm.trim().toLowerCase()),
  );

  const categoryRepo =
    receiptBudgetApplyDeps.createCategoryRepository(txOptions);
  const flowRepo = receiptBudgetApplyDeps.createFlowRepository(txOptions);
  const beg = firstMonthlyDueDate();

  for (const selection of selections) {
    // The name is derived from the fixed taxonomy, never client-sent (D9).
    const name = departmentLabel(selection.dept);
    const key = name.toLowerCase();
    const existing = catByName.get(key);
    if (existing && existing.typ !== 'E') {
      result.skipped.push({
        name,
        reason: 'An existing category with this name is not an expense.',
      });
      continue;
    }
    if (
      (existing && budgetedCategoryIds.has(existing.id)) ||
      flowNames.has(key)
    ) {
      // Idempotent re-apply: the goal (a budgeted category of this name)
      // is already achieved. Never duplicated, never an error.
      result.skipped.push({ name, reason: 'Already budgeted.' });
      continue;
    }

    let categoryId: string;
    if (existing) {
      // A matching empty expense category is reused, never duplicated (D10).
      categoryId = existing.id;
      result.reusedCategories += 1;
    } else {
      const created = await categoryRepo.create(pgUserId, {
        bgt: budgetId,
        typ: 'E',
        nm: name,
        des: 'Created from your receipts.',
        icn: 'cart-outline',
        sort: sorts.nextCategorySort++,
      });
      categoryId = created.id;
      result.createdCategories += 1;
      catByName.set(key, { id: categoryId, nm: name, typ: 'E' });
    }

    // A monthly flow due the 1st (D10), through the canonical repository
    // (atomic RLS INSERT, resource limit, SSE). Same input cast the
    // POST /flows route uses (CreateFlow shape into the repo's input type).
    await flowRepo.create(pgUserId, budgetId, {
      nm: name,
      act: result.accountId!,
      cat: categoryId,
      auto: false,
      sort: sorts.nextFlowSort++,
      sch: [
        {
          amt: selection.amountCents,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1],
          beg,
        },
      ],
    } as Parameters<ReturnType<typeof createFlowRepository>['create']>[2]);
    result.createdFlows += 1;
    flowNames.add(key);
    budgetedCategoryIds.add(categoryId);
  }
}

/** Resolve the explicit paying account (D10): verify an existing account
 * belongs to THIS budget, or create the manual account (reusing a same-name
 * one so re-applying the same payload stays idempotent). */
async function resolvePayingAccount(
  tx: Tx,
  txOptions: RepositoryOptions,
  pgUserId: string,
  budgetId: string,
  account: ApplyProposalAccount,
  sorts: NextSortOrders,
  result: ApplyReceiptBudgetProposalResult,
): Promise<string> {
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
    return row.id;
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
  if (existing) return existing.id;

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
  result.accountCreated = true;
  return created.id;
}

interface NextSortOrders {
  nextCategorySort: number;
  nextFlowSort: number;
  nextAccountSort: number;
}

/** Next sort_order per entity, one round trip. 99 floors the first value at
 * the conventional 100. */
async function nextSortOrders(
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

// --- revision selections ----------------------------------------------------

interface RevisionChainRow {
  schedule_id: string;
  amount: number | string;
  is_repeating: boolean | null;
  is_weekly: boolean | null;
  interval_every: number | string | null;
  start_date: Date | null;
  has_end: boolean | null;
  end_date: Date | null;
  starting_position: number | string | null;
  flow_id: string;
  flow_name: string;
  sort_order: number | string;
  schedule_count: number | string;
  monthly_dates: number[] | null;
}

async function applyRevisionSelection(
  tx: Tx,
  txOptions: RepositoryOptions,
  pgUserId: string,
  budgetId: string,
  selection: ApplyProposalRevisionSelection,
  result: ApplyReceiptBudgetProposalResult,
): Promise<void> {
  // Re-verify the WHOLE chain inside the transaction: the schedule belongs
  // to the flow, the flow belongs to THIS budget (a flowId from another
  // budget the user can edit must not pass the route's budget check), and
  // the chain still has the plain monthly shape the proposal was computed
  // from (D10, conservative). FOR UPDATE OF i also holds the flow row
  // against a concurrent direct edit until commit.
  const [chain] = await tx<RevisionChainRow[]>`
    SELECT s.id AS schedule_id, s.amount, s.is_repeating, s.is_weekly,
           s.interval_every, s.start_date, s.has_end, s.end_date,
           s.starting_position,
           i.id AS flow_id, i.name AS flow_name, i.sort_order,
           (SELECT COUNT(*) FROM schedules s2
             WHERE s2.flow_id = i.id) AS schedule_count,
           (SELECT COALESCE(
               ARRAY_AGG(smd.day_of_month ORDER BY smd.day_of_month), '{}')
             FROM schedule_monthly_dates smd
             WHERE smd.schedule_id = s.id) AS monthly_dates
    FROM schedules s
    INNER JOIN flows i ON i.id = s.flow_id
    WHERE s.id = ${selection.scheduleId}::uuid
      AND i.id = ${selection.flowId}::uuid
      AND i.budget_id = ${budgetId}::uuid
      AND EXISTS (
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = i.budget_id
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
      )
    FOR UPDATE OF i
  `;
  if (!chain) {
    throw new ReceiptProposalApplyError(
      'A flow in this proposal no longer exists in this budget. Refresh and review the update again.',
      409,
    );
  }
  const monthlyDates = (chain.monthly_dates ?? []).map(Number);
  const plainMonthly =
    chain.is_repeating === true &&
    chain.is_weekly !== true &&
    Number(chain.interval_every ?? 1) === 1 &&
    Number(chain.schedule_count) === 1 &&
    monthlyDates.length <= 1;
  if (!plainMonthly) {
    throw new ReceiptProposalApplyError(
      'A flow in this proposal changed since it was computed. Refresh and review the update again.',
      409,
    );
  }
  if (Number(chain.amount) === selection.amountCents) {
    // Idempotent re-apply: the amount already matches. No write, no
    // version churn.
    result.skipped.push({
      name: chain.flow_name,
      reason: 'Already up to date.',
    });
    return;
  }

  const flowRepo = receiptBudgetApplyDeps.createFlowRepository(txOptions);
  // The canonical flow-update pipeline: the schedule is replaced IN PLACE
  // with only the amount changed (no timing change, so events and
  // customizations are preserved), and `sort` is passed with its current
  // value so the flows row updates and the version trigger bumps. A
  // concurrent editor holding the old version then gets a clean 409 instead
  // of silently overwriting this revision.
  await flowRepo.update(pgUserId, selection.flowId, {
    sort: Number(chain.sort_order),
    sch: [
      {
        id: chain.schedule_id,
        amt: selection.amountCents,
        rep: true,
        weekly: false,
        evy:
          chain.interval_every == null
            ? undefined
            : Number(chain.interval_every),
        beg: chain.start_date ?? undefined,
        hasEnd: chain.has_end === true,
        end: chain.end_date ?? undefined,
        dts: monthlyDates.length > 0 ? monthlyDates : undefined,
        startPos:
          chain.starting_position == null
            ? undefined
            : Number(chain.starting_position),
      },
    ],
  });
  result.revisedFlows += 1;
}
