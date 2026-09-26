import { sql } from '../db/config';
import { BaseRepository, RepositoryOptions } from './base.repository';
import { Account, AccountType } from '@my-eb-app/shared/types/budget-tracker';
import { ACCESS_TYPE } from '@my-eb-app/shared/schemas';
import { createAccountEvent } from '../types/events';
import type { BalanceChangeSource } from '../types/events';
import type { AccountRow } from '../db/types.generated';
import { FlowRepository } from './flow.repository';
import {
  VersionConflictError,
  versionConflictMessage,
} from '../errors/version-conflict.error';
import type { ConflictModifiedBy } from '@my-eb-app/shared/schemas';
import {
  InvalidReplacementAccountError,
  OwnerRequiredForLinkedAccountError,
} from '../errors/account.errors';

// Account type mapping: Database uses integers (1=checking, 2=savings)
// Frontend uses strings ('checking', 'savings')
const ACCOUNT_TYPE_TO_INT: Record<AccountType, number> = {
  checking: 1,
  savings: 2,
};

const ACCOUNT_TYPE_FROM_INT: Record<number, AccountType> = {
  1: 'checking',
  2: 'savings',
};

/**
 * Slice 7b / D9: a server-authoritative balance change for one account, in cents.
 * `before`/`after` are captured at the same UPDATE that moves the balance, so the
 * before/after balance toast shows the true net, never a client-side prediction.
 */
export interface AccountBalanceChange {
  accountId: string;
  before: number;
  after: number;
}

/**
 * AccountRepository - Backend repository for account operations
 * Returns data in exact frontend format for compatibility
 */
