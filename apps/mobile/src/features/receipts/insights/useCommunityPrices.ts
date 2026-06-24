/**
 * Community prices data hook (Plan 2.5). Fetches the Shared Receipts dashboard
 * (the "you vs your area" comparison, served from the published k-anonymized
 * rollups) on mount and live-refreshes when receipts for this budget change -
 * a new scan can flip the eligibility gate or unlock a previously-suppressed
 * area, so it subscribes to `receiptApiService.receiptsChanged$` (debounced)
 * exactly like the personal insights hook. Degrades to the locked state on a
 * fetch error so a transient failure never blocks the dashboard.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { debounceTime, filter } from 'rxjs';
import type {
  CommunityDashboard,
  CommunityGeoLevel,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { receiptApiService } from '../services/ReceiptApiService';

const REFRESH_DEBOUNCE_MS = 700;

const LOCKED_FALLBACK: CommunityDashboard = {
  access: { sharing: false, hasRecentReceipt: false, eligible: false },
  area: null,
  level: null,
  availableLevels: [],
  areaProgressPercent: null,
  comparisons: [],
  summary: null,
};

export interface UseCommunityPrices {
  data: CommunityDashboard | null;
  isLoading: boolean;
  reload: () => void;
}

/**
 * The Shared Receipts dashboard, optionally pinned to a geo level (the chart
 * geo selector). `geo` undefined geo-falls-back to the finest published level;
 * a concrete level pins the comparisons to it. The gate-relevant fields
 * (access, area, availableLevels, areaProgressPercent) are geo-independent, so a
 * single fetch drives both the sharing gate and the geo-specific chart data.
 */
export function useCommunityPrices(
  budgetId: string,
  geo?: CommunityGeoLevel,
): UseCommunityPrices {
  const [data, setData] = useState<CommunityDashboard | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const reqId = useRef(0);

  const load = useCallback(() => {
    const id = ++reqId.current;
    setIsLoading(true);
    // Omit the arg entirely when geo is undefined so the request stays at the
    // finest-fallback default (and the call shape is stable for callers).
    const request = geo
      ? receiptApiService.getCommunityDashboard(budgetId, geo)
      : receiptApiService.getCommunityDashboard(budgetId);
    request
      .then((d) => {
        if (id !== reqId.current) return;
        setData(d);
        setIsLoading(false);
      })
      .catch(() => {
        if (id !== reqId.current) return;
        // Never silently surface pooled data on error: fall back to locked.
        setData(LOCKED_FALLBACK);
        setIsLoading(false);
      });
  }, [budgetId, geo]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const sub = receiptApiService.receiptsChanged$
      .pipe(
        filter((changed) => changed === null || changed === budgetId),
        debounceTime(REFRESH_DEBOUNCE_MS),
      )
      .subscribe(() => load());
    return () => sub.unsubscribe();
  }, [budgetId, load]);

  return { data, isLoading, reload: load };
}
