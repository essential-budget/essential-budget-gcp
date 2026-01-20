import React, {
  useMemo,
  useState,
  useEffect,
  useRef,
  useCallback,
  forwardRef,
  useImperativeHandle,
} from 'react';
import { select } from 'd3-selection';
import { scaleBand } from 'd3-scale';
import { axisBottom, axisLeft } from 'd3-axis';
import { line, curveMonotoneX } from 'd3-shape';
import 'd3-transition';
import { IonLabel } from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import { EBToggle } from '@/core/components/EBToggle';
import { refreshOutline } from 'ionicons/icons';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useTheme } from '@/core/contexts/ThemeContext';
import { PeriodType } from './PeriodSelector';
import {
  getDateRangeForPeriod,
  formatDateRange,
  canNavigateToNextPeriod,
  canNavigateToPreviousPeriod,
} from '../../utils/chartUtils';
import {
  getEventsForPeriod,
  aggregatePeriodData,
  getPeriodDisplayName,
} from '../../utils/periodUtils';
import {
  ItemEvent,
  ItemEventStatus,
  Category,
  GridItemEvent,
  Account,
  Item,
} from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils, NumberUtils } from '@my-eb-app/shared';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import { useChartDataWithHistory } from '../../hooks/useChartDataWithHistory';
import { extractIncomeDatesFromEvents } from '../../utils/chartDataMerger';
import { useChartZoom } from '../../hooks/useChartZoom';
import { useFontSize } from '@/core/hooks/useFontSize';
import { useAppToast } from '@/core/hooks/useAppToast';
import { getScaledChartFonts, getFontScale } from '@/core/utils/FontScaleUtils';
import { StorageUtils } from '@/core/utils/StorageUtils';
import D3Tooltip, { TooltipPosition } from './d3/D3Tooltip';
import TreeLegend, { TreeLegendItem } from './d3/TreeLegend';
import { calculateDimensions, createLinearScale } from './d3/d3ChartUtils';
import { renderSankeyChart } from './d3/D3SankeyRenderer';
import ChartLayout from './ChartLayout';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import AccountEditModal from '@/features/budget-tracker/accounts-mgmt/components/AccountEditModal';
import CategoryEditModal from '@/features/budget-tracker/categories-mgmt/components/CategoryEditModal';
import ItemEditModal from '@/features/budget-tracker/items-mgmt/components/ItemEditModal';
import ItemEventEditModal from '@/features/budget-tracker/planner/components/ItemEventEditModal';
import HistoryViewModal from '@/features/budget-tracker/history/components/HistoryViewModal';
import './D3CashFlowChart.scss';
import { IonItem, IonList, IonListHeader, IonRange } from '@ionic/react';

/** Selection type for Sankey nodes */
export type SankeySelectionType = 'account' | 'category' | 'item' | 'itemEvent';

export interface SankeySelection {
  type: SankeySelectionType;
  id: string;
  nodeId: string;
  legendId?: string; // ID that matches TreeLegend item format
  entity: Account | Category | Item | ItemEvent;
}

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
  onToolbarSettingsClick?: (handler: (() => void) | null) => void;
  /** Callback when resolved count changes (for displaying in page title) */
  onResolvedCountChange?: (count: number) => void;
  /** Callback when history loading state changes */
  onLoadingStateChange?: (isLoading: boolean) => void;
  /** Chart display mode - 'bars' for bar chart, 'sankey' for flow diagram */
  chartMode: 'bars' | 'sankey';
  /** Callback when selection changes in Sankey mode */
  onSelectionChange?: (selection: SankeySelection | null) => void;
  /** Header content rendered at top of legend area (desktop only) */
  legendHeader?: React.ReactNode;
}

/** Handle for imperative actions on the chart */
export interface D3CashFlowChartHandle {
  /** Clear the current selection */
  deselect: () => void;
}

