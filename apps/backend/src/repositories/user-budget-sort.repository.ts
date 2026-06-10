/**
 * UserBudgetSortRepository - Manages per-user budget sort preferences
 *
 * This repository handles the user_budget_sort table which stores each user's
 * independent sort order for all budgets in their list (owned, shared, public).
 *
 * Security:
 * - Users can only modify their own sort preferences
 * - Must have view access to budget to create/update sort record
 */

import type { Sql } from 'postgres';
import type { UserBudgetSort } from '../db/types.generated';

export interface CreateUserBudgetSortOptions {
  userId: string;
  budgetId: string;
  sortOrder: number;
}

export interface UpdateUserBudgetSortOptions {
  sortOrder: number;
}

export class UserBudgetSortRepository {
  constructor(private sqlClient: Sql) {}

  /**
   * Get user's sort order for a specific budget
   * Returns null if no sort record exists
   */
  async findByUserAndBudget(
    userId: string,
    budgetId: string,
  ): Promise<number | null> {
    // row-security-ignore: Query filtered by authenticated user_id
    const [record] = await this.sqlClient<UserBudgetSort[]>`
      SELECT sort_order
      FROM user_budget_sort
      WHERE user_id = ${userId}::uuid
        AND budget_id = ${budgetId}::uuid
    `;

    return record?.sort_order ?? null;
  }

  /**
   * Get all budget sort records for a user
   * Returns map of budgetId -> sortOrder
   */
  async findByUserId(userId: string): Promise<Map<string, number>> {
    // row-security-ignore: Query filtered by authenticated user_id
    const records = await this.sqlClient<UserBudgetSort[]>`
      SELECT budget_id, sort_order
      FROM user_budget_sort
      WHERE user_id = ${userId}::uuid
      ORDER BY sort_order ASC
    `;

    const sortMap = new Map<string, number>();
    records.forEach((record) => {
      sortMap.set(record.budget_id, record.sort_order);
    });

    return sortMap;
  }

  /**
   * Update user's sort order for a budget
   * Uses fn_update_user_budget_sort which verifies user has view access
   */
  async updateSort(
    userId: string,
    budgetId: string,
    sortOrder: number,
  ): Promise<void> {
    // row-security-ignore: Function validates user has view access to budget
    await this.sqlClient`
      SELECT fn_update_user_budget_sort(
        ${userId}::uuid,
        ${budgetId}::uuid,
        ${sortOrder}::numeric
      )
    `;
  }

  /**
   * Create a new sort record for a budget
   * Typically called when user adds a public budget or accepts a share
   */
  async create(options: CreateUserBudgetSortOptions): Promise<void> {
    const { userId, budgetId, sortOrder } = options;

    // row-security-ignore: INSERT with explicit user_id parameter from options.userId
    await this.sqlClient`
      INSERT INTO user_budget_sort (user_id, budget_id, sort_order)
      VALUES (
        ${userId}::uuid,
        ${budgetId}::uuid,
        ${sortOrder}::numeric
      )
      ON CONFLICT (user_id, budget_id) DO NOTHING
    `;
  }

  /**
   * Get the maximum sort order for a user
   * Useful for appending new budgets to end of list
   */
  async getMaxSortOrder(userId: string): Promise<number> {
    // row-security-ignore: Query filtered by authenticated user_id
    const [result] = await this.sqlClient<{ max: number | null }[]>`
      SELECT MAX(sort_order) as max
      FROM user_budget_sort
      WHERE user_id = ${userId}::uuid
    `;

    return result?.max ?? 0;
  }

  /**
   * Delete a sort record (when user removes a budget from their list)
   * Only applicable for public budgets - shared/owned budgets use soft delete
   */
  async delete(userId: string, budgetId: string): Promise<void> {
    // row-security-ignore: Delete filtered by authenticated user_id
    await this.sqlClient`
      DELETE FROM user_budget_sort
      WHERE user_id = ${userId}::uuid
        AND budget_id = ${budgetId}::uuid
    `;
  }

  /**
   * Bulk update sort orders for a user
   * Useful for reordering multiple budgets at once
   */
  async bulkUpdateSort(
    userId: string,
    updates: Array<{ budgetId: string; sortOrder: number }>,
  ): Promise<void> {
    // row-security-ignore: Function validates user has view access to each budget
    // Use transaction to ensure atomicity
    await this.sqlClient.begin(async (sql) => {
      for (const { budgetId, sortOrder } of updates) {
        await sql`
          SELECT fn_update_user_budget_sort(
            ${userId}::uuid,
            ${budgetId}::uuid,
            ${sortOrder}::numeric
          )
        `;
      }
    });
  }
}

export function createUserBudgetSortRepository(sqlClient: Sql) {
  return new UserBudgetSortRepository(sqlClient);
}
