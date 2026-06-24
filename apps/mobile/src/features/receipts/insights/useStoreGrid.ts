/**
 * Store cheat-sheet data hook (chart 3). Fetches the viewer's per-store unit
 * prices + the area median once eligible, and re-fetches when receipts for this
 * budget change (a new scan can add a store or shift an average). Degrades to an
 * empty grid on error so a transient failure never invents prices.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { debounceTime, filter } from 'rxjs';
import type {
  CommunityGeoLevel,
  StoreGrid,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { receiptApiService } from '../services/ReceiptApiService';

const REFRESH_DEBOUNCE_MS = 700;

const EMPTY: StoreGrid = { eligible: false, stores: [], rows: [] };

export interface UseStoreGrid {
  data: StoreGrid | null;
  isLoading: boolean;
}

export function useStoreGrid(
  budgetId: string,
  enabled: boolean,
  geo?: CommunityGeoLevel,
): UseStoreGrid {
  const [data, setData] = useState<StoreGrid | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const reqId = useRef(0);

  const load = useCallback(() => {
    if (!enabled) {
      setData(null);
      setIsLoading(false);
      return;
    }
    const id = ++reqId.current;
    setIsLoading(true);
    // Pass geo only when set, so the default (finest published) call signature
    // stays a single arg - mirrors useCommunitySeries.
    (geo
      ? receiptApiService.getStoreGrid(budgetId, geo)
      : receiptApiService.getStoreGrid(budgetId)
    )
      .then((d) => {
        if (id !== reqId.current) return;
        setData(d);
        setIsLoading(false);
      })
      .catch(() => {
        if (id !== reqId.current) return;
        setData(EMPTY);
        setIsLoading(false);
      });
  }, [budgetId, enabled, geo]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!enabled) return;
    const sub = receiptApiService.receiptsChanged$
      .pipe(
        filter((changed) => changed === null || changed === budgetId),
        debounceTime(REFRESH_DEBOUNCE_MS),
      )
      .subscribe(() => load());
    return () => sub.unsubscribe();
  }, [budgetId, enabled, load]);

  return { data, isLoading };
}
