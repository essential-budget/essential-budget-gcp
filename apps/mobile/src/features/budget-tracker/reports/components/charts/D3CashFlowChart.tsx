import React, {
  useMemo,
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
  forwardRef,
  useImperativeHandle,
} from 'react';
import { select, Selection } from 'd3-selection';
import { scaleBand } from 'd3-scale';
import { axisBottom, axisLeft } from 'd3-axis';
import { line, curveMonotoneX } from 'd3-shape';
import 'd3-transition';
import { checkmarkOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useTheme } from '@/core/contexts/ThemeContext';
import { PeriodType } from './PeriodSelector';
import { useCashFlowPeriod } from '../../hooks/useCashFlowPeriod';
import { useCashFlowNavigation } from '../../hooks/useCashFlowNavigation';
import {
  getEventsForPeriod,
  aggregatePeriodData,
  getPeriodDisplayName,
} from '../../utils/periodUtils';
import {
  ItemEvent,
  Category,
  GridItemEvent,
  Account,
  Item,
  ItemEventStatus,
} from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils, NumberUtils } from '@my-eb-app/shared';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import { useChartDataWithHistory } from '../../hooks/useChartDataWithHistory';
import { useHistoryDateRange } from '../../hooks/useHistoryDateRange';
import { useFontSize } from '@/core/hooks/useFontSize';
import { useAppToast } from '@/core/hooks/useAppToast';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';
import TreeLegend, { TreeLegendItem } from './d3/TreeLegend';
import {
  calculateDimensions,
  createLinearScale,
  formatBarLabel,
  sqrtScale,
  sqrtScaleSigned,
  calculateOutlierCap,
  calculateCappedSqrtWeights,
} from './d3/d3ChartUtils';
import ChartLayout from './ChartLayout';
import AccountEditModal from '@/features/budget-tracker/accounts-mgmt/components/AccountEditModal';
import CategoryEditModal from '@/features/budget-tracker/categories-mgmt/components/CategoryEditModal';
import ItemEditModal from '@/features/budget-tracker/items-mgmt/components/ItemEditModal';
import ItemEventEditModal from '@/features/budget-tracker/planner/components/ItemEventEditModal';
import HistoryViewModal from '@/features/budget-tracker/history/components/HistoryViewModal';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { EBToggle } from '@/core/components/EBToggle';
import { StorageUtils } from '@/core/utils/StorageUtils';
import { IonList, IonListHeader, IonItem, IonLabel } from '@ionic/react';
import './D3CashFlowChart.scss';
import { SankeySelection, D3CashFlowChartHandle } from './cashFlowTypes';
import AggregatedPeriodInfoModal from './AggregatedPeriodInfoModal';
import { useChartZoom } from '../../hooks/useChartZoom';
import { ZoomControls } from './ZoomControls';

interface CashFlowChartProps {
  itemEvents: GridItemEvent[];
  categories: Category[];
  accounts: Account[];
  currency: string;
  budgetTrackerService: IBudgetTrackerService;
  selectedPeriod?: PeriodType;
  onPeriodChange?: (period: PeriodType) => void;
  periodOffset?: number;
  onPeriodOffsetChange?: (offset: number) => void;
  onDateRangeChange?: (text: string) => void;
  onNavigationStateChange?: (canPrev: boolean, canNext: boolean) => void;
  /** Callback when resolved count changes (for displaying in page title) */
  onResolvedCountChange?: (count: number) => void;
  /** Callback when history loading state changes */
  onLoadingStateChange?: (isLoading: boolean) => void;
  /** Callback when selection changes (bar segment clicks) */
  onSelectionChange?: (selection: SankeySelection | null) => void;
  /** Header content rendered at top of legend area (desktop only) */
  legendHeader?: React.ReactNode;
  /** Callback to register settings click handler with toolbar */
  onToolbarSettingsClick?: (handler: (() => void) | null) => void;
}

// D3CashFlowChartHandle and SankeySelection are imported from cashFlowTypes.ts
// Re-export for backwards compatibility
export type {
  D3CashFlowChartHandle,
  SankeySelection,
  SankeySelectionType,
} from './cashFlowTypes';

interface ChartDataPoint {
  label: string;
  date: Date;
  income: number;
  expense: number;
  net: number;
  incomeEvents: ItemEvent[];
  expenseEvents: ItemEvent[];
}

/** A single segment in a stacked bar representing one event */
interface StackSegment {
  eventId: string;
  stableKey: string; // Stable key for D3 data join (item.id + pos, never changes)
  amount: number; // Major units (dollars)
  yStart: number; // Cumulative start position
  yEnd: number; // Cumulative end position
  fromHistory: boolean; // For stripe pattern (resolved/deleted events)
  isDeleted: boolean; // True for deleted events (X pattern), false for resolved (stripe pattern)
  event: ItemEvent; // Reference to original event
}

interface StackedChartDataPoint extends ChartDataPoint {
  incomeStack: StackSegment[];
  expenseStack: StackSegment[];
  /** Sqrt-transformed and capped income total for bar visual height */
  scaledIncomeTotal: number;
  /** Sqrt-transformed and capped expense total for bar visual height */
  scaledExpenseTotal: number;
  /** Sqrt-transformed net value capped using netCap (based on period nets, not transactions) */
  scaledNet: number;
  /** Raw sqrt-transformed income total (uncapped) for Y-axis domain */
  rawScaledIncomeTotal: number;
  /** Raw sqrt-transformed expense total (uncapped) for Y-axis domain */
  rawScaledExpenseTotal: number;
  /** Raw sqrt-transformed net (uncapped) for Y-axis domain */
  rawScaledNet: number;
  /** True if income bar was capped to prevent outlier dominance */
  isIncomeCapped: boolean;
  /** True if expense bar was capped to prevent outlier dominance */
  isExpenseCapped: boolean;
  /** True if net value was capped */
  isNetCapped: boolean;
}

