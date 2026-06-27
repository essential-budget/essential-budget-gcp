/**
 * Insights dashboard data hook (Plan 2, Phase 2.0b).
 *
 * Fetches the dashboard payload on mount (and on demand), and
 * LIVE-REFRESHES when receipts for this budget change: it subscribes to
 * `receiptApiService.receiptsChanged$` (which fires on every receipt SSE event
 * for the budget, plus null on reconnect), filters to this budget, and
 * debounces so a burst of events (e.g. a backfill settling) refetches once.
 * Decision 10: analytics are FREE for everyone, so the backend computes every
 * card regardless of tier (`tier` is telemetry only) and this hook is
 * tier-agnostic. A request counter guards against an out-of-order response
 * after a reload.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { debounceTime, filter } from 'rxjs';
import type { ReceiptInsightsDashboard } from '@my-eb-app/shared/schemas/budget-tracker';
import { receiptApiService } from '../services/ReceiptApiService';

/** Coalesce a burst of receipt events into a single refetch. */
const REFRESH_DEBOUNCE_MS = 700;

export interface UseReceiptInsights {
  data: ReceiptInsightsDashboard | null;
  isLoading: boolean;
  error: boolean;
  reload: () => void;
}

export function useReceiptInsights(budgetId: string): UseReceiptInsights {
  const [data, setData] = useState<ReceiptInsightsDashboard | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(false);
  const reqId = useRef(0);

  const load = useCallback(() => {
    const id = ++reqId.current;
    setIsLoading(true);
    setError(false);
    receiptApiService
      .getInsights(budgetId)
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
  }, [budgetId]);

  useEffect(() => {
    load();
  }, [load]);

  // Live refresh: refetch (debounced) when receipts for this budget change, or
  // on a global invalidation (null = SSE reconnect). The first synchronous
  // refetch happens via the mount effect above; this only reacts to changes.
  useEffect(() => {
    const sub = receiptApiService.receiptsChanged$
      .pipe(
        filter((changed) => changed === null || changed === budgetId),
        debounceTime(REFRESH_DEBOUNCE_MS),
      )
      .subscribe(() => load());
    return () => sub.unsubscribe();
  }, [budgetId, load]);

  return { data, isLoading, error, reload: load };
}
