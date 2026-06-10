import { useState, useEffect } from 'react';
import { useApp } from '../features/app/contexts/AppContext';
import type { User } from '@my-eb-app/shared/types/budget-tracker';

/**
 * Hook to check if the current user has access to a beta feature.
 * Beta features are stored in the user's `beta` array in the database.
 *
 * @param feature - The feature identifier (e.g., 'new-charts')
 * @returns true if the user has the beta feature enabled
 */
export function useBetaFeature(feature: string): boolean {
  const { budgetTrackerService } = useApp();
  const [hasFeature, setHasFeature] = useState(false);

  useEffect(() => {
    const subscription = budgetTrackerService.user$.subscribe(
      (user: User | null) => {
        setHasFeature(user?.beta?.includes(feature) ?? false);
      },
    );
    return () => subscription.unsubscribe();
  }, [budgetTrackerService, feature]);

  return hasFeature;
}
