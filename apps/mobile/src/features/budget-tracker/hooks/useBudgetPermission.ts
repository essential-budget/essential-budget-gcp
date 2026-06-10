/**
 * useBudgetPermission - React hook for accessing budget permission state
 *
 * Subscribes to the current budget's permission level and provides
 * helper functions for permission checks.
 *
 * Permission levels:
 * - 'owner': Can edit budget settings, share, delete, and manage content
 * - 'edit': Can manage budget content (accounts, categories, items) but NOT edit budget itself
 * - 'view': Read-only access to all budget data
 *
 * @returns {Object} Permission state and helper functions
 * @property {BudgetPermission} permission - Current permission level ('view', 'edit', or 'owner')
 * @property {boolean} canEdit - True if user has owner permission (can edit the budget itself)
 * @property {boolean} canEditContent - True if user has edit or owner permission (can edit budget content)
 * @property {boolean} canShare - True if user has owner permission
 * @property {boolean} canDelete - True if user has owner permission
 * @property {boolean} isReadOnly - True if user has only view permission
 */

import { useState, useEffect } from 'react';
import { useApp } from '@/core/features/app/contexts/AppContext';
import type { BudgetPermission } from '@my-eb-app/shared';

export interface UseBudgetPermissionReturn {
  permission: BudgetPermission;
  /** True if user can edit the budget itself (owner only) */
  canEdit: boolean;
  /** True if user can edit budget content - accounts, categories, items (edit or owner) */
  canEditContent: boolean;
  canShare: boolean;
  canDelete: boolean;
  /** True if user can leave/remove the budget (non-owner on shared/public budget) */
  canLeave: boolean;
  isReadOnly: boolean;
}

export function useBudgetPermission(): UseBudgetPermissionReturn {
  const { budgetTrackerService } = useApp();
  // Default to 'view' to prevent race conditions where owner-only features
  // briefly activate before the actual permission is loaded from subscription
  const [permission, setPermission] = useState<BudgetPermission>('view');

  useEffect(() => {
    const subscription = budgetTrackerService.budgetPermission$.subscribe(
      (perm: BudgetPermission) => {
        setPermission(perm);
      },
    );

    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  return {
    permission,
    canEdit: permission === 'owner',
    canEditContent: permission === 'edit' || permission === 'owner',
    canShare: permission === 'owner',
    canDelete: permission === 'owner',
    canLeave: permission !== 'owner',
    isReadOnly: permission === 'view',
  };
}
