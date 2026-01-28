/**
 * Budget Creation Log Cleanup Job
 *
 * Daily background job that removes old entries from budget_creation_log.
 * Since limits are monthly, entries older than 2 months serve no purpose.
 *
 * Flow:
 * 1. Delete all entries with created_at older than 2 months ago
 * 2. Return count of deleted rows
 *
 * Note: Job execution logging is handled by the runJob wrapper in cron-jobs.ts.
 * This function focuses solely on the cleanup logic.
 *
 * TESTABILITY: All external dependencies are injectable via the deps parameter.
 * Production code calls with no arguments to use defaults.
 * Tests can inject mocks for all dependencies.
 */

import { sql as defaultSql } from '../db/config';
import type { Sql } from 'postgres';

// ============================================================================
// TYPES
// ============================================================================

export interface CleanupResult {
  deletedCount: number;
}

export interface CleanupJobDeps {
  sql: Sql;
}

// ============================================================================
// JOB IMPLEMENTATION
// ============================================================================

/**
 * Clean up old budget_creation_log entries.
 * Deletes entries older than 2 months since limits are calculated monthly.
 */
export async function runBudgetCreationLogCleanup(
  deps: CleanupJobDeps = { sql: defaultSql },
): Promise<CleanupResult> {
  const { sql } = deps;

  // Delete entries older than 2 months
  // We keep an extra month as buffer in case of timezone edge cases
  const result = await sql`
    DELETE FROM budget_creation_log
    WHERE created_at < date_trunc('month', now()) - interval '1 month'
  `;

  return {
    deletedCount: result.count,
  };
}