export class AccountRepository extends BaseRepository<Account> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }

  /**
   * Transform database row to frontend Account format
   * Note: foreground_color removed - colors are now computed dynamically from theme palette
   */
  private transformToFrontend(row: {
    id: string;
    budget_id: string;
    name: string;
    description: string | null;
    balance: number | string;
    icon_name: string | null;
    sort_order: number;
    type: number;
    version?: number;
    updated_at: Date;
    plaid_account_id?: string | null;
  }): Account {
    return {
      id: row.id,
      bgt: row.budget_id,
      nm: row.name,
      ...(row.description && { des: row.description }),
      bal: Number(row.balance),
      ...(row.icon_name && { icn: row.icon_name }),
      sort: Number(row.sort_order),
      typ: ACCOUNT_TYPE_FROM_INT[row.type] || 'checking',
      upd: row.updated_at.toISOString(),
      ver: row.version,
      ...(row.plaid_account_id && { plaidAccountId: row.plaid_account_id }),
    };
  }

  /**
   * Get all accounts for a budget (shared budget access via budget_access)
   * @param pgUserId - PostgreSQL user ID for RLS verification
   */
  async findByBudgetId(pgUserId: string, budgetId: string): Promise<Account[]> {
    const result = await this.sqlClient<(AccountRow & { version: number })[]>`
      SELECT
        a.id,
        a.budget_id,
        a.name,
        a.description,
        a.balance,
        a.icon_name,
        a.sort_order,
        a.type,
        a.version,
        a.updated_at,
        a.plaid_account_id
      FROM accounts a
      INNER JOIN budget_access ba ON ba.budget_id = a.budget_id
      WHERE a.budget_id = ${budgetId}
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
      ORDER BY a.sort_order, a.name
    `;

    return result.map((account) => this.transformToFrontend(account));
  }

  /**
   * Get all accounts for a PUBLIC budget (access via public_budget_users)
   * Used when a user has added a public budget to their list but doesn't have budget_access
   * Legal requirement: Public budget data is read-only, account names will be masked by caller
   * @param pgUserId - PostgreSQL user ID for RLS verification
   */
  async findByPublicBudget(
    pgUserId: string,
    budgetId: string,
  ): Promise<Account[]> {
    // Verify user has added this public budget to their list
    const result = await this.sqlClient<(AccountRow & { version: number })[]>`
      SELECT
        a.id,
        a.budget_id,
        a.name,
        a.description,
        a.balance,
        a.icon_name,
        a.sort_order,
        a.type,
        a.version,
        a.updated_at
      FROM accounts a
      INNER JOIN budgets b ON b.id = a.budget_id
      INNER JOIN public_budget_users pbu ON pbu.budget_id = a.budget_id
      WHERE a.budget_id = ${budgetId}
        AND b.access_type = ${ACCESS_TYPE.PUBLIC}
        AND pbu.user_id = ${pgUserId}::uuid
      ORDER BY a.sort_order, a.name
    `;

    return result.map((account) => this.transformToFrontend(account));
  }

  /**
   * Apply balance impact for transaction inserts/deletes. Sign is derived
   * from each item's category type (income → +, expense → -, transfer →
   * source -, destination +). Caller passes signed magnitudes per item:
   * positive `amount` means "transaction added — apply impact"; negative
   * means "transaction removed — reverse impact".
   *
   * `transactions.amount` is unsigned by design; sign comes from category.
   * This helper centralizes that derivation so every insert/delete site
   * (bulk-resolve, manual addTransaction, updateTransactions) updates the
   * account balance the same way. createHistoryEntry no longer applies
   * balance changes when the event has transactions — the impact is
   * applied here at insert time instead.
   *
   * Slice 7b / D9: each UPDATE returns the post-change balance so the caller
   * gets the server-authoritative per-account `{ before, after }` for the
   * before/after balance toast (`balanceChanges`). `before` is derived from the
   * returned `after` and the applied `delta` (both integer cents), so it is the
   * true pre-change balance, never a client prediction (the D9 invariant).
   *
   * Defense-in-depth: RLS via WHERE EXISTS budget_access check.
   */
  async applyTransactionBalanceImpact(
    pgUserId: string,
    budgetId: string,
    flows: Array<{ flowId: string; amount: number }>,
  ): Promise<{
    affectedAccountIds: string[];
    balanceChanges: AccountBalanceChange[];
  }> {
    if (flows.length === 0)
      return { affectedAccountIds: [], balanceChanges: [] };

    const uniqueFlowIds = [...new Set(flows.map((f) => f.flowId))];
    const itemRows = await this.sqlClient<
      Array<{
        id: string;
        account_id: string;
        transfer_to_account_id: string | null;
        category_type: string;
      }>
    >`
      SELECT
        i.id,
        i.account_id,
        i.transfer_to_account_id,
        c.type as category_type
      FROM flows i
      INNER JOIN categories c ON c.id = i.category_id
      INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
      WHERE i.id = ANY(${uniqueFlowIds}::uuid[])
        AND i.budget_id = ${budgetId}
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
        AND ba.permission IN ('edit', 'owner')
    `;
    const flowInfo = new Map(itemRows.map((r) => [r.id, r]));

    const accountDeltas = new Map<string, number>();
    for (const { flowId, amount } of flows) {
      const info = flowInfo.get(flowId);
      if (!info) continue;

      // amount is signed: + for insert, - for delete. abs is the magnitude.
      const signedMagnitude = amount;

      if (info.category_type === 'T' && info.transfer_to_account_id) {
        // Transfers debit source and credit destination by the magnitude;
        // a delete reverses both.
        accountDeltas.set(
          info.account_id,
          (accountDeltas.get(info.account_id) || 0) - signedMagnitude,
        );
        accountDeltas.set(
          info.transfer_to_account_id,
          (accountDeltas.get(info.transfer_to_account_id) || 0) +
            signedMagnitude,
        );
      } else {
        const categorySign = info.category_type === 'I' ? 1 : -1;
        accountDeltas.set(
          info.account_id,
          (accountDeltas.get(info.account_id) || 0) +
            categorySign * signedMagnitude,
        );
      }
    }

    // One transaction for the actor setting and every balance UPDATE: the
    // setting is transaction-local, and the accounts move together. Callers
    // already pass their transaction, in which case this runs inside it.
    return this.executeInTransaction(async () => {
      await this.setTransactionActor(pgUserId);
      return this.applyAccountDeltas(pgUserId, budgetId, accountDeltas);
    });
  }

  /**
   * The balance UPDATEs for `applyTransactionBalanceImpact`, one per account
   * with a non-zero delta. Runs inside that method's transaction.
   */
  private async applyAccountDeltas(
    pgUserId: string,
    budgetId: string,
    accountDeltas: Map<string, number>,
  ): Promise<{
    affectedAccountIds: string[];
    balanceChanges: AccountBalanceChange[];
  }> {
    const affectedAccountIds: string[] = [];
    const balanceChanges: AccountBalanceChange[] = [];
    for (const [accountId, delta] of accountDeltas) {
      if (delta === 0) continue;
      const [updated] = await this.sqlClient<
        Array<{ balance: number | string }>
      >`
        UPDATE accounts a
        SET balance = a.balance + ${delta}
        WHERE a.id = ${accountId}
          AND a.budget_id = ${budgetId}
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = ${budgetId}::uuid
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
        RETURNING a.balance
      `;
      // No row => RLS denied / account gone (the itemRows pre-filter above shares
      // the same budget_access guard, so in practice a row always returns); skip
      // reporting a change that did not happen.
      if (!updated) continue;
      const after = Number(updated.balance);
      affectedAccountIds.push(accountId);
      balanceChanges.push({ accountId, before: after - delta, after });
    }
    return { affectedAccountIds, balanceChanges };
  }

  /**
   * Slice 7b-3 / D9: broadcast an account-update SSE for each account whose
   * balance moved, carrying the server-authoritative `{ before, after }` + the
   * change `source`, so the mobile before/after balance toast can show it.
   *
   * This is the SINGLE place that turns a set of `AccountBalanceChange`s (from
   * `applyTransactionBalanceImpact`) into SSE: the manual single-transaction
   * account-event path (`FlowEventChangeRepository.applyBalanceImpactAndBroadcast`)
   * and the receipt-reversal path (`reverseReceiptPostings`, on delete / detach /
   * re-confirm) both call it, so the account event always carries the signal the
   * same way. The published account also keeps `currentAccounts` fresh for the
   * planner's running-balance projection (the original reason this path emits SSE).
   *
   * `correlationId` (set on the repo) flows onto the event so the mobile hook's
   * own-action filter fires the toast only for the user's own change. Each event
   * is queued (in a transaction) and flushed after commit via `publishEvent`, so a
   * rolled-back mutation publishes nothing.
   */
  async broadcastBalanceChanges(
    pgUserId: string,
    budgetId: string,
    changes: AccountBalanceChange[],
    source: BalanceChangeSource,
  ): Promise<void> {
    if (changes.length === 0) return;
    if (!this.firebaseUid) {
      // SSE routing requires the Firebase UID. Without it the balance moved in the
      // DB but the UI cannot be told; surface it rather than fail silently.
      console.error(
        '[AccountRepository.broadcastBalanceChanges] missing firebaseUid; account balances updated in DB but no SSE published',
      );
      return;
    }
    const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);
    for (const change of changes) {
      const account = await this.findById(pgUserId, change.accountId);
      if (!account) continue;
      await this.publishEvent(
        createAccountEvent(
          'update',
          this.firebaseUid,
          budgetId,
          change.accountId,
          account,
          this.correlationId,
          sharedUsers,
          { before: change.before, after: change.after },
          source,
        ),
      );
    }
  }

  /**
   * Find a single account by ID
   * @param pgUserId - PostgreSQL user ID for RLS verification
   */
  async findById(pgUserId: string, accountId: string): Promise<Account | null> {
    const [account] = await this.sqlClient<
      (AccountRow & { version: number })[]
    >`
      SELECT
        a.id,
        a.budget_id,
        a.name,
        a.description,
        a.balance,
        a.icon_name,
        a.sort_order,
        a.type,
        a.version,
        a.updated_at,
        a.plaid_account_id
      FROM accounts a
      INNER JOIN budget_access ba ON ba.budget_id = a.budget_id
      WHERE a.id = ${accountId}
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;

    if (!account) return null;

    return this.transformToFrontend(account);
  }

  /**
   * Create a new account
   * @param pgUserId - PostgreSQL user ID for RLS verification (NOT Firebase UID)
   */
  async create(
    pgUserId: string,
    account: Omit<Account, 'id' | 'upd'>,
  ): Promise<Account> {
    try {
      return await this.executeInTransaction(async () => {
        const typeInt = ACCOUNT_TYPE_TO_INT[account.typ || 'checking'] || 1;

        // Atomic INSERT with RLS check AND resource limit check in WHERE clause
        // This prevents TOCTOU race conditions - both checks happen atomically
        const [created] = await this.sqlClient<
          Array<{
            id: string;
            budget_id: string;
            name: string;
            description: string | null;
            balance: string;
            icon_name: string | null;
            sort_order: number;
            type: number;
            version: number;
            updated_at: Date;
            plaid_account_id: string | null;
          }>
        >`
          INSERT INTO accounts (
            budget_id,
            name,
            description,
            balance,
            icon_name,
            sort_order,
            type,
            plaid_account_id
          )
          SELECT
            ${account.bgt},
            ${account.nm},
            ${account.des || null},
            ${account.bal},
            ${account.icn || null},
            ${account.sort},
            ${typeInt},
            ${account.plaidAccountId || null}
          WHERE EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = ${account.bgt}::uuid
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
          AND (SELECT COUNT(*) FROM accounts WHERE budget_id = ${account.bgt}::uuid) < 250
          RETURNING *
        `;

        if (!created) {
          // Permission was verified by requireBudgetAccess middleware, so this must be limit
          throw new Error('Account limit reached (250 per budget).');
        }

        const result = this.transformToFrontend(created);

        // Get shared users for SSE event distribution
        const sharedUsers = await this.getBudgetUserIds(pgUserId, account.bgt);

        // Publish event (will be queued in transaction)
        // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
        if (!this.firebaseUid) {
          throw new Error(
            '[ACCOUNT CREATE] Missing firebaseUid in repository options. SSE events require Firebase UID.',
          );
        }
        await this.publishEvent(
          createAccountEvent(
            'create',
            this.firebaseUid,
            account.bgt,
            created.id,
            result,
            this.correlationId,
            sharedUsers,
          ),
        );

        return result;
      });
    } catch (error: unknown) {
      // Handle unique constraint violation for account name
      this.rethrowUniqueViolation(
        error,
        `An account named "${account.nm}" already exists in this budget`,
      );
    }
  }

  /**
   * Update an account
   * @param pgUserId - PostgreSQL user ID for RLS verification (NOT Firebase UID)
   */
  async update(
    pgUserId: string,
    accountId: string,
    updates: Partial<Omit<Account, 'id' | 'bgt' | 'upd'>>,
  ): Promise<Account | null> {
    const updateFields: Record<string, unknown> = {};

    // Extract version for optimistic locking (if provided)
    const expectedVersion = updates.ver;

    if (updates.nm !== undefined) updateFields.name = updates.nm;
    if (updates.des !== undefined) updateFields.description = updates.des;
    if (updates.bal !== undefined) updateFields.balance = updates.bal;
    // Note: clr removed - colors are now computed dynamically from theme palette
    if (updates.icn !== undefined) updateFields.icon_name = updates.icn;
    if (updates.sort !== undefined) updateFields.sort_order = updates.sort;
    if (updates.typ !== undefined)
      updateFields.type = ACCOUNT_TYPE_TO_INT[updates.typ] || 1;

    if (Object.keys(updateFields).length === 0) {
      return this.findById(pgUserId, accountId);
    }

    try {
      return await this.executeInTransaction(async () => {
        // First, check current version if optimistic locking is requested
        if (expectedVersion !== undefined) {
          const [current] = await this.sqlClient<
            Array<{
              version: number;
              budget_id: string;
              last_modified_by: string | null;
            }>
          >`
            SELECT a.version, a.budget_id, a.last_modified_by FROM accounts a
            INNER JOIN budget_access ba ON ba.budget_id = a.budget_id
            WHERE a.id = ${accountId}
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
            FOR UPDATE OF a
          `;
          if (!current) {
            throw new Error('Account not found or access denied');
          }
          if (current.version !== expectedVersion) {
            const currentAccount = await this.findById(pgUserId, accountId);
            // Read while the row is still locked, so the name matches the
            // version reported alongside it.
            const modifiedBy = await this.describeLastModifier(
              pgUserId,
              current.budget_id,
              current.last_modified_by,
            );
            throw new VersionConflictError(
              versionConflictMessage('account'),
              current.version,
              currentAccount,
              modifiedBy,
            );
          }
        }

        // Record this user as the account's last writer (migration 154's
        // trigger reads it; transaction-local, see setTransactionActor).
        await this.setTransactionActor(pgUserId);

        // Defense-in-depth: Atomic update with RLS check embedded in WHERE clause
        // Verifies user has edit/owner permission before updating
        const [updated] = await this.sqlClient<
          Array<{
            id: string;
            budget_id: string;
            name: string;
            description: string | null;
            balance: string;
            icon_name: string | null;
            sort_order: number;
            type: number;
            version: number;
            updated_at: Date;
          }>
        >`
          UPDATE accounts a
          SET ${sql(updateFields)}, updated_at = NOW() /* sql-injection-ignore: postgres.js helper - safe */
          WHERE a.id = ${accountId}
            AND EXISTS (
              SELECT 1 FROM budget_access ba
              WHERE ba.budget_id = a.budget_id
                AND ba.shared_with_user_id = ${pgUserId}::uuid
                AND ba.accepted_at IS NOT NULL
                AND ba.permission IN ('edit', 'owner')
            )
          RETURNING *
        `;

        if (!updated) return null;

        const result = this.transformToFrontend(updated);

        // Emit event for SSE
        this.emit('account:updated', result);

        // Get shared users for SSE event distribution
        const sharedUsers = await this.getBudgetUserIds(
          pgUserId,
          updated.budget_id,
        );

        // Publish event (will be queued in transaction). SSE carries the
        // unmasked account; viewers without direct access get masked names
        // from GET endpoints (the source of truth for what each user sees).
        // Mixing masked SSE with unmasked GETs caused a flicker for owners,
        // who need to see real names to manage accounts.
        // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
        if (!this.firebaseUid) {
          throw new Error(
            '[ACCOUNT UPDATE] Missing firebaseUid in repository options. SSE events require Firebase UID.',
          );
        }
        await this.publishEvent(
          createAccountEvent(
            'update',
            this.firebaseUid,
            updated.budget_id,
            accountId,
            result,
            this.correlationId,
            sharedUsers,
          ),
        );

        return result;
      });
    } catch (error: unknown) {
      // Handle unique constraint violation for account name
      this.rethrowUniqueViolation(
        error,
        `An account named "${updates.nm}" already exists in this budget`,
      );
    }
  }

  /**
   * Who made an account's newer change, for the 409 a stale save gets
   * (bug batch R005c, locked decision L1):
   *
   * - no recorded writer (a system or bank write, or a row unchanged since
   *   migration 154) is `unknown`;
   * - the caller is `self` (another tab or device);
   * - a current accepted member is `member` with the same label the budget's
   *   assignable-member roster already shows editors and owners (username,
   *   else email). The roster query IS the visibility rule, so it is reused,
   *   not restated: its caller-edit gate is embedded in the same SQL, and it
   *   runs on this transaction's connection;
   * - anyone else (they left the budget, or the user was deleted) is `unknown`.
   *
   * Never returns an id.
   */
  private async describeLastModifier(
    pgUserId: string,
    budgetId: string,
    lastModifiedBy: string | null,
  ): Promise<ConflictModifiedBy> {
    if (!lastModifiedBy) return { kind: 'unknown' };
    if (lastModifiedBy === pgUserId) return { kind: 'self' };
    // Loaded lazily: budget.repository imports (via receipt.repository) this
    // file, so a static import is a module cycle. Only a conflict gets here.
    const { createBudgetRepository } = await import('./budget.repository');
    const roster = await createBudgetRepository({
      transactionClient: this.transactionClient,
    }).getAssignableMembers(budgetId, pgUserId);
    const member = roster.find((m) => m.pgUserId === lastModifiedBy);
    return member?.label
      ? { kind: 'member', label: member.label }
      : { kind: 'unknown' };
  }

  /**
   * Delete an account.
   *
   * - With `replacementAccountId`, every flow on the account, and every
   *   transfer into it, moves to the replacement first, so the delete removes
   *   no flow (`flows.account_id` is ON DELETE CASCADE). The replacement must
   *   be another account in the route's budget that the caller can edit; the
   *   account itself, a missing id, another budget's account, or one the
   *   caller cannot see is refused with one InvalidReplacementAccountError
   *   (400) and nothing changes.
   * - Without one, the account's flows are deleted with it, as the Delete
   *   Account dialog warns: both the flows on the account (`account_id`) and
   *   the transfer flows into it from other accounts
   *   (`transfer_to_account_id`).
   * - A bank-linked account is owner-only, checked before any flow changes.
   * - A target that does not exist, or that the caller cannot edit in this
   *   budget, is a no-op, so a repeated delete stays an idempotent success.
   *
   * Everything runs in one transaction; any refusal rolls it back.
   *
   * @param pgUserId - PostgreSQL user ID for RLS verification (NOT Firebase UID)
   * @param budgetId - The route's budget; the target and replacement must both be in it
   */
  async delete(
    pgUserId: string,
    budgetId: string,
    rawAccountId: string,
    rawReplacementAccountId?: string,
  ): Promise<void> {
    // Postgres returns uuids lower-case and the checks below compare strings,
    // so an upper-case id from the URL would miss its own locked row: the
    // target would read as missing (a 200 that deleted nothing) and a valid
    // replacement as refused. Normalizing once here makes every comparison,
    // the self-replacement check included, case-insensitive.
    const accountId = rawAccountId.toLowerCase();
    const replacementAccountId = rawReplacementAccountId?.toLowerCase();

    // Refused before any SQL: flows moved onto the account being deleted
    // would be deleted with it by the cascade.
    if (replacementAccountId === accountId) {
      throw new InvalidReplacementAccountError();
    }

    await this.executeInTransaction(async () => {
      const locked = await this.lockForDelete(
        pgUserId,
        budgetId,
        accountId,
        replacementAccountId,
      );
      const accountRow = locked.find((row) => row.id === accountId);
      if (!accountRow) return;

      // Deleting a bank-linked account detaches its bank link as a side effect
      // (plaid_accounts.budget_account_id is ON DELETE SET NULL), and unlinking
      // is owner-only, so edit access here would route around that. The row is
      // locked above, so plaid_account_id cannot change under this check, and
      // the check runs BEFORE the flow changes below: refusing afterwards would
      // already have destroyed every flow on the account.
      if (accountRow.plaid_account_id && accountRow.permission !== 'owner') {
        throw new OwnerRequiredForLinkedAccountError();
      }

      // The lock returns only rows in this budget the caller can edit, so a
      // missing, foreign or hidden replacement is simply absent here.
      if (
        replacementAccountId &&
        !locked.some((row) => row.id === replacementAccountId)
      ) {
        throw new InvalidReplacementAccountError();
      }

      const flowRepository = new FlowRepository({
        transactionClient: this.transactionClient,
        firebaseUid: this.firebaseUid,
        correlationId: this.correlationId,
        eventQueue: this.eventQueue,
        suppressEvents: false,
      });

      if (replacementAccountId) {
        // Move every flow and transfer target to the (locked, validated)
        // replacement; the UPDATE re-checks the destination in SQL too.
        await flowRepository.updateAccountReferences(
          pgUserId,
          budgetId,
          accountId,
          replacementAccountId,
        );
      } else {
        // No replacement account - bulk delete all flows associated with this account
        await flowRepository.bulkDeleteByAccountId(
          pgUserId,
          budgetId,
          accountId,
        );
      }

      // Defense-in-depth: Atomic DELETE with RLS check in WHERE clause.
      // The permission predicate also encodes the owner-only rule for
      // bank-linked accounts, so the guard holds even if the check above is
      // ever bypassed: edit access deletes only an unlinked account.
      const result = await this.sqlClient`
        DELETE FROM accounts a
        WHERE a.id = ${accountId}
          AND a.budget_id = ${budgetId}
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = a.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND (
                ba.permission = 'owner'
                OR (ba.permission = 'edit' AND a.plaid_account_id IS NULL)
              )
          )
      `;

      // If DELETE affected no rows, user didn't have permission
      if (result.count === 0) return;

      this.emit('account:deleted', { accountId });

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getBudgetUserIds(pgUserId, budgetId);

      // Publish event (will be queued in transaction)
      // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
      if (!this.firebaseUid) {
        throw new Error(
          '[ACCOUNT DELETE] Missing firebaseUid in repository options. SSE events require Firebase UID.',
        );
      }
      await this.publishEvent(
        createAccountEvent(
          'delete',
          this.firebaseUid,
          budgetId,
          accountId,
          {} as Account,
          this.correlationId,
          sharedUsers,
        ),
      );
    });
  }

  /**
   * Lock the target and the replacement in ONE statement, in id order, so two
   * opposite concurrent deletes (A into B, and B into A) queue behind each
   * other instead of deadlocking, and the second then finds its replacement
   * gone. Both rows must be in the route's budget and the caller must hold
   * edit access there, so a replacement from another budget, or one the
   * caller cannot see, is simply absent from the result.
   *
   * The lock also closes the insert race: a flow insert or move onto either
   * account takes a KEY SHARE lock on it for its foreign key, so it either
   * commits before this lock is granted or waits until this transaction ends.
   */
  private async lockForDelete(
    pgUserId: string,
    budgetId: string,
    accountId: string,
    replacementAccountId?: string,
  ): Promise<
    Array<{ id: string; plaid_account_id: string | null; permission: string }>
  > {
    const ids = replacementAccountId
      ? [accountId, replacementAccountId]
      : [accountId];
    return this.sqlClient<
      Array<{ id: string; plaid_account_id: string | null; permission: string }>
    >`
      SELECT a.id, a.plaid_account_id, ba.permission
      FROM accounts a
      INNER JOIN budget_access ba ON ba.budget_id = a.budget_id
      WHERE a.id = ANY(${ids}::uuid[])
        AND a.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
        AND ba.permission IN ('edit', 'owner')
      ORDER BY a.id
      FOR UPDATE OF a
    `;
  }

  /**
   * Find all accounts in a budget with just id and name
   * Used for building lookup maps during restore
   * @param pgUserId - PostgreSQL user ID for RLS verification
   */
  async findIdNamePairs(
    pgUserId: string,
    budgetId: string,
  ): Promise<Array<{ id: string; name: string }>> {
    return await this.sqlClient<Array<{ id: string; name: string }>>`
      SELECT a.id, a.name FROM accounts a
      INNER JOIN budget_access ba ON ba.budget_id = a.budget_id
      WHERE a.budget_id = ${budgetId}
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;
  }
}

// Factory function to create repository with options
export function createAccountRepository(
  options?: RepositoryOptions,
): AccountRepository {
  return new AccountRepository(options);
}
