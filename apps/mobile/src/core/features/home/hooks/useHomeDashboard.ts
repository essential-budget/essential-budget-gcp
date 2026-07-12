import { useEffect, useState } from 'react';
import type { HomeDashboardResponse } from '@my-eb-app/shared/schemas/budget-tracker';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import { IconSetApiService } from '@/services/api/entities/IconSetApiService';
import { homeApiService } from '../services/HomeApiService';
import { RECENT_LIMIT } from '../utils/recentItems';

const EMPTY_DASHBOARD: HomeDashboardResponse = {
  recentReceipts: [],
  recentShoppingLists: [],
  recentRecipes: [],
  themes: [],
  iconSets: [],
};

/**
 * Loads every HomePage-owned card through one request. The request waits for
 * AppContext's backend-user boundary so it cannot race /api/users/login.
 */
export function useHomeDashboard(
  isBackendUserReady: boolean,
): HomeDashboardResponse | null {
  const [dashboard, setDashboard] = useState<HomeDashboardResponse | null>(
    null,
  );

  useEffect(() => {
    let cancelled = false;

    if (!isBackendUserReady) {
      setDashboard(null);
      return () => {
        cancelled = true;
      };
    }

    homeApiService
      .getDashboard(RECENT_LIMIT)
      .then((result) => {
        if (cancelled) return;
        ThemeApiService.getInstance().hydrateThemes(result.themes);
        IconSetApiService.getInstance().hydrateIconSets(result.iconSets);
        setDashboard(result);
      })
      .catch(() => {
        if (!cancelled) setDashboard(EMPTY_DASHBOARD);
      });

    return () => {
      cancelled = true;
    };
  }, [isBackendUserReady]);

  return dashboard;
}
