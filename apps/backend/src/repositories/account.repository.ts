import { sql } from '../db/config';
import { BaseRepository, RepositoryOptions } from './base.repository';
import { Account } from '@my-eb-app/shared/types/budget-tracker';
import { createAccountEvent } from '../types/events';
import type { AccountRow } from '../db/types.generated';
import { ItemRepository } from './item.repository';

/**
 * AccountRepository - Backend repository for account operations
 * Returns data in exact frontend format for compatibility
 */
export class AccountRepository extends BaseRepository<Account> {
  constructor(options?: RepositoryOptions) {
    super(options);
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
        foreground_color,
        background_color,
        icon_name,
        sort_order,
        updated_at
      FROM accounts
      WHERE budget_id = ${budgetId}
      ORDER BY sort_order, name
    `;

    return result.map(account => ({
      id: account.id,
      bgt: account.budget_id,
      nm: account.name,
      ...(account.description && { des: account.description }),
      bal: account.balance,
      ...(account.foreground_color && { clr: account.foreground_color }),
      ...(account.background_color && { bg: account.background_color }),
      ...(account.icon_name && { icn: account.icon_name }),
      sort: Number(account.sort_order),
      upd: account.updated_at.toISOString(),
    }));
  }

  /**
   * Find a single account by ID (internal use only)
   */
  async findById(accountId: string): Promise<Account | null> {
    const [account] = await this.sqlClient<AccountRow[]>`
      SELECT
        id,
        budget_id,
        name,
        description,
        balance,
        foreground_color,
        background_color,
        icon_name,
        sort_order,
        updated_at
      FROM accounts
      WHERE id = ${accountId}
    `;

    if (!account) return null;

    return {
      id: account.id,
      bgt: account.budget_id,
      nm: account.name,
      ...(account.description && { des: account.description }),
      bal: account.balance,
      ...(account.foreground_color && { clr: account.foreground_color }),
      ...(account.background_color && { bg: account.background_color }),
      ...(account.icon_name && { icn: account.icon_name }),
      sort: Number(account.sort_order),
      upd: account.updated_at.toISOString(),
    };
  }

  /**
   * Create a new account
   */
  async create(userId: string, account: Omit<Account, 'id' | 'upd'>): Promise<Account> {
    return this.executeInTransaction(async () => {
      const [created] = await this.sqlClient<Array<{
        id: string;
        budget_id: string;
        name: string;
        description: string | null;
        balance: string;
        foreground_color: string | null;
        background_color: string | null;
        icon_name: string | null;
        sort_order: number;
        updated_at: Date;
      }>>`
        INSERT INTO accounts (
          budget_id,
          name,
          description,
          balance,
          foreground_color,
          background_color,
          icon_name,
          sort_order
        ) VALUES (
          ${account.bgt},
          ${account.nm},
          ${account.des || null},
          ${account.bal},
          ${account.clr || null},
          ${account.bg || null},
          ${account.icn || null},
          ${account.sort}
        )
        RETURNING *
      `;

      const result = {
        id: created.id,
        bgt: created.budget_id,
        nm: created.name,
        ...(created.description && { des: created.description }),
        bal: Number(created.balance),
        ...(created.foreground_color && { clr: created.foreground_color }),
        ...(created.background_color && { bg: created.background_color }),
        ...(created.icon_name && { icn: created.icon_name }),
        sort: Number(created.sort_order),
        upd: created.updated_at.toISOString(),
      };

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
  async update(userId: string, accountId: string, updates: Partial<Omit<Account, 'id' | 'bgt' | 'upd'>>): Promise<Account | null> {
    const updateFields: Record<string, unknown> = {};

    if (updates.nm !== undefined) updateFields.name = updates.nm;
    if (updates.des !== undefined) updateFields.description = updates.des;
    if (updates.bal !== undefined) updateFields.balance = updates.bal;
    if (updates.clr !== undefined) updateFields.foreground_color = updates.clr;
    if (updates.bg !== undefined) updateFields.background_color = updates.bg;
    if (updates.icn !== undefined) updateFields.icon_name = updates.icn;
    if (updates.sort !== undefined) updateFields.sort_order = updates.sort;

    if (Object.keys(updateFields).length === 0) {
      return this.findById(accountId);
    }

    return this.executeInTransaction(async () => {
      const [updated] = await this.sqlClient<Array<{
        id: string;
        budget_id: string;
        name: string;
        description: string | null;
        balance: string;
        foreground_color: string | null;
        background_color: string | null;
        icon_name: string | null;
        sort_order: number;
        updated_at: Date;
      }>>`
        UPDATE accounts
        SET ${sql(updateFields)}, updated_at = NOW() /* sql-injection-ignore: postgres.js helper - safe */
        WHERE id = ${accountId}
        RETURNING *
      `;

      if (!updated) return null;

      const result = {
        id: updated.id,
        bgt: updated.budget_id,
        nm: updated.name,
        ...(updated.description && { des: updated.description }),
        bal: Number(updated.balance),
        ...(updated.foreground_color && { clr: updated.foreground_color }),
        ...(updated.background_color && { bg: updated.background_color }),
        ...(updated.icon_name && { icn: updated.icon_name }),
        sort: Number(updated.sort_order),
        upd: updated.updated_at.toISOString(),
      };

      // Emit event for SSE
      this.emit('account:updated', result);

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getSharedUserIds(updated.budget_id);

      // Publish event (will be queued in transaction)
      // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
      if (!this.firebaseUid) {
        throw new Error(`[ACCOUNT UPDATE] Missing firebaseUid! Cannot route SSE events. PostgreSQL ID (${userId}) won't work.`);
      }
      await this.publishEvent(createAccountEvent('update', this.firebaseUid, updated.budget_id, accountId, result, this.correlationId, sharedUsers));

      return result;
    });
  }

  /**
   * Delete an account
   * If replacementAccountId is provided, all items using this account will be updated in bulk
   * If no replacementAccountId, all items associated with this account will be deleted in bulk
   */
  async delete(userId: string, accountId: string, replacementAccountId?: string): Promise<void> {
    // Get account details before deletion
    const account = await this.findById(accountId);
    if (!account) return;

    await this.executeInTransaction(async () => {
      const itemRepository = new ItemRepository({
        transactionClient: this.transactionClient,
        firebaseUid: this.firebaseUid,
        correlationId: this.correlationId,
        eventQueue: this.eventQueue,
        suppressEvents: false,
      });

      if (replacementAccountId) {
        // Replacement account provided - bulk update all items to use the new account
        await itemRepository.updateAccountReferences(account.bgt, accountId, replacementAccountId);
      } else {
        // No replacement account - bulk delete all items associated with this account
        await itemRepository.bulkDeleteByAccountId(account.bgt, accountId);
      }

      // Delete the account
      await this.sqlClient`
        DELETE FROM accounts
        WHERE id = ${accountId} AND budget_id = ${account.bgt}
      `;

      this.emit('account:deleted', { accountId });

      // Get shared users for SSE event distribution
      const sharedUsers = await this.getSharedUserIds(account.bgt);

      // Publish event (will be queued in transaction)
      // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
      if (!this.firebaseUid) {
        throw new Error(`[ACCOUNT DELETE] Missing firebaseUid! Cannot route SSE events. PostgreSQL ID (${userId}) won't work.`);
      }
      await this.publishEvent(createAccountEvent('delete', this.firebaseUid, account.bgt, accountId, {} as Account, this.correlationId, sharedUsers));
    });
  }

  /**
   * Get list of user IDs that have access to a budget (for event distribution)
   */
  private async getSharedUserIds(budgetId: string): Promise<string[]> {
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