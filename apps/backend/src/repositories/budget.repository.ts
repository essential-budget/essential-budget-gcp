import { sql } from '../db/config';
import { BehaviorSubject, Observable } from 'rxjs';

// Frontend Budget type - exact match for Firestore structure
interface Budget {
  id: string;
  usr: string;
  nm: string;
  cur: string;
  sort: number;
  x?: boolean;
  ddt?: string;
  ai?: boolean;
  int?: boolean;
}

type SqlParameter = string | number | boolean | Date | null;

export class BudgetRepository {
  private budgets$ = new BehaviorSubject<Budget[] | null>(null);
  private selectedBudget$ = new BehaviorSubject<Budget | null>(null);

  /**
   * Get observable stream of all budgets
   */
  get budgets$Observable(): Observable<Budget[] | null> {
    return this.budgets$.asObservable();
  }

  /**
   * Get observable stream of selected budget
   */
  get selectedBudget$Observable(): Observable<Budget | null> {
    return this.selectedBudget$.asObservable();
  }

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
        id,
        user_id,
        name,
        currency,
        sort_order,
        is_deleted,
        deleted_at,
        is_ai_generated,
        is_integrated_ai
      FROM budgets
      WHERE user_id = ${userId}
        AND (is_deleted = false OR is_deleted IS NULL)
      ORDER BY sort_order, name
    `;

    // Transform to frontend format (exact Firestore structure)
    const frontendBudgets: Budget[] = budgets.map(b => ({
      id: b.id,
      usr: b.user_id,
      nm: b.name,
      cur: b.currency,
      sort: b.sort_order,
      ...(b.is_deleted && { x: b.is_deleted }),
      ...(b.deleted_at && { ddt: b.deleted_at.toISOString() }),
      ...(b.is_ai_generated && { ai: b.is_ai_generated }),
      ...(b.is_integrated_ai && { int: b.is_integrated_ai }),
    }));

    this.budgets$.next(frontendBudgets);
    return frontendBudgets;
  }

  /**
   * Alias for compatibility with Firestore repository
   */
  async loadBudgets(userId: string): Promise<Budget[]> {
    return this.findByUserId(userId);
  }

  /**
   * Get budget by ID
   * Returns data in exact Firestore format
   */
  async findById(budgetId: string, userId: string): Promise<Budget | null> {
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
      SELECT
        id,
        user_id,
        name,
        currency,
        sort_order,
        is_deleted,
        deleted_at,
        is_ai_generated,
        is_integrated_ai
      FROM budgets
      WHERE id = ${budgetId}
        AND user_id = ${userId}
        AND (is_deleted = false OR is_deleted IS NULL)
    `;

    if (!budget) {
      return null;
    }

    // Transform to frontend format
    const frontendBudget: Budget = {
      id: budget.id,
      usr: budget.user_id,
      nm: budget.name,
      cur: budget.currency,
      sort: budget.sort_order,
      ...(budget.is_deleted && { x: budget.is_deleted }),
      ...(budget.deleted_at && { ddt: budget.deleted_at.toISOString() }),
      ...(budget.is_ai_generated && { ai: budget.is_ai_generated }),
      ...(budget.is_integrated_ai && { int: budget.is_integrated_ai }),
    };

