import { useMemo, useEffect, useRef } from 'react';
import { DateUtils } from '@my-eb-app/shared';
import { ItemEvent, Category } from '@my-eb-app/shared/types/budget-tracker';
import { useAppToast } from '@/core/hooks/useAppToast';
import { PeriodType } from '../components/charts/PeriodSelector';
import { getDateRangeForPeriod, formatDateRange } from '../utils/chartUtils';
import { extractIncomeDatesFromEvents } from '../utils/chartDataMerger';

interface UseCashFlowPeriodOptions {
  itemEvents: ItemEvent[];
  categories: Category[];
  selectedPeriod: PeriodType;
  periodOffset: number;
}

interface UseCashFlowPeriodResult {
  /** The calculated date range for the current period */
  periodDateRange: { startDate: Date; endDate: Date };
  /** Formatted text for displaying the date range */
  dateRangeText: string;
  /** Income dates used for pay period boundaries (empty for non-pay-period modes) */
  payPeriodIncomeDates: Date[];
}

/**
 * Hook for calculating period date ranges and handling pay period boundaries.
 *
 * This hook extracts the shared period calculation logic from both
 * D3CashFlowChart and D3CashFlowSankeyChart.
 *
 * For pay period mode:
 * - Income dates are extracted directly from itemEvents (single source of truth)
 * - Toast notification is shown when pay period boundaries shift automatically
 */
export function useCashFlowPeriod({
  itemEvents,
  categories,
  selectedPeriod,
  periodOffset,
}: UseCashFlowPeriodOptions): UseCashFlowPeriodResult {
  const { presentInfo } = useAppToast();

  // === PAY PERIOD BOUNDARY CALCULATION ===
  // For pay period mode, calculate income dates directly from the Items themselves.
  // This is the source of truth because:
  // 1. Item schedules define when income events occur
  // 2. Item's del array defines which positions are DELETED (should NOT anchor periods)
  // 3. Item's res array is IRRELEVANT (resolved events STILL anchor periods)
  //
  // Income dates are extracted directly from itemEvents calculated by ItemEventCalculator.
  // This is the single source of truth - do NOT recalculate from Item schedules.
  const payPeriodIncomeDates = useMemo(() => {
    if (selectedPeriod !== 'payperiod') return [];
    return extractIncomeDatesFromEvents(itemEvents, categories);
  }, [selectedPeriod, itemEvents, categories]);

  // Calculate date range for the selected period.
  // For pay periods, we pass incomeDates directly (6th param) calculated from Items.
  // itemEvents is still passed to find earliest event before first income (for period -1).
  const periodDateRange = useMemo(
    () =>
      getDateRangeForPeriod(
        selectedPeriod,
        DateUtils.toDateAtNoon(new Date()),
        itemEvents,
        categories,
        periodOffset,
        selectedPeriod === 'payperiod' ? payPeriodIncomeDates : undefined,
      ),
    [selectedPeriod, itemEvents, categories, periodOffset, payPeriodIncomeDates],
  );

  // Show toast when pay period boundaries shift automatically (e.g., after delete/undo of income event)
  // Only show if offset didn't change (i.e., not normal navigation)
  const prevPeriodStateRef = useRef<{
    startDate: Date;
    endDate: Date;
    offset: number;
  } | null>(null);
  const hasInitializedRef = useRef(false);

  useEffect(() => {
    if (selectedPeriod !== 'payperiod') {
      prevPeriodStateRef.current = null;
      hasInitializedRef.current = false;
      return;
    }

    const prev = prevPeriodStateRef.current;
    const dateRangeChanged =
      prev &&
      (prev.startDate.getTime() !== periodDateRange.startDate.getTime() ||
        prev.endDate.getTime() !== periodDateRange.endDate.getTime());
    const offsetUnchanged = prev && prev.offset === periodOffset;

    // Only show toast if:
    // 1. We've already initialized (not first render or data loading)
    // 2. Boundaries actually shifted
    // 3. User didn't navigate (offset unchanged)
    if (hasInitializedRef.current && dateRangeChanged && offsetUnchanged) {
      presentInfo('Pay period boundaries updated', 2000);
    }

    prevPeriodStateRef.current = { ...periodDateRange, offset: periodOffset };
    hasInitializedRef.current = true;
  }, [selectedPeriod, periodDateRange, periodOffset, presentInfo]);

  // Format date range for display
  const dateRangeText = useMemo(() => {
    return formatDateRange(periodDateRange.startDate, periodDateRange.endDate);
  }, [periodDateRange]);

  return {
    periodDateRange,
    dateRangeText,
    payPeriodIncomeDates,
  };
}
