/**
 * Access Control Utilities - Layer 1: Route Middleware
 *
 * Three-Layer Security Architecture:
 * - Layer 1 (this file): Route middleware - requireBudgetAccess()
 * - Layer 2: Repository guards - executeWithBudgetAccess()
 * - Layer 3: Database RLS policies - fn_user_can_access_budget()
 *
 * All three layers use the SAME authorization logic via fn_user_can_access_budget().
 */

import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { createBudgetRepository } from '../repositories';
import { getRepositoryOptions } from './repository-helpers';
import { ACCESS_TYPE } from '@my-eb-app/shared/schemas';
import type { BudgetPermission } from '@my-eb-app/shared';

/**
 * Get PostgreSQL user ID from context
 * Should be called AFTER requireAuth middleware has run
 *
 * Performance: Reads from context instead of querying DB
 */
export function getVerifiedPgUserId(c: Context): string {
  const pgUserId = c.get('pgUserId');
  if (!pgUserId) {
    throw new HTTPException(500, {
      message:
        'Internal error - PostgreSQL user ID not found in context. Ensure requireAuth middleware runs first.',
      res: c.json({ error: 'Internal server error' }, 500),
    });
  }
  return pgUserId;
}

/**
 * Get and validate budget ID from request
 * Checks multiple sources: path params, query params
 */
export function getVerifiedBudgetId(c: Context): string {
  // Try path parameters first (most common)
  const budgetId =
    c.req.param('budgetId') || c.req.param('id') || c.req.query('budgetId');

  if (!budgetId) {
    throw new HTTPException(400, {
      message: 'Budget ID is required',
      res: c.json({ error: 'Budget ID is required' }, 400),
    });
  }

  // Validate UUID format
  const uuidRegex =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRegex.test(budgetId)) {
    throw new HTTPException(400, {
      message: 'Invalid budget ID format',
      res: c.json({ error: 'Invalid budget ID format' }, 400),
    });
  }

  return budgetId;
}

/**
 * Middleware: Require budget access with specific permission
 *
 * Layer 1 of defense-in-depth security.
 * Delegates to fn_user_can_access_budget() for authorization logic.
 *
 * @param requiredPermission - BudgetPermission (default: 'view')
 *
 * @example
 * // View access (default)
 * app.get('/budgets/:budgetId/items', requireBudgetAccess(), handler);
 *
 * // Edit access
 * app.post('/budgets/:budgetId/items', requireBudgetAccess('edit'), handler);
 *
 * // Owner access (for sharing, deletion)
 * app.delete('/budgets/:budgetId', requireBudgetAccess('owner'), handler);
 */
