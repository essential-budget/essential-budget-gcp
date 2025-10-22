import { sql } from '../db/config';
import { BaseRepository, RepositoryOptions } from './base.repository';
import { Account } from '@my-eb-app/shared/types/budget-tracker';
import { createAccountEvent, createBulkEvent } from '../types/events';
import type { AccountRow } from '../db/types.generated';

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
   * Find a single account by ID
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
   * Update account balance
   */
  async updateBalance(userId: string, accountId: string, newBalance: number): Promise<void> {
    await this.executeInTransaction(async () => {
      await this.sqlClient`
        UPDATE accounts
        SET balance = ${newBalance}, updated_at = NOW()
        WHERE id = ${accountId}
      `;

      const account = await this.findById(accountId);
      if (account) {
        this.emit('account:balance-updated', account);

        // Get shared users for SSE event distribution
        const sharedUsers = await this.getSharedUserIds(account.bgt);

        // Publish event (will be queued in transaction)
        // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
        if (!this.firebaseUid) {
          throw new Error(`[ACCOUNT UPDATE BALANCE] Missing firebaseUid! Cannot route SSE events. PostgreSQL ID (${userId}) won't work.`);
        }
        await this.publishEvent(createAccountEvent('update', this.firebaseUid, account.bgt, accountId, account, this.correlationId, sharedUsers));
      }
    });
  }

  /**
   * Update account sort order
   */
  async updateSortOrder(userId: string, accountId: string, newSort: number): Promise<void> {
    await this.executeInTransaction(async () => {
      await this.sqlClient`
        UPDATE accounts
        SET sort_order = ${newSort}, updated_at = NOW()
        WHERE id = ${accountId}
      `;

      const account = await this.findById(accountId);
      if (account) {
        this.emit('account:sort-updated', account);

        // Get shared users for SSE event distribution
        const sharedUsers = await this.getSharedUserIds(account.bgt);

        // Publish event (will be queued in transaction)
        // MUST use Firebase UID for SSE routing (SSE connections are keyed by Firebase UID)
        if (!this.firebaseUid) {
          throw new Error(`[ACCOUNT UPDATE SORT] Missing firebaseUid! Cannot route SSE events. PostgreSQL ID (${userId}) won't work.`);
        }
        await this.publishEvent(createAccountEvent('update', this.firebaseUid, account.bgt, accountId, account, this.correlationId, sharedUsers));
      }
    });
  }

  /**
   * Delete an account
   */
  async delete(userId: string, accountId: string): Promise<void> {
    // Get account details before deletion
    const account = await this.findById(accountId);
    if (!account) return;

    await this.executeInTransaction(async () => {
      await this.sqlClient`
        DELETE FROM accounts
        WHERE id = ${accountId}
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
   * Batch update multiple accounts (for sort order changes)
   */
  async batchUpdateSortOrders(updates: Array<{ id: string; sort: number }>): Promise<void> {
    await this.executeInTransaction(async (tx) => {
      for (const update of updates) {
        await tx`
          UPDATE accounts
          SET sort_order = ${update.sort}, updated_at = NOW()
          WHERE id = ${update.id}
        `;
      }
    });

    this.emit('accounts:sort-updated', updates);

    // Get budget ID from first account
    if (updates.length > 0) {
      const firstAccount = await this.findById(updates[0].id);
      if (firstAccount) {
        // Publish bulk event
        await this.publishEvent(createBulkEvent(
          'account',
          'updateSortOrders',
          firstAccount.bgt,
          updates.map(u => u.id),
          { updates },
          '',  // userId not available in this context
          this.correlationId || undefined
        ));
      }
    }
  }

  /**
   * Get list of user IDs that have access to a budget (for event distribution)
   */
  private async getSharedUserIds(budgetId: string): Promise<string[]> {
    const shares = await this.sqlClient<Array<{ shared_with_user_id: string }>>`
      SELECT DISTINCT shared_with_user_id
      FROM budget_shares
      WHERE budget_id = ${budgetId}::uuid
        AND shared_with_user_id IS NOT NULL
        AND accepted_at IS NOT NULL
        AND (expires_at IS NULL OR expires_at > NOW())
    `;

    return shares.map(s => s.shared_with_user_id);
  }
}

// Export singleton instance
export const accountRepository = new AccountRepository();

// Factory function to create repository with options
export function createAccountRepository(options?: RepositoryOptions): AccountRepository {
  return new AccountRepository(options);
}