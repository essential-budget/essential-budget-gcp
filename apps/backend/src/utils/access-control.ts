/**
 * Access Control Utilities
 * Implements row-level security and permission checks
 */

import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { sql } from '../db/config';

/**
 * Permission levels for resources
 */
export enum Permission {
  READ = 'read',
  WRITE = 'write',
  DELETE = 'delete',
  SHARE = 'share',
  ADMIN = 'admin',
}

/**
 * Resource types in the system
 */
export enum ResourceType {
  BUDGET = 'budget',
  ACCOUNT = 'account',
  CATEGORY = 'category',
  ITEM = 'item',
  HISTORY = 'history',
}

/**
 * Check if a user has access to a specific budget
 */
export async function checkBudgetAccess(
  userId: string,
  budgetId: string,
  permission: Permission = Permission.READ
): Promise<boolean> {
  try {
    // Check direct ownership
    const owned = await sql`
      SELECT 1 FROM budgets
      WHERE id = ${budgetId}
        AND user_id = ${userId}
        AND deleted_at IS NULL
      LIMIT 1
    `;

    if (owned.length > 0) {
      return true;
    }

    // For non-owners, check shared access
    if (permission === Permission.READ) {
      const shared = await sql`
        SELECT 1 FROM budget_shares
        WHERE budget_id = ${budgetId}
          AND shared_with_user_id = ${userId}
          AND status = 'accepted'
          AND (expires_at IS NULL OR expires_at > NOW())
        LIMIT 1
      `;

      return shared.length > 0;
    }

    // Only owners can write/delete/share
    return false;
  } catch (error) {
    console.error('Error checking budget access:', error);
    return false;
  }
}

/**
 * Check if a user owns a specific resource
 */
export async function checkResourceOwnership(
  userId: string,
  resourceType: ResourceType,
  resourceId: string
): Promise<boolean> {
  try {
    let query;

    switch (resourceType) {
      case ResourceType.BUDGET:
        query = sql`
          SELECT 1 FROM budgets
          WHERE id = ${resourceId} AND user_id = ${userId}
          LIMIT 1
        `;
        break;

      case ResourceType.ACCOUNT:
        query = sql`
          SELECT 1 FROM accounts a
          JOIN budgets b ON a.budget_id = b.id
          WHERE a.id = ${resourceId} AND b.user_id = ${userId}
          LIMIT 1
        `;
        break;

      case ResourceType.CATEGORY:
        query = sql`
          SELECT 1 FROM categories c
          JOIN budgets b ON c.budget_id = b.id
          WHERE c.id = ${resourceId} AND b.user_id = ${userId}
          LIMIT 1
        `;
        break;

      case ResourceType.ITEM:
        query = sql`
          SELECT 1 FROM items i
          JOIN budgets b ON i.budget_id = b.id
          WHERE i.id = ${resourceId} AND b.user_id = ${userId}
          LIMIT 1
        `;
        break;

      case ResourceType.HISTORY:
        query = sql`
          SELECT 1 FROM history h
          JOIN items i ON h.item_id = i.id
          JOIN budgets b ON i.budget_id = b.id
          WHERE h.id = ${resourceId} AND b.user_id = ${userId}
          LIMIT 1
        `;
        break;

      default:
        return false;
    }

    const result = await query;
    return result.length > 0;
  } catch (error) {
    console.error('Error checking resource ownership:', error);
    return false;
  }
}

/**
 * Get all budgets a user has access to
 */
export async function getUserBudgets(userId: string): Promise<string[]> {
  try {
    const budgets = await sql<{ id: string }[]>`
      SELECT DISTINCT id FROM (
        -- Owned budgets
        SELECT id FROM budgets
        WHERE user_id = ${userId}
          AND deleted_at IS NULL

        UNION

        -- Shared budgets
        SELECT budget_id as id FROM budget_shares
        WHERE shared_with_user_id = ${userId}
          AND status = 'accepted'
          AND (expires_at IS NULL OR expires_at > NOW())
      ) AS accessible_budgets
    `;

    return budgets.map(b => b.id);
  } catch (error) {
    console.error('Error getting user budgets:', error);
    return [];
  }
}

/**
 * Middleware to enforce budget access
 */