const D3CashFlowChart = forwardRef<D3CashFlowChartHandle, CashFlowChartProps>(
  (
    {
      itemEvents: gridItemEvents,
      categories,
      accounts,
      currency,
      budgetTrackerService,
      selectedPeriod = 'monthly',
      periodOffset = 0,
      onDateRangeChange,
      onNavigationStateChange,
      onResolvedCountChange,
      onLoadingStateChange,
      onSelectionChange,
      legendHeader,
      onToolbarSettingsClick,
    },
    ref,
  ) => {
    // Filter out header events for this chart
    const itemEvents = useMemo(
      () => gridItemEvents.filter((e): e is ItemEvent => !e.header),
      [gridItemEvents],
    );

    const { isMobile } = useApp();
    const { palette, customTheme, isDark, backgroundColor } = useTheme();
    const { presentInfo } = useAppToast();
    const svgRef = useRef<SVGSVGElement>(null);
    const yAxisSvgRef = useRef<SVGSVGElement>(null); // Fixed Y-axis SVG
    const chartContainerRef = useRef<HTMLDivElement>(null); // Parent container for tooltip positioning
    const [scrollContainerNode, setScrollContainerNode] =
      useState<HTMLDivElement | null>(null);

    // Ref callback for scroll container - just tracks the node
    const scrollContainerRef = useCallback((node: HTMLDivElement | null) => {
      setScrollContainerNode(node);
    }, []);

    const dimensionsRef = useRef({ width: 0, height: 0 });
    const [dimensionsKey, setDimensionsKey] = useState(0);
    // Track last dimensions to detect changes and trigger D3 re-render
    const lastDimensionsRef = useRef({ width: 0, height: 0 });

    // Synchronously update dimensionsKey when dimensions actually change
    // Uses useLayoutEffect to run before paint, avoiding visual scrunch
    useLayoutEffect(() => {
      const current = dimensionsRef.current;
      const last = lastDimensionsRef.current;
      if (current.width !== last.width || current.height !== last.height) {
        lastDimensionsRef.current = { ...current };
        setDimensionsKey((prev) => prev + 1);
      }
    });

    const svgWidthRef = useRef(800); // Track actual SVG width for D3 effect
    const hasAnimatedBarChartRef = useRef(false); // Track if initial bar chart animation has run
    const [svgElement, setSvgElement] = useState<SVGSVGElement | null>(null);
    const [hoveredLegendItem, setHoveredLegendItem] =
      useState<TreeLegendItem | null>(null);
    // State for hovered bar segment
    const [hoveredSegmentId, setHoveredSegmentId] = useState<string | null>(
      null,
    );
    // Info bar state for bar segment hover (shows above chart)
    const [hoveredSegmentInfo, setHoveredSegmentInfo] = useState<{
      segment: StackSegment | null;
      barType: 'income' | 'expense';
      barTotal: number;
      eventDate: Date | null;
      barCenterX: number | null; // X position for desktop tooltip positioning
    } | null>(null);

    // Edit modal state
    const [editingAccount, setEditingAccount] = useState<Account | null>(null);
    const [editingCategory, setEditingCategory] = useState<Category | null>(
      null,
    );
    const [editingItem, setEditingItem] = useState<Item | null>(null);
    const [editingItemEvent, setEditingItemEvent] = useState<ItemEvent | null>(
      null,
    );
    // History view modal state - for events created from history records
    const [viewingHistoryEventId, setViewingHistoryEventId] = useState<
      string | null
    >(null);
    // Full items list with schedules (for editing)
    const [fullItems, setFullItems] = useState<Item[]>([]);

    // Selection state for bar chart segment clicks
    const [selectedNode, setSelectedNode] = useState<SankeySelection | null>(
      null,
    );

    // Zoom functionality
    const {
      zoomLevel,
      resetZoom,
      zoomIn,
      zoomOut,
      canZoomIn,
      canZoomOut,
      isDefaultZoom,
      containerRef: zoomContainerRef,
    } = useChartZoom();

    // Settings modal state
    const [isSettingsOpen, setIsSettingsOpen] = useState(false);
    const [isAggregatedPeriodInfoOpen, setIsAggregatedPeriodInfoOpen] =
      useState(false);
    const [showTrendLine, setShowTrendLine] = useState(true);
    const [normalizeBarHeights, setNormalizeBarHeights] = useState(true);
    // Fixed Y-axis width to prevent re-render/shift on load
    // 16px for normalized mode (no labels), 70px otherwise (fits "$10K" style labels)
    const yAxisWidth = normalizeBarHeights ? 16 : 70;
    const [hiddenAccountIds, setHiddenAccountIds] = useState<string[]>([]);
    const [isSettingsLoaded, setIsSettingsLoaded] = useState(false);

    // Subscribe to full items list (with schedules) for editing
    useEffect(() => {
      const subscription = budgetTrackerService.items$.subscribe((items) => {
        setFullItems(items || []);
      });
      return () => subscription.unsubscribe();
    }, [budgetTrackerService]);

    // Register settings click handler with toolbar
    useEffect(() => {
      // Double-wrap to avoid React's functional update pattern
      onToolbarSettingsClick?.(() => () => setIsSettingsOpen(true));
      return () => {
        onToolbarSettingsClick?.(null);
      };
    }, [onToolbarSettingsClick]);

    // Load settings from storage
    useEffect(() => {
      const loadSettings = async () => {
        try {
          const saved = await StorageUtils.getCashFlowBarSettings();
          if (saved?.hiddenAccountIds) {
            setHiddenAccountIds(saved.hiddenAccountIds);
          }
          if (saved?.showTrendLine !== undefined) {
            setShowTrendLine(saved.showTrendLine);
          }
          if (saved?.normalizeBarHeights !== undefined) {
            setNormalizeBarHeights(saved.normalizeBarHeights);
          }
        } finally {
          // Always mark settings as loaded to prevent infinite loading state
          setIsSettingsLoaded(true);
        }
      };
      loadSettings();
    }, []);

    // Save settings to storage when they change
    useEffect(() => {
      if (!isSettingsLoaded) return;
      StorageUtils.saveCashFlowBarSettings({
        hiddenAccountIds,
        showTrendLine,
        normalizeBarHeights,
      });
    }, [
      hiddenAccountIds,
      showTrendLine,
      normalizeBarHeights,
      isSettingsLoaded,
    ]);

    // Toggle account visibility
    const toggleAccountVisibility = useCallback((accountId: string) => {
      setHiddenAccountIds((prev) =>
        prev.includes(accountId)
          ? prev.filter((id) => id !== accountId)
          : [...prev, accountId],
      );
    }, []);

    useEffect(() => {
      if (scrollContainerNode) {
        const resizeObserver = new ResizeObserver(() => {
          setDimensionsKey((k) => k + 1);
        });
        resizeObserver.observe(scrollContainerNode);
        return () => resizeObserver.disconnect();
      }
    }, [scrollContainerNode]);

    // Manual touch scroll handling for mobile (needs passive: false to preventDefault)
    useEffect(() => {
      if (!scrollContainerNode) return;

      let touchStartX = 0;
      let touchStartY = 0;
      let scrollStartX = 0;
      let scrollStartY = 0;

      const handleTouchStart = (e: TouchEvent) => {
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
        scrollStartX = scrollContainerNode.scrollLeft;
        scrollStartY = scrollContainerNode.scrollTop;
      };

      const handleTouchMove = (e: TouchEvent) => {
        const deltaX = touchStartX - e.touches[0].clientX;
        const deltaY = touchStartY - e.touches[0].clientY;
        scrollContainerNode.scrollLeft = scrollStartX + deltaX;
        scrollContainerNode.scrollTop = scrollStartY + deltaY;
        if (e.cancelable) {
          e.preventDefault();
        }
      };

      scrollContainerNode.addEventListener('touchstart', handleTouchStart, {
        passive: true,
      });
      scrollContainerNode.addEventListener('touchmove', handleTouchMove, {
        passive: false,
      });

      return () => {
        scrollContainerNode.removeEventListener('touchstart', handleTouchStart);
        scrollContainerNode.removeEventListener('touchmove', handleTouchMove);
      };
    }, [scrollContainerNode]);

    const { fontSize } = useFontSize();
    const scaledFontSizes = useMemo(
      () => getScaledChartFonts(fontSize),
      [fontSize],
    );

    // Callback ref to capture SVG element
    const svgCallbackRef = useCallback((node: SVGSVGElement | null) => {
      svgRef.current = node;
      setSvgElement(node);
    }, []);

    // Use shared hook for period calculation, date range formatting, and pay period boundary banner
    const {
      periodDateRange,
      dateRangeText,
      payPeriodIncomeDates,
      showBoundariesUpdated,
      dismissBoundariesUpdated,
    } = useCashFlowPeriod({
      itemEvents,
      categories,
      selectedPeriod,
      periodOffset,
    });

    // Fetch and merge resolved items from history (pass calculated date range for pay period mode)
    const {
      events: mergedEvents,
      historyItems,
      isLoadingHistory,
      error,
      isLoadingYears,
      loadingYearsMessage,
    } = useChartDataWithHistory(
      itemEvents,
      selectedPeriod,
      periodOffset,
      categories,
      budgetTrackerService,
      accounts,
      selectedPeriod === 'payperiod' ? periodDateRange : undefined,
    );

    // Notify parent of resolved count changes
    useEffect(() => {
      onResolvedCountChange?.(historyItems.length);
    }, [historyItems.length, onResolvedCountChange]);

    // Notify parent of loading state changes
    useEffect(() => {
      onLoadingStateChange?.(isLoadingYears);
    }, [isLoadingYears, onLoadingStateChange]);

    // Filter out header events for utility functions
    const nonHeaderMergedEvents = useMemo(
      () => mergedEvents.filter((e): e is ItemEvent => !e.header),
      [mergedEvents],
    );

    // Filter out hidden accounts for chart display
    const visibleEvents = useMemo(() => {
      if (hiddenAccountIds.length === 0) return nonHeaderMergedEvents;
      return nonHeaderMergedEvents.filter((event) => {
        const accountId = event.item?.account?.id || event.item?.act;
        return !accountId || !hiddenAccountIds.includes(accountId);
      });
    }, [nonHeaderMergedEvents, hiddenAccountIds]);

    // Notify parent of date range changes (dateRangeText comes from useCashFlowPeriod)
    useEffect(() => {
      onDateRangeChange?.(dateRangeText);
    }, [dateRangeText, onDateRangeChange]);

    // Fetch earliest history date for navigation bounds (single API call per budget)
    // Also updates locally if historyItems contains an earlier date than what was fetched
    const { earliestHistoryDate } = useHistoryDateRange(
      budgetTrackerService,
      historyItems,
    );

    // Use shared hook for navigation state calculation
    useCashFlowNavigation({
      itemEvents,
      mergedEvents: nonHeaderMergedEvents,
      categories,
      selectedPeriod,
      periodOffset,
      payPeriodIncomeDates,
      earliestHistoryDate,
      onNavigationStateChange,
    });

    // Clear selection when period or offset changes
    useEffect(() => {
      setSelectedNode(null);
      onSelectionChange?.(null);
    }, [selectedPeriod, periodOffset, onSelectionChange]);

    // Reset bar chart animation ref when structural changes occur (period, offset)
    // This ensures the initial animation plays when navigating periods,
    // but NOT when just resolving an event (which only changes fromHistory flag)
    useEffect(() => {
      hasAnimatedBarChartRef.current = false;
    }, [selectedPeriod, periodOffset]);

    // Process data
    const { chartData, summaryStats, allIncomeEvents, allExpenseEvents } =
      useMemo(() => {
        // Pass pre-calculated date range to ensure consistent period boundaries
        // Use visibleEvents (filtered by hidden accounts) for chart display
        const { dailyData, periodStart, periodEnd } = getEventsForPeriod(
          visibleEvents,
          categories,
          currency,
          selectedPeriod,
          periodOffset,
          periodDateRange,
        );

        const aggregatedData = aggregatePeriodData(
          dailyData,
          periodStart,
          periodEnd,
          selectedPeriod,
        );

        // Build a map of period label -> events by using dailyData and aggregatedData
        const eventsByPeriod = new Map<
          string,
          { income: ItemEvent[]; expense: ItemEvent[] }
        >();

        // Initialize all periods in the map
        aggregatedData.forEach((period) => {
          eventsByPeriod.set(period.label, { income: [], expense: [] });
        });

        // Group events from dailyData into aggregated periods
        const dailyDataArray = Array.from(dailyData.values());

        dailyDataArray.forEach((dayData) => {
          // Normalize to local noon for consistent comparison with aggregated periods
          // (history items come from backend as noon UTC, but periods use local noon)
          const normalizedDayDate = DateUtils.toDateAtNoon(dayData.date);
          const dayTime = normalizedDayDate.getTime();

          // Find which aggregated period this day belongs to
          for (const period of aggregatedData) {
            // Use <= for endDate to include single-day periods where startDate === endDate
            if (
              dayTime >= period.startDate.getTime() &&
              dayTime <= period.endDate.getTime()
            ) {
              const periodEvents = eventsByPeriod.get(period.label)!;

              // Categorize each event from this day
              // Skip deleted events (status 'D') - they should not appear in the chart
              dayData.events.forEach((event) => {
                if (event.sts === ItemEventStatus.Deleted) {
                  return; // Skip deleted events
                }

                const catId = event.item?.cat || event.item?.category?.id;
                const category =
                  event.item?.category ||
                  categories.find((c) => c.id === catId);
                const categoryType = category?.typ;

                if (categoryType === 'I') {
                  periodEvents.income.push(event);
                } else if (categoryType === 'E') {
                  periodEvents.expense.push(event);
                }
              });
              break; // Day can only belong to one period
            }
          }
        });

        // Create chart data points using the pre-grouped events
        const data: ChartDataPoint[] = aggregatedData.map((item) => {
          const periodData = eventsByPeriod.get(item.label) || {
            income: [],
            expense: [],
          };

          return {
            label: item.label,
            date: item.startDate,
            income: item.income,
            expense: item.expense,
            net: item.net,
            incomeEvents: periodData.income,
            expenseEvents: periodData.expense,
          };
        });

        const totalIncome = aggregatedData.reduce(
          (sum, item) => sum + item.income,
          0,
        );
        const totalExpense = aggregatedData.reduce(
          (sum, item) => sum + item.expense,
          0,
        );
        const netFlow = totalIncome - totalExpense;

        // Collect all events for the current period from the already-grouped data
        const allIncome: ItemEvent[] = [];
        const allExpense: ItemEvent[] = [];

        eventsByPeriod.forEach((periodData) => {
          allIncome.push(...periodData.income);
          allExpense.push(...periodData.expense);
        });

        return {
          chartData: data,
          summaryStats: {
            totalIncome,
            totalExpense,
            netFlow,
          },
          allIncomeEvents: allIncome,
          allExpenseEvents: allExpense,
        };
      }, [
        visibleEvents,
        categories,
        currency,
        selectedPeriod,
        periodOffset,
        periodDateRange,
      ]);

    // Compute stacked bar data from chartData for bar chart mode
    // When normalizeBarHeights is enabled:
    // 1. Total bar height = sqrt(total) - ensures $800 > $755 regardless of segment count
    // 2. Segment distribution uses sqrt-weighting - smaller segments get more visual space
    // 3. Outlier bars are capped at 4× median to prevent one large bar from dominating
    const stackedChartData = useMemo((): StackedChartDataPoint[] => {
      // First pass: calculate all raw scaled totals to determine cap
      const preProcessed = chartData.map((dataPoint) => {
        // Sort ascending by amount so largest ends up at top of bar (in jagged area if capped)
        const sortedIncome = [...dataPoint.incomeEvents].sort((a, b) => {
          const amountCompare = Math.abs(a.effAmt) - Math.abs(b.effAmt);
          if (amountCompare !== 0) return amountCompare;
          const aKey = `${a.item?.id ?? ''}_${a.pos ?? 0}`;
          const bKey = `${b.item?.id ?? ''}_${b.pos ?? 0}`;
          return aKey.localeCompare(bKey);
        });
        const sortedExpense = [...dataPoint.expenseEvents].sort((a, b) => {
          const amountCompare = Math.abs(a.effAmt) - Math.abs(b.effAmt);
          if (amountCompare !== 0) return amountCompare;
          const aKey = `${a.item?.id ?? ''}_${a.pos ?? 0}`;
          const bKey = `${b.item?.id ?? ''}_${b.pos ?? 0}`;
          return aKey.localeCompare(bKey);
        });

        const incomeAmounts = sortedIncome.map((e) =>
          NumberUtils.currencyToMajorUnits(Math.abs(e.effAmt), currency),
        );
        const expenseAmounts = sortedExpense.map((e) =>
          NumberUtils.currencyToMajorUnits(Math.abs(e.effAmt), currency),
        );

        const rawIncomeTotal = incomeAmounts.reduce((sum, amt) => sum + amt, 0);
        const rawExpenseTotal = expenseAmounts.reduce(
          (sum, amt) => sum + amt,
          0,
        );
        const rawScaledIncome = normalizeBarHeights
          ? sqrtScale(rawIncomeTotal)
          : rawIncomeTotal;
        const rawScaledExpense = normalizeBarHeights
          ? sqrtScale(rawExpenseTotal)
          : rawExpenseTotal;
        // Net is signed (can be negative) - scale uses sqrtScaleSigned
        const rawScaledNet = normalizeBarHeights
          ? sqrtScaleSigned(dataPoint.net)
          : dataPoint.net;

        return {
          dataPoint,
          sortedIncome,
          sortedExpense,
          incomeAmounts,
          expenseAmounts,
          rawIncomeTotal,
          rawExpenseTotal,
          rawScaledIncome,
          rawScaledExpense,
          rawScaledNet,
        };
      });

      // Calculate cap based on median × 4 (only when normalized and enough data points)
      // Use INDIVIDUAL event amounts, not period totals, to get a meaningful median
      const scaledCap = normalizeBarHeights
        ? calculateOutlierCap(
            preProcessed.flatMap((p) => [
              ...p.incomeAmounts,
              ...p.expenseAmounts,
            ]),
          )
        : Infinity;

      // Calculate SEPARATE cap for trend line based on PERIOD NET values
      // This is critical for yearly periods where individual transactions are small
      // but period totals (net = income - expense) are much larger.
      // Without this, all yearly nets would be capped to the same small value,
      // making the trend line appear flat even with varying net values.
      const netCap = normalizeBarHeights
        ? calculateOutlierCap(
            preProcessed.map((p) => Math.abs(p.dataPoint.net)),
          )
        : Infinity;

      // Second pass: apply cap and build stacks
      return preProcessed.map(
        ({
          dataPoint,
          sortedIncome,
          sortedExpense,
          incomeAmounts,
          expenseAmounts,
          rawIncomeTotal,
          rawExpenseTotal,
          rawScaledIncome,
          rawScaledExpense,
          rawScaledNet,
        }) => {
          const isIncomeCapped = rawScaledIncome > scaledCap;
          const isExpenseCapped = rawScaledExpense > scaledCap;
          const scaledIncomeTotal = Math.min(rawScaledIncome, scaledCap);
          const scaledExpenseTotal = Math.min(rawScaledExpense, scaledCap);
          // Cap net values using netCap (based on period nets, not individual transactions)
          // This ensures the trend line shows relative differences even for yearly periods
          const isNetCapped = Math.abs(rawScaledNet) > netCap;
          const scaledNet =
            rawScaledNet >= 0
              ? Math.min(rawScaledNet, netCap)
              : Math.max(rawScaledNet, -netCap);

          // Build income stack - capped sqrt-weighted distribution when normalized
          const incomeWeights = normalizeBarHeights
            ? calculateCappedSqrtWeights(incomeAmounts)
            : incomeAmounts.map((amt) =>
                rawIncomeTotal > 0 ? amt / rawIncomeTotal : 0,
              );
          let yAccumulator = 0;
          const incomeStack: StackSegment[] = sortedIncome.map((event, i) => {
            const amount = incomeAmounts[i];
            const visualHeight = incomeWeights[i] * scaledIncomeTotal;
            const segment: StackSegment = {
              eventId: event.id,
              stableKey: `${event.item?.id ?? ''}_${event.pos ?? 0}`,
              amount,
              yStart: yAccumulator,
              yEnd: yAccumulator + visualHeight,
              fromHistory: event.fromHistory ?? false,
              isDeleted: event.sts === ItemEventStatus.Deleted,
              event,
            };
            yAccumulator += visualHeight;
            return segment;
          });

          // Build expense stack - capped sqrt-weighted distribution when normalized
          const expenseWeights = normalizeBarHeights
            ? calculateCappedSqrtWeights(expenseAmounts)
            : expenseAmounts.map((amt) =>
                rawExpenseTotal > 0 ? amt / rawExpenseTotal : 0,
              );
          yAccumulator = 0;
          const expenseStack: StackSegment[] = sortedExpense.map((event, i) => {
            const amount = expenseAmounts[i];
            const visualHeight = expenseWeights[i] * scaledExpenseTotal;
            const segment: StackSegment = {
              eventId: event.id,
              stableKey: `${event.item?.id ?? ''}_${event.pos ?? 0}`,
              amount,
              yStart: yAccumulator,
              yEnd: yAccumulator + visualHeight,
              fromHistory: event.fromHistory ?? false,
              isDeleted: event.sts === ItemEventStatus.Deleted,
              event,
            };
            yAccumulator += visualHeight;
            return segment;
          });

          return {
            ...dataPoint,
            incomeStack,
            expenseStack,
            scaledIncomeTotal,
            scaledExpenseTotal,
            scaledNet,
            rawScaledIncomeTotal: rawScaledIncome,
            rawScaledExpenseTotal: rawScaledExpense,
            rawScaledNet,
            isIncomeCapped,
            isExpenseCapped,
            isNetCapped,
          };
        },
      );
    }, [chartData, currency, normalizeBarHeights]);

    // Double-click handler for legend items
    // When showing individual events, open ItemEvent Edit; otherwise open Item Edit
    const handleLegendDoubleClick = useCallback(
      (legendItem: TreeLegendItem) => {
        // Handle account items - open AccountEditModal
        // Format: account-{accountId}
        if (legendItem.id.startsWith('account-')) {
          const accountId = legendItem.id.replace('account-', '');
          const account = accounts.find((a) => a.id === accountId);
          if (account) {
            setEditingAccount(account);
          } else {
            presentInfo('This account no longer exists or has been renamed.');
          }
          return;
        }

        // Handle category items - open CategoryEditModal
        // Format: {accountId}__category__{categoryId}
        if (legendItem.id.includes('__category__')) {
          const categoryId = legendItem.id.split('__category__')[1];
          const category = categories.find((c) => c.id === categoryId);
          if (category) {
            setEditingCategory(category);
          } else {
            presentInfo('This category no longer exists or has been renamed.');
          }
          return;
        }

        const allEvents = [...allIncomeEvents, ...allExpenseEvents];

        // Check if this is an individual event child (has isEvent metadata)
        // Format: {accountId}__{categoryId}__item__{eventIds}__event__{eventId}
        if (legendItem.metadata?.isEvent) {
          // Extract event ID from hierarchical format
          const eventId = legendItem.id.includes('__event__')
            ? legendItem.id.split('__event__')[1]
            : legendItem.id;
          const event = allEvents.find((e) => e.id === eventId);
          if (event) {
            // History-derived events should open HistoryViewModal instead of ItemEventEditModal
            if (event.fromHistory) {
              // Use historyId (database UUID) from cache lookup
              if (event.historyId) {
                setViewingHistoryEventId(event.historyId);
              } else {
                // History item not yet in cache - show info message
                presentInfo('Please wait, the item is still being saved...');
              }
            } else {
              // Validate event has required data for editing/resolving
              if (!event.schId) {
                console.error(
                  '[D3CashFlowChart] Cannot edit event from legend: missing schId',
                  {
                    eventId: event.id,
                    itemId: event.item?.id,
                    pos: event.pos,
                  },
                );
                return;
              }
              // Select the item event in the service before opening the modal
              // This is required for operations like resolve to work correctly
              budgetTrackerService.selectItemEvent(event);
              setEditingItemEvent(event);
            }
          }
          return;
        }

        // This is an item - extract event IDs from hierarchical format
        // Format: {accountId}__{categoryId}__item__{eventId1},{eventId2},...
        if (legendItem.id.includes('__item__')) {
          const itemPart = legendItem.id.split('__item__')[1];
          const eventIds = itemPart ? itemPart.split(',') : [];
          const firstEventId = eventIds[0];
          const event = allEvents.find((e) => e.id === firstEventId);

          if (event?.item?.id) {
            // Find full item with schedule data
            const fullItem = fullItems.find((i) => i.id === event.item?.id);
            setEditingItem(fullItem || (event.item as Item));
          }
        }
      },
      [
        allIncomeEvents,
        allExpenseEvents,
        accounts,
        categories,
        fullItems,
        budgetTrackerService,
        presentInfo,
      ],
    );

    // Click handler for chart background (deselect)
    const handleBackgroundClick = useCallback(() => {
      setSelectedNode(null);
      onSelectionChange?.(null);
    }, [onSelectionChange]);

    // Single-click handler for bar chart segment selection
    const handleBarSegmentClick = useCallback(
      (
        event: MouseEvent,
        segment: StackSegment,
        _dataPoint: StackedChartDataPoint,
      ) => {
        event.stopPropagation();

        // Build selection object
        const selection: SankeySelection = {
          type: 'itemEvent',
          id: segment.eventId,
          nodeId: segment.eventId,
          entity: segment.event,
        };

        setSelectedNode(selection);
        onSelectionChange?.(selection);
      },
      [onSelectionChange],
    );

    // Double-click handler for bar chart segments (opens edit modal)
    const handleBarSegmentDoubleClick = useCallback(
      (event: MouseEvent, segment: StackSegment) => {
        event.stopPropagation();

        // For yearly/quarterly periods, show info modal instead of edit modal
        // (bars show totals, not individual events)
        if (selectedPeriod === 'yearly' || selectedPeriod === 'quarterly') {
          setIsAggregatedPeriodInfoOpen(true);
          return;
        }

        // Set selection BEFORE opening modal (iOS fix)
        const selection: SankeySelection = {
          type: 'itemEvent',
          id: segment.eventId,
          nodeId: segment.eventId,
          entity: segment.event,
        };
        setSelectedNode(selection);
        onSelectionChange?.(selection);

        // Open appropriate modal
        if (segment.fromHistory) {
          // History-derived events should open HistoryViewModal
          if (segment.event.historyId) {
            setViewingHistoryEventId(segment.event.historyId);
          } else {
            // History item not yet in cache - show info message
            presentInfo('Please wait, the item is still being saved...');
          }
        } else {
          // Validate event has required data for editing/resolving
          if (!segment.event.schId) {
            console.error(
              '[D3CashFlowChart] Cannot edit bar segment event: missing schId',
              {
                eventId: segment.event.id,
                itemId: segment.event.item?.id,
                pos: segment.event.pos,
              },
            );
            return;
          }
          // Select the item event in the service before opening the modal
          budgetTrackerService.selectItemEvent(segment.event);
          setEditingItemEvent(segment.event);
        }
      },
      [onSelectionChange, budgetTrackerService, presentInfo, selectedPeriod],
    );

    // Expose deselect method to parent via ref
    useImperativeHandle(
      ref,
      () => ({
        deselect: handleBackgroundClick,
      }),
      [handleBackgroundClick],
    );

    // Handle legend clicks - select the corresponding bar segment
    const handleBarLegendClick = useCallback(
      (legendItem: TreeLegendItem | null) => {
        if (!legendItem) {
          // Background click - deselect
          setSelectedNode(null);
          setHoveredSegmentId(null);
          onSelectionChange?.(null);
          return;
        }

        const allEvents = [...allIncomeEvents, ...allExpenseEvents];

        // Check if this is an individual event
        // Format: "accountId__categoryId__item__eventIds__event__eventId"
        if (legendItem.metadata?.isEvent) {
          // Extract event ID from hierarchical format
          const eventId = legendItem.id.includes('__event__')
            ? legendItem.id.split('__event__')[1]
            : legendItem.id;
          const event = allEvents.find((e) => e.id === eventId);
          if (event) {
            const selection: SankeySelection = {
              type: 'itemEvent',
              id: event.id,
              nodeId: event.id,
              legendId: legendItem.id,
              entity: event,
            };
            setSelectedNode(selection);
            setHoveredSegmentId(event.id);
            onSelectionChange?.(selection);
          }
        } else {
          // Grouped item - extract event IDs from hierarchical format
          // Format: "accountId__categoryId__item__eventId1,eventId2,..."
          let eventIds: string[];
          if (legendItem.id.includes('__item__')) {
            const itemPart = legendItem.id.split('__item__')[1];
            eventIds = itemPart ? itemPart.split(',') : [];
          } else {
            // Legacy format fallback
            eventIds = legendItem.id.split(',');
          }
          const firstEventId = eventIds[0];
          const event = allEvents.find((e) => e.id === firstEventId);

          if (event) {
            const selection: SankeySelection = {
              type: 'itemEvent',
              id: event.id,
              nodeId: event.id,
              legendId: legendItem.id,
              entity: event,
            };
            setSelectedNode(selection);
            setHoveredSegmentId(event.id);
            onSelectionChange?.(selection);
          }
        }
      },
      [allIncomeEvents, allExpenseEvents, onSelectionChange],
    );

    // Chart colors from theme - use direct theme colors for consistency with other charts
    const chartColors = useMemo(() => {
      const variant = isDark
        ? customTheme.themeData?.dark
        : customTheme.themeData?.light;
      const colors = variant?.colors;
      return {
        income: colors?.success || '#22c55e',
        expense: colors?.danger || '#ef4444',
        net: palette.pal.length > 1 ? palette.pal[1] : '#3b82f6',
        disabled: palette.dis,
      };
    }, [customTheme.themeData, isDark, palette]);

    // Legend items grouped by account, with items sorted by type then name
    // Legend items grouped by account → category → item → event
    const legendItems = useMemo<TreeLegendItem[]>(() => {
      const incomeColor = chartColors.income;
      const expenseColor = chartColors.expense;
      const transferColor = '#6b7280'; // gray-500 (neutral)
      const accountColors = palette.pal.slice(0, 4);

      // Format date for individual event display
      const formatEventDate = (date: Date) => {
        return date.toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
        });
      };

      // Get color based on category type
      const getTypeColor = (categoryType: string | undefined) => {
        if (categoryType === 'I') return incomeColor;
        if (categoryType === 'T') return transferColor;
        return expenseColor; // Default to expense for 'E' or unknown
      };

      // Type sort order: Income (I) first, Transfer (T) second, Expense (E) last
      const getTypeSortOrder = (categoryType: string | undefined) => {
        if (categoryType === 'I') return 0;
        if (categoryType === 'T') return 1;
        return 2; // Expense or unknown
      };

      // Nested structure: Account → Category → Item → Events
      type ItemData = {
        total: number;
        ids: string[];
        events: ItemEvent[];
        isIncome: boolean;
      };
      type CategoryData = {
        categoryName: string;
        categoryType: string | undefined;
        items: Map<string, ItemData>;
      };
      type AccountData = {
        accountName: string;
        categories: Map<string, CategoryData>;
      };

      const allEvents = [...allIncomeEvents, ...allExpenseEvents];
      const eventsByAccount = new Map<string, AccountData>();

      allEvents.forEach((event) => {
        const accountId =
          event.item?.account?.id || event.item?.act || 'unknown';
        const accountName =
          event.item?.account?.nm ||
          accounts.find((a) => a.id === accountId)?.nm ||
          'Unknown Account';
        const categoryId =
          event.item?.category?.id || event.item?.cat || 'unknown';
        const categoryName =
          event.item?.category?.nm ||
          categories.find((c) => c.id === categoryId)?.nm ||
          'Unknown Category';
        const categoryType = event.item?.category?.typ;
        const itemName = event.item?.nm || 'Unknown';
        const isIncome = allIncomeEvents.includes(event);

        // Initialize account
        if (!eventsByAccount.has(accountId)) {
          eventsByAccount.set(accountId, {
            accountName,
            categories: new Map(),
          });
        }
        const accountData = eventsByAccount.get(accountId)!;

        // Initialize category within account
        if (!accountData.categories.has(categoryId)) {
          accountData.categories.set(categoryId, {
            categoryName,
            categoryType,
            items: new Map(),
          });
        }
        const categoryData = accountData.categories.get(categoryId)!;

        // Initialize item within category
        if (!categoryData.items.has(itemName)) {
          categoryData.items.set(itemName, {
            total: 0,
            ids: [],
            events: [],
            isIncome,
          });
        }
        const itemData = categoryData.items.get(itemName)!;
        itemData.total += event.effAmt || 0;
        itemData.ids.push(event.id);
        itemData.events.push(event);
      });

      // Build legend items for each account
      const items: TreeLegendItem[] = [];
      let accountColorIndex = 0;

      // Sort accounts by name
      const sortedAccountIds = Array.from(eventsByAccount.keys()).sort(
        (a, b) => {
          const accountA = accounts.find((acc) => acc.id === a);
          const accountB = accounts.find((acc) => acc.id === b);
          return (accountA?.nm || 'Unknown').localeCompare(
            accountB?.nm || 'Unknown',
          );
        },
      );

      sortedAccountIds.forEach((accountId) => {
        const account = accounts.find((a) => a.id === accountId);
        const accountName = account?.nm || 'Unknown Account';
        const accountColor =
          accountColors[accountColorIndex % accountColors.length];
        accountColorIndex++;

        const accountData = eventsByAccount.get(accountId)!;
        let accountTotal = 0;

        // Sort categories by type (Income, Transfer, Expense) then by name
        const sortedCategoryIds = Array.from(
          accountData.categories.keys(),
        ).sort((a, b) => {
          const catDataA = accountData.categories.get(a)!;
          const catDataB = accountData.categories.get(b)!;
          const typeOrderA = getTypeSortOrder(catDataA.categoryType);
          const typeOrderB = getTypeSortOrder(catDataB.categoryType);
          if (typeOrderA !== typeOrderB) return typeOrderA - typeOrderB;
          return catDataA.categoryName.localeCompare(catDataB.categoryName);
        });

        // Build category children
        const categoryChildren: TreeLegendItem[] = sortedCategoryIds.map(
          (categoryId) => {
            const categoryData = accountData.categories.get(categoryId)!;
            const categoryColor = getTypeColor(categoryData.categoryType);
            let categoryTotal = 0;
            const isIncome = categoryData.categoryType === 'I';

            // Sort items alphabetically by name
            const sortedItemNames = Array.from(categoryData.items.keys()).sort(
              (a, b) => a.localeCompare(b),
            );

            // Build item children with unique IDs (prefixed with account and category)
            const itemChildren: TreeLegendItem[] = sortedItemNames.map(
              (itemName) => {
                const data = categoryData.items.get(itemName)!;
                categoryTotal += data.isIncome ? data.total : -data.total;

                const itemId = `${accountId}__${categoryId}__item__${data.ids.join(',')}`;
                const item: TreeLegendItem = {
                  id: itemId,
                  name: itemName,
                  value: data.total,
                  color: categoryColor,
                  metadata: {
                    isIncome: data.isIncome,
                    categoryType: categoryData.categoryType,
                  },
                };

                // Always show individual events in bar chart legend
                item.children = data.events
                  .sort((a, b) => a.payOn.getTime() - b.payOn.getTime())
                  .map((event) => {
                    const isPaid =
                      event.sts === ItemEventStatus.Paid ||
                      event.sts === ItemEventStatus.Resolved;
                    return {
                      id: `${itemId}__event__${event.id}`,
                      name: `${formatEventDate(event.payOn)}${isPaid ? ' ✓' : ''}`,
                      value: event.effAmt || 0,
                      // Use normal color - TreeLegend adds stripes for fromHistory items
                      color: categoryColor,
                      metadata: {
                        isEvent: true,
                        isIncome: data.isIncome,
                        fromHistory: event.fromHistory,
                      },
                    };
                  });

                return item;
              },
            );

            accountTotal += categoryTotal;

            return {
              id: `${accountId}__category__${categoryId}`,
              name: categoryData.categoryName,
              value: categoryTotal,
              color: categoryColor,
              children: itemChildren,
              metadata: {
                isCategory: true,
                isIncome,
              },
            };
          },
        );

        items.push({
          id: `account-${accountId}`,
          name: accountName,
          value: accountTotal,
          color: accountColor,
          children: categoryChildren,
          metadata: { isAccount: true },
        });
      });

      return items;
    }, [
      allIncomeEvents,
      allExpenseEvents,
      accounts,
      categories,
      chartColors,
      palette.pal,
    ]);

    // Render chart
    useEffect(() => {
      const dimensions = dimensionsRef.current;
      if (!svgElement || dimensions.width === 0) {
        return;
      }

      const svg = select(svgElement);

      if (!chartData.length) {
        svg.selectAll('*').remove();
        if (yAxisSvgRef.current) {
          select(yAxisSvgRef.current).selectAll('*').remove();
        }
        return;
      }

      // TEMPORARY: Disable all animations to diagnose positioning bug
      // TODO: Remove this line after fixing the issue
      hasAnimatedBarChartRef.current = true;

      // Bar chart rendering
      // Use theme colors from chartColors useMemo
      const incomeBarColor = chartColors.income;
      const expenseBarColor = chartColors.expense;
      const netLineColor = chartColors.net;

      const isMobileView = dimensions.width < 768;

      // Calculate required width based on number of data points
      // Need enough space for two bar labels (e.g., "$800.00" ~60px each) without overlap
      // With scaleBand padding of 0.3, actual bar space is 70% of group width
      // For 60px bars: (60*2 + 4gap) / 0.7 = 177px minimum per group
      const MIN_GROUP_WIDTH = 180; // Minimum width per group (two bars + gap + label space)
      const numGroups = chartData.length;
      const totalRequiredWidth = numGroups * MIN_GROUP_WIDTH;

      // Available width for chart content (excluding fixed Y-axis)
      const availableWidth = dimensions.width - yAxisWidth;

      // Use either available width or calculated width (whichever is larger)
      const chartContentWidth = Math.max(availableWidth, totalRequiredWidth);

      // Margins for scrollable chart (no left margin - Y-axis is separate)
      const margins = {
        top: 30,
        right: isMobileView ? 10 : 20,
        bottom: 90,
        left: 0,
      };

      const dims = calculateDimensions(
        chartContentWidth,
        dimensions.height,
        margins,
      );

      // Update SVG width ref (used by D3 effect; SVG element uses calculatedSvgWidth from render)
      svgWidthRef.current = chartContentWidth;

      // Track if this is a data-only update (for preventing animations and flicker)
      const isDataUpdate = hasAnimatedBarChartRef.current;

      // Only clear on initial render - data updates use D3 data joins to update in place
      if (!isDataUpdate) {
        svg.selectAll('*').remove();
      }

      // Attach background click handler to SVG (like Sankey does)
      // Segments call stopPropagation() so this only fires on empty space
      svg.on('click', () => {
        handleBackgroundClick();
      });

      // Create or update defs for stripe pattern (resolved events)
      // Use selectAll/data/join pattern to avoid duplicates on updates
      const defs = svg.selectAll('defs').data([null]).join('defs');
      const stripePattern = defs
        .selectAll('#cashflow-resolved-stripes')
        .data([null])
        .join('pattern')
        .attr('id', 'cashflow-resolved-stripes')
        .attr('patternUnits', 'userSpaceOnUse')
        .attr('width', 6)
        .attr('height', 6)
        .attr('patternTransform', 'rotate(45)');

      // Clear pattern children and recreate (simpler than individual joins)
      stripePattern.selectAll('*').remove();

      // Transparent background (shows underlying fill)
      stripePattern
        .append('rect')
        .attr('width', 6)
        .attr('height', 6)
        .attr('fill', 'transparent');

      // Theme-adaptive stripe color
      const stripeColor = isDark
        ? 'rgba(255, 255, 255, 0.4)'
        : 'rgba(0, 0, 0, 0.15)';
      stripePattern
        .append('rect')
        .attr('width', 2)
        .attr('height', 6)
        .attr('fill', stripeColor);

      // Create cross-hatch pattern for deleted events (X pattern - stripes in both directions)
      const crossHatchPattern = defs
        .selectAll('#cashflow-deleted-crosshatch')
        .data([null])
        .join('pattern')
        .attr('id', 'cashflow-deleted-crosshatch')
        .attr('patternUnits', 'userSpaceOnUse')
        .attr('width', 8)
        .attr('height', 8);

      // Clear pattern children and recreate
      crossHatchPattern.selectAll('*').remove();

      // Transparent background (shows underlying fill)
      crossHatchPattern
        .append('rect')
        .attr('width', 8)
        .attr('height', 8)
        .attr('fill', 'transparent');

      // First diagonal (top-left to bottom-right)
      crossHatchPattern
        .append('line')
        .attr('x1', 0)
        .attr('y1', 0)
        .attr('x2', 8)
        .attr('y2', 8)
        .attr('stroke', stripeColor)
        .attr('stroke-width', 1.5);

      // Second diagonal (top-right to bottom-left)
      crossHatchPattern
        .append('line')
        .attr('x1', 8)
        .attr('y1', 0)
        .attr('x2', 0)
        .attr('y2', 8)
        .attr('stroke', stripeColor)
        .attr('stroke-width', 1.5);

      // Helper to create clip-path with jagged top edge for capped bars
      // Returns a rectangle path with zigzag top edge
      const createJaggedClipPath = (
        width: number,
        height: number,
        teethHeight: number,
        teethCount: number,
      ): string => {
        const teethWidth = width / teethCount;
        // Start at bottom-left, go up to jagged edge start
        let path = `M 0 ${height}`;
        // Up the left side to the jagged edge
        path += ` L 0 ${teethHeight}`;
        // Zigzag across the top
        for (let i = 0; i < teethCount; i++) {
          const x1 = i * teethWidth + teethWidth / 2;
          const x2 = (i + 1) * teethWidth;
          path += ` L ${x1} 0 L ${x2} ${teethHeight}`;
        }
        // Down the right side
        path += ` L ${width} ${height}`;
        // Close the path
        path += ' Z';
        return path;
      };

      // Helper to create rectangle path with only top corners rounded
      // Returns a path string for use with SVG path element
      const createTopRoundedRectPath = (
        x: number,
        y: number,
        width: number,
        height: number,
        radius: number,
      ): string => {
        // Ensure radius doesn't exceed half the width or height
        const r = Math.min(radius, width / 2, height / 2);
        // Start at bottom-left, draw counter-clockwise
        return `M ${x} ${y + height}
                L ${x} ${y + r}
                Q ${x} ${y} ${x + r} ${y}
                L ${x + width - r} ${y}
                Q ${x + width} ${y} ${x + width} ${y + r}
                L ${x + width} ${y + height}
                Z`;
      };

      // Create scales
      // Band scale for bars (discrete positioning)
      const xBandScale = scaleBand()
        .domain(chartData.map((d) => d.label))
        .range([0, dims.innerWidth])
        .padding(0.3);

      // Calculate Y-axis domain using CAPPED values (bars and trend line use capped positions)
      // When normalized, the Y-axis is hidden since sqrt+capping makes dollar labels misleading
      const maxPositive = Math.max(
        ...stackedChartData.map((d) =>
          Math.max(
            d.scaledIncomeTotal,
            d.scaledExpenseTotal,
            d.scaledNet > 0 ? d.scaledNet : 0,
          ),
        ),
      );
      const minNegative = Math.min(
        ...stackedChartData.map((d) => (d.scaledNet < 0 ? d.scaledNet : 0)),
        0, // Always include zero
      );

      // Add 15% padding on both ends for visual breathing room
      const yScale = createLinearScale(
        [minNegative * 1.15, maxPositive * 1.15],
        [dims.innerHeight, 0],
      );

      // Create or update chart group using data join pattern
      const g = svg
        .selectAll('g.chart-content')
        .data([null])
        .join('g')
        .attr('class', 'chart-content')
        .attr('transform', `translate(${dims.marginLeft},${dims.marginTop})`);

      // Add grid lines using data join
      const gridGroup = g
        .selectAll('g.grid')
        .data([null])
        .join('g')
        .attr('class', 'grid');

      gridGroup
        .selectAll('line')
        .data(yScale.ticks())
        .join('line')
        .attr('x1', 0)
        .attr('x2', dims.innerWidth)
        .attr('y1', (d) => yScale(d))
        .attr('y2', (d) => yScale(d))
        .attr('stroke', 'var(--ion-color-light)')
        .attr('stroke-dasharray', '3,3')
        .attr('stroke-width', 1);

      // Add zero line using data join
      g.selectAll('line.zero-line')
        .data([null])
        .join('line')
        .attr('class', 'zero-line')
        .attr('x1', 0)
        .attr('x2', dims.innerWidth)
        .attr('y1', yScale(0))
        .attr('y2', yScale(0))
        .attr('stroke', 'var(--ion-color-medium)')
        .attr('stroke-width', 2);

      // Calculate bar width from band scale
      const bandWidth = xBandScale.bandwidth();
      const barWidth = bandWidth / 2;
      const barGap = 4;

      // Create groups for each period's bars (stacked segments) using data join
      const periodGroups = g
        .selectAll('.period-group')
        .data(stackedChartData, (d) => (d as StackedChartDataPoint).label)
        .join('g')
        .attr('class', 'period-group')
        .attr('transform', (d) => {
          const x = xBandScale(d.label) ?? 0;
          return `translate(${x}, 0)`;
        });

      // Draw stacked segments within each period group
      periodGroups.each(function (dataPoint, periodIndex) {
        const group = select(this);
        const incomeX = (bandWidth - 2 * barWidth - barGap) / 2;
        const expenseX = incomeX + barWidth + barGap;

        // Add placeholder rectangles for empty income/expense bars
        // Income placeholder (shown when no income)
        group
          .selectAll('.placeholder-income')
          .data(dataPoint.income === 0 ? [dataPoint] : [])
          .join('rect')
          .attr('class', 'placeholder-income')
          .attr('x', incomeX)
          .attr('width', barWidth)
          .attr('y', yScale(0) - 8)
          .attr('height', 8)
          .attr('fill', 'none')
          .attr('stroke', '#888')
          .attr('stroke-width', 1)
          .attr('stroke-dasharray', '3,2')
          .attr('rx', 2)
          .attr('ry', 2);

        // Expense placeholder (shown when no expense)
        group
          .selectAll('.placeholder-expense')
          .data(dataPoint.expense === 0 ? [dataPoint] : [])
          .join('rect')
          .attr('class', 'placeholder-expense')
          .attr('x', expenseX)
          .attr('width', barWidth)
          .attr('y', yScale(0) - 8)
          .attr('height', 8)
          .attr('fill', 'none')
          .attr('stroke', '#888')
          .attr('stroke-width', 1)
          .attr('stroke-dasharray', '3,2')
          .attr('rx', 2)
          .attr('ry', 2);

        // For yearly/quarterly periods, show solid bars without individual event segments
        // (too many events to display meaningfully)
        const isAggregatedPeriod =
          selectedPeriod === 'yearly' || selectedPeriod === 'quarterly';
        const displayIncomeStack: StackSegment[] = isAggregatedPeriod
          ? dataPoint.scaledIncomeTotal > 0
            ? [
                {
                  stableKey: `income-total-${periodIndex}`,
                  eventId: '',
                  amount: dataPoint.income,
                  yStart: 0,
                  yEnd: dataPoint.scaledIncomeTotal,
                  fromHistory: false,
                  isDeleted: false,
                  event: dataPoint.incomeEvents[0] || null,
                },
              ]
            : []
          : dataPoint.incomeStack;
        const displayExpenseStack: StackSegment[] = isAggregatedPeriod
          ? dataPoint.scaledExpenseTotal > 0
            ? [
                {
                  stableKey: `expense-total-${periodIndex}`,
                  eventId: '',
                  amount: dataPoint.expense,
                  yStart: 0,
                  yEnd: dataPoint.scaledExpenseTotal,
                  fromHistory: false,
                  isDeleted: false,
                  event: dataPoint.expenseEvents[0] || null,
                },
              ]
            : []
          : dataPoint.expenseStack;

        // Create clip-path for bar corners
        // - Capped bars get jagged top edge
        // - Non-capped bars get rounded top corners only (not bottom)
        const jaggedTeethHeight = 6;
        const jaggedTeethCount = Math.max(3, Math.floor(barWidth / 12));
        const cornerRadius = 4;
        const incomeClipId = `clip-income-${periodIndex}`;
        const expenseClipId = `clip-expense-${periodIndex}`;

        // Create/update clip paths in defs for income bar
        if (dataPoint.scaledIncomeTotal > 0) {
          const barTop = yScale(dataPoint.scaledIncomeTotal);
          const barBottom = yScale(0) - 1; // Account for 1px baseline gap
          const barHeight = barBottom - barTop;

          const clipPath = defs
            .selectAll(`#${incomeClipId}`)
            .data([dataPoint])
            .join('clipPath')
            .attr('id', incomeClipId);
          clipPath.selectAll('*').remove();

          if (dataPoint.isIncomeCapped) {
            // Jagged edge for capped bars
            clipPath
              .append('path')
              .attr(
                'd',
                createJaggedClipPath(
                  barWidth,
                  barHeight + jaggedTeethHeight,
                  jaggedTeethHeight,
                  jaggedTeethCount,
                ),
              )
              .attr('transform', `translate(0, ${barTop})`);
          } else {
            // Rounded top corners only for normal bars
            clipPath
              .append('path')
              .attr(
                'd',
                createTopRoundedRectPath(
                  0,
                  barTop,
                  barWidth,
                  barHeight,
                  cornerRadius,
                ),
              );
          }
        } else {
          defs.selectAll(`#${incomeClipId}`).remove();
        }

        // Create or update income bar group using data join
        // Always apply clip-path for rounded top corners (or jagged edge for capped)
        const incomeGroup = group
          .selectAll('g.income-bar-group')
          .data([null])
          .join('g')
          .attr('class', 'income-bar-group')
          .attr('transform', `translate(${incomeX}, 0)`)
          .attr(
            'clip-path',
            dataPoint.scaledIncomeTotal > 0 ? `url(#${incomeClipId})` : null,
          );

        // Draw base segments for income (solid color)
        const incomeSegments = incomeGroup
          .selectAll('.segment-income')
          .data(displayIncomeStack, (d) => (d as StackSegment).stableKey)
          .join('rect')
          .attr('class', 'segment-income bar-income')
          .attr('data-event-id', (d) => d.eventId)
          .attr('x', 0)
          .attr('width', barWidth)
          .attr('fill', incomeBarColor)
          .style('cursor', 'pointer')
          .on('mouseenter', (event: MouseEvent, d: StackSegment) => {
            setHoveredSegmentId(d.eventId);
            // Get bar center X position for desktop tooltip positioning
            const rect = (
              event.target as SVGRectElement
            ).getBoundingClientRect();
            const containerRect =
              chartContainerRef.current?.getBoundingClientRect();
            const barCenterX = containerRect
              ? rect.left - containerRect.left + rect.width / 2
              : null;
            setHoveredSegmentInfo({
              segment: d,
              barType: 'income',
              barTotal: dataPoint.income,
              eventDate: dataPoint.date,
              barCenterX,
            });
          })
          .on('mouseleave', () => {
            setHoveredSegmentId(null);
            setHoveredSegmentInfo(null);
          })
          .on('click', (event, d) => {
            event.stopPropagation();
            handleBarSegmentClick(event, d, dataPoint);
          })
          .on('dblclick', (event, d) => {
            event.stopPropagation();
            handleBarSegmentDoubleClick(event, d);
          });

        // Apply position immediately (animation disabled for debugging)
        // Reduce height by 1px for bottom segment to avoid overlapping 2px baseline stroke
        incomeSegments
          .attr('y', (d) => yScale(d.yEnd))
          .attr('height', (d) => {
            const baseHeight = Math.max(0, yScale(d.yStart) - yScale(d.yEnd));
            return d.yStart === 0 ? Math.max(0, baseHeight - 1) : baseHeight;
          });

        // Draw stripe overlays for resolved/deleted income segments
        // Use diagonal stripes for resolved, cross-hatch (X) for deleted
        const incomeStripes = incomeGroup
          .selectAll('.segment-income-stripe')
          .data(
            displayIncomeStack.filter((s) => s.fromHistory),
            (d) => (d as StackSegment).stableKey,
          )
          .join('rect')
          .attr('class', 'segment-income-stripe')
          .attr('x', 0)
          .attr('width', barWidth)
          .attr('fill', (d) =>
            d.isDeleted
              ? 'url(#cashflow-deleted-crosshatch)'
              : 'url(#cashflow-resolved-stripes)',
          )
          .style('pointer-events', 'none');

        if (hasAnimatedBarChartRef.current) {
          incomeStripes
            .attr('y', (d) => yScale(d.yEnd))
            .attr('height', (d) => {
              const baseHeight = Math.max(0, yScale(d.yStart) - yScale(d.yEnd));
              return d.yStart === 0 ? Math.max(0, baseHeight - 1) : baseHeight;
            });
        } else {
          incomeStripes
            .attr('y', yScale(0))
            .attr('height', 0)
            .transition()
            .duration(600)
            .delay(periodIndex * 50)
            .attr('y', (d) => yScale(d.yEnd))
            .attr('height', (d) => {
              const baseHeight = Math.max(0, yScale(d.yStart) - yScale(d.yEnd));
              return d.yStart === 0 ? Math.max(0, baseHeight - 1) : baseHeight;
            });
        }

        // Draw separator lines between income segments (skip first segment)
        const incomeSeparators = incomeGroup
          .selectAll('.segment-income-separator')
          .data(
            displayIncomeStack.filter((_, i) => i > 0),
            (d) => (d as StackSegment).stableKey,
          )
          .join('line')
          .attr('class', 'segment-income-separator')
          .attr('x1', -1)
          .attr('x2', barWidth + 1)
          .attr('stroke', backgroundColor)
          .attr('stroke-width', 2)
          .style('pointer-events', 'none');

        if (hasAnimatedBarChartRef.current) {
          incomeSeparators
            .attr('y1', (d) => yScale(d.yStart))
            .attr('y2', (d) => yScale(d.yStart));
        } else {
          incomeSeparators
            .attr('y1', yScale(0))
            .attr('y2', yScale(0))
            .transition()
            .duration(600)
            .delay(periodIndex * 50)
            .attr('y1', (d) => yScale(d.yStart))
            .attr('y2', (d) => yScale(d.yStart));
        }

        // Create clip-path for expense bar
        // - Capped bars get jagged top edge
        // - Non-capped bars get rounded top corners only (not bottom)
        if (dataPoint.scaledExpenseTotal > 0) {
          const barTop = yScale(dataPoint.scaledExpenseTotal);
          const barBottom = yScale(0) - 1; // Account for 1px baseline gap
          const barHeight = barBottom - barTop;

          const clipPath = defs
            .selectAll(`#${expenseClipId}`)
            .data([dataPoint])
            .join('clipPath')
            .attr('id', expenseClipId);
          clipPath.selectAll('*').remove();

          if (dataPoint.isExpenseCapped) {
            // Jagged edge for capped bars
            clipPath
              .append('path')
              .attr(
                'd',
                createJaggedClipPath(
                  barWidth,
                  barHeight + jaggedTeethHeight,
                  jaggedTeethHeight,
                  jaggedTeethCount,
                ),
              )
              .attr('transform', `translate(0, ${barTop})`);
          } else {
            // Rounded top corners only for normal bars
            clipPath
              .append('path')
              .attr(
                'd',
                createTopRoundedRectPath(
                  0,
                  barTop,
                  barWidth,
                  barHeight,
                  cornerRadius,
                ),
              );
          }
        } else {
          defs.selectAll(`#${expenseClipId}`).remove();
        }

        // Create or update expense bar group using data join
        // Always apply clip-path for rounded top corners (or jagged edge for capped)
        const expenseGroup = group
          .selectAll('g.expense-bar-group')
          .data([null])
          .join('g')
          .attr('class', 'expense-bar-group')
          .attr('transform', `translate(${expenseX}, 0)`)
          .attr(
            'clip-path',
            dataPoint.scaledExpenseTotal > 0 ? `url(#${expenseClipId})` : null,
          );

        // Draw base segments for expense (solid color)
        const expenseSegments = expenseGroup
          .selectAll('.segment-expense')
          .data(displayExpenseStack, (d) => (d as StackSegment).stableKey)
          .join('rect')
          .attr('class', 'segment-expense bar-expense')
          .attr('data-event-id', (d) => d.eventId)
          .attr('x', 0)
          .attr('width', barWidth)
          .attr('fill', expenseBarColor)
          .style('cursor', 'pointer')
          .on('mouseenter', (event: MouseEvent, d: StackSegment) => {
            setHoveredSegmentId(d.eventId);
            // Get bar center X position for desktop tooltip positioning
            const rect = (
              event.target as SVGRectElement
            ).getBoundingClientRect();
            const containerRect =
              chartContainerRef.current?.getBoundingClientRect();
            const barCenterX = containerRect
              ? rect.left - containerRect.left + rect.width / 2
              : null;
            setHoveredSegmentInfo({
              segment: d,
              barType: 'expense',
              barTotal: dataPoint.expense,
              eventDate: dataPoint.date,
              barCenterX,
            });
          })
          .on('mouseleave', () => {
            setHoveredSegmentId(null);
            setHoveredSegmentInfo(null);
          })
          .on('click', (event, d) => {
            event.stopPropagation();
            handleBarSegmentClick(event, d, dataPoint);
          })
          .on('dblclick', (event, d) => {
            event.stopPropagation();
            handleBarSegmentDoubleClick(event, d);
          });

        if (hasAnimatedBarChartRef.current) {
          expenseSegments
            .attr('y', (d) => yScale(d.yEnd))
            .attr('height', (d) => {
              const baseHeight = Math.max(0, yScale(d.yStart) - yScale(d.yEnd));
              return d.yStart === 0 ? Math.max(0, baseHeight - 1) : baseHeight;
            });
        } else {
          expenseSegments
            .attr('y', yScale(0))
            .attr('height', 0)
            .transition()
            .duration(600)
            .delay(periodIndex * 50)
            .attr('y', (d) => yScale(d.yEnd))
            .attr('height', (d) => {
              const baseHeight = Math.max(0, yScale(d.yStart) - yScale(d.yEnd));
              return d.yStart === 0 ? Math.max(0, baseHeight - 1) : baseHeight;
            });
        }

        // Draw stripe overlays for resolved/deleted expense segments
        // Use diagonal stripes for resolved, cross-hatch (X) for deleted
        const expenseStripes = expenseGroup
          .selectAll('.segment-expense-stripe')
          .data(
            displayExpenseStack.filter((s) => s.fromHistory),
            (d) => (d as StackSegment).stableKey,
          )
          .join('rect')
          .attr('class', 'segment-expense-stripe')
          .attr('x', 0)
          .attr('width', barWidth)
          .attr('fill', (d) =>
            d.isDeleted
              ? 'url(#cashflow-deleted-crosshatch)'
              : 'url(#cashflow-resolved-stripes)',
          )
          .style('pointer-events', 'none');

        if (hasAnimatedBarChartRef.current) {
          expenseStripes
            .attr('y', (d) => yScale(d.yEnd))
            .attr('height', (d) => {
              const baseHeight = Math.max(0, yScale(d.yStart) - yScale(d.yEnd));
              return d.yStart === 0 ? Math.max(0, baseHeight - 1) : baseHeight;
            });
        } else {
          expenseStripes
            .attr('y', yScale(0))
            .attr('height', 0)
            .transition()
            .duration(600)
            .delay(periodIndex * 50)
            .attr('y', (d) => yScale(d.yEnd))
            .attr('height', (d) => {
              const baseHeight = Math.max(0, yScale(d.yStart) - yScale(d.yEnd));
              return d.yStart === 0 ? Math.max(0, baseHeight - 1) : baseHeight;
            });
        }

        // Draw separator lines between expense segments (skip first segment)
        const expenseSeparators = expenseGroup
          .selectAll('.segment-expense-separator')
          .data(
            displayExpenseStack.filter((_, i) => i > 0),
            (d) => (d as StackSegment).stableKey,
          )
          .join('line')
          .attr('class', 'segment-expense-separator')
          .attr('x1', -1)
          .attr('x2', barWidth + 1)
          .attr('stroke', backgroundColor)
          .attr('stroke-width', 2)
          .style('pointer-events', 'none');

        if (hasAnimatedBarChartRef.current) {
          expenseSeparators
            .attr('y1', (d) => yScale(d.yStart))
            .attr('y2', (d) => yScale(d.yStart));
        } else {
          expenseSeparators
            .attr('y1', yScale(0))
            .attr('y2', yScale(0))
            .transition()
            .duration(600)
            .delay(periodIndex * 50)
            .attr('y1', (d) => yScale(d.yStart))
            .attr('y2', (d) => yScale(d.yStart));
        }
      });

      // Remove any old cap indicators (we now use clip-paths instead)
      svg.selectAll('.cap-indicators-group').remove();

      // Add income total labels above bars
      // Position uses scaledIncomeTotal (visual bar top), text shows raw income
      const incomeLabels = g
        .selectAll('.label-income')
        .data(stackedChartData)
        .join('text')
        .attr('class', 'label-income')
        .attr('x', (d) => {
          const barX =
            (xBandScale(d.label) ?? 0) +
            (bandWidth - 2 * barWidth - barGap) / 2;
          return barX + barWidth / 2;
        })
        .attr('y', (d) =>
          d.scaledIncomeTotal > 0
            ? yScale(d.scaledIncomeTotal) - 20
            : yScale(0) - 20,
        )
        .attr('text-anchor', 'middle')
        .attr('fill', 'var(--ion-text-color)')
        .style('font-size', `${scaledFontSizes.xAxisTick}px`)
        .style('font-weight', '500')
        .text((d) => formatBarLabel(d.income, currency)); // Raw amount for label text

      if (hasAnimatedBarChartRef.current) {
        incomeLabels.style('opacity', 1);
      } else {
        incomeLabels
          .style('opacity', 0)
          .transition()
          .duration(600)
          .delay((_d, i) => i * 50 + 300)
          .style('opacity', 1);
      }

      // Add income event count labels below amount labels
      const incomeCountLabels = g
        .selectAll('.label-income-count')
        .data(stackedChartData)
        .join('text')
        .attr('class', 'label-income-count')
        .attr('x', (d) => {
          const barX =
            (xBandScale(d.label) ?? 0) +
            (bandWidth - 2 * barWidth - barGap) / 2;
          return barX + barWidth / 2;
        })
        .attr('y', (d) =>
          d.scaledIncomeTotal > 0
            ? yScale(d.scaledIncomeTotal) - 6
            : yScale(0) - 6,
        )
        .attr('text-anchor', 'middle')
        .attr('fill', 'var(--ion-color-medium)')
        .style('font-size', `${scaledFontSizes.xAxisTick * 0.85}px`)
        .text((d) =>
          d.incomeEvents.length > 0
            ? `${d.incomeEvents.length} event${d.incomeEvents.length !== 1 ? 's' : ''}`
            : '',
        );

      if (hasAnimatedBarChartRef.current) {
        incomeCountLabels.style('opacity', 1);
      } else {
        incomeCountLabels
          .style('opacity', 0)
          .transition()
          .duration(600)
          .delay((_d, i) => i * 50 + 300)
          .style('opacity', 1);
      }

      // Add expense total labels above bars
      // Position uses scaledExpenseTotal (visual bar top), text shows raw expense
      const expenseLabels = g
        .selectAll('.label-expense')
        .data(stackedChartData)
        .join('text')
        .attr('class', 'label-expense')
        .attr('x', (d) => {
          const barX =
            (xBandScale(d.label) ?? 0) +
            (bandWidth - 2 * barWidth - barGap) / 2 +
            barWidth +
            barGap;
          return barX + barWidth / 2;
        })
        .attr('y', (d) =>
          d.scaledExpenseTotal > 0
            ? yScale(d.scaledExpenseTotal) - 20
            : yScale(0) - 20,
        )
        .attr('text-anchor', 'middle')
        .attr('fill', 'var(--ion-text-color)')
        .style('font-size', `${scaledFontSizes.xAxisTick}px`)
        .style('font-weight', '500')
        .text((d) => formatBarLabel(d.expense, currency)); // Raw amount for label text

      if (hasAnimatedBarChartRef.current) {
        expenseLabels.style('opacity', 1);
      } else {
        expenseLabels
          .style('opacity', 0)
          .transition()
          .duration(600)
          .delay((_d, i) => i * 50 + 300)
          .style('opacity', 1);
      }

      // Add expense event count labels below amount labels
      const expenseCountLabels = g
        .selectAll('.label-expense-count')
        .data(stackedChartData)
        .join('text')
        .attr('class', 'label-expense-count')
        .attr('x', (d) => {
          const barX =
            (xBandScale(d.label) ?? 0) +
            (bandWidth - 2 * barWidth - barGap) / 2 +
            barWidth +
            barGap;
          return barX + barWidth / 2;
        })
        .attr('y', (d) =>
          d.scaledExpenseTotal > 0
            ? yScale(d.scaledExpenseTotal) - 6
            : yScale(0) - 6,
        )
        .attr('text-anchor', 'middle')
        .attr('fill', 'var(--ion-color-medium)')
        .style('font-size', `${scaledFontSizes.xAxisTick * 0.85}px`)
        .text((d) =>
          d.expenseEvents.length > 0
            ? `${d.expenseEvents.length} event${d.expenseEvents.length !== 1 ? 's' : ''}`
            : '',
        );

      if (hasAnimatedBarChartRef.current) {
        expenseCountLabels.style('opacity', 1);
      } else {
        expenseCountLabels
          .style('opacity', 0)
          .transition()
          .duration(600)
          .delay((_d, i) => i * 50 + 300)
          .style('opacity', 1);
      }

      // Add net flow labels below the bars (centered between income and expense)
      const netFlowLabels = g
        .selectAll('.label-net-flow')
        .data(stackedChartData)
        .join('text')
        .attr('class', 'label-net-flow')
        .attr('x', (d) => (xBandScale(d.label) ?? 0) + bandWidth / 2)
        .attr('y', yScale(0) + 16)
        .attr('text-anchor', 'middle')
        .attr('fill', (d) => (d.net >= 0 ? incomeBarColor : expenseBarColor))
        .style('font-size', `${scaledFontSizes.xAxisTick}px`)
        .style('font-weight', '600')
        .text((d) => {
          if (d.net === 0) return '';
          const prefix = d.net >= 0 ? '+' : '-';
          const absValue = Math.abs(d.net);
          // Format without the function that filters out <= 0
          if (absValue >= 1000) {
            return (
              prefix +
              new Intl.NumberFormat('en-US', {
                style: 'currency',
                currency,
                notation: 'compact',
                maximumFractionDigits: 1,
              }).format(absValue)
            );
          }
          return (
            prefix +
            new Intl.NumberFormat('en-US', {
              style: 'currency',
              currency,
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            }).format(absValue)
          );
        });

      if (hasAnimatedBarChartRef.current) {
        netFlowLabels.style('opacity', 1);
      } else {
        netFlowLabels
          .style('opacity', 0)
          .transition()
          .duration(600)
          .delay((_d, i) => i * 50 + 300)
          .style('opacity', 1);
      }

      // Draw net flow line (using band scale centers for alignment) - only if showTrendLine is true
      // Uses pre-computed scaledNet (capped and sqrt-transformed) for visual consistency with bars
      if (showTrendLine) {
        const netLine = line<StackedChartDataPoint>()
          .curve(curveMonotoneX)
          .x((d) => (xBandScale(d.label) ?? 0) + bandWidth / 2)
          .y((d) => yScale(d.scaledNet));

        // Use data join for net path to avoid duplicates on updates
        const netPath = g
          .selectAll('path.line-net')
          .data([stackedChartData])
          .join('path')
          .attr('class', 'line-net')
          .attr('fill', 'none')
          .attr('stroke', netLineColor)
          .attr('stroke-width', 3)
          .attr('d', netLine)
          .style('filter', `drop-shadow(0 2px 4px ${netLineColor}4D)`);

        // Animate net line (only on initial render)
        const totalLength = (netPath.node() as SVGPathElement).getTotalLength();
        if (hasAnimatedBarChartRef.current) {
          netPath.attr('stroke-dasharray', 'none').attr('stroke-dashoffset', 0);
        } else {
          netPath
            .attr('stroke-dasharray', `${totalLength} ${totalLength}`)
            .attr('stroke-dashoffset', totalLength)
            .transition()
            .duration(1000)
            .delay(300)
            .attr('stroke-dashoffset', 0);
        }

        // Add net flow dots (using band scale centers for alignment)
        const dotGroups = g
          .selectAll('.dot-group')
          .data(stackedChartData)
          .join('g')
          .attr('class', 'dot-group')
          .attr('transform', (d) => {
            const cx = (xBandScale(d.label) ?? 0) + bandWidth / 2;
            const cy = yScale(d.scaledNet);
            return `translate(${cx},${cy})`;
          })
          .style('pointer-events', 'none');

        // Add main dot using data join to avoid duplicates
        const dots = dotGroups
          .selectAll('circle.dot-net')
          .data((d) => [d])
          .join('circle')
          .attr('class', 'dot-net')
          .attr('fill', (d) => (d.net >= 0 ? netLineColor : expenseBarColor))
          .attr('stroke', 'var(--ion-background-color)')
          .attr('stroke-width', 2);

        if (hasAnimatedBarChartRef.current) {
          dots.attr('r', 4);
        } else {
          dots
            .attr('r', 0)
            .transition()
            .duration(400)
            .delay((_d, i) => 1000 + i * 50)
            .attr('r', 4);
        }
      } else {
        // Remove trend line elements when hidden
        g.selectAll('path.line-net').remove();
        g.selectAll('.dot-group').remove();
      }

      // Add X axis using band scale for proper alignment
      const xAxis = axisBottom(xBandScale).tickFormat((d) => d as string);

      // Position x-axis below net flow labels to prevent overlap
      // Net flow labels are at yScale(0) + 16, need ~25px clearance below them
      // When zero line is near the bottom, push x-axis down; otherwise use default position
      const netFlowLabelBottom = yScale(0) + 16 + 25; // Bottom of net flow label area
      const xAxisY = Math.max(netFlowLabelBottom, dims.innerHeight);

      // Use data join for x-axis group
      const xAxisGroup = g
        .selectAll<SVGGElement, unknown>('g.x-axis')
        .data([null])
        .join('g')
        .attr('class', 'x-axis')
        .attr('transform', `translate(0,${xAxisY})`);

      // Clear and recreate axis content (simpler than updating)
      xAxisGroup.selectAll('*').remove();
      (
        xAxisGroup as Selection<SVGGElement, unknown, SVGGElement, unknown>
      ).call(xAxis);

      xAxisGroup
        .selectAll('text')
        .style('text-anchor', 'end')
        .attr('dx', '-.8em')
        .attr('dy', '.15em')
        .attr('transform', 'rotate(-45)')
        .style('font-size', `${scaledFontSizes.xAxisTick}px`)
        .style('fill', 'var(--ion-text-color)');

      g.select('.x-axis').select('.domain').remove();

      // Render Y-axis in fixed SVG
      // When normalized, hide the Y-axis since sqrt+capping makes dollar labels misleading
      // (bar labels already show actual amounts)
      if (yAxisSvgRef.current) {
        const yAxisSvg = select(yAxisSvgRef.current);
        yAxisSvg.selectAll('*').remove();

        if (!normalizeBarHeights) {
          // Show Y-axis with dollar labels (uses fixed yAxisWidth of 70)
          const formatYAxisValue = (tickValue: number) => {
            // For values >= 1000, use compact notation
            if (Math.abs(tickValue) >= 1000) {
              return new Intl.NumberFormat('en-US', {
                style: 'currency',
                currency,
                notation: 'compact',
                maximumFractionDigits: 1,
              }).format(tickValue);
            }
            // For smaller values, use standard formatting with no decimals
            return new Intl.NumberFormat('en-US', {
              style: 'currency',
              currency,
              minimumFractionDigits: 0,
              maximumFractionDigits: 0,
            }).format(tickValue);
          };

          const rightPadding = 6;

          const yAxis = axisLeft(yScale)
            .ticks(5)
            .tickFormat((d) => formatYAxisValue(d as number));

          const yAxisGroup = yAxisSvg
            .append('g')
            .attr(
              'transform',
              `translate(${yAxisWidth - rightPadding},${dims.marginTop})`,
            );

          yAxisGroup
            .call(yAxis)
            .selectAll('text')
            .style('font-size', `${scaledFontSizes.yAxisTick}px`)
            .style('fill', 'var(--ion-text-color)');

          yAxisGroup.select('.domain').remove();
          yAxisGroup.selectAll('.tick line').remove();
        }
      }

      // Mark that initial animation has completed
      // This must be at the end of the bar chart rendering section
      if (!hasAnimatedBarChartRef.current) {
        hasAnimatedBarChartRef.current = true;
      }
    }, [
      svgElement,
      chartData,
      stackedChartData,
      fontSize,
      scaledFontSizes,
      currency,
      dimensionsKey,
      // yAxisWidth removed - it's derived from normalizeBarHeights
      categories,
      chartColors,
      palette,
      // Note: hoveredLegendItem, selectedNode intentionally excluded
      // to prevent re-animation. Opacity updates handled in separate effect below.
      handleBackgroundClick,
      handleBarSegmentClick,
      handleBarSegmentDoubleClick,
      isDark,
      backgroundColor,
      showTrendLine,
      normalizeBarHeights,
    ]);

    // Handle hover and selection effects for bar chart
    // This is a separate effect to avoid re-animating the chart on hover/selection changes
    useEffect(() => {
      if (!svgRef.current || !chartData.length) return;

      const svg = select(svgRef.current);

      // Determine what should be highlighted
      // Priority: selection > segment hover > legend hover
      const selectedEventId = selectedNode?.id ?? null;
      const isEventSelection = selectedNode?.type === 'itemEvent';

      // Get event IDs from legend hover (if any)
      // Legend IDs use hierarchical format: accountId__categoryId__item__ids__event__eventId
      let legendEventIds: Set<string> | null = null;
      if (hoveredLegendItem) {
        const id = hoveredLegendItem.id;
        // Skip parent items (income, expense, net) - they highlight entire bars, not segments
        if (id !== 'income' && id !== 'expense' && id !== 'net') {
          legendEventIds = new Set<string>();

          // If it's an event-level item (ends with __event__eventId)
          if (id.includes('__event__')) {
            const eventId = id.split('__event__')[1];
            if (eventId) legendEventIds.add(eventId);
          }
          // If it's an item-level item (has __item__ but no __event__)
          else if (id.includes('__item__')) {
            // Extract item IDs from the format: ...item__id1,id2,id3
            const itemPart = id.split('__item__')[1];
            if (itemPart) {
              itemPart
                .split(',')
                .forEach((itemId) => legendEventIds!.add(itemId));
            }
          }
          // If it's a category or account level, get event IDs from children recursively
          else if (hoveredLegendItem.children) {
            const collectEventIds = (
              items: typeof hoveredLegendItem.children,
            ): void => {
              items?.forEach((child) => {
                if (child.id.includes('__event__')) {
                  const eventId = child.id.split('__event__')[1];
                  if (eventId) legendEventIds!.add(eventId);
                } else if (child.id.includes('__item__')) {
                  const itemPart = child.id.split('__item__')[1];
                  if (itemPart) {
                    itemPart
                      .split(',')
                      .forEach((itemId) => legendEventIds!.add(itemId));
                  }
                }
                if (child.children) collectEventIds(child.children);
              });
            };
            collectEventIds(hoveredLegendItem.children);
          }
        }
      }

      // Determine if parent legend item is hovered
      const hoveredParent = hoveredLegendItem?.id;
      const isParentHover =
        hoveredParent === 'income' ||
        hoveredParent === 'expense' ||
        hoveredParent === 'net';

      // Calculate opacity for each segment
      const getSegmentOpacity = (
        eventId: string,
        isIncome: boolean,
      ): number => {
        // If something is selected
        if (selectedEventId && isEventSelection) {
          // Selected segment is always full opacity
          if (eventId === selectedEventId) return 1;
          // Hovered segment also full opacity (even when something else selected)
          if (hoveredSegmentId === eventId) return 1;
          // Legend-hovered segment also full opacity
          if (legendEventIds?.has(eventId)) return 1;
          // Everything else dimmed
          return 0.3;
        }

        // If hovering over a segment in chart
        if (hoveredSegmentId) {
          return eventId === hoveredSegmentId ? 1 : 0.3;
        }

        // If hovering over specific event(s) in legend
        if (legendEventIds) {
          return legendEventIds.has(eventId) ? 1 : 0.3;
        }

        // If hovering over parent in legend (income/expense)
        if (isParentHover) {
          if (hoveredParent === 'income' && isIncome) return 1;
          if (hoveredParent === 'expense' && !isIncome) return 1;
          return 0.3;
        }

        // No hover or selection - full opacity
        return 1;
      };

      // Apply opacity to all income segments
      svg.selectAll('.segment-income').each(function () {
        const element = select(this);
        const eventId = element.attr('data-event-id');
        if (eventId) {
          element.style('opacity', getSegmentOpacity(eventId, true));
        }
      });

      // Apply opacity to all expense segments
      svg.selectAll('.segment-expense').each(function () {
        const element = select(this);
        const eventId = element.attr('data-event-id');
        if (eventId) {
          element.style('opacity', getSegmentOpacity(eventId, false));
        }
      });

      // Net line and dots - dim when hovering over income/expense parents
      if (isParentHover && hoveredParent !== 'net') {
        svg.select('.line-net').style('opacity', 0.3);
        svg.selectAll('.dot-group').style('opacity', 0.3);
      } else if (isParentHover && hoveredParent === 'net') {
        svg.select('.line-net').style('opacity', 1);
        svg.selectAll('.dot-group').style('opacity', 1);
        // Dim bars when net is highlighted
        svg.selectAll('.segment-income').style('opacity', 0.3);
        svg.selectAll('.segment-expense').style('opacity', 0.3);
      } else {
        svg.select('.line-net').style('opacity', 1);
        svg.selectAll('.dot-group').style('opacity', 1);
      }
    }, [chartData, selectedNode, hoveredSegmentId, hoveredLegendItem]);

    if (error) {
      console.error('Chart history error:', error);
    }

    // Check if we're in the current period (using periodDateRange from useCashFlowPeriod hook)
    const today = DateUtils.toDateAtNoon(new Date());
    const isCurrentPeriod =
      today >= periodDateRange.startDate && today < periodDateRange.endDate;
    // Check if there's actual cash flow data (non-zero income or expenses)
    const hasData =
      chartData.length > 0 &&
      (summaryStats.totalIncome > 0 || summaryStats.totalExpense > 0);

    // Empty message for no data
    const emptyMessage = (
      <p
        style={{
          textAlign: 'center',
          fontSize: `${scaledFontSizes.emptyStateSubtext}px`,
          fontWeight: 500,
          margin: 0,
        }}
      >
        No cash flow data for{' '}
        {getPeriodDisplayName(
          selectedPeriod,
          periodDateRange.startDate,
          periodDateRange.endDate,
          isCurrentPeriod,
        )}
      </p>
    );

    // Minimum width per bar group (two bars + gap + label space)
    const MIN_GROUP_WIDTH = 180;

    // Render chart content
    const renderChartContent = (layoutDimensions: {
      width: number;
      height: number;
    }) => {
      // Calculate SVG width based on data - avoids the flash from 800px default
      const numGroups = chartData.length || 1;
      const totalRequiredWidth = numGroups * MIN_GROUP_WIDTH;
      const availableWidth = layoutDimensions.width - yAxisWidth;
      const calculatedSvgWidth = Math.max(availableWidth, totalRequiredWidth);

      // Update ref for D3 effect to use
      svgWidthRef.current = calculatedSvgWidth;

      // Update dimensions ref and schedule re-render if changed
      if (
        dimensionsRef.current.width !== layoutDimensions.width ||
        dimensionsRef.current.height !== layoutDimensions.height
      ) {
        dimensionsRef.current = layoutDimensions;
        // Schedule state update after render to trigger D3 re-render
        queueMicrotask(() => setDimensionsKey((prev) => prev + 1));
      }

      return (
        <div
          ref={chartContainerRef}
          style={{
            position: 'relative',
            width: layoutDimensions.width,
            height: layoutDimensions.height,
          }}
        >
          {/* Pay period boundaries updated banner */}
          {showBoundariesUpdated && (
            <div
              style={{
                position: 'absolute',
                top: 8,
                left: '50%',
                transform: 'translateX(-50%)',
                zIndex: 15,
                backgroundColor: 'var(--ion-color-primary)',
                color: 'var(--ion-color-primary-contrast)',
                borderRadius: '4px',
                padding: '6px 12px',
                fontSize: `${scaledFontSizes.tooltip}px`,
                whiteSpace: 'nowrap',
                boxShadow: '0 2px 8px rgba(0, 0, 0, 0.15)',
                cursor: 'pointer',
              }}
              onClick={dismissBoundariesUpdated}
            >
              Pay period boundaries updated
            </div>
          )}

          {/* Fixed Y-axis SVG */}
          <svg
            ref={yAxisSvgRef}
            width={yAxisWidth}
            height={layoutDimensions.height}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              zIndex: 2,
              backgroundColor: 'var(--ion-background-color)',
            }}
          />

          {/* Info bar for hovered segment */}
          {hoveredSegmentInfo?.segment &&
            (() => {
              // Position tooltip above the hovered bar, but shift when near edges
              const margin = 8;
              const estimatedWidth = 450; // Conservative estimate for long item names
              const barCenterX =
                hoveredSegmentInfo.barCenterX ?? layoutDimensions.width / 2;

              // Calculate where edges would be if centered above bar
              const leftEdge = barCenterX - estimatedWidth / 2;
              const rightEdge = barCenterX + estimatedWidth / 2;

              // Determine positioning strategy
              let left: number | string;
              let right: number | string | undefined;
              let transform: string | undefined;

              if (leftEdge < margin) {
                // Near left edge - pin to left, no transform
                left = margin;
                right = undefined;
                transform = undefined;
              } else if (rightEdge > layoutDimensions.width - margin) {
                // Near right edge - pin to right
                left = 'auto';
                right = margin;
                transform = undefined;
              } else {
                // Normal case - center above bar
                left = barCenterX;
                right = undefined;
                transform = 'translateX(-50%)';
              }

              return (
                <div
                  style={{
                    position: 'absolute',
                    top: 8,
                    left: !isMobile ? left : '50%',
                    right: !isMobile ? right : undefined,
                    transform: !isMobile ? transform : 'translateX(-50%)',
                    width: 'fit-content',
                    maxWidth: isMobile
                      ? 'calc(100% - 16px)'
                      : `calc(100% - ${margin * 2}px)`,
                    backgroundColor: 'var(--ion-background-color)',
                    border: '1px solid var(--ion-color-light)',
                    borderRadius: '4px',
                    padding: '8px 12px',
                    zIndex: 10,
                    display: 'flex',
                    flexDirection: isMobile ? 'column' : 'row',
                    alignItems: 'center',
                    gap: isMobile ? '4px' : '0',
                    whiteSpace: 'nowrap',
                    fontSize: `${scaledFontSizes.tooltip}px`,
                    boxShadow: '0 2px 8px rgba(0, 0, 0, 0.1)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      fontWeight: 600,
                      flexShrink: 0,
                      marginRight: isMobile ? 0 : '12px',
                    }}
                  >
                    <span>
                      {hoveredSegmentInfo.segment.event.item?.nm || 'Unknown'}
                    </span>
                    {hoveredSegmentInfo.segment.event.sts ===
                      ItemEventStatus.Paid && (
                      <Icon
                        ionIcon={checkmarkOutline}
                        style={{
                          fontSize: `${scaledFontSizes.tooltip}px`,
                          width: `${scaledFontSizes.tooltip}px`,
                          height: `${scaledFontSizes.tooltip}px`,
                          color: '#10b981',
                        }}
                      />
                    )}
                    {hoveredSegmentInfo.segment.event.sts ===
                      ItemEventStatus.Resolved && (
                      <img
                        src="/assets/icons/circle-check-big.svg"
                        alt="Resolved"
                        style={{
                          width: `${scaledFontSizes.tooltip}px`,
                          height: `${scaledFontSizes.tooltip}px`,
                          filter:
                            'invert(52%) sepia(87%) saturate(398%) hue-rotate(93deg) brightness(97%) contrast(92%)',
                        }}
                      />
                    )}
                    {hoveredSegmentInfo.segment.event.sts ===
                      ItemEventStatus.Deleted && (
                      <span style={{ color: 'var(--ion-color-danger)' }}>
                        ✗
                      </span>
                    )}
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '16px',
                    }}
                  >
                    <span style={{ color: 'var(--ion-color-medium)' }}>
                      {hoveredSegmentInfo.eventDate
                        ? DateUtils.formatDate(hoveredSegmentInfo.eventDate)
                        : ''}
                    </span>
                    <span
                      style={{
                        fontWeight: 600,
                        color:
                          hoveredSegmentInfo.barType === 'income'
                            ? chartColors.income
                            : chartColors.expense,
                      }}
                    >
                      {NumberUtils.getFormatter(currency).format(
                        hoveredSegmentInfo.segment.amount,
                      )}
                    </span>
                    <span style={{ color: 'var(--ion-color-medium)' }}>
                      {hoveredSegmentInfo.barTotal > 0
                        ? `${((hoveredSegmentInfo.segment.amount / hoveredSegmentInfo.barTotal) * 100).toFixed(1)}%`
                        : '0%'}
                    </span>
                  </div>
                </div>
              );
            })()}

          {/* Chart scroll container */}
          <div
            ref={(node) => {
              scrollContainerRef(node);
              zoomContainerRef(node);
            }}
            style={{
              position: 'absolute',
              top: 0,
              left: yAxisWidth,
              right: 0,
              bottom: 0,
              overflow: 'auto',
              WebkitOverflowScrolling: 'touch',
              overscrollBehavior: 'contain',
            }}
          >
            <svg
              ref={svgCallbackRef}
              className={`cash-flow-chart-svg${selectedNode || hoveredSegmentId || hoveredLegendItem ? ' has-selection' : ''}`}
              width={calculatedSvgWidth}
              height={layoutDimensions.height}
              style={{
                display: 'block',
                minWidth: layoutDimensions.width - yAxisWidth,
                transform: zoomLevel !== 1 ? `scale(${zoomLevel})` : undefined,
                transformOrigin: 'top left',
              }}
            />
            {/* Spacer for scroll container when zoomed */}
            {zoomLevel > 1 && (
              <div
                style={{
                  width: calculatedSvgWidth * zoomLevel,
                  height: layoutDimensions.height * zoomLevel,
                  pointerEvents: 'none',
                }}
              />
            )}
          </div>

          {/* Scroll indicators - fade gradients on edges */}
          {calculatedSvgWidth > layoutDimensions.width - yAxisWidth && (
            <>
              {/* Right scroll indicator */}
              <div
                style={{
                  position: 'absolute',
                  right: 0,
                  top: 0,
                  bottom: 0,
                  width: '40px',
                  background:
                    'linear-gradient(to left, var(--ion-background-color), transparent)',
                  pointerEvents: 'none',
                  zIndex: 1,
                }}
              />
            </>
          )}
        </div>
      );
    };

    // Legend content
    const legendContent = (
      <>
        {/* Net Flow replaces "Summary" header */}
        <div
          style={{
            fontSize: `${scaledFontSizes.emptyStateSubtext}px`,
            fontWeight: '600',
            color: 'var(--ion-text-color)',
            padding: '0 16px 8px 16px', // Match TreeLegend's internal padding (12px) + item padding (4px)
            flexShrink: 0,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span>Net Flow</span>
          <span
            style={{
              color:
                summaryStats.netFlow >= 0
                  ? chartColors.income
                  : chartColors.expense,
            }}
          >
            {NumberUtils.getFormatter(currency).format(summaryStats.netFlow)}
          </span>
        </div>

        <TreeLegend
          items={legendItems}
          formatValue={(value) => NumberUtils.formatCurrency(value, currency)}
          onItemHover={setHoveredLegendItem}
          onItemClick={handleBarLegendClick}
          onItemDoubleClick={handleLegendDoubleClick}
          selectedItemId={selectedNode?.legendId || selectedNode?.id || null}
          isMobile={isMobile}
          fontSize={scaledFontSizes.summaryValue}
        />
      </>
    );

    return (
      <>
        <ChartLayout
          legendHeader={legendHeader}
          chart={renderChartContent}
          legend={legendContent}
          isLoading={isLoadingYears || isLoadingHistory || !isSettingsLoaded}
          loadingMessage={loadingYearsMessage}
          isEmpty={!hasData}
          emptyMessage={emptyMessage}
        />

        {/* Edit Modals */}
        <AccountEditModal
          isOpen={editingAccount !== null}
          onClose={() => setEditingAccount(null)}
          onSave={async (account) => {
            await budgetTrackerService.saveAccount(account);
            setEditingAccount(null);
          }}
          isEditing={true}
          account={editingAccount || undefined}
          isSaving={false}
        />
        <CategoryEditModal
          isOpen={editingCategory !== null}
          onClose={() => setEditingCategory(null)}
          onSave={async (category) => {
            await budgetTrackerService.saveCategory(category);
            setEditingCategory(null);
          }}
          isEditing={true}
          category={editingCategory || undefined}
          isSaving={false}
        />
        <ItemEditModal
          isOpen={editingItem !== null}
          onClose={() => setEditingItem(null)}
          item={editingItem || undefined}
          accounts={accounts}
          categories={categories}
        />
        <ItemEventEditModal
          isOpen={editingItemEvent !== null}
          onClose={() => setEditingItemEvent(null)}
          itemEvent={editingItemEvent || undefined}
          accounts={accounts}
          categories={categories}
          onEditItem={(item) => {
            setEditingItemEvent(null);
            setEditingItem(item);
          }}
        />
        <HistoryViewModal
          isOpen={viewingHistoryEventId !== null}
          onClose={() => setViewingHistoryEventId(null)}
          historyItem={historyItems.find((h) => h.id === viewingHistoryEventId)}
          parentItem={(() => {
            // Try to find the parent item from the history item's itemId
            const historyItem = historyItems.find(
              (h) => h.id === viewingHistoryEventId,
            );
            if (!historyItem) return undefined;
            // Look for the item in the current events
            const allEvents = [...allIncomeEvents, ...allExpenseEvents];
            const event = allEvents.find(
              (e) => e.item?.id === historyItem.itmId,
            );
            return event?.item as Item | undefined;
          })()}
          accounts={accounts}
          categories={categories}
        />

        {/* Settings Modal */}
        <StandardModalLayout
          isOpen={isSettingsOpen}
          onClose={() => setIsSettingsOpen(false)}
          title="Chart Settings - Cash Flow"
          hideSave
        >
          <IonList>
            <IonListHeader style={{ fontSize: '1.125rem', fontWeight: 500 }}>
              General
            </IonListHeader>
            <ZoomControls
              zoomLevel={zoomLevel}
              canZoomIn={canZoomIn}
              canZoomOut={canZoomOut}
              isDefaultZoom={isDefaultZoom}
              onZoomIn={zoomIn}
              onZoomOut={zoomOut}
              onResetZoom={resetZoom}
              style={{ paddingLeft: '24px' }}
            />
            <IonListHeader
              style={{
                fontSize: '1.125rem',
                fontWeight: 500,
                marginTop: '8px',
              }}
            >
              Display Options
            </IonListHeader>
            <IonItem
              button
              detail={false}
              onClick={() => setShowTrendLine((prev) => !prev)}
            >
              <IonLabel>Show trend line</IonLabel>
              <EBToggle slot="end" checked={showTrendLine} />
            </IonItem>
            <IonItem
              button
              detail={false}
              onClick={() => setNormalizeBarHeights((prev) => !prev)}
            >
              <IonLabel
                className="ion-text-wrap"
                style={{ paddingRight: '50px' }}
              >
                <h2>Normalize bar heights (recommended)</h2>
                <p>
                  Compresses large values so smaller ones stay visible. Bars
                  with jagged tops exceed their displayed height.
                </p>
              </IonLabel>
              <EBToggle slot="end" checked={normalizeBarHeights} />
            </IonItem>

            {accounts.length > 1 && (
              <>
                <IonListHeader
                  style={{ fontSize: '1.125rem', fontWeight: 500 }}
                >
                  Visible Accounts
                </IonListHeader>
                {accounts
                  .filter((account) => account.id)
                  .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))
                  .map((account) => {
                    const accountId = account.id!;
                    const isVisible = !hiddenAccountIds.includes(accountId);
                    return (
                      <IonItem
                        key={accountId}
                        button
                        detail={false}
                        onClick={() => toggleAccountVisibility(accountId)}
                      >
                        <IonLabel>{account.nm}</IonLabel>
                        <EBToggle slot="end" checked={isVisible} />
                      </IonItem>
                    );
                  })}
              </>
            )}
            {accounts.length <= 1 && (
              <IonItem lines="none">
                <IonLabel className="ion-text-wrap" color="medium">
                  Account filtering is available when you have multiple
                  accounts.
                </IonLabel>
              </IonItem>
            )}
          </IonList>
        </StandardModalLayout>

        <AggregatedPeriodInfoModal
          isOpen={isAggregatedPeriodInfoOpen}
          onClose={() => setIsAggregatedPeriodInfoOpen(false)}
        />
      </>
    );
  },
);

// React.memo (R-M4): ChartsPage holds ~30 state slices; without memo
// every page state change re-rendered the mounted 2-3k-line chart
// component (draw effects were guarded, but the render pass was not).
export default React.memo(D3CashFlowChart);
