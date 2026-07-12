import { useMemo, useEffect } from 'react';
import { FlowEvent, Category } from '@my-eb-app/shared/types/budget-tracker';
import { PeriodType } from '../components/charts/PeriodSelector';
import {
  canNavigateToNextPeriod,
  canNavigateToPreviousPeriod,
} from '../utils/chartUtils';

interface UseCashFlowNavigationOptions {
  /** Non-header item events from the itemEvents prop */
  itemEvents: FlowEvent[];
  /** Non-header merged events (with history) - only needed for bar chart */
  mergedEvents?: FlowEvent[];
  categories: Category[];
  selectedPeriod: PeriodType;
  periodOffset: number;
  payPeriodIncomeDates: Date[];
  /** Earliest date with history data (from API). Used to determine navigation bounds. */
  earliestHistoryDate?: Date | null;
  /** Callback when navigation state changes */
  onNavigationStateChange?: (canPrev: boolean, canNext: boolean) => void;
}

interface UseCashFlowNavigationResult {
  canNavigatePrevious: boolean;
  canNavigateNext: boolean;
}

/**
 * Hook for calculating period navigation state.
 *
 * This hook extracts the shared navigation calculation logic from both
 * D3CashFlowChart and D3CashFlowSankeyChart.
 *
 * @param options.mergedEvents - For the bar chart, pass merged events to check for
 *   data in previous periods. For the sankey chart, pass undefined.
 */
export function useCashFlowNavigation({
  itemEvents,
  mergedEvents,
  categories,
  selectedPeriod,
  periodOffset,
  payPeriodIncomeDates,
  earliestHistoryDate,
  onNavigationStateChange,
}: UseCashFlowNavigationOptions): UseCashFlowNavigationResult {
  // Navigation state - pass payPeriodIncomeDates for consistent pay period boundaries
  // Pass earliestHistoryDate from API to determine how far back user can navigate
  const canNavigatePrevious = useMemo(() => {
    return canNavigateToPreviousPeriod(
      itemEvents,
      selectedPeriod,
      periodOffset,
      categories,
      { dataType: 'all' },
      mergedEvents,
      selectedPeriod === 'payperiod' ? payPeriodIncomeDates : undefined,
      earliestHistoryDate,
    );
  }, [
    itemEvents,
    selectedPeriod,
    periodOffset,
    categories,
    mergedEvents,
    payPeriodIncomeDates,
    earliestHistoryDate,
  ]);

  // Pass payPeriodIncomeDates for consistent navigation with pay period boundaries
  const canNavigateNext = useMemo(() => {
    return canNavigateToNextPeriod(
      itemEvents,
      selectedPeriod,
      periodOffset,
      categories,
      { dataType: 'all', checkFutureData: true },
      selectedPeriod === 'payperiod' ? payPeriodIncomeDates : undefined,
    );
  }, [
    itemEvents,
    selectedPeriod,
    periodOffset,
    categories,
    payPeriodIncomeDates,
  ]);

  // Notify parent of navigation state changes
  useEffect(() => {
    onNavigationStateChange?.(canNavigatePrevious, canNavigateNext);
  }, [canNavigatePrevious, canNavigateNext, onNavigationStateChange]);

  return {
    canNavigatePrevious,
    canNavigateNext,
  };
}
