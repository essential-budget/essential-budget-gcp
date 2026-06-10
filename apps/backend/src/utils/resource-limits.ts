/**
 * Resource limit checking utilities
 *
 * Shared functions for enforcing budget creation limits and per-budget resource caps.
 * Uses database functions for atomic count checks.
 */

import type { Sql } from 'postgres';

interface LimitCheckResult {
  allowed: boolean;
  used: number;
  limit: number;
}

/**
 * Read-only check of budget creation usage for display purposes (GET handler).
 * Does NOT acquire advisory lock — use the DB function directly inside a
 * transaction for atomic enforcement (see budget.repository.ts create()).
 */
export async function checkBudgetCreationLimit(
  sql: Sql,
  pgUserId: string,
  isPremium: boolean,
): Promise<LimitCheckResult> {
  const limit = isPremium ? 10 : 3;
  const [row] = await sql<Array<{ net: number }>>`
    SELECT GREATEST(
      (SELECT COUNT(*)::int FROM budget_creation_log
       WHERE user_id = ${pgUserId}::uuid AND action = 'create'
         AND created_at >= date_trunc('month', now()))
      -
      (SELECT COUNT(*)::int FROM budget_creation_log
       WHERE user_id = ${pgUserId}::uuid AND action = 'delete'
         AND created_at >= date_trunc('month', now())),
      0
    ) AS net
  `;
  return {
    allowed: row.net < limit,
    used: row.net,
    limit,
  };
}

/**
 * Check if a budget can accept more of a given resource type.
 * RLS is enforced by requireBudgetAccess middleware before this is called.
 */
export async function checkResourceLimit(
  sql: Sql,
  budgetId: string,
  resourceType: 'accounts' | 'categories' | 'items',
): Promise<LimitCheckResult> {
  const [row] = await sql<
    Array<{ allowed: boolean; current_count: number; max_count: number }>
  >`
    SELECT * FROM fn_check_resource_count(${budgetId}::uuid, ${resourceType})
  `;
  return {
    allowed: row.allowed,
    used: row.current_count,
    limit: row.max_count,
  };
}