interface ChartDataPoint {
  label: string;
  date: Date;
  income: number;
  expense: number;
  net: number;
  incomeEvents: ItemEvent[];
  expenseEvents: ItemEvent[];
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
      onToolbarSettingsClick,
      onResolvedCountChange,
      onLoadingStateChange,
      chartMode,
      onSelectionChange,
      legendHeader,
    },
    ref,
  ) => {
    // Filter out header events for this chart
    const itemEvents = useMemo(
      () => gridItemEvents.filter((e): e is ItemEvent => !e.header),
      [gridItemEvents],
    );

    const { isMobile } = useApp();
    const { palette, customTheme, isDark } = useTheme();
    const { presentInfo } = useAppToast();
    const svgRef = useRef<SVGSVGElement>(null);
    const yAxisSvgRef = useRef<SVGSVGElement>(null); // Fixed Y-axis SVG
    const [scrollContainerNode, setScrollContainerNode] =
      useState<HTMLDivElement | null>(null);

    // Zoom hook for Sankey chart - only active in sankey mode
    const {
      zoomLevel,
      resetZoom,
      zoomIn,
      zoomOut,
      canZoomIn,
      canZoomOut,
      isDefaultZoom,
      containerRef: zoomContainerRef,
    } = useChartZoom({
      minScale: 0.5,
      maxScale: 3.0,
      zoomStep: 0.25,
    });

    // Ref callback for scroll container - just tracks the node
    const scrollContainerRef = useCallback((node: HTMLDivElement | null) => {
      setScrollContainerNode(node);
    }, []);

    // Effect to attach/detach zoom behavior based on chart mode
    // This ensures proper cleanup when switching between modes
    useEffect(() => {
      if (chartMode === 'sankey' && scrollContainerNode) {
        zoomContainerRef(scrollContainerNode);
      } else {
        // Detach zoom behavior in non-Sankey modes
        zoomContainerRef(null);
      }
    }, [chartMode, scrollContainerNode, zoomContainerRef]);
    const dimensionsRef = useRef({ width: 0, height: 0 });
    const [dimensionsKey, setDimensionsKey] = useState(0);
    const svgWidthRef = useRef(800); // Track actual SVG width for scrolling (use ref to avoid recreating renderChartContent)
    const [yAxisWidth, setYAxisWidth] = useState(70); // Dynamic width for Y-axis area
    const [sankeyDimensions, setSankeyDimensions] = useState({
      width: 0,
      height: 0,
    }); // Track effective Sankey dimensions for minimum sizing
    const [svgElement, setSvgElement] = useState<SVGSVGElement | null>(null);
    const [hoveredLegendItem, setHoveredLegendItem] =
      useState<TreeLegendItem | null>(null);
    const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
    const [isSettingsOpen, setIsSettingsOpen] = useState(false);
    const [displayLevels, setDisplayLevels] = useState({
      incomeCategories: false,
      incomeSubcategories: false,
      incomeItems: true,
      accounts: true,
      expenseCategories: true,
      expenseSubcategories: true,
      expenseItems: true,
    });
    const [hiddenAccounts, setHiddenAccounts] = useState<string[]>([]);
    const [showInnerLabels, setShowInnerLabels] = useState(true);
    const [showAmountsInDiagram, setShowAmountsInDiagram] = useState(false);
    const [showPercentagesInDiagram, setShowPercentagesInDiagram] =
      useState(true);
    const [percentDecimals, setPercentDecimals] = useState(1);
    const [showIndividualIncomeEvents, setShowIndividualIncomeEvents] =
      useState(true);
    const [includeIncomeEventName, setIncludeIncomeEventName] = useState(false);
    const [showIndividualExpenseEvents, setShowIndividualExpenseEvents] =
      useState(true);
    const [includeExpenseEventName, setIncludeExpenseEventName] =
      useState(false);
    // Layout settings stored in em for font-size scaling
    // Defaults:
    // Node Spacing: 10% of range [0.9375, 3.75] = 1.21875em
    // Node Width: 10% of range [0.625, 12.5] = 1.8125em
    // Column Spacing: 30% desktop (13.75em), 15% mobile (10em) of range [6.25, 31.25]
    const DEFAULT_NODE_PADDING_EM = 1.21875;
    const DEFAULT_NODE_WIDTH_EM = 1.8125;
    const DEFAULT_COLUMN_SPACING_EM_DESKTOP = 13.75; // 30%
    const DEFAULT_COLUMN_SPACING_EM_MOBILE = 10; // 15%
    const [columnSpacingEm, setColumnSpacingEm] = useState(
      isMobile
        ? DEFAULT_COLUMN_SPACING_EM_MOBILE
        : DEFAULT_COLUMN_SPACING_EM_DESKTOP,
    );
    const [nodeWidthEm, setNodeWidthEm] = useState(DEFAULT_NODE_WIDTH_EM);
    const [nodePaddingEm, setNodePaddingEm] = useState(DEFAULT_NODE_PADDING_EM);
    const [isSettingsLoaded, setIsSettingsLoaded] = useState(false);
    const [tooltipData, setTooltipData] = useState<{
      visible: boolean;
      position: TooltipPosition;
      data: ChartDataPoint | null;
      type: 'income' | 'expense' | 'net' | null;
    }>({ visible: false, position: { x: 0, y: 0 }, data: null, type: null });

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

    // Selection state for Sankey chart
    const [selectedNode, setSelectedNode] = useState<SankeySelection | null>(
      null,
    );

    // Load saved settings on mount
    useEffect(() => {
      const loadSettings = async () => {
        const saved = await StorageUtils.getSankeySettings();
        if (saved) {
          if (saved.displayLevels) {
            // Ensure we merge with defaults in case new keys are added later
            setDisplayLevels((prev) => ({ ...prev, ...saved.displayLevels }));
          }
          if (saved.showInnerLabels !== undefined) {
            setShowInnerLabels(saved.showInnerLabels);
          }
          if (saved.showAmountsInDiagram !== undefined) {
            setShowAmountsInDiagram(saved.showAmountsInDiagram);
          }
          if (saved.showPercentagesInDiagram !== undefined) {
            setShowPercentagesInDiagram(saved.showPercentagesInDiagram);
          }
          if (saved.percentDecimals !== undefined) {
            setPercentDecimals(saved.percentDecimals);
          }
          if (saved.hiddenAccounts) {
            setHiddenAccounts(saved.hiddenAccounts);
          }
          if (saved.showIndividualIncomeEvents !== undefined) {
            setShowIndividualIncomeEvents(saved.showIndividualIncomeEvents);
          }
          if (saved.includeIncomeEventName !== undefined) {
            setIncludeIncomeEventName(saved.includeIncomeEventName);
          }
          if (saved.showIndividualExpenseEvents !== undefined) {
            setShowIndividualExpenseEvents(saved.showIndividualExpenseEvents);
          }
          if (saved.includeExpenseEventName !== undefined) {
            setIncludeExpenseEventName(saved.includeExpenseEventName);
          }
          // Migrate old px values to em values
          // Old defaults were: columnSpacing=120-200px, nodeWidth=20px, nodePadding=30px
          // New em values: columnSpacing=12.5em, nodeWidth=1.25em, nodePadding=1.875em
          // If columnSpacing > 50, all values are old px format - convert to em by dividing by 16
          const isOldPxFormat =
            saved.columnSpacing !== undefined && saved.columnSpacing > 50;
          if (saved.columnSpacing !== undefined) {
            setColumnSpacingEm(
              isOldPxFormat ? saved.columnSpacing / 16 : saved.columnSpacing,
            );
          }
          if (saved.nodeWidth !== undefined) {
            setNodeWidthEm(
              isOldPxFormat ? saved.nodeWidth / 16 : saved.nodeWidth,
            );
          }
          if (saved.nodePadding !== undefined) {
            setNodePaddingEm(
              isOldPxFormat ? saved.nodePadding / 16 : saved.nodePadding,
            );
          }
        }
        setIsSettingsLoaded(true);
      };
      loadSettings();
    }, []);

    // Save settings when they change
    useEffect(() => {
      if (!isSettingsLoaded) return;
      StorageUtils.saveSankeySettings({
        displayLevels,
        showInnerLabels,
        showAmountsInDiagram,
        showPercentagesInDiagram,
        percentDecimals,
        hiddenAccounts,
        columnSpacing: columnSpacingEm,
        nodeWidth: nodeWidthEm,
        nodePadding: nodePaddingEm,
        showIndividualIncomeEvents,
        includeIncomeEventName,
        showIndividualExpenseEvents,
        includeExpenseEventName,
      });
    }, [
      displayLevels,
      showInnerLabels,
      showAmountsInDiagram,
      showPercentagesInDiagram,
      percentDecimals,
      hiddenAccounts,
      columnSpacingEm,
      nodeWidthEm,
      nodePaddingEm,
      showIndividualIncomeEvents,
      includeIncomeEventName,
      showIndividualExpenseEvents,
      includeExpenseEventName,
      isSettingsLoaded,
    ]);

    // Subscribe to full items list (with schedules) for editing
    useEffect(() => {
      const subscription = budgetTrackerService.items$.subscribe((items) => {
        setFullItems(items || []);
      });
      return () => subscription.unsubscribe();
    }, [budgetTrackerService]);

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

    // For pay period calculation, we pass incomeDates directly to getDateRangeForPeriod.
    // itemEvents is still passed for finding earliest event before first income (period -1).

    // Calculate date range for the selected period.
    // NOTE: This must be calculated BEFORE useChartDataWithHistory and passed as dateRangeOverride
    // to ensure history is fetched for the correct period boundaries.
    // For pay periods, we pass incomeDates directly (6th param) calculated from Items.
    // itemEvents is still passed to find earliest event before first income (for period -1).
    const periodDateRange = useMemo(
      () =>
        getDateRangeForPeriod(
          selectedPeriod,
          DateUtils.toDateAtNoon(new Date()),
          itemEvents, // Used to find earliest event before first income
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

    // Fetch and merge resolved items from history
    // IMPORTANT: Pass periodDateRange as dateRangeOverride to ensure history is fetched for
    // the correct period boundaries. Without this, the hook calculates its own date range
    // using itemEvents alone, which doesn't include resolved income events for pay periods.
    const {
      events: mergedEvents,
      historyItems,
      isLoadingHistory,
      error,
      // Year-based loading state for cache
      isLoadingYears,
      loadingYearsMessage,
    } = useChartDataWithHistory(
      itemEvents,
      selectedPeriod,
      periodOffset,
      categories,
      budgetTrackerService,
      accounts,
      periodDateRange, // Pass pre-calculated date range to ensure consistent filtering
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

    // Format date range for display
    const dateRangeText = useMemo(() => {
      return formatDateRange(
        periodDateRange.startDate,
        periodDateRange.endDate,
      );
    }, [periodDateRange]);

    useEffect(() => {
      onDateRangeChange?.(dateRangeText);
    }, [dateRangeText, onDateRangeChange]);

    // Navigation state - pass payPeriodIncomeDates for consistent pay period boundaries
    const canNavigatePrevious = useMemo(() => {
      const nonHeaderEvents = itemEvents.filter(
        (e): e is ItemEvent => !e.header,
      );
      return canNavigateToPreviousPeriod(
        nonHeaderEvents,
        selectedPeriod,
        periodOffset,
        categories,
        { dataType: 'all' },
        undefined,
        selectedPeriod === 'payperiod' ? payPeriodIncomeDates : undefined,
      );
    }, [itemEvents, selectedPeriod, periodOffset, categories, payPeriodIncomeDates]);

    // Pass payPeriodIncomeDates for consistent navigation with pay period boundaries
    const canNavigateNext = useMemo(() => {
      const nonHeaderEvents = itemEvents.filter(
        (e): e is ItemEvent => !e.header,
      );
      return canNavigateToNextPeriod(
        nonHeaderEvents,
        selectedPeriod,
        periodOffset,
        categories,
        { dataType: 'all', checkFutureData: true },
        selectedPeriod === 'payperiod' ? payPeriodIncomeDates : undefined,
      );
    }, [itemEvents, selectedPeriod, periodOffset, categories, payPeriodIncomeDates]);

    useEffect(() => {
      onNavigationStateChange?.(canNavigatePrevious, canNavigateNext);
    }, [canNavigatePrevious, canNavigateNext, onNavigationStateChange]);

    // Clear selection when period, offset, or chart mode changes
    useEffect(() => {
      setSelectedNode(null);
      onSelectionChange?.(null);
    }, [selectedPeriod, periodOffset, chartMode, onSelectionChange]);

    // Register settings click handler with toolbar when in sankey mode
    // Note: We wrap in () => () => to avoid React's functional update pattern
    // which would call the inner function immediately as a state updater
    useEffect(() => {
      if (chartMode === 'sankey') {
        onToolbarSettingsClick?.(() => () => setIsSettingsOpen(true));
      } else {
        onToolbarSettingsClick?.(() => null);
      }

      return () => {
        onToolbarSettingsClick?.(() => null);
      };
    }, [chartMode, onToolbarSettingsClick]);

    // Process data
    const { chartData, summaryStats, allIncomeEvents, allExpenseEvents } =
      useMemo(() => {
        if (Object.values(displayLevels).every((v) => !v)) {
          return {
            chartData: [],
            summaryStats: { totalIncome: 0, totalExpense: 0, netFlow: 0 },
            allIncomeEvents: [],
            allExpenseEvents: [],
          };
        }

        // Pass pre-calculated date range to ensure consistent period boundaries
        // even when nonHeaderMergedEvents contains history items with extra income events
        const { dailyData, periodStart, periodEnd } = getEventsForPeriod(
          nonHeaderMergedEvents,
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

                // Get category type - try embedded category first, then fall back to lookup
                // IMPORTANT: Check typ specifically because event.item?.category might be a
                // partial object without typ (e.g., from history-derived events during SSE refresh)
                const catId = event.item?.cat || event.item?.category?.id;
                const categoryType =
                  event.item?.category?.typ ||
                  categories.find((c) => c.id === catId)?.typ;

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
        nonHeaderMergedEvents,
        categories,
        currency,
        selectedPeriod,
        periodOffset,
        displayLevels,
        periodDateRange,
      ]);

    // Double-click handler for Sankey nodes
    const handleNodeDoubleClick = useCallback(
      (nodeId: string) => {
        // Parse node ID to determine type and find the entity
        // Node ID patterns (using __ as separator to avoid UUID dash conflicts):
        //   account-{accountId}
        //   income-category__{accountId}__{categoryId}
        //   category__{accountId}__{categoryId}
        //   income-item__{accountId}__{categoryId}__{itemName}
        //   item__{accountId}__{categoryId}__{itemName}
        //   income-event-{eventId}
        //   expense-event-{eventId}
        //   transfer__{sourceAccountId}__{destAccountId}

        if (nodeId.startsWith('account-')) {
          const accountId = nodeId.replace('account-', '');
          const account = accounts.find((a) => a.id === accountId);
          if (account) {
            setEditingAccount(account);
          } else {
            presentInfo('This account no longer exists or has been renamed.');
          }
        } else if (nodeId.startsWith('income-category__')) {
          // Income category: income-category__{accountId}__{categoryId}
          const parts = nodeId.replace('income-category__', '').split('__');
          const categoryId = parts[1]; // [accountId, categoryId]
          const category = categories.find((c) => c.id === categoryId);
          if (category) {
            setEditingCategory(category);
          } else {
            presentInfo('This category no longer exists or has been renamed.');
          }
        } else if (nodeId.startsWith('category__')) {
          // Expense category: category__{accountId}__{categoryId}
          const parts = nodeId.replace('category__', '').split('__');
          const categoryId = parts[1]; // [accountId, categoryId]
          const category = categories.find((c) => c.id === categoryId);
          if (category) {
            setEditingCategory(category);
          } else {
            presentInfo('This category no longer exists or has been renamed.');
          }
        } else if (
          nodeId.startsWith('income-event-') ||
          nodeId.startsWith('expense-event-')
        ) {
          // Individual event node: income-event-{eventId} or expense-event-{eventId}
          const eventId = nodeId.startsWith('income-event-')
            ? nodeId.replace('income-event-', '')
            : nodeId.replace('expense-event-', '');
          const allEvents = [...allIncomeEvents, ...allExpenseEvents];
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
                  '[D3CashFlowChart] Cannot edit event: missing schId',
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
        } else if (
          nodeId.startsWith('income-item__') ||
          nodeId.startsWith('item__')
        ) {
          // Item node: income-item__{accountId}__{categoryId}__{itemName} or item__{accountId}__{categoryId}__{itemName}
          const isIncomeItem = nodeId.startsWith('income-item__');
          const prefix = isIncomeItem ? 'income-item__' : 'item__';
          const parts = nodeId.replace(prefix, '').split('__');
          // parts = [accountId, categoryId, itemName]
          const itemName = parts[2];
          const events = isIncomeItem ? allIncomeEvents : allExpenseEvents;
          const event = events.find((e) => e.item?.nm === itemName);
          if (event?.item?.id) {
            // Find full item with schedule data
            const fullItem = fullItems.find((i) => i.id === event.item?.id);
            setEditingItem(fullItem || (event.item as Item));
          }
        } else if (nodeId.startsWith('transfer__')) {
          // Transfer node: transfer__{sourceAccountId}__{destAccountId}
          const parts = nodeId.replace('transfer__', '').split('__');
          const sourceAccountId = parts[0];
          const destAccountId = parts[1];
          // Look for a transfer item in the events
          const allEvents = [...allIncomeEvents, ...allExpenseEvents];
          const transferEvent = allEvents.find(
            (e) =>
              e.item?.xfr &&
              ((e.item.act === sourceAccountId &&
                e.item.xfr === destAccountId) ||
                (e.item.act === destAccountId &&
                  e.item.xfr === sourceAccountId)),
          );
          if (transferEvent?.item?.id) {
            // Find full item with schedule data
            const fullItem = fullItems.find(
              (i) => i.id === transferEvent.item?.id,
            );
            setEditingItem(fullItem || (transferEvent.item as Item));
          }
        }
      },
      [
        accounts,
        categories,
        allIncomeEvents,
        allExpenseEvents,
        fullItems,
        budgetTrackerService,
        presentInfo,
      ],
    );

    // Double-click handler for legend items
    // When showing individual events, open ItemEvent Edit; otherwise open Item Edit
    const handleLegendDoubleClick = useCallback(
      (legendItem: TreeLegendItem) => {
        // Handle account items - open AccountEditModal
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

        const allEvents = [...allIncomeEvents, ...allExpenseEvents];

        // Check if this is an individual event child (has isEvent metadata)
        if (legendItem.metadata?.isEvent) {
          // Find and open the ItemEvent for editing
          const event = allEvents.find((e) => e.id === legendItem.id);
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
        } else {
          // This is a grouped item - strip 'item__' prefix and parse comma-separated event IDs
          const rawId = legendItem.id.startsWith('item__')
            ? legendItem.id.slice(6) // Remove 'item__' prefix
            : legendItem.id;
          const eventIds = rawId.split(',');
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
        fullItems,
        budgetTrackerService,
        presentInfo,
      ],
    );

    // Parse node ID to determine selection type and find entity
    const parseNodeIdToSelection = useCallback(
      (nodeId: string): SankeySelection | null => {
        const allEvents = [...allIncomeEvents, ...allExpenseEvents];

        if (nodeId.startsWith('account-')) {
          const accountId = nodeId.replace('account-', '');
          const account = accounts.find((a) => a.id === accountId);
          if (account) {
            // legendId matches the format used in legendItems: account-{accountId}
            return {
              type: 'account',
              id: accountId,
              nodeId,
              legendId: nodeId,
              entity: account,
            };
          }
        } else if (
          nodeId.startsWith('income-category__') ||
          nodeId.startsWith('category__')
        ) {
          const isIncome = nodeId.startsWith('income-category__');
          const prefix = isIncome ? 'income-category__' : 'category__';
          const parts = nodeId.replace(prefix, '').split('__');
          const categoryId = parts[1];
          const category = categories.find((c) => c.id === categoryId);
          if (category) {
            return {
              type: 'category',
              id: categoryId,
              nodeId,
              entity: category,
            };
          }
        } else if (
          nodeId.startsWith('income-event-') ||
          nodeId.startsWith('expense-event-')
        ) {
          const eventId = nodeId.startsWith('income-event-')
            ? nodeId.replace('income-event-', '')
            : nodeId.replace('expense-event-', '');
          const event = allEvents.find((e) => e.id === eventId);
          if (event) {
            // legendId is just the eventId for individual events
            return {
              type: 'itemEvent',
              id: eventId,
              nodeId,
              legendId: eventId,
              entity: event,
            };
          }
        } else if (
          nodeId.startsWith('income-item__') ||
          nodeId.startsWith('item__')
        ) {
          const isIncomeItem = nodeId.startsWith('income-item__');
          const prefix = isIncomeItem ? 'income-item__' : 'item__';
          const parts = nodeId.replace(prefix, '').split('__');
          const itemName = parts[2];
          const events = isIncomeItem ? allIncomeEvents : allExpenseEvents;
          // Find all events with this item name to build the legendId
          const matchingEvents = events.filter((e) => e.item?.nm === itemName);
          const firstEvent = matchingEvents[0];
          if (firstEvent?.item) {
            // legendId matches the format used in legendItems: item__{eventId1},{eventId2},...
            const legendId = `item__${matchingEvents.map((e) => e.id).join(',')}`;
            return {
              type: 'item',
              id: firstEvent.item.id || nodeId,
              nodeId,
              legendId,
              entity: firstEvent.item as Item,
            };
          }
        }
        return null;
      },
      [accounts, categories, allIncomeEvents, allExpenseEvents],
    );

    // Click handler for Sankey nodes (single click to select)
    const handleNodeClick = useCallback(
      (nodeId: string) => {
        const selection = parseNodeIdToSelection(nodeId);
        setSelectedNode(selection);
        onSelectionChange?.(selection);
      },
      [parseNodeIdToSelection, onSelectionChange],
    );

    // Click handler for chart background (deselect)
    const handleBackgroundClick = useCallback(() => {
      setSelectedNode(null);
      onSelectionChange?.(null);
    }, [onSelectionChange]);

    // Expose deselect method to parent via ref
    useImperativeHandle(
      ref,
      () => ({
        deselect: handleBackgroundClick,
      }),
      [handleBackgroundClick],
    );

    // Hover handler for Sankey nodes
    const handleNodeHover = useCallback((node: { id: string } | null) => {
      setHoveredNodeId(node?.id || null);
    }, []);

    // Scroll to a chart node by its nodeId
    const scrollToChartNode = useCallback(
      (nodeId: string) => {
        if (!scrollContainerNode || !svgElement) return;

        // Find the node element by data-node-id attribute
        const nodeElement = svgElement.querySelector(
          `[data-node-id="${nodeId}"]`,
        ) as SVGRectElement | null;
        if (!nodeElement) return;

        // Get the node's position in the SVG
        const nodeRect = nodeElement.getBoundingClientRect();
        const containerRect = scrollContainerNode.getBoundingClientRect();

        // Calculate horizontal scroll position to center the node
        const nodeCenterX = nodeRect.left + nodeRect.width / 2;
        const containerCenterX = containerRect.left + containerRect.width / 2;
        const scrollLeft =
          scrollContainerNode.scrollLeft + (nodeCenterX - containerCenterX);

        // Calculate vertical scroll position to center the node
        const nodeCenterY = nodeRect.top + nodeRect.height / 2;
        const containerCenterY = containerRect.top + containerRect.height / 2;
        const scrollTop =
          scrollContainerNode.scrollTop + (nodeCenterY - containerCenterY);

        // Scroll smoothly to the node
        scrollContainerNode.scrollTo({
          left: Math.max(0, scrollLeft),
          top: Math.max(0, scrollTop),
          behavior: 'smooth',
        });
      },
      [scrollContainerNode, svgElement],
    );

    // Click handler for legend items (single click to select)
    const handleLegendClick = useCallback(
      (legendItem: TreeLegendItem | null) => {
        if (!legendItem) {
          // Background click in legend - deselect
          setSelectedNode(null);
          onSelectionChange?.(null);
          return;
        }

        const allEvents = [...allIncomeEvents, ...allExpenseEvents];

        // Helper to select and scroll to an account node
        const selectAccount = (accountId: string) => {
          if (!displayLevels.accounts || hiddenAccounts.includes(accountId)) {
            // Accounts not visible, nothing to select
            setSelectedNode(null);
            onSelectionChange?.(null);
            return;
          }
          const account = accounts.find((a) => a.id === accountId);
          if (account) {
            const nodeId = `account-${accountId}`;
            const selection: SankeySelection = {
              type: 'account',
              id: accountId,
              nodeId,
              legendId: nodeId, // Match legend item ID format
              entity: account,
            };
            setSelectedNode(selection);
            onSelectionChange?.(selection);
            scrollToChartNode(nodeId);
          }
        };

        // Helper to select and scroll to a category node
        const selectCategory = (
          accountId: string,
          categoryId: string,
          isIncome: boolean,
        ) => {
          const categoryVisible = isIncome
            ? displayLevels.incomeCategories
            : displayLevels.expenseCategories;
          if (!categoryVisible) {
            // Category not visible, try account
            selectAccount(accountId);
            return;
          }
          const category = categories.find((c) => c.id === categoryId);
          if (category) {
            const prefix = isIncome ? 'income-category__' : 'category__';
            const nodeId = `${prefix}${accountId}__${categoryId}`;
            const selection: SankeySelection = {
              type: 'category',
              id: categoryId,
              nodeId,
              entity: category,
            };
            setSelectedNode(selection);
            onSelectionChange?.(selection);
            scrollToChartNode(nodeId);
          }
        };

        // Helper to select and scroll to an item node
        const selectItem = (event: ItemEvent, isIncome: boolean) => {
          if (!event.item) return;
          const itemsVisible = isIncome
            ? displayLevels.incomeItems
            : displayLevels.expenseItems;
          const accountId = event.item.account?.id || event.item.act;
          const categoryId = event.item.category?.id || event.item.cat;

          if (!itemsVisible) {
            // Items not visible, try category
            selectCategory(accountId, categoryId, isIncome);
            return;
          }

          const itemName = event.item.nm;
          const prefix = isIncome ? 'income-item__' : 'item__';
          const nodeId = `${prefix}${accountId}__${categoryId}__${itemName}`;
          const selection: SankeySelection = {
            type: 'item',
            id: event.item.id || nodeId,
            nodeId,
            legendId: legendItem.id,
            entity: event.item as Item,
          };
          setSelectedNode(selection);
          onSelectionChange?.(selection);
          scrollToChartNode(nodeId);
        };

        // Handle account-level legend items
        if (legendItem.id.startsWith('account-')) {
          const accountId = legendItem.id.replace('account-', '');
          selectAccount(accountId);
          return;
        }

        // Check if this is an individual event
        if (legendItem.metadata?.isEvent) {
          const event = allEvents.find((e) => e.id === legendItem.id);
          if (event) {
            const isIncome = legendItem.metadata.isIncome;
            // Events in legend are only shown when showIndividualIncomeEvents/showIndividualExpenseEvents is true
            // But the chart may not show event-level nodes, so check if the node exists
            const eventNodeId = isIncome
              ? `income-event-${event.id}`
              : `expense-event-${event.id}`;

            // Check if event node exists in the chart
            const eventNodeExists = svgElement?.querySelector(
              `[data-node-id="${eventNodeId}"]`,
            );

            if (eventNodeExists) {
              const selection: SankeySelection = {
                type: 'itemEvent',
                id: event.id,
                nodeId: eventNodeId,
                legendId: event.id,
                entity: event,
              };
              setSelectedNode(selection);
              onSelectionChange?.(selection);
              scrollToChartNode(eventNodeId);
            } else {
              // Event node doesn't exist, fall back to item
              selectItem(event, isIncome);
            }
          }
        } else {
          // This is a grouped item - find the first event's item
          const rawId = legendItem.id.startsWith('item__')
            ? legendItem.id.slice(6)
            : legendItem.id;
          const eventIds = rawId.split(',');
          const firstEventId = eventIds[0];
          const event = allEvents.find((e) => e.id === firstEventId);

          if (event?.item) {
            const isIncome = legendItem.metadata?.isIncome;
            selectItem(event, isIncome);
          }
        }
      },
      [
        allIncomeEvents,
        allExpenseEvents,
        accounts,
        categories,
        displayLevels,
        hiddenAccounts,
        svgElement,
        onSelectionChange,
        scrollToChartNode,
      ],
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

      // Group all events by account, then by item name
      const allEvents = [...allIncomeEvents, ...allExpenseEvents];
      const eventsByAccount = new Map<
        string,
        Map<
          string,
          {
            total: number;
            ids: string[];
            events: typeof allEvents;
            categoryType: string | undefined;
            isIncome: boolean;
          }
        >
      >();

      allEvents.forEach((event) => {
        const accountId =
          event.item?.account?.id || event.item?.act || 'unknown';
        const itemName = event.item?.nm || 'Unknown';
        const categoryType = event.item?.category?.typ;
        const isIncome = allIncomeEvents.includes(event);

        if (!eventsByAccount.has(accountId)) {
          eventsByAccount.set(accountId, new Map());
        }
        const accountItems = eventsByAccount.get(accountId)!;

        if (!accountItems.has(itemName)) {
          accountItems.set(itemName, {
            total: 0,
            ids: [],
            events: [],
            categoryType,
            isIncome,
          });
        }
        const itemData = accountItems.get(itemName)!;
        itemData.total += event.amt || 0;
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

        const accountItems = eventsByAccount.get(accountId)!;
        let accountTotal = 0;

        // Build item children, sorted by type then name
        const itemChildren: TreeLegendItem[] = Array.from(
          accountItems.entries(),
        )
          .sort(([nameA, dataA], [nameB, dataB]) => {
            // First sort by type
            const typeOrderA = getTypeSortOrder(dataA.categoryType);
            const typeOrderB = getTypeSortOrder(dataB.categoryType);
            if (typeOrderA !== typeOrderB) return typeOrderA - typeOrderB;
            // Then sort alphabetically by name
            return nameA.localeCompare(nameB);
          })
          .map(([name, data]) => {
            accountTotal += data.isIncome ? data.total : -data.total;
            const color = getTypeColor(data.categoryType);
            const showIndividualEvents = data.isIncome
              ? showIndividualIncomeEvents
              : showIndividualExpenseEvents;

            const item: TreeLegendItem = {
              id: `item__${data.ids.join(',')}`,
              name,
              value: data.total,
              color,
              metadata: {
                isIncome: data.isIncome,
                categoryType: data.categoryType,
              },
            };

            if (showIndividualEvents) {
              item.children = data.events
                .sort((a, b) => a.payOn.getTime() - b.payOn.getTime())
                .map((event) => ({
                  id: event.id,
                  name: formatEventDate(event.payOn),
                  value: event.amt || 0,
                  // Use disabled color for resolved events
                  color: event.fromHistory ? chartColors.disabled : color,
                  metadata: {
                    isEvent: true,
                    isIncome: data.isIncome,
                    fromHistory: event.fromHistory,
                  },
                }));
            }

            return item;
          });

        items.push({
          id: `account-${accountId}`,
          name: accountName,
          value: accountTotal,
          color: accountColor,
          children: itemChildren,
          metadata: { isAccount: true },
        });
      });

      return items;
    }, [
      allIncomeEvents,
      allExpenseEvents,
      accounts,
      chartColors,
      palette.pal,
      showIndividualIncomeEvents,
      showIndividualExpenseEvents,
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

      // Handle Sankey mode
      if (chartMode === 'sankey') {
        // Clear Y-axis SVG in Sankey mode (not used)
        if (yAxisSvgRef.current) {
          select(yAxisSvgRef.current).selectAll('*').remove();
        }

        // Convert em values to px using scaled base font (16px × user font scale)
        // This ensures the layout scales with the user's accessibility font size setting
        const fontScale = getFontScale();
        const baseFontPx = 16 * fontScale;
        const columnSpacingPx = Math.round(columnSpacingEm * baseFontPx);
        const nodeWidthPx = Math.round(nodeWidthEm * baseFontPx);
        const nodePaddingPx = Math.round(nodePaddingEm * baseFontPx);

        const result = renderSankeyChart({
          svgElement,
          chartData,
          categories,
          currency,
          width: dimensions.width,
          height: dimensions.height,
          fontSize: scaledFontSizes.xAxisTick,
          showInnerLabels,
          showAmounts: showAmountsInDiagram,
          showPercentages: showPercentagesInDiagram,
          percentDecimals,
          displayLevels: { ...displayLevels, hiddenAccounts },
          // Hover from legend or direct node hover (legend takes precedence for backwards compat)
          hoveredEventId: hoveredLegendItem?.id || hoveredNodeId || null,
          selectedNodeId: selectedNode?.nodeId || null,
          onNodeHover: handleNodeHover,
          palette,
          columnSpacing: columnSpacingPx,
          nodeWidth: nodeWidthPx,
          nodePadding: nodePaddingPx,
          onNodeClick: handleNodeClick,
          onNodeDoubleClick: handleNodeDoubleClick,
          onBackgroundClick: handleBackgroundClick,
          // Disable individual events for quarterly/yearly - too many nodes
          showIndividualIncomeEvents:
            selectedPeriod !== 'quarterly' &&
            selectedPeriod !== 'yearly' &&
            showIndividualIncomeEvents,
          includeIncomeEventName,
          showIndividualExpenseEvents:
            selectedPeriod !== 'quarterly' &&
            selectedPeriod !== 'yearly' &&
            showIndividualExpenseEvents,
          includeExpenseEventName,
          isDark,
        });

        // Store effective dimensions for SVG sizing (triggers re-render to update SVG size)
        if (
          result &&
          (result.effectiveWidth !== sankeyDimensions.width ||
            result.effectiveHeight !== sankeyDimensions.height)
        ) {
          setSankeyDimensions({
            width: result.effectiveWidth,
            height: result.effectiveHeight,
          });
        }
        return;
      }

      // Handle bars mode (original implementation)
      // Use theme colors from chartColors useMemo
      const incomeBarColor = chartColors.income;
      const expenseBarColor = chartColors.expense;
      const netLineColor = chartColors.net;

      const isMobileView = dimensions.width < 768;

      // Calculate required width based on number of data points
      const MIN_GROUP_WIDTH = 80; // Minimum width per group (two bars + gap)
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
        bottom: 70,
        left: 0,
      };

      const dims = calculateDimensions(
        chartContentWidth,
        dimensions.height,
        margins,
      );

      // Update SVG width ref for horizontal scrolling (use ref to avoid triggering renderChartContent recreation)
      svgWidthRef.current = chartContentWidth;

      // Clear previous content
      svg.selectAll('*').remove();

      // Create scales
      // Band scale for bars (discrete positioning)
      const xBandScale = scaleBand()
        .domain(chartData.map((d) => d.label))
        .range([0, dims.innerWidth])
        .padding(0.3);

      // Calculate Y-axis domain to include all data points (bars and line)
      const maxPositive = Math.max(
        ...chartData.map((d) => Math.max(d.income, d.expense, d.net)),
      );
      const minNegative = Math.min(
        ...chartData.map((d) => d.net),
        0, // Always include zero
      );

      // Add 15% padding on both ends for visual breathing room
      const yScale = createLinearScale(
        [minNegative * 1.15, maxPositive * 1.15],
        [dims.innerHeight, 0],
      );

      // Create chart group
      const g = svg
        .append('g')
        .attr('transform', `translate(${dims.marginLeft},${dims.marginTop})`);

      // Add grid lines
      g.append('g')
        .attr('class', 'grid')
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

      // Add zero line
      g.append('line')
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

      // Draw income bars
      const incomeBars = g
        .selectAll('.bar-income')
        .data(chartData)
        .join('rect')
        .attr('class', 'bar-income')
        .attr(
          'x',
          (d) =>
            (xBandScale(d.label) ?? 0) +
            (bandWidth - 2 * barWidth - barGap) / 2,
        )
        .attr('width', barWidth)
        .attr('y', yScale(0))
        .attr('height', 0)
        .attr('fill', incomeBarColor)
        .attr('rx', 4)
        .attr('ry', 4)
        .style('pointer-events', 'none');

      // Animate income bars
      incomeBars
        .transition()
        .duration(600)
        .delay((d, i) => i * 50)
        .attr('y', (d) => yScale(d.income))
        .attr('height', (d) => Math.max(0, yScale(0) - yScale(d.income)));

      // Draw expense bars
      const expenseBars = g
        .selectAll('.bar-expense')
        .data(chartData)
        .join('rect')
        .attr('class', 'bar-expense')
        .attr(
          'x',
          (d) =>
            (xBandScale(d.label) ?? 0) +
            (bandWidth - 2 * barWidth - barGap) / 2 +
            barWidth +
            barGap,
        )
        .attr('width', barWidth)
        .attr('y', yScale(0))
        .attr('height', 0)
        .attr('fill', expenseBarColor)
        .attr('rx', 4)
        .attr('ry', 4)
        .style('pointer-events', 'none');

      // Animate expense bars
      expenseBars
        .transition()
        .duration(600)
        .delay((d, i) => i * 50)
        .attr('y', (d) => yScale(d.expense))
        .attr('height', (d) => Math.max(0, yScale(0) - yScale(d.expense)));

      // Draw net flow line (using band scale centers for alignment)
      const netLine = line<ChartDataPoint>()
        .curve(curveMonotoneX)
        .x((d) => (xBandScale(d.label) ?? 0) + bandWidth / 2)
        .y((d) => yScale(d.net));

      const netPath = g
        .append('path')
        .datum(chartData)
        .attr('class', 'line-net')
        .attr('fill', 'none')
        .attr('stroke', netLineColor)
        .attr('stroke-width', 3)
        .attr('d', netLine)
        .style('filter', `drop-shadow(0 2px 4px ${netLineColor}4D)`);

      // Animate net line
      const totalLength = (netPath.node() as SVGPathElement).getTotalLength();
      netPath
        .attr('stroke-dasharray', `${totalLength} ${totalLength}`)
        .attr('stroke-dashoffset', totalLength)
        .transition()
        .duration(1000)
        .delay(300)
        .attr('stroke-dashoffset', 0);

      // Add net flow dots with count badges (using band scale centers for alignment)
      const dotGroups = g
        .selectAll('.dot-group')
        .data(
          chartData.map((d) => ({
            ...d,
            totalEvents: d.incomeEvents.length + d.expenseEvents.length,
          })),
        )
        .join('g')
        .attr('class', 'dot-group')
        .attr('transform', (d) => {
          const cx = (xBandScale(d.label) ?? 0) + bandWidth / 2;
          const cy = yScale(d.net);
          return `translate(${cx},${cy})`;
        })
        .style('pointer-events', 'none');

      // Add main dot
      dotGroups
        .append('circle')
        .attr('class', 'dot-net')
        .attr('r', 0)
        .attr('fill', (d) => (d.net >= 0 ? netLineColor : expenseBarColor))
        .attr('stroke', 'var(--ion-background-color)')
        .attr('stroke-width', 2)
        .transition()
        .duration(400)
        .delay((d, i) => 1000 + i * 50)
        .attr('r', 4);

      // Add count badge if more than one event
      dotGroups
        .filter((d) => d.totalEvents > 1)
        .append('g')
        .attr('transform', 'translate(6, -6)')
        .each(function (d) {
          const badge = select(this);
          const badgeColor = d.net >= 0 ? netLineColor : expenseBarColor;

          // Background circle for count
          badge
            .append('circle')
            .attr('r', 8)
            .attr('fill', badgeColor)
            .attr('stroke', 'var(--ion-background-color)')
            .attr('stroke-width', 1.5);

          // Count text
          badge
            .append('text')
            .attr('text-anchor', 'middle')
            .attr('dy', '0.35em')
            .attr('fill', 'var(--ion-background-color)')
            .style('font-size', '10px')
            .style('font-weight', '600')
            .text(d.totalEvents);
        });

      // Add X axis using band scale for proper alignment
      const xAxis = axisBottom(xBandScale).tickFormat((d) => d as string);

      const xAxisGroup = g
        .append('g')
        .attr('class', 'x-axis')
        .attr('transform', `translate(0,${dims.innerHeight})`)
        .call(xAxis);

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
      // Y-axis values are in major units (dollars) from chartData
      // Use compact formatter for large values
      const formatYAxisValue = (d: number) => {
        const value = d as number;
        // For values >= 1000, use compact notation
        if (Math.abs(value) >= 1000) {
          return new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency,
            notation: 'compact',
            maximumFractionDigits: 1,
          }).format(value);
        }
        // For smaller values, use standard formatting with no decimals
        return new Intl.NumberFormat('en-US', {
          style: 'currency',
          currency,
          minimumFractionDigits: 0,
          maximumFractionDigits: 0,
        }).format(value);
      };

      if (yAxisSvgRef.current) {
        const yAxisSvg = select(yAxisSvgRef.current);
        yAxisSvg.selectAll('*').remove();

        // Measure the widest Y-axis label to determine axis width
        const yTickValues = yScale.ticks(5);
        let maxLabelWidth = 0;
        yTickValues.forEach((tickValue) => {
          const labelText = formatYAxisValue(tickValue);
          const tempText = yAxisSvg
            .append('text')
            .style('font-size', `${scaledFontSizes.yAxisTick}px`)
            .style(
              'font-family',
              'var(--eb-theme-font-data, var(--ion-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif))',
            )
            .style('visibility', 'hidden')
            .text(labelText);
          const labelWidth =
            (tempText.node() as SVGTextElement)?.getComputedTextLength() || 0;
          maxLabelWidth = Math.max(maxLabelWidth, labelWidth);
          tempText.remove();
        });

        // Calculate Y-axis width: label width + padding
        // Use a small multiplier (1.1) to account for any font rendering differences
        const measuredWidth = Math.ceil(maxLabelWidth * 1.1);
        const leftPadding = 10; // Enough space so "-$" isn't cropped
        const rightPadding = 6;
        const calculatedYAxisWidth = measuredWidth + leftPadding + rightPadding;

        // Update Y-axis width state if changed
        if (calculatedYAxisWidth !== yAxisWidth) {
          setYAxisWidth(calculatedYAxisWidth);
        }

        const yAxis = axisLeft(yScale)
          .ticks(5)
          .tickFormat((d) => formatYAxisValue(d as number));

        // Position axis so labels are right-aligned within the Y-axis area
        const yAxisGroup = yAxisSvg
          .append('g')
          .attr(
            'transform',
            `translate(${calculatedYAxisWidth - rightPadding},${dims.marginTop})`,
          );

        yAxisGroup
          .call(yAxis)
          .selectAll('text')
          .style('font-size', `${scaledFontSizes.yAxisTick}px`)
          .style('fill', 'var(--ion-text-color)');

        yAxisGroup.select('.domain').remove();
        yAxisGroup.selectAll('.tick line').remove();
      }

      // Add vertical crosshair line (hidden by default)
      const crosshair = g
        .append('line')
        .attr('class', 'crosshair')
        .attr('y1', 0)
        .attr('y2', dims.innerHeight)
        .attr('stroke', 'var(--ion-color-medium)')
        .attr('stroke-width', 1)
        .attr('stroke-dasharray', '4,4')
        .style('opacity', 0)
        .style('pointer-events', 'none');

      // Add invisible overlay for hover detection
      if (dims.innerWidth > 0 && dims.innerHeight > 0) {
        g.append('rect')
          .attr('class', 'hover-overlay')
          .attr('width', dims.innerWidth)
          .attr('height', dims.innerHeight)
          .style('fill', 'none')
          .style('pointer-events', 'all')
          .on('mousemove', (event) => {
            // Get mouse position relative to the group element
            const svgRect = svgElement.getBoundingClientRect();
            const xPos = event.clientX - svgRect.left - dims.marginLeft;

            if (xPos < 0 || xPos > dims.innerWidth) {
              crosshair.style('opacity', 0);
              setTooltipData({
                visible: false,
                position: { x: 0, y: 0 },
                data: null,
                type: null,
              });
              return;
            }

            // Find closest data point by band position
            const labels = chartData.map((d) => d.label);
            let closestIndex = 0;
            let minDistance = Infinity;

            labels.forEach((label, i) => {
              const bandCenter = (xBandScale(label) ?? 0) + bandWidth / 2;
              const distance = Math.abs(xPos - bandCenter);
              if (distance < minDistance) {
                minDistance = distance;
                closestIndex = i;
              }
            });

            const d = chartData[closestIndex];
            const dataPointX = (xBandScale(d.label) ?? 0) + bandWidth / 2;
            const threshold = bandWidth / 2;

            if (minDistance <= threshold && d) {
              // Snap crosshair to the band center
              crosshair
                .attr('x1', dataPointX)
                .attr('x2', dataPointX)
                .style('opacity', 0.5);

              const container =
                svgElement.parentElement?.getBoundingClientRect();
              if (container) {
                setTooltipData({
                  visible: true,
                  position: {
                    x: event.clientX - container.left,
                    y: event.clientY - container.top,
                  },
                  data: d,
                  type: 'net',
                });
              }
            } else {
              crosshair.style('opacity', 0);
              setTooltipData({
                visible: false,
                position: { x: 0, y: 0 },
                data: null,
                type: null,
              });
            }
          })
          .on('mouseleave', () => {
            crosshair.style('opacity', 0);
            setTooltipData({
              visible: false,
              position: { x: 0, y: 0 },
              data: null,
              type: null,
            });
          });
      }
    }, [
      svgElement,
      chartData,
      fontSize,
      scaledFontSizes,
      currency,
      dimensionsKey,
      chartMode,
      yAxisWidth,
      categories,
      displayLevels,
      hiddenAccounts,
      showInnerLabels,
      showAmountsInDiagram,
      showPercentagesInDiagram,
      percentDecimals,
      chartColors,
      columnSpacingEm,
      nodeWidthEm,
      nodePaddingEm,
      palette,
      hoveredLegendItem,
      hoveredNodeId,
      selectedNode,
      handleNodeClick,
      handleNodeDoubleClick,
      handleBackgroundClick,
      handleNodeHover,
      showIndividualIncomeEvents,
      includeIncomeEventName,
      showIndividualExpenseEvents,
      includeExpenseEventName,
      isDark,
    ]);

    // Handle hover effects
    useEffect(() => {
      if (!svgRef.current || !chartData.length) return;

      const svg = select(svgRef.current);

      if (hoveredLegendItem) {
        const type = hoveredLegendItem.id;

        // Check if this is a parent item (income, expense, net) or a child item (individual event)
        const isParent =
          type === 'income' || type === 'expense' || type === 'net';

        if (isParent) {
          // Hovering over parent - highlight all bars of that type
          svg
            .selectAll('.bar-income')
            .style('opacity', type === 'income' ? 1 : 0.3);
          svg
            .selectAll('.bar-expense')
            .style('opacity', type === 'expense' ? 1 : 0.3);
          svg.select('.line-net').style('opacity', type === 'net' ? 1 : 0.3);
          svg
            .selectAll('.dot-group')
            .style('opacity', type === 'net' ? 1 : 0.3);
        } else {
          // Hovering over child (grouped item or individual event) - find which periods contain these events
          // Strip 'item__' prefix if present, then parse comma-separated event IDs
          const rawId = type.startsWith('item__') ? type.slice(6) : type;
          const eventIds = new Set(rawId.split(','));
          let periodIndex = -1;
          let eventType: 'income' | 'expense' | null = null;

          // Find which period contains any of these events
          chartData.forEach((d, i) => {
            const hasIncomeEvent = d.incomeEvents.some((e) =>
              eventIds.has(e.id),
            );
            const hasExpenseEvent = d.expenseEvents.some((e) =>
              eventIds.has(e.id),
            );

            if (hasIncomeEvent) {
              periodIndex = i;
              eventType = 'income';
            } else if (hasExpenseEvent) {
              periodIndex = i;
              eventType = 'expense';
            }
          });

          if (periodIndex >= 0) {
            // Highlight only the bars for this period
            svg
              .selectAll('.bar-income')
              .style('opacity', (d, i) =>
                i === periodIndex && eventType === 'income' ? 1 : 0.3,
              );
            svg
              .selectAll('.bar-expense')
              .style('opacity', (d, i) =>
                i === periodIndex && eventType === 'expense' ? 1 : 0.3,
              );
            svg.select('.line-net').style('opacity', 0.3);
            svg
              .selectAll('.dot-group')
              .style('opacity', (d, i) => (i === periodIndex ? 1 : 0.3));
          }
        }
      } else {
        // No hover - reset all to full opacity
        svg.selectAll('.bar-income').style('opacity', 1);
        svg.selectAll('.bar-expense').style('opacity', 1);
        svg.select('.line-net').style('opacity', 1);
        svg.selectAll('.dot-group').style('opacity', 1);
      }
    }, [hoveredLegendItem, chartData]);

    if (error) {
      console.error('Chart history error:', error);
    }

    // IMPORTANT: Use itemEvents (not nonHeaderMergedEvents) for period boundary calculation
    // History items may contain income events that would shift pay period boundaries
    const today = DateUtils.toDateAtNoon(new Date());
    const { startDate, endDate } = getDateRangeForPeriod(
      selectedPeriod,
      today,
      itemEvents,
      categories,
      periodOffset,
    );
    const isCurrentPeriod = today >= startDate && today < endDate;
    // Check if there's actual cash flow data (non-zero income or expenses)
    const hasData =
      chartData.length > 0 &&
      (summaryStats.totalIncome > 0 || summaryStats.totalExpense > 0);

    // Empty message for no data
    const emptyMessage = (
      <div
        style={{
          textAlign: 'center',
          height: '100%',
          display: 'flex',
          alignItems: 'start',
        }}
      >
        <p
          style={{
            position: 'relative',
            top: '2em',
            fontSize: `${scaledFontSizes.emptyStateSubtext}px`,
            fontWeight: 500,
          }}
        >
          No cash flow data for{' '}
          {getPeriodDisplayName(
            selectedPeriod,
            startDate,
            endDate,
            isCurrentPeriod,
          )}
        </p>
      </div>
    );

    // Render chart content
    const renderChartContent = (layoutDimensions: {
      width: number;
      height: number;
    }) => {
      // Update dimensions ref without causing setState during render
      if (
        dimensionsRef.current.width !== layoutDimensions.width ||
        dimensionsRef.current.height !== layoutDimensions.height
      ) {
        dimensionsRef.current = layoutDimensions;
        // Trigger chart re-render via a ref update that useEffect will detect
        setTimeout(() => setDimensionsKey((prev) => prev + 1), 0);
      }

      return (
        <div
          style={{
            position: 'relative',
            width: layoutDimensions.width,
            height: layoutDimensions.height,
          }}
        >
          {/* Fixed Y-axis SVG (only for bars mode) */}
          {chartMode === 'bars' && (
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
          )}

          {/* Chart scroll container */}
          <div
            ref={scrollContainerRef}
            style={{
              position: 'absolute',
              top: 0,
              left: chartMode === 'bars' ? yAxisWidth : 0,
              right: 0,
              bottom: 0,
              overflow: 'auto',
              WebkitOverflowScrolling: 'touch',
              overscrollBehavior: 'contain',
            }}
          >
            <svg
              ref={svgCallbackRef}
              width={
                chartMode === 'sankey'
                  ? Math.max(layoutDimensions.width, sankeyDimensions.width)
                  : svgWidthRef.current
              }
              height={
                chartMode === 'sankey'
                  ? Math.max(layoutDimensions.height, sankeyDimensions.height)
                  : layoutDimensions.height
              }
              style={{
                display: 'block',
                minWidth:
                  chartMode === 'sankey'
                    ? 'auto'
                    : layoutDimensions.width - yAxisWidth,
                // Apply zoom transform in Sankey mode - scales everything including click targets
                ...(chartMode === 'sankey' && zoomLevel !== 1
                  ? {
                      transform: `scale(${zoomLevel})`,
                      transformOrigin: 'top left',
                    }
                  : {}),
              }}
            />
            {/* Spacer div to make scroll container aware of zoomed SVG size */}
            {chartMode === 'sankey' && zoomLevel > 1 && (
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width:
                    Math.max(layoutDimensions.width, sankeyDimensions.width) *
                    zoomLevel,
                  height:
                    Math.max(layoutDimensions.height, sankeyDimensions.height) *
                    zoomLevel,
                  pointerEvents: 'none',
                }}
              />
            )}
          </div>

          {/* Scroll indicators - fade gradients on edges (only for bars mode) */}
          {chartMode === 'bars' &&
            svgWidthRef.current > layoutDimensions.width - yAxisWidth && (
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

          <D3Tooltip
            visible={tooltipData.visible}
            position={tooltipData.position}
            containerWidth={layoutDimensions.width}
            containerHeight={layoutDimensions.height}
          >
            {tooltipData.data && tooltipData.type && (
              <>
                <p style={{ margin: 0, fontWeight: 600, marginBottom: '8px' }}>
                  {tooltipData.data.label}
                </p>
                {tooltipData.type === 'income' && (
                  <p
                    style={{
                      margin: '4px 0',
                      fontSize: `${scaledFontSizes.tooltip}px`,
                      color: chartColors.income,
                      fontWeight: 600,
                    }}
                  >
                    Income:{' '}
                    {NumberUtils.getFormatter(currency).format(
                      tooltipData.data.income,
                    )}
                  </p>
                )}
                {tooltipData.type === 'expense' && (
                  <p
                    style={{
                      margin: '4px 0',
                      fontSize: `${scaledFontSizes.tooltip}px`,
                      color: chartColors.expense,
                      fontWeight: 600,
                    }}
                  >
                    Expenses:{' '}
                    {NumberUtils.getFormatter(currency).format(
                      tooltipData.data.expense,
                    )}
                  </p>
                )}
                {tooltipData.type === 'net' && (
                  <>
                    {/* Income Events */}
                    {tooltipData.data.incomeEvents.length > 0 && (
                      <div style={{ marginBottom: '8px' }}>
                        <p
                          style={{
                            margin: '4px 0',
                            fontSize: `${scaledFontSizes.tooltip}px`,
                            color: chartColors.income,
                            fontWeight: 600,
                          }}
                        >
                          Income:{' '}
                          {NumberUtils.getFormatter(currency).format(
                            tooltipData.data.income,
                          )}
                        </p>
                        {(() => {
                          // Group events by name and count occurrences
                          const nameCounts = new Map<string, number>();
                          tooltipData.data.incomeEvents.forEach((event) => {
                            const name = event.item?.nm || 'Unknown';
                            nameCounts.set(
                              name,
                              (nameCounts.get(name) || 0) + 1,
                            );
                          });

                          // Sort by count (descending) then by name
                          const sortedNames = Array.from(
                            nameCounts.entries(),
                          ).sort(
                            (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
                          );

                          const MAX_ITEMS = 3;
                          const displayItems = sortedNames.slice(0, MAX_ITEMS);
                          const remainingCount = sortedNames.length - MAX_ITEMS;

                          return (
                            <>
                              {displayItems.map(([name, count], idx) => (
                                <p
                                  key={idx}
                                  style={{
                                    margin: '1px 0 1px 12px',
                                    fontSize: `${scaledFontSizes.tooltip - 1}px`,
                                    color: 'var(--ion-text-color)',
                                  }}
                                >
                                  • {name}
                                  {count > 1 ? ` (${count})` : ''}
                                </p>
                              ))}
                              {remainingCount > 0 && (
                                <p
                                  style={{
                                    margin: '1px 0 1px 12px',
                                    fontSize: `${scaledFontSizes.tooltip - 1}px`,
                                    color: 'var(--ion-color-medium)',
                                    fontStyle: 'italic',
                                  }}
                                >
                                  ...and {remainingCount} more
                                </p>
                              )}
                            </>
                          );
                        })()}
                      </div>
                    )}

                    {/* Expense Events */}
                    {tooltipData.data.expenseEvents.length > 0 && (
                      <div style={{ marginBottom: '8px' }}>
                        <p
                          style={{
                            margin: '4px 0',
                            fontSize: `${scaledFontSizes.tooltip}px`,
                            color: chartColors.expense,
                            fontWeight: 600,
                          }}
                        >
                          Expenses:{' '}
                          {NumberUtils.getFormatter(currency).format(
                            tooltipData.data.expense,
                          )}
                        </p>
                        {(() => {
                          // Group events by name and count occurrences
                          const nameCounts = new Map<string, number>();
                          tooltipData.data.expenseEvents.forEach((event) => {
                            const name = event.item?.nm || 'Unknown';
                            nameCounts.set(
                              name,
                              (nameCounts.get(name) || 0) + 1,
                            );
                          });

                          // Sort by count (descending) then by name
                          const sortedNames = Array.from(
                            nameCounts.entries(),
                          ).sort(
                            (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
                          );

                          const MAX_ITEMS = 3;
                          const displayItems = sortedNames.slice(0, MAX_ITEMS);
                          const remainingCount = sortedNames.length - MAX_ITEMS;

                          return (
                            <>
                              {displayItems.map(([name, count], idx) => (
                                <p
                                  key={idx}
                                  style={{
                                    margin: '1px 0 1px 12px',
                                    fontSize: `${scaledFontSizes.tooltip - 1}px`,
                                    color: 'var(--ion-text-color)',
                                  }}
                                >
                                  • {name}
                                  {count > 1 ? ` (${count})` : ''}
                                </p>
                              ))}
                              {remainingCount > 0 && (
                                <p
                                  style={{
                                    margin: '1px 0 1px 12px',
                                    fontSize: `${scaledFontSizes.tooltip - 1}px`,
                                    color: 'var(--ion-color-medium)',
                                    fontStyle: 'italic',
                                  }}
                                >
                                  ...and {remainingCount} more
                                </p>
                              )}
                            </>
                          );
                        })()}
                      </div>
                    )}

                    {/* Net Flow Total */}
                    <p
                      style={{
                        margin: '4px 0',
                        fontSize: `${scaledFontSizes.tooltip}px`,
                        fontWeight: 600,
                        color:
                          tooltipData.data.net >= 0
                            ? chartColors.net
                            : chartColors.expense,
                        borderTop: '1px solid var(--ion-color-light)',
                        paddingTop: '4px',
                        marginTop: '8px',
                      }}
                    >
                      Net Flow:{' '}
                      {NumberUtils.getFormatter(currency).format(
                        tooltipData.data.net,
                      )}
                    </p>
                  </>
                )}
              </>
            )}
          </D3Tooltip>
        </div>
      );
    };

    const renderSettingsModal = () => {
      const incomeLevels = [
        'incomeCategories',
        'incomeSubcategories',
        'incomeItems',
      ] as const;
      const expenseLevels = [
        'expenseCategories',
        'expenseSubcategories',
        'expenseItems',
      ] as const;

      const formatLevelName = (level: string) => {
        const nameMap: Record<string, string> = {
          incomeCategories: 'Show categories',
          incomeSubcategories: 'Show subcategories',
          incomeItems: 'Show items',
          expenseCategories: 'Show categories',
          expenseSubcategories: 'Show subcategories',
          expenseItems: 'Show items',
        };
        return nameMap[level] || level;
      };

      const nestedItemStyle = { paddingLeft: '24px' };

      return (
        <StandardModalLayout
          isOpen={isSettingsOpen}
          onClose={() => setIsSettingsOpen(false)}
          title="Chart Settings - Flow Diagram"
          hideSave
          className="cash-flow-settings-modal"
        >
          <IonList>
            <IonListHeader style={{ fontSize: '1.125rem', fontWeight: 500 }}>
              General
            </IonListHeader>
            <IonItem
              button
              style={nestedItemStyle}
              onClick={() => setShowInnerLabels((prev) => !prev)}
            >
              <IonLabel style={{ fontSize: '1rem' }}>
                Show inner labels
              </IonLabel>
              <EBToggle slot="end" checked={showInnerLabels} />
            </IonItem>
            <IonItem
              button
              style={nestedItemStyle}
              onClick={() => setShowAmountsInDiagram((prev) => !prev)}
            >
              <IonLabel style={{ fontSize: '1rem' }}>Show amounts</IonLabel>
              <EBToggle slot="end" checked={showAmountsInDiagram} />
            </IonItem>
            <IonItem
              button
              style={nestedItemStyle}
              onClick={() => setShowPercentagesInDiagram((prev) => !prev)}
            >
              <IonLabel style={{ fontSize: '1rem' }}>Show percentages</IonLabel>
              <EBToggle slot="end" checked={showPercentagesInDiagram} />
            </IonItem>
            {showPercentagesInDiagram && (
              <IonItem style={{ paddingLeft: '40px' }}>
                <IonLabel position="stacked" style={{ fontSize: '1rem' }}>
                  Decimal places: {percentDecimals}
                </IonLabel>
                <IonRange
                  min={0}
                  max={4}
                  step={1}
                  value={percentDecimals}
                  snaps
                  ticks
                  onIonChange={(e) =>
                    setPercentDecimals(e.detail.value as number)
                  }
                />
              </IonItem>
            )}
            <IonItem style={nestedItemStyle}>
              <IonLabel style={{ fontSize: '1rem' }}>
                Zoom: {Math.round(zoomLevel * 100)}%
              </IonLabel>
              <div
                slot="end"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <button
                  onClick={zoomOut}
                  disabled={!canZoomOut}
                  style={{
                    padding: '4px 12px',
                    fontSize: '1rem',
                    borderRadius: '4px',
                    border: '1px solid var(--ion-color-medium)',
                    background: 'var(--ion-background-color)',
                    color: canZoomOut
                      ? 'var(--ion-text-color)'
                      : 'var(--ion-color-medium)',
                    cursor: canZoomOut ? 'pointer' : 'not-allowed',
                  }}
                >
                  −
                </button>
                <button
                  onClick={zoomIn}
                  disabled={!canZoomIn}
                  style={{
                    padding: '4px 12px',
                    fontSize: '1rem',
                    borderRadius: '4px',
                    border: '1px solid var(--ion-color-medium)',
                    background: 'var(--ion-background-color)',
                    color: canZoomIn
                      ? 'var(--ion-text-color)'
                      : 'var(--ion-color-medium)',
                    cursor: canZoomIn ? 'pointer' : 'not-allowed',
                  }}
                >
                  +
                </button>
                {!isDefaultZoom && (
                  <button
                    onClick={resetZoom}
                    style={{
                      padding: '4px 8px',
                      fontSize: '0.85rem',
                      borderRadius: '4px',
                      border: '1px solid var(--ion-color-medium)',
                      background: 'var(--ion-background-color)',
                      color: 'var(--ion-text-color)',
                      cursor: 'pointer',
                    }}
                  >
                    Reset
                  </button>
                )}
              </div>
            </IonItem>
            <IonItem style={nestedItemStyle}>
              {(() => {
                // Node Spacing: 0% = 0.9375em (min, prevents text overlap), 100% = 3.75em (max)
                const minEm = 0.9375;
                const maxEm = 3.75;
                const percent = Math.round(
                  ((nodePaddingEm - minEm) / (maxEm - minEm)) * 100,
                );
                return (
                  <>
                    <IonLabel position="stacked" style={{ fontSize: '1rem' }}>
                      Node Spacing: {percent}%
                    </IonLabel>
                    <IonRange
                      min={0}
                      max={100}
                      step={5}
                      value={percent}
                      onIonChange={(e) => {
                        const newPercent = e.detail.value as number;
                        setNodePaddingEm(
                          minEm + (newPercent / 100) * (maxEm - minEm),
                        );
                      }}
                    />
                  </>
                );
              })()}
            </IonItem>
            <IonItem style={nestedItemStyle}>
              {(() => {
                // Node Width: 0% = 0.625em (min), 100% = 12.5em (max)
                const minEm = 0.625;
                const maxEm = 12.5;
                const percent = Math.round(
                  ((nodeWidthEm - minEm) / (maxEm - minEm)) * 100,
                );
                return (
                  <>
                    <IonLabel position="stacked" style={{ fontSize: '1rem' }}>
                      Node Width: {percent}%
                    </IonLabel>
                    <IonRange
                      min={0}
                      max={100}
                      step={5}
                      value={percent}
                      onIonChange={(e) => {
                        const newPercent = e.detail.value as number;
                        const newNodeWidthEm =
                          minEm + (newPercent / 100) * (maxEm - minEm);
                        setNodeWidthEm(newNodeWidthEm);
                        // Ensure column spacing stays above minimum (nodeWidth + 3em, min 6.25em)
                        const minColumnSpacingEm = Math.max(
                          6.25,
                          newNodeWidthEm + 3,
                        );
                        if (columnSpacingEm < minColumnSpacingEm) {
                          setColumnSpacingEm(minColumnSpacingEm);
                        }
                      }}
                    />
                  </>
                );
              })()}
            </IonItem>
            <IonItem style={nestedItemStyle}>
              {(() => {
                // Column Spacing: 0% = minRequired, 100% = 31.25em (max)
                const maxEm = 31.25;
                const minRequiredEm = Math.max(6.25, nodeWidthEm + 3);
                const effectiveEm = Math.max(columnSpacingEm, minRequiredEm);
                const range = maxEm - minRequiredEm;
                const percent =
                  range > 0
                    ? Math.round(((effectiveEm - minRequiredEm) / range) * 100)
                    : 0;
                return (
                  <>
                    <IonLabel position="stacked" style={{ fontSize: '1rem' }}>
                      Column Spacing: {percent}%
                    </IonLabel>
                    <IonRange
                      min={0}
                      max={100}
                      step={5}
                      value={percent}
                      onIonChange={(e) => {
                        const newPercent = e.detail.value as number;
                        setColumnSpacingEm(
                          minRequiredEm + (newPercent / 100) * range,
                        );
                      }}
                    />
                  </>
                );
              })()}
            </IonItem>

            <IonListHeader
              style={{
                fontSize: '1.125rem',
                fontWeight: 500,
                marginTop: '8px',
              }}
            >
              Accounts
            </IonListHeader>
            <IonItem
              button
              style={nestedItemStyle}
              onClick={() =>
                setDisplayLevels((prev) => ({
                  ...prev,
                  accounts: !prev.accounts,
                }))
              }
            >
              <IonLabel style={{ fontSize: '1rem' }}>
                Show account level
              </IonLabel>
              <EBToggle slot="end" checked={displayLevels.accounts} />
            </IonItem>
            {accounts.length > 1 && (
              <>
                <IonItem style={nestedItemStyle} lines="none">
                  <IonLabel
                    style={{
                      fontSize: '0.8125rem',
                      fontWeight: 500,
                      color: 'var(--ion-color-medium)',
                    }}
                  >
                    Data Filters
                  </IonLabel>
                </IonItem>
                {accounts
                  .filter((account) => account.id)
                  .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))
                  .map((account) => {
                    const accountId = account.id!;
                    const isVisible = !hiddenAccounts.includes(accountId);
                    return (
                      <IonItem
                        key={accountId}
                        button
                        style={{ paddingLeft: '40px' }}
                        onClick={() => {
                          if (isVisible) {
                            setHiddenAccounts((prev) => [...prev, accountId]);
                          } else {
                            setHiddenAccounts((prev) =>
                              prev.filter((id) => id !== accountId),
                            );
                          }
                        }}
                      >
                        <IonLabel style={{ fontSize: '1rem' }}>
                          {account.nm}
                        </IonLabel>
                        <EBToggle slot="end" checked={isVisible} />
                      </IonItem>
                    );
                  })}
              </>
            )}

            <IonListHeader
              style={{
                fontSize: '1.125rem',
                fontWeight: 500,
                marginTop: '8px',
              }}
            >
              Income
            </IonListHeader>
            {incomeLevels.map((level) => (
              <IonItem
                key={level}
                button
                style={nestedItemStyle}
                onClick={() =>
                  setDisplayLevels((prev) => ({
                    ...prev,
                    [level]: !prev[level],
                  }))
                }
              >
                <IonLabel style={{ fontSize: '1rem' }}>
                  {formatLevelName(level)}
                </IonLabel>
                <EBToggle slot="end" checked={displayLevels[level]} />
              </IonItem>
            ))}
            <IonItem
              button
              style={nestedItemStyle}
              onClick={() => setShowIndividualIncomeEvents((prev) => !prev)}
            >
              <IonLabel className="ion-text-wrap" style={{ fontSize: '1rem' }}>
                Show individual events
                <p
                  style={{
                    fontSize: '0.75rem',
                    color: 'var(--ion-color-medium)',
                    marginTop: '4px',
                  }}
                >
                  Disabled for quarterly and yearly chart views.
                </p>
              </IonLabel>
              <EBToggle slot="end" checked={showIndividualIncomeEvents} />
            </IonItem>
            {showIndividualIncomeEvents && (
              <IonItem
                button
                style={{ paddingLeft: '40px' }}
                onClick={() => setIncludeIncomeEventName((prev) => !prev)}
              >
                <IonLabel style={{ fontSize: '1rem' }}>
                  Include event name
                </IonLabel>
                <EBToggle slot="end" checked={includeIncomeEventName} />
              </IonItem>
            )}

            <IonListHeader
              style={{
                fontSize: '1.125rem',
                fontWeight: 500,
                marginTop: '8px',
              }}
            >
              Expenses
            </IonListHeader>
            {expenseLevels.map((level) => (
              <IonItem
                key={level}
                button
                style={nestedItemStyle}
                onClick={() =>
                  setDisplayLevels((prev) => ({
                    ...prev,
                    [level]: !prev[level],
                  }))
                }
              >
                <IonLabel style={{ fontSize: '1rem' }}>
                  {formatLevelName(level)}
                </IonLabel>
                <EBToggle slot="end" checked={displayLevels[level]} />
              </IonItem>
            ))}
            <IonItem
              button
              style={nestedItemStyle}
              onClick={() => setShowIndividualExpenseEvents((prev) => !prev)}
            >
              <IonLabel className="ion-text-wrap" style={{ fontSize: '1rem' }}>
                Show individual events
                <p
                  style={{
                    fontSize: '0.75rem',
                    color: 'var(--ion-color-medium)',
                    marginTop: '4px',
                  }}
                >
                  Disabled for quarterly and yearly chart views.
                </p>
              </IonLabel>
              <EBToggle slot="end" checked={showIndividualExpenseEvents} />
            </IonItem>
            {showIndividualExpenseEvents && (
              <IonItem
                button
                style={{ paddingLeft: '40px' }}
                onClick={() => setIncludeExpenseEventName((prev) => !prev)}
              >
                <IonLabel style={{ fontSize: '1rem' }}>
                  Include event name
                </IonLabel>
                <EBToggle slot="end" checked={includeExpenseEventName} />
              </IonItem>
            )}

            <IonItem lines="none" />

            <IonItem
              button
              onClick={() => {
                setNodePaddingEm(DEFAULT_NODE_PADDING_EM);
                setNodeWidthEm(DEFAULT_NODE_WIDTH_EM);
                setColumnSpacingEm(
                  isMobile
                    ? DEFAULT_COLUMN_SPACING_EM_MOBILE
                    : DEFAULT_COLUMN_SPACING_EM_DESKTOP,
                );
                setShowAmountsInDiagram(false);
                setShowPercentagesInDiagram(true);
                setPercentDecimals(1);
                setShowIndividualIncomeEvents(true);
                setIncludeIncomeEventName(false);
                setShowIndividualExpenseEvents(true);
                setIncludeExpenseEventName(false);
                setDisplayLevels({
                  incomeCategories: false,
                  incomeSubcategories: false,
                  incomeItems: true,
                  accounts: true,
                  expenseCategories: true,
                  expenseSubcategories: true,
                  expenseItems: true,
                });
                setHiddenAccounts([]);
              }}
              detail={false}
              lines="none"
              className="ion-text-center"
            >
              <IonLabel color="primary">
                <Icon
                  ionIcon={refreshOutline}
                  style={{ verticalAlign: 'middle', marginRight: '8px' }}
                />
                Reset to Defaults
              </IonLabel>
            </IonItem>
          </IonList>
        </StandardModalLayout>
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
          onItemClick={chartMode === 'sankey' ? handleLegendClick : undefined}
          onItemDoubleClick={handleLegendDoubleClick}
          selectedItemId={
            chartMode === 'sankey'
              ? selectedNode?.legendId || selectedNode?.id || null
              : undefined
          }
          isMobile={isMobile}
          fontSize={scaledFontSizes.summaryValue}
          defaultExpandLevel={1}
        />
      </>
    );

    return (
      <>
        <ChartLayout
          legendHeader={legendHeader}
          chart={renderChartContent}
          legend={legendContent}
          isLoading={isLoadingYears || isLoadingHistory}
          loadingMessage={loadingYearsMessage}
          isEmpty={!hasData}
          emptyMessage={emptyMessage}
        />
        {renderSettingsModal()}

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
          historyItemId={viewingHistoryEventId ?? undefined}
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
      </>
    );
  },
);

export default D3CashFlowChart;
