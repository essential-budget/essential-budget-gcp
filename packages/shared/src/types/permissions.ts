/**
 * Budget Permission Types and Helpers
 *
 * Defines permission levels for budget access control.
 * Permission hierarchy: owner (3) > edit (2) > view (1)
 */

/**
 * Budget permission levels
 * - view: Can view budget and its data (read-only)
 * - edit: Can modify budget data (create/update/delete items, accounts, etc.)
 * - owner: Can manage budget sharing, delete budget, and all edit permissions
 */
export type BudgetPermission = 'view' | 'edit' | 'owner';

/**
 * Permission level hierarchy (higher number = more permissions)
 */
export const PERMISSION_LEVELS: Record<BudgetPermission, number> = {
  view: 1,
  edit: 2,
  owner: 3,
} as const;

/**
 * Check if a user's permission level meets or exceeds the required permission
 *
 * @param userPermission - The user's current permission level
 * @param requiredPermission - The required permission level
 * @returns true if user has sufficient permission
 *
 * @example
 * hasPermission('owner', 'view') // true - owner can view
 * hasPermission('edit', 'owner') // false - edit cannot manage sharing
 * hasPermission('view', 'edit') // false - view cannot edit
 */
export function hasPermission(
  userPermission: BudgetPermission,
  requiredPermission: BudgetPermission,
): boolean {
  return (
    PERMISSION_LEVELS[userPermission] >= PERMISSION_LEVELS[requiredPermission]
  );
}

/**
 * Get all permissions that a user has based on their permission level
 *
 * @param permission - The user's permission level
 * @returns Array of all permissions the user has
 *
 * @example
 * getPermissions('owner') // ['view', 'edit', 'owner']
 * getPermissions('edit') // ['view', 'edit']
 * getPermissions('view') // ['view']
 */
export function getPermissions(
  permission: BudgetPermission,
): BudgetPermission[] {
  const level = PERMISSION_LEVELS[permission];
  return Object.entries(PERMISSION_LEVELS)
    .filter(([_, value]) => value <= level)
    .map(([key]) => key as BudgetPermission)
    .sort((a, b) => PERMISSION_LEVELS[a] - PERMISSION_LEVELS[b]);
}
