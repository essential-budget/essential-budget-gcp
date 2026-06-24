/**
 * Weekly community price series for one product at one geo level (chart 1, "you
 * vs your area over time"). Served from the published, k-anonymized rollups
 * only, behind the same data-for-data gate as the rest of the community surface;
 * a suppressed series (no published cell for the level/area) comes back with
 * `suppressed: true` and no weeks. Refetches when the product or geo changes,
 * and degrades to suppressed on error so a transient failure never invents data.
 */

import { useEffect, useRef, useState } from 'react';
import type {
  CommunityGeoLevel,
  CommunityProductSeries,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { receiptApiService } from '../services/ReceiptApiService';

export interface UseCommunitySeries {
  data: CommunityProductSeries | null;
  isLoading: boolean;
}

export function useCommunitySeries(
  budgetId: string,
  product: string | null,
  geo?: CommunityGeoLevel,
): UseCommunitySeries {
  const [data, setData] = useState<CommunityProductSeries | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const reqId = useRef(0);

  useEffect(() => {
    if (!product) {
      setData(null);
      setIsLoading(false);
      return;
    }
    const id = ++reqId.current;
    setIsLoading(true);
    const request = geo
      ? receiptApiService.getCommunitySeries(budgetId, product, geo)
      : receiptApiService.getCommunitySeries(budgetId, product);
    request
      .then((d) => {
        if (id !== reqId.current) return;
        setData(d);
        setIsLoading(false);
      })
      .catch(() => {
        if (id !== reqId.current) return;
        setData({
          product,
          level: null,
          unit: null,
          weeks: [],
          suppressed: true,
        });
        setIsLoading(false);
      });
  }, [budgetId, product, geo]);

  return { data, isLoading };
}
