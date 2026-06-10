import { BaseRepository, RepositoryOptions } from './base.repository';
import type { BudgetPermission } from '@my-eb-app/shared';

/**
 * Event types for budget access changes
 */
export type BudgetAccessEventType =
  | 'invited'
  | 'accepted'
  | 'declined'
  | 'revoked'
  | 'removed'
  | 'left'
  | 'permission_changed'
  | 'expired'
  | 'owner_promoted'
  | 'owner_demoted'
  | 'public_added'
  | 'public_removed';

/**
 * Permission levels - re-exported from shared for backwards compatibility
 * @deprecated Use BudgetPermission from @my-eb-app/shared instead
 */
export type PermissionLevel = BudgetPermission;

/**
 * Database row type for budget access audit log
 */
interface BudgetAccessAuditRow {
  id: string;
  budget_id: string;
  affected_user_id: string;
  actor_user_id: string | null;
  event_type: BudgetAccessEventType;
  permission_level: PermissionLevel | null;
  previous_permission_level: PermissionLevel | null;
  details: Record<string, unknown> | null;
  ip_address: string | null;
  user_agent: string | null;
  correlation_id: string | null;
  created_at: Date;
}

/**
 * API format for budget access audit log entry
 */
export interface BudgetAccessAuditEntry {
  id: string;
  budgetId: string;
  affectedUserId: string;
  actorUserId: string | null;
  eventType: BudgetAccessEventType;
  permissionLevel: PermissionLevel | null;
  previousPermissionLevel: PermissionLevel | null;
  details: Record<string, unknown> | null;
  ipAddress: string | null;
  userAgent: string | null;
  correlationId: string | null;
  createdAt: string;
}

/**
 * Parameters for logging a budget access event
 */
export interface LogBudgetAccessEventParams {
  budgetId: string;
  affectedUserId: string;
  actorUserId?: string | null;
  eventType: BudgetAccessEventType;
  permissionLevel?: PermissionLevel | null;
  previousPermissionLevel?: PermissionLevel | null;
  details?: Record<string, unknown> | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

/**
 * BudgetAccessAuditRepository - Handles budget access audit logging
 *
 * This repository logs ALL budget access changes for security and legal compliance.
 * Logs are retained for 3 years and are immutable (no updates or deletes).
 *
 * Events tracked:
 * - invited: User was invited to a budget
 * - accepted: User accepted an invitation
 * - declined: User declined an invitation
 * - revoked: Owner revoked an invitation before acceptance
 * - removed: Owner removed a user's access
 * - left: User voluntarily left a budget
 * - permission_changed: User's permission level was changed
 * - expired: Access expired (if expires_at was set)
 * - owner_promoted: User was promoted to owner
 * - owner_demoted: Owner was demoted to editor/viewer
 * - public_added: User added a public budget to their list
 * - public_removed: User removed a public budget from their list
 */
export class BudgetAccessAuditRepository extends BaseRepository<BudgetAccessAuditEntry> {
  /**
   * Transform database row to API format
   */
  private toApiFormat(row: BudgetAccessAuditRow): BudgetAccessAuditEntry {
    return {
      id: row.id,
      budgetId: row.budget_id,
      affectedUserId: row.affected_user_id,
      actorUserId: row.actor_user_id,
      eventType: row.event_type,
      permissionLevel: row.permission_level,
      previousPermissionLevel: row.previous_permission_level,
      details: row.details,
      ipAddress: row.ip_address,
      userAgent: row.user_agent,
      correlationId: row.correlation_id,
      createdAt: row.created_at.toISOString(),
    };
  }

