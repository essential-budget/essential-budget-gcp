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
 * E2E-only escape hatch for the monthly budget-creation cap. The e2e suite
 * builds many budgets for a small set of fixed users against a long-lived
 * database, so the production anti-abuse limit (premium 10 / free 3 per
 * calendar month) would 429 mid-suite once a month's runs accumulate - exactly
 * the receipt-viewer flake (createBudget -> 429 "10/10").
 *
 * Gated on an env var that ONLY the Playwright harness sets (see
 * e2e/playwright.config.ts BACKEND_ENV). Production never sets it, and neither
 * does the `bun test` integration runner, so the limit stays fully enforced
 * there - integration-tests/resource-limits.test.ts still exercises it.
 */
export function isBudgetCreationLimitRelaxed(): boolean {
  return process.env.E2E_RELAX_RESOURCE_LIMITS === '1';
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
  resourceType: 'accounts' | 'categories' | 'flows',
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