export function requireBudgetAccess(permission: Permission = Permission.READ) {
  return async (c: Context, next: () => Promise<void>) => {
    const user = c.get('user');
    if (!user) {
      throw new HTTPException(401, { message: 'Unauthorized' });
    }

    const budgetId = c.req.param('budgetId') ||
                     c.req.param('id') ||
                     c.req.query('budgetId');

    if (!budgetId) {
      throw new HTTPException(400, { message: 'Budget ID is required' });
    }

    const hasAccess = await checkBudgetAccess(user.uid || user.id, budgetId, permission);

    if (!hasAccess) {
      throw new HTTPException(403, {
        message: `Insufficient permissions for ${permission} access to this budget`
      });
    }

    // Store budget ID in context for later use
    c.set('budgetId', budgetId);

    await next();
  };
}

/**
 * Middleware to enforce resource ownership
 */
export function requireResourceOwnership(resourceType: ResourceType) {
  return async (c: Context, next: () => Promise<void>) => {
    const user = c.get('user');
    if (!user) {
      throw new HTTPException(401, { message: 'Unauthorized' });
    }

    const resourceId = c.req.param('id') ||
                      c.req.param(`${resourceType}Id`);

    if (!resourceId) {
      throw new HTTPException(400, { message: `${resourceType} ID is required` });
    }

    const isOwner = await checkResourceOwnership(
      user.uid || user.id,
      resourceType,
      resourceId
    );

    if (!isOwner) {
      throw new HTTPException(403, {
        message: `You don't have access to this ${resourceType}`
      });
    }

    await next();
  };
}

/**
 * Filter query results based on user access
 */
export async function filterByUserAccess<T extends { budget_id?: string }>(
  userId: string,
  items: T[]
): Promise<T[]> {
  const accessibleBudgets = await getUserBudgets(userId);
  return items.filter(item =>
    item.budget_id && accessibleBudgets.includes(item.budget_id)
  );
}

/**
 * Create row-level security policy for a table
 */
export async function createRLSPolicy(
  tableName: string,
  policyName: string,
  checkExpression: string
): Promise<void> {
  try {
    // Enable RLS on the table
    await sql.unsafe(`ALTER TABLE ${tableName} ENABLE ROW LEVEL SECURITY`);

    // Create the policy
    await sql.unsafe(`
      CREATE POLICY ${policyName} ON ${tableName}
      FOR ALL
      USING (${checkExpression})
      WITH CHECK (${checkExpression})
    `);
  } catch (error) {
    console.error(`Error creating RLS policy for ${tableName}:`, error);
    throw error;
  }
}

/**
 * Sanitize user input to prevent XSS and injection attacks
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
 * Validate that a user exists and is active
 */
export async function validateUser(userId: string): Promise<boolean> {
  try {
    const user = await sql`
      SELECT 1 FROM users
      WHERE firebase_uid = ${userId}
        AND deleted_at IS NULL
      LIMIT 1
    `;

    return user.length > 0;
  } catch (error) {
    console.error('Error validating user:', error);
    return false;
  }
}

/**
 * Check if user has premium features
 */
export async function checkPremiumAccess(userId: string): Promise<boolean> {
  try {
    const subscription = await sql`
      SELECT 1 FROM subscriptions
      WHERE user_id = ${userId}
        AND status IN ('active', 'trialing')
        AND (expires_at IS NULL OR expires_at > NOW())
      LIMIT 1
    `;

    return subscription.length > 0;
  } catch (error) {
    console.error('Error checking premium access:', error);
    return false;
  }
}

/**
 * Middleware to require premium subscription
 */
export async function requirePremium(c: Context, next: () => Promise<void>) {
  const user = c.get('user');
  if (!user) {
    throw new HTTPException(401, { message: 'Unauthorized' });
  }

  const hasPremium = await checkPremiumAccess(user.uid || user.id);

  if (!hasPremium) {
    throw new HTTPException(402, {
      message: 'Premium subscription required for this feature'
    });
  }

  await next();
}

/**
 * Log security events for auditing
 */
export async function logSecurityEvent(
  userId: string,
  eventType: string,
  details: Record<string, unknown>
): Promise<void> {
  try {
    // In production, this would write to a security audit log
    console.log('Security Event:', {
      userId,
      eventType,
      details,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Error logging security event:', error);
  }
}

export default {
  Permission,
  ResourceType,
  checkBudgetAccess,
  checkResourceOwnership,
  getUserBudgets,
  requireBudgetAccess,
  requireResourceOwnership,
  filterByUserAccess,
  createRLSPolicy,
  sanitizeInput,
  validateUser,
  checkPremiumAccess,
  requirePremium,
  logSecurityEvent,
};