/**
 * Generic receipt-report data hook (reports rebuild).
 *
 * One hook serves all four receipt reports: fetch on mount (and on demand)
 * and LIVE-REFRESH when receipts for this budget change. It subscribes to
 * `receiptApiService.receiptsChanged$` (which fires on every receipt SSE
 * event for the budget, plus null on reconnect), filters to this budget, and
 * debounces so a burst of events (e.g. a backfill settling) refetches once.
 * A request counter guards against an out-of-order response after a reload.
 *
 * The fetcher must be referentially stable per (budgetId, report); pass one
 * of the static fetchers below rather than an inline closure.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { debounceTime, filter } from 'rxjs';
import type {
  ReceiptOverviewReport,
  ReceiptSpendingReport,
  ReceiptPricesReport,
  ReceiptStoresReport,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { receiptApiService } from '../services/ReceiptApiService';

/** Coalesce a burst of receipt events into a single refetch. */
const REFRESH_DEBOUNCE_MS = 700;

export interface UseReceiptReport<T> {
  data: T | null;
  isLoading: boolean;
  error: boolean;
  reload: () => void;
}

export function useReceiptReport<T>(
  budgetId: string,
  fetcher: (budgetId: string) => Promise<T>,
): UseReceiptReport<T> {
  const [data, setData] = useState<T | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(false);
  const reqId = useRef(0);

  const load = useCallback(() => {
    const id = ++reqId.current;
    setIsLoading(true);
    setError(false);
    fetcher(budgetId)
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
  }, [budgetId, fetcher]);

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

  return { data, isLoading, error, reload: load };
}

// Stable fetchers (never recreate; keeps the hook's effect deps quiet).
export const fetchOverviewReport = (
  budgetId: string,
): Promise<ReceiptOverviewReport> =>
  receiptApiService.getOverviewReport(budgetId);
export const fetchSpendingReport = (
  budgetId: string,
): Promise<ReceiptSpendingReport> =>
  receiptApiService.getSpendingReport(budgetId);
export const fetchPricesReport = (
  budgetId: string,
): Promise<ReceiptPricesReport> => receiptApiService.getPricesReport(budgetId);
export const fetchStoresReport = (
  budgetId: string,
): Promise<ReceiptStoresReport> => receiptApiService.getStoresReport(budgetId);
