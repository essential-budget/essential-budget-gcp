/**
 * useBudgetPermission - React hook for accessing budget permission state
 *
 * Subscribes to the current budget's permission level and provides
 * helper functions for permission checks.
 *
 * @returns {Object} Permission state and helper functions
 * @property {BudgetPermission} permission - Current permission level ('view', 'edit', or 'owner')
 * @property {boolean} canEdit - True if user has edit or owner permission
 * @property {boolean} canShare - True if user has owner permission
 * @property {boolean} canDelete - True if user has owner permission
 * @property {boolean} isReadOnly - True if user has only view permission
 */

import { useState, useEffect } from 'react';
import { useApp } from '@/core/features/app/contexts/AppContext';
import type { BudgetPermission } from '@my-eb-app/shared';

export interface UseBudgetPermissionReturn {
  permission: BudgetPermission;
  canEdit: boolean;
  canShare: boolean;
  canDelete: boolean;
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
      }
    );

    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  return {
    permission,
    canEdit: permission === 'edit' || permission === 'owner',
    canShare: permission === 'owner',
    canDelete: permission === 'owner',
    isReadOnly: permission === 'view',
  };
}