  /**
   * Log a budget access event
   */
  async logEvent(params: LogBudgetAccessEventParams): Promise<string> {
    const [result] = await this.sqlClient<[{ id: string }]>`
      SELECT fn_log_budget_access_event(
        ${params.budgetId}::uuid,
        ${params.affectedUserId}::uuid,
        ${params.actorUserId ?? null}::uuid,
        ${params.eventType},
        ${params.permissionLevel ?? null},
        ${params.previousPermissionLevel ?? null},
        ${params.details ? JSON.stringify(params.details) : null}::jsonb,
        ${params.ipAddress ?? null}::inet,
        ${params.userAgent ?? null},
        ${this.correlationId ?? null}
      ) as id
    `;

    return result.id;
  }

  /**
   * Get audit log entries for a specific budget
   */
  async findByBudgetId(
    budgetId: string,
    limit: number = 100,
    offset: number = 0,
  ): Promise<BudgetAccessAuditEntry[]> {
    const rows = await this.sqlClient<BudgetAccessAuditRow[]>`
      SELECT *
      FROM budget_access_audit_log
      WHERE budget_id = ${budgetId}::uuid
      ORDER BY created_at DESC
      LIMIT ${limit}
      OFFSET ${offset}
    `;

    return rows.map((row) => this.toApiFormat(row));
  }

  /**
   * Get audit log entries for a specific user (as affected user)
   */
  async findByAffectedUserId(
    userId: string,
    limit: number = 100,
    offset: number = 0,
  ): Promise<BudgetAccessAuditEntry[]> {
    const rows = await this.sqlClient<BudgetAccessAuditRow[]>`
      SELECT *
      FROM budget_access_audit_log
      WHERE affected_user_id = ${userId}::uuid
      ORDER BY created_at DESC
      LIMIT ${limit}
      OFFSET ${offset}
    `;

    return rows.map((row) => this.toApiFormat(row));
  }

  /**
   * Get audit log entries for actions performed by a specific user
   */
  async findByActorUserId(
    userId: string,
    limit: number = 100,
    offset: number = 0,
  ): Promise<BudgetAccessAuditEntry[]> {
    const rows = await this.sqlClient<BudgetAccessAuditRow[]>`
      SELECT *
      FROM budget_access_audit_log
      WHERE actor_user_id = ${userId}::uuid
      ORDER BY created_at DESC
      LIMIT ${limit}
      OFFSET ${offset}
    `;

    return rows.map((row) => this.toApiFormat(row));
  }

  /**
   * Get audit log entries by event type
   */
  async findByEventType(
    eventType: BudgetAccessEventType,
    limit: number = 100,
    offset: number = 0,
  ): Promise<BudgetAccessAuditEntry[]> {
    const rows = await this.sqlClient<BudgetAccessAuditRow[]>`
      SELECT *
      FROM budget_access_audit_log
      WHERE event_type = ${eventType}
      ORDER BY created_at DESC
      LIMIT ${limit}
      OFFSET ${offset}
    `;

    return rows.map((row) => this.toApiFormat(row));
  }

  /**
   * Get audit log entries within a date range
   */
  async findByDateRange(
    startDate: Date,
    endDate: Date,
    limit: number = 1000,
    offset: number = 0,
  ): Promise<BudgetAccessAuditEntry[]> {
    const rows = await this.sqlClient<BudgetAccessAuditRow[]>`
      SELECT *
      FROM budget_access_audit_log
      WHERE created_at >= ${startDate}
        AND created_at <= ${endDate}
      ORDER BY created_at DESC
      LIMIT ${limit}
      OFFSET ${offset}
    `;

    return rows.map((row) => this.toApiFormat(row));
  }

  /**
   * Count total audit log entries for a budget
   */
  async countByBudgetId(budgetId: string): Promise<number> {
    const [result] = await this.sqlClient<[{ count: string }]>`
      SELECT COUNT(*) as count
      FROM budget_access_audit_log
      WHERE budget_id = ${budgetId}::uuid
    `;

    return parseInt(result.count, 10);
  }
}

/**
 * Factory function to create BudgetAccessAuditRepository
 */
export function createBudgetAccessAuditRepository(
  options: RepositoryOptions,
): BudgetAccessAuditRepository {
  return new BudgetAccessAuditRepository(options);
}
