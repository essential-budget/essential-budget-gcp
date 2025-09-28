import { sql } from '../db/config';
import { BaseRepository } from './base.repository';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';

/**
 * BudgetRepository - Stateless backend repository for budget operations
 *
 * Note: This repository is stateless and does not maintain any in-memory state.
 * For SSE (Server-Sent Events), EventEmitter can be used to emit events.
 */
export class BudgetRepository extends BaseRepository<Budget> {
  /**
   * Load all budgets for a user (owned and shared)
   * Returns data in exact Firestore format
   */
  async findByUserId(userId: string): Promise<Budget[]> {
    // Query normalized tables and assemble into Firestore format
    const budgets = await sql<Array<{
      id: string;
      user_id: string;
      name: string;
      currency: string;
      sort_order: number;
      is_deleted: boolean | null;
      deleted_at: Date | null;
      is_ai_generated: boolean | null;
      is_integrated_ai: boolean | null;
    }>>`
      SELECT
        b.id,
        b.user_id,
        b.name,
        b.currency,
        b.sort_order,
        b.is_deleted,
        b.deleted_at,
        b.is_ai_generated,
        b.is_integrated_ai
      FROM budgets b
      WHERE b.user_id = ${userId}
        AND (b.is_deleted = false OR b.is_deleted IS NULL)

      UNION

      SELECT
        b.id,
        b.user_id,
        b.name,
        b.currency,
        b.sort_order,
        b.is_deleted,
        b.deleted_at,
        b.is_ai_generated,
        b.is_integrated_ai
      FROM budgets b
      INNER JOIN budget_shares bs ON b.id = bs.budget_id
      WHERE bs.shared_with_user_id = ${userId}
        AND bs.accepted_at IS NOT NULL
        AND (b.is_deleted = false OR b.is_deleted IS NULL)

      ORDER BY sort_order, name
    `;

    // Transform to frontend format
    const transformed = budgets.map(b => ({
      id: b.id,
      usr: b.user_id,
      nm: b.name,
      cur: b.currency,
      sort: b.sort_order,
      ...(b.is_deleted && { x: true }),
      ...(b.deleted_at && { ddt: b.deleted_at.toISOString() }),
      ...(b.is_ai_generated && { ai: true }),
      ...(b.is_integrated_ai && { int: true })
    }));

    // Emit event for SSE if needed
    this.emit('budgets:loaded', { userId, budgets: transformed });

    return transformed;
  }

  /**
   * Check if a user has access to a budget
   */
  async userHasAccess(userId: string, budgetId: string): Promise<boolean> {
    const [result] = await sql`
      SELECT EXISTS(
        SELECT 1 FROM budgets
        WHERE id = ${budgetId}::uuid
        AND user_id = ${userId}::uuid
        AND is_deleted = false
      ) as has_access
    `;
    return result?.has_access || false;
  }

  /**
   * Find a single budget by ID
   */
  async findById(budgetId: string): Promise<Budget | null> {
    const [budget] = await sql<Array<{
      id: string;
      user_id: string;
      name: string;
      currency: string;
      sort_order: number;
      is_deleted: boolean | null;
      deleted_at: Date | null;
      is_ai_generated: boolean | null;
      is_integrated_ai: boolean | null;
    }>>`
      SELECT * FROM budgets WHERE id = ${budgetId}
    `;

    if (!budget) {
      return null;
    }

    // Transform to frontend format
    const transformed = {
      id: budget.id,
      usr: budget.user_id,
      nm: budget.name,
      cur: budget.currency,
      sort: budget.sort_order,
      ...(budget.is_deleted && { x: true }),
      ...(budget.deleted_at && { ddt: budget.deleted_at.toISOString() }),
      ...(budget.is_ai_generated && { ai: true }),
      ...(budget.is_integrated_ai && { int: true })
    };

    // Emit event for SSE if needed
    this.emit('budget:loaded', transformed);

    return transformed;
  }

  /**
   * Create a new budget
   */
  async create(userId: string, data: { nm: string; cur?: string; so?: number }): Promise<Budget> {
    // Call stored procedure using BaseRepository's helper method
    const params = {
      p_user_id: userId,
      p_name: data.nm,
      p_currency: data.cur || 'USD',
      p_is_ai_generated: false,
      p_is_integrated_ai: false
    };

    const result = await this.callProcedure<{ p_budget_id: string }[], typeof params>(
      'sp_create_budget',
      params
    );

    const budgetId = result[0].p_budget_id;
    const budget = await this.findById(budgetId);

    if (!budget) {
      throw new Error('Failed to create budget');
    }

    // Emit event for SSE
    this.emit('budget:created', budget);

    return budget;
  }

  /**
   * Update a budget
   */
  async update(userId: string, budgetId: string, updates: Partial<{ nm: string; cur: string }>): Promise<Budget | null> {
    // Use stored procedure for safe updates
    await sql`
      CALL sp_update_budget(
        ${userId}::uuid,
        ${budgetId}::uuid,
        ${updates.nm || null}::text,
        ${updates.cur || null}::text
      )
    `;

    const budget = await this.findById(budgetId);

    if (budget) {
      // Emit event for SSE
      this.emit('budget:updated', budget);
    }

    return budget;
  }

  /**
   * Soft delete a budget
   */
  async delete(userId: string, budgetId: string): Promise<void> {
    await sql`
      CALL sp_delete_budget(
        ${userId}::uuid,
        ${budgetId}::uuid
      )
    `;

    // Emit event for SSE
    this.emit('budget:deleted', { budgetId });
  }

  /**
   * Reorder budgets
   */
  async reorderBudgets(userId: string, budgetIds: string[]): Promise<void> {
    await sql`
      CALL sp_reorder_budgets(
        ${userId}::uuid,
        ${budgetIds}::uuid[]
      )
    `;

    // Emit event for SSE
    this.emit('budgets:reordered', { userId, budgetIds });
  }

  /**
   * Check if user can access budget
   */
  async canAccess(userId: string, budgetId: string, permission: 'view' | 'edit' | 'admin' = 'view'): Promise<boolean> {
    const [result] = await sql<Array<{ can_access: boolean }>>`
      SELECT fn_user_can_access_budget(
        ${userId}::uuid,
        ${budgetId}::uuid,
        ${permission}::text
      ) as can_access
    `;

    return result?.can_access || false;
  }
}

// Export singleton instance for backend use
export const budgetRepository = new BudgetRepository();