    this.selectedBudget$.next(frontendBudget);
    return frontendBudget;
  }

  /**
   * Create a new budget
   * Accepts data in Firestore format, saves to normalized tables
   */
  async create(userId: string, data: Partial<Budget>): Promise<Budget> {
    // Get next sort order
    const [maxSort] = await sql<[{ max: number | null }]>`
      SELECT MAX(sort_order) as max
      FROM budgets
      WHERE user_id = ${userId}
    `;
    const nextSort = (maxSort.max || 0) + 1;

    // Insert into normalized table
    const [inserted] = await sql<Array<{
      id: string;
      user_id: string;
      name: string;
      currency: string;
      sort_order: number;
      is_ai_generated: boolean | null;
      is_integrated_ai: boolean | null;
    }>>`
      INSERT INTO budgets (
        user_id,
        name,
        currency,
        sort_order,
        is_deleted,
        is_ai_generated,
        is_integrated_ai
      ) VALUES (
        ${userId},
        ${data.nm || 'New Budget'},
        ${data.cur || 'USD'},
        ${nextSort},
        false,
        ${data.ai || false},
        ${data.int || false}
      )
      RETURNING *
    `;

    // Return in frontend format
    const budget: Budget = {
      id: inserted.id,
      usr: inserted.user_id,
      nm: inserted.name,
      cur: inserted.currency,
      sort: inserted.sort_order,
      ...(inserted.is_ai_generated && { ai: inserted.is_ai_generated }),
      ...(inserted.is_integrated_ai && { int: inserted.is_integrated_ai }),
    };

    // Reload all budgets to update the stream
    await this.findByUserId(userId);

    return budget;
  }

  /**
   * Save budget (create or update)
   * Mimics Firestore repository behavior
   */
  async saveBudget(budget: Budget, select: boolean = false): Promise<void> {
    if (!budget.id) {
      // Create new budget
      const created = await this.create(budget.usr, budget);
      budget.id = created.id;
      budget.sort = created.sort;
    } else {
      // Update existing budget
      await this.update(budget.id, budget.usr, budget);
    }

    if (select) {
      await this.selectBudget(budget.id);
    }
  }

  /**
   * Update budget
   * Accepts data in Firestore format
   */
  async update(budgetId: string, userId: string, updates: Partial<Budget>): Promise<Budget | null> {
    // Build dynamic update query
    const updateFields: string[] = [];
    const values: SqlParameter[] = [];
    let paramIndex = 1;

    if (updates.nm !== undefined) {
      updateFields.push(`name = $${paramIndex++}`);
      values.push(updates.nm);
    }
    if (updates.cur !== undefined) {
      updateFields.push(`currency = $${paramIndex++}`);
      values.push(updates.cur);
    }
    if (updates.sort !== undefined) {
      updateFields.push(`sort_order = $${paramIndex++}`);
      values.push(updates.sort);
    }
    if (updates.x !== undefined) {
      updateFields.push(`is_deleted = $${paramIndex++}`);
      values.push(updates.x);
    }
    if (updates.ddt !== undefined) {
      updateFields.push(`deleted_at = $${paramIndex++}`);
      values.push(new Date(updates.ddt));
    }
    if (updates.ai !== undefined) {
      updateFields.push(`is_ai_generated = $${paramIndex++}`);
      values.push(updates.ai);
    }
    if (updates.int !== undefined) {
      updateFields.push(`is_integrated_ai = $${paramIndex++}`);
      values.push(updates.int);
    }

    if (updateFields.length === 0) {
      return this.findById(budgetId, userId);
    }

    // Add WHERE clause parameters
    values.push(budgetId);
    values.push(userId);

    const query = `
      UPDATE budgets
      SET ${updateFields.join(', ')}
      WHERE id = $${paramIndex++}
        AND user_id = $${paramIndex}
      RETURNING *
    `;

    const [updated] = await sql.unsafe(query, values) as Array<{
      id: string;
      user_id: string;
      name: string;
      currency: string;
      sort_order: number;
      is_deleted: boolean | null;
      deleted_at: Date | null;
      is_ai_generated: boolean | null;
      is_integrated_ai: boolean | null;
    }>;

    if (!updated) {
      return null;
    }

    // Return in frontend format
    const budget: Budget = {
      id: updated.id,
      usr: updated.user_id,
      nm: updated.name,
      cur: updated.currency,
      sort: updated.sort_order,
      ...(updated.is_deleted && { x: updated.is_deleted }),
      ...(updated.deleted_at && { ddt: updated.deleted_at.toISOString() }),
      ...(updated.is_ai_generated && { ai: updated.is_ai_generated }),
      ...(updated.is_integrated_ai && { int: updated.is_integrated_ai }),
    };

    // Update in stream
    const budgets = this.budgets$.value;
    if (budgets) {
      const index = budgets.findIndex(b => b.id === budgetId);
      if (index !== -1) {
        budgets[index] = budget;
        this.budgets$.next([...budgets]);
      }
    }

    return budget;
  }

  /**
   * Soft delete budget (matches Firestore behavior)
   */
  async softDelete(budgetId: string, userId: string): Promise<void> {
    await sql`
      UPDATE budgets
      SET
        is_deleted = true,
        deleted_at = CURRENT_TIMESTAMP
      WHERE id = ${budgetId}
        AND user_id = ${userId}
    `;

    // Remove from stream
    const budgets = this.budgets$.value;
    if (budgets) {
      const filtered = budgets.filter(b => b.id !== budgetId);
      this.budgets$.next(filtered);
    }

    // Clear selected if it was deleted
    if (this.selectedBudget$.value?.id === budgetId) {
      this.selectedBudget$.next(null);
    }
  }

  /**
   * Delete budget (alias for softDelete)
   */
  async delete(budgetId: string, userId: string): Promise<boolean> {
    await this.softDelete(budgetId, userId);
    return true;
  }

  /**
   * Change budget sort order
   */
  async changeBudgetSort(budgetId: string, newPosition: number, userId: string): Promise<void> {
    // Get current budgets in sort order
    const budgets = await this.findByUserId(userId);
    const sortedBudgets = [...budgets].sort((a, b) => a.sort - b.sort);

    const draggedBudget = sortedBudgets.find(b => b.id === budgetId);
    if (!draggedBudget) return;

    const oldPosition = sortedBudgets.findIndex(b => b.id === budgetId);
    if (oldPosition === newPosition) return;

    // Remove from current position and insert at new position
    sortedBudgets.splice(oldPosition, 1);
    sortedBudgets.splice(newPosition, 0, draggedBudget);

    // Update sort orders
    const updates: Array<{ id: string; sort: number }> = [];
    for (let i = 0; i < sortedBudgets.length; i++) {
      if (sortedBudgets[i].sort !== i + 1) {
        updates.push({ id: sortedBudgets[i].id, sort: i + 1 });
      }
    }

    // Batch update sort orders
    if (updates.length > 0) {
      await sql.begin(async sql => {
        for (const update of updates) {
          await sql`
            UPDATE budgets
            SET sort_order = ${update.sort}
            WHERE id = ${update.id}
              AND user_id = ${userId}
          `;
        }
      });

      // Reload budgets
      await this.findByUserId(userId);
    }
  }

  /**
   * Reorder budgets
   */
  async reorder(budgetId: string, newPosition: number, userId: string): Promise<void> {
    return this.changeBudgetSort(budgetId, newPosition, userId);
  }

  /**
   * Select a budget
   */
  async selectBudget(budgetId: string): Promise<void> {
    const budget = (this.budgets$.value ?? []).find(b => b.id === budgetId);
    this.selectedBudget$.next(budget || null);
  }

  /**
   * Get selected budget
   */
  getSelectedBudget(): Budget | null {
    return this.selectedBudget$.value;
  }

  /**
   * Get all budgets
   */
  getBudgets(): Budget[] | null {
    return this.budgets$.value;
  }

  /**
   * Set user ID (for compatibility)
   */
  async setUserId(userId: string | null): Promise<void> {
    if (userId) {
      await this.findByUserId(userId);
    } else {
      this.budgets$.next(null);
      this.selectedBudget$.next(null);
    }
  }

  /**
   * Clean up resources
   */
  dispose(): void {
    this.budgets$.complete();
    this.selectedBudget$.complete();
  }
}

// Export singleton instance
export const budgetRepository = new BudgetRepository();