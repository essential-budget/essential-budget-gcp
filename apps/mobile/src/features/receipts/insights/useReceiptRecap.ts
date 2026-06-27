/**
 * Recap data hook (Plan 2, Phase 2.0c). Fetches a Year/Month in Receipts recap
 * on demand when `enabled` (so a closed deck or an unmounted card never loads).
 * A request counter guards against an out-of-order response when the period
 * changes. Decision 10: recaps are FREE for everyone, so the backend computes
 * the full payload regardless of tier (`tier` is telemetry only) and this hook
 * is tier-agnostic.
 */

import { useEffect, useRef, useState } from 'react';
import type {
  ReceiptRecap,
  RecapPeriod,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { receiptApiService } from '../services/ReceiptApiService';

export interface UseReceiptRecap {
  data: ReceiptRecap | null;
  isLoading: boolean;
  error: boolean;
}

export function useReceiptRecap(
  budgetId: string,
  period: RecapPeriod,
  key: string,
  enabled = true,
): UseReceiptRecap {
  const [data, setData] = useState<ReceiptRecap | null>(null);
  const [isLoading, setIsLoading] = useState(enabled);
  const [error, setError] = useState(false);
  const reqId = useRef(0);

  useEffect(() => {
    if (!enabled || !budgetId || !key) return;
    const id = ++reqId.current;
    setIsLoading(true);
    setError(false);
    const fetcher =
      period === 'year'
        ? receiptApiService.getRecapYear(budgetId, key)
        : receiptApiService.getRecapMonth(budgetId, key);
    fetcher
      .then((d) => {
        if (id !== reqId.current) return;
        setData(d);
        setIsLoading(false);
      })
      .catch(() => {
        if (id !== reqId.current) return;
        setError(true);
        setIsLoading(false);
      });
  }, [budgetId, period, key, enabled]);

  return { data, isLoading, error };
}
