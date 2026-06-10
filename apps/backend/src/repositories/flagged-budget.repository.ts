import { BaseRepository, RepositoryOptions } from './base.repository';
import type {
  FlagReason,
  FlagStatus,
  FlagBudgetRecord,
} from '@my-eb-app/shared/schemas';

/**
 * Database row type for flagged budgets
 */
interface FlaggedBudgetRow {
  id: string;
  reporter_user_id: string;
  budget_id: string;
  budget_owner_user_id: string;
  reason: FlagReason;
  comment: string | null;
  status: FlagStatus;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  admin_notes: string | null;
  created_at: Date;
}

/**
 * FlaggedBudgetRepository - Handles budget flagging for admin review
 *
 * Users can flag shared budgets that violate terms of service.
 * Each user can only flag a budget once (unique constraint).
 */
export class FlaggedBudgetRepository extends BaseRepository<FlagBudgetRecord> {
  /**
   * Transform database row to API format
   */
  private toApiFormat(row: FlaggedBudgetRow): FlagBudgetRecord {
    return {
      id: row.id,
      budgetId: row.budget_id,
      reason: row.reason,
      comment: row.comment,
      status: row.status,
      createdAt: row.created_at.toISOString(),
    };
  }

  /**
   * Create a flag for a budget
   *
   * @param reporterUserId - User submitting the flag
   * @param budgetId - Budget being flagged
   * @param budgetOwnerUserId - Owner of the budget being flagged
   * @param reason - Flag reason from predefined list
   * @param comment - Optional comment (required if reason is 'other')
   */
  async create(
    reporterUserId: string,
    budgetId: string,
    budgetOwnerUserId: string,
    reason: FlagReason,
    comment?: string,
  ): Promise<FlagBudgetRecord> {
    // row-security-ignore: Creates record for authenticated reporter; route validates reporter is authenticated user
    const [row] = await this.sqlClient<[FlaggedBudgetRow]>`
      INSERT INTO flagged_budgets (
        reporter_user_id,
        budget_id,
        budget_owner_user_id,
        reason,
        comment
      )
      VALUES (
        ${reporterUserId},
        ${budgetId},
        ${budgetOwnerUserId},
        ${reason},
        ${comment ?? null}
      )
      RETURNING *
    `;

    const flag = this.toApiFormat(row);

    // Emit event
    this.emit('budget:flagged', {
      reporterUserId,
      budgetId,
      budgetOwnerUserId,
      reason,
    });

    return flag;
  }

  /**
   * Check if a user has already flagged a budget
   */
  async existsForUser(
    reporterUserId: string,
    budgetId: string,
  ): Promise<boolean> {
    // row-security-ignore: Called after route-level authorization; checks if current user flagged budget
    const [result] = await this.sqlClient<[{ exists: boolean }]>`
      SELECT EXISTS(
        SELECT 1 FROM flagged_budgets
        WHERE reporter_user_id = ${reporterUserId}
          AND budget_id = ${budgetId}
      ) as exists
    `;

    return result?.exists ?? false;
  }

  /**
   * Get a flag by ID
   */
  async findById(flagId: string): Promise<FlagBudgetRecord | null> {
    // row-security-ignore: Admin operation - returns minimal public fields only
    const [row] = await this.sqlClient<[FlaggedBudgetRow | undefined]>`
      SELECT * FROM flagged_budgets WHERE id = ${flagId}
    `;

    if (!row) {
      return null;
    }

    return this.toApiFormat(row);
  }

  /**
   * Get budget owner user ID for a budget
   * Used when creating a flag to record the owner at flag time
   */
  async getBudgetOwnerId(budgetId: string): Promise<string | null> {
    // row-security-ignore: Read-only lookup to populate flag record; no user data exposed
    const [result] = await this.sqlClient<
      [{ owner_user_id: string } | undefined]
    >`
      SELECT ba.shared_with_user_id as owner_user_id
      FROM budget_access ba
      WHERE ba.budget_id = ${budgetId}
        AND ba.permission = 'owner'
        AND ba.accepted_at IS NOT NULL
      LIMIT 1
    `;

    return result?.owner_user_id ?? null;
  }

  // ============================================================================
  // ADMIN METHODS (for future admin app)
  // ============================================================================

  /**
   * Get pending flags for admin review
   */
  async findPending(limit = 50, offset = 0): Promise<FlagBudgetRecord[]> {
    // row-security-ignore: Admin operation - for moderation review
    const rows = await this.sqlClient<FlaggedBudgetRow[]>`
      SELECT * FROM flagged_budgets
      WHERE status = 'pending'
      ORDER BY created_at ASC
      LIMIT ${limit}
      OFFSET ${offset}
    `;

    return rows.map((row) => this.toApiFormat(row));
  }

  /**
   * Update flag status (admin action)
   */
  async updateStatus(
    flagId: string,
    status: FlagStatus,
    reviewedBy: string,
    adminNotes?: string,
  ): Promise<FlagBudgetRecord | null> {
    // row-security-ignore: Admin operation - moderation status update
    const [row] = await this.sqlClient<[FlaggedBudgetRow | undefined]>`
      UPDATE flagged_budgets
      SET
        status = ${status},
        reviewed_by = ${reviewedBy},
        reviewed_at = NOW(),
        admin_notes = ${adminNotes ?? null}
      WHERE id = ${flagId}
      RETURNING *
    `;

    if (!row) {
      return null;
    }

    return this.toApiFormat(row);
  }

  /**
   * Get flag count by budget owner (for identifying repeat offenders)
   */
  async getCountByOwner(budgetOwnerUserId: string): Promise<number> {
    // row-security-ignore: Admin operation - for repeat offender detection
    const [result] = await this.sqlClient<[{ count: string }]>`
      SELECT COUNT(*) as count
      FROM flagged_budgets
      WHERE budget_owner_user_id = ${budgetOwnerUserId}
    `;

    return parseInt(result.count, 10);
  }
}

/**
 * Factory function to create a new FlaggedBudgetRepository instance
 */
export function createFlaggedBudgetRepository(
  options?: RepositoryOptions,
): FlaggedBudgetRepository {
  return new FlaggedBudgetRepository(options);
}