export function requireBudgetAccess(
  requiredPermission: BudgetPermission = 'view',
) {
  return async (c: Context, next: () => Promise<void>) => {
    // 1. Verify user is authenticated (requireAuth middleware should run first)
    const user = c.get('user') as DecodedIdToken | undefined;
    if (!user) {
      throw new HTTPException(401, {
        message: 'Unauthorized - Authentication required',
        res: c.json({ error: 'Unauthorized - Authentication required' }, 401),
      });
    }

    // 2. Get and validate budget ID
    const budgetId = getVerifiedBudgetId(c);

    // 3. Get PostgreSQL user ID from context (set by requireAuth middleware)
    const pgUserId = getVerifiedPgUserId(c);

    // 4. Check access using budgetRepository.canAccess()
    // This delegates to fn_user_can_access_budget() in the database
    const options = getRepositoryOptions(c);
    const budgetRepository = createBudgetRepository(options);
    const hasAccess = await budgetRepository.canAccess(
      pgUserId,
      budgetId,
      requiredPermission,
    );

    if (!hasAccess) {
      throw new HTTPException(403, {
        message: `Forbidden - Requires ${requiredPermission} permission`,
        res: c.json(
          {
            error: `Forbidden - Requires ${requiredPermission} permission`,
          },
          403,
        ),
      });
    }

    // 5. Store verified IDs and permission flags in context for route handlers
    // This enables Layer 2 (repository guards) to skip re-querying if already verified
    c.set('budgetId', budgetId);
    c.set('pgUserId', pgUserId);
    c.set('budgetPermission', requiredPermission);
    c.set('budgetAccessVerified', true);

    // 6. On view-gate routes, resolve the public-path flags once and stash them
    // in context. Routes read `isPublic` to drive bnk stripping (legal
    // compliance — applies even to the owner of a published budget) and
    // `usePublicPath` to pick the public-path repo method (RLS via
    // public_budget_users instead of budget_access) and to mask account names.
    //
    // Centralized here because every public-readable route used to derive
    // these itself, and forgetting the dance was the root cause of the
    // 2026-05-02 incident where public viewers got an empty change array.
    //
    // Edit/owner gates skip this — public subscribers can't pass those gates,
    // so usePublicPath is always false and isPublic isn't consumed by any
    // mutation route today. Avoiding the extra two queries on mutations keeps
    // their cost unchanged.
    if (requiredPermission === 'view') {
      const budget = await budgetRepository.findById(budgetId, pgUserId);
      const isPublic = budget?.acc === ACCESS_TYPE.PUBLIC;
      const hasDirectAccess = isPublic
        ? await budgetRepository.hasDirectAccess(pgUserId, budgetId)
        : true;
      c.set('isPublic', isPublic);
      c.set('usePublicPath', isPublic && !hasDirectAccess);
      // Stash the fetched budget so read-only view-gated routes (bootstrap)
      // don't repeat this exact findById. View gates only: edit/owner gates
      // never fetch the budget, and mutation handlers must not consume a
      // pre-mutation snapshot.
      if (budget) {
        c.set('budget', budget);
      }
    } else {
      c.set('isPublic', false);
      c.set('usePublicPath', false);
    }

    await next();
  };
}

/**
 * Check if user has access to a budget
 * Utility function for manual checks (prefer middleware when possible)
 */
export async function checkBudgetAccess(
  pgUserId: string,
  budgetId: string,
  permission: BudgetPermission,
  c: Context,
): Promise<boolean> {
  const options = getRepositoryOptions(c);
  const budgetRepository = createBudgetRepository(options);
  return budgetRepository.canAccess(pgUserId, budgetId, permission);
}

/**
 * Get all budgets a user has access to (owned + shared)
 */
export async function getUserAccessibleBudgets(
  pgUserId: string,
  c: Context,
): Promise<string[]> {
  const options = getRepositoryOptions(c);
  const budgetRepository = createBudgetRepository(options);
  const budgets = await budgetRepository.findByUserId(pgUserId);
  return budgets.map((b) => b.id);
}

/**
 * Sanitize user input to prevent XSS
 * NOTE: This is defense-in-depth. React escapes automatically, but we sanitize here too.
 */
export function sanitizeInput(input: string): string {
  // Remove any HTML tags
  let sanitized = input.replace(/<[^>]*>/g, '');

  // Escape special characters
  sanitized = sanitized
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;')
    .replace(/\//g, '&#x2F;');

  // Trim whitespace
  sanitized = sanitized.trim();

  // Limit length to prevent DoS
  if (sanitized.length > 10000) {
    sanitized = sanitized.substring(0, 10000);
  }

  return sanitized;
}

/**
 * Helper to extract Firebase UID from context
 */
export function getFirebaseUid(c: Context): string {
  const user = c.get('user') as DecodedIdToken | undefined;
  if (!user?.uid) {
    throw new HTTPException(401, {
      message: 'Unauthorized - No Firebase UID found',
      res: c.json({ error: 'Unauthorized - No Firebase UID found' }, 401),
    });
  }
  return user.uid;
}

// Export for backwards compatibility
export default {
  requireBudgetAccess,
  getVerifiedPgUserId,
  getVerifiedBudgetId,
  checkBudgetAccess,
  getUserAccessibleBudgets,
  sanitizeInput,
  getFirebaseUid,
};
