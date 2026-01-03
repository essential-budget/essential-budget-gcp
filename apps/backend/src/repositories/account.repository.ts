import { sql } from '../db/config';
import { BaseRepository, RepositoryOptions } from './base.repository';
import { Account, AccountType } from '@my-eb-app/shared/types/budget-tracker';
import { createAccountEvent } from '../types/events';
import type { AccountRow } from '../db/types.generated';
import { ItemRepository } from './item.repository';
import { ACCESS_TYPE } from '@my-eb-app/shared/schemas';
import { maskAccountNames } from '../utils/data-transformers';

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
    updated_at: Date;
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
    };
  }

  /**
   * Get all accounts for a budget
   * Returns data in exact frontend format
   */
  async findByBudgetId(budgetId: string): Promise<Account[]> {
    const result = await this.sqlClient<AccountRow[]>`
      SELECT
        id,
        budget_id,
        name,
        description,
        balance,
        icon_name,
        sort_order,
        type,
        updated_at
      FROM accounts
      WHERE budget_id = ${budgetId}
      ORDER BY sort_order, name
    `;

    return result.map(account => this.transformToFrontend(account));
  }

  /**
   * Find a single account by ID (internal use only)
   * row-security-ignore: Called after route-level authorization verifies budget access
   */
  async findById(accountId: string): Promise<Account | null> {
    // row-security-ignore: Called after route-level authorization verifies budget access
    const [account] = await this.sqlClient<AccountRow[]>`
      SELECT
        id,
        budget_id,
        name,
        description,
        balance,
        icon_name,
        sort_order,
        type,
        updated_at
      FROM accounts
      WHERE id = ${accountId}
    `;

    if (!account) return null;

    return this.transformToFrontend(account);
  }

  /**
   * Create a new account
   */
  async create(userId: string, account: Omit<Account, 'id' | 'upd'>): Promise<Account> {
    return this.executeInTransaction(async () => {
      const typeInt = ACCOUNT_TYPE_TO_INT[account.typ || 'checking'] || 1;

      const [created] = await this.sqlClient<Array<{
        id: string;
        budget_id: string;
        name: string;
        description: string | null;
        balance: string;
        icon_name: string | null;
        sort_order: number;
        type: number;
        updated_at: Date;
      }>>`
        INSERT INTO accounts (
          budget_id,
          name,
          description,
          balance,
          icon_name,
          sort_order,
          type
        ) VALUES (
          ${account.bgt},
          ${account.nm},
          ${account.des || null},
          ${account.bal},
          ${account.icn || null},
          ${account.sort},
          ${typeInt}
        )
        RETURNING *
      `;

      const result = this.transformToFrontend(created);

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getSharedUserIds(account.bgt);

      // Publish event (will be queued in transaction)
      // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
      if (!this.firebaseUid) {
        throw new Error(`[ACCOUNT CREATE] Missing firebaseUid! Cannot route SSE events. PostgreSQL ID (${userId}) won't work.`);
      }
      await this.publishEvent(createAccountEvent('create', this.firebaseUid, account.bgt, created.id, result, this.correlationId, sharedUsers));

      return result;
    });
  }

  /**
   * Update an account
   */
  async update(
    userId: string,
    accountId: string,
    updates: Partial<Omit<Account, 'id' | 'bgt' | 'upd'>>,
  ): Promise<Account | null> {
    const updateFields: Record<string, unknown> = {};

    if (updates.nm !== undefined) updateFields.name = updates.nm;
    if (updates.des !== undefined) updateFields.description = updates.des;
    if (updates.bal !== undefined) updateFields.balance = updates.bal;
    // Note: clr removed - colors are now computed dynamically from theme palette
    if (updates.icn !== undefined) updateFields.icon_name = updates.icn;
    if (updates.sort !== undefined) updateFields.sort_order = updates.sort;
    if (updates.typ !== undefined) updateFields.type = ACCOUNT_TYPE_TO_INT[updates.typ] || 1;

    if (Object.keys(updateFields).length === 0) {
      return this.findById(accountId);
    }

    return this.executeInTransaction(async () => {
      // row-security-ignore: WHERE id = ${accountId} is sufficient - account IDs are globally unique and caller verified budget access
      const [updated] = await this.sqlClient<Array<{
        id: string;
        budget_id: string;
        name: string;
        description: string | null;
        balance: string;
        icon_name: string | null;
        sort_order: number;
        type: number;
        updated_at: Date;
      }>>`
        UPDATE accounts
        SET ${sql(updateFields)}, updated_at = NOW() /* sql-injection-ignore: postgres.js helper - safe */
        WHERE id = ${accountId}
        RETURNING *
      `;

      if (!updated) return null;

      const result = this.transformToFrontend(updated);

      // Emit event for SSE
      this.emit('account:updated', result);

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getSharedUserIds(updated.budget_id);

      // Check if budget is public - if so, mask account name in SSE event (legal requirement)
      // row-security-ignore: Internal lookup to check public status, not user-facing query. Budget access verified above.
      const [budget] = await this.sqlClient<Array<{ access_type: number }>>`
        SELECT access_type FROM budgets WHERE id = ${updated.budget_id}
      `;
      const isPublic = budget?.access_type === ACCESS_TYPE.PUBLIC;

      let sseEventData = result;
      if (isPublic) {
        // Load all accounts to compute masked names correctly
        const allAccounts = await this.findByBudgetId(updated.budget_id);
        const maskedAccounts = maskAccountNames(allAccounts);
        const maskedAccount = maskedAccounts.find(a => a.id === accountId);
        if (maskedAccount) {
          sseEventData = maskedAccount;
        }
      }

      // Publish event (will be queued in transaction)
      // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
      if (!this.firebaseUid) {
        throw new Error(`[ACCOUNT UPDATE] Missing firebaseUid! Cannot route SSE events. PostgreSQL ID (${userId}) won't work.`);
      }
      await this.publishEvent(createAccountEvent('update', this.firebaseUid, updated.budget_id, accountId, sseEventData, this.correlationId, sharedUsers));

      return result;
    });
  }

  /**
   * Delete an account
   * If replacementAccountId is provided, all items using this account will be updated in bulk
   * If no replacementAccountId, all items associated with this account will be deleted in bulk
   */
  async delete(userId: string, accountId: string, replacementAccountId?: string): Promise<void> {
    await this.executeInTransaction(async () => {
      // Lock and fetch account inside transaction to prevent TOCTOU race condition
      // row-security-ignore: Uses FOR UPDATE lock, caller verified budget access via route middleware
      const [accountRow] = await this.sqlClient<Array<{
        id: string;
        budget_id: string;
        name: string;
      }>>`
        SELECT id, budget_id, name FROM accounts
        WHERE id = ${accountId}
        FOR UPDATE
      `;
      if (!accountRow) return;

      const budgetId = accountRow.budget_id;

      const itemRepository = new ItemRepository({
        transactionClient: this.transactionClient,
        firebaseUid: this.firebaseUid,
        correlationId: this.correlationId,
        eventQueue: this.eventQueue,
        suppressEvents: false,
      });

      if (replacementAccountId) {
        // Replacement account provided - bulk update all items to use the new account
        await itemRepository.updateAccountReferences(budgetId, accountId, replacementAccountId);
      } else {
        // No replacement account - bulk delete all items associated with this account
        await itemRepository.bulkDeleteByAccountId(budgetId, accountId);
      }

      // Delete the account
      await this.sqlClient`
        DELETE FROM accounts
        WHERE id = ${accountId} AND budget_id = ${budgetId}
      `;

      this.emit('account:deleted', { accountId });

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getSharedUserIds(budgetId);

      // Publish event (will be queued in transaction)
      // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
      if (!this.firebaseUid) {
        throw new Error(`[ACCOUNT DELETE] Missing firebaseUid! Cannot route SSE events. PostgreSQL ID (${userId}) won't work.`);
      }
      await this.publishEvent(createAccountEvent('delete', this.firebaseUid, budgetId, accountId, {} as Account, this.correlationId, sharedUsers));
    });
  }

  /**
   * Get list of user IDs that have access to a budget (for event distribution)
   * row-security-ignore: JOINs through budget_access with budget_id filter - this IS the authorization query
   */
  private async getSharedUserIds(budgetId: string): Promise<string[]> {
    // row-security-ignore: JOINs through budget_access with budget_id filter - this IS the authorization query
    const shares = await this.sqlClient<Array<{ firebase_uid: string }>>`
      SELECT DISTINCT u.firebase_uid
      FROM budget_access ba
      INNER JOIN users u ON u.id = ba.shared_with_user_id
      WHERE ba.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id IS NOT NULL
        AND ba.accepted_at IS NOT NULL
        AND (ba.expires_at IS NULL OR ba.expires_at > NOW())
    `;

    return shares.map(s => s.firebase_uid);
  }

  // ============================================================================
  // BULK RESTORE METHODS (for AtomicOperations service - no SSE events)
  // ============================================================================

  /**
   * Bulk create accounts for restore operations
   * Does not emit SSE events - caller handles event publishing
   */
  async bulkCreate(
    budgetId: string,
    accounts: Array<{
      name: string;
      type: string;
      balance: number;
      sortOrder: number;
    }>,
  ): Promise<void> {
    if (accounts.length === 0) return;

    const names = accounts.map((a) => a.name);
    const types = accounts.map((a) => a.type);
    const balances = accounts.map((a) => a.balance);
    const sortOrders = accounts.map((a) => a.sortOrder);

    // row-security-ignore: INSERT with explicit budget_id parameter (verified at route level)
    await this.sqlClient`
      INSERT INTO accounts (budget_id, name, type, balance, sort_order)
      SELECT
        ${budgetId}::uuid,
        unnest(${names}::text[]),
        unnest(${types}::text[]),
        unnest(${balances}::numeric[]),
        unnest(${sortOrders}::int[])
    `;
  }

  /**
   * Find all accounts in a budget with just id and name
   * Used for building lookup maps during restore
   */
  async findIdNamePairs(
    budgetId: string,
  ): Promise<Array<{ id: string; name: string }>> {
    return await this.sqlClient<Array<{ id: string; name: string }>>`
      SELECT id, name FROM accounts WHERE budget_id = ${budgetId}
    `;
  }
}

// Factory function to create repository with options
export function createAccountRepository(options?: RepositoryOptions): AccountRepository {
  return new AccountRepository(options);
}