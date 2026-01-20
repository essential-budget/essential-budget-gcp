import React, {
  useMemo,
  useState,
  useEffect,
  useRef,
  useCallback,
  forwardRef,
  useImperativeHandle,
  useSyncExternalStore,
} from 'react';
import { select, Selection } from 'd3-selection';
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
  Category,
  GridItemEvent,
  Account,
  Item,
  ItemEventStatus,
} from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils, NumberUtils } from '@my-eb-app/shared';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import { useChartDataWithHistory } from '../../hooks/useChartDataWithHistory';
import { combineEventsForPayPeriodCalculation } from '../../utils/chartDataMerger';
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
    const { palette, customTheme, isDark, backgroundColor } = useTheme();
    const { presentInfo } = useAppToast();
    const svgRef = useRef<SVGSVGElement>(null);
    const yAxisSvgRef = useRef<SVGSVGElement>(null); // Fixed Y-axis SVG
    const chartContainerRef = useRef<HTMLDivElement>(null); // Parent container for tooltip positioning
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
    const hasAnimatedBarChartRef = useRef(false); // Track if initial bar chart animation has run
    const [yAxisWidth, setYAxisWidth] = useState(70); // Dynamic width for Y-axis area
    const [sankeyDimensions, setSankeyDimensions] = useState({
      width: 0,
      height: 0,
    }); // Track effective Sankey dimensions for minimum sizing
    const [svgElement, setSvgElement] = useState<SVGSVGElement | null>(null);
    const [hoveredLegendItem, setHoveredLegendItem] =
      useState<TreeLegendItem | null>(null);
    const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
    // State for hovered bar segment (for bar chart mode)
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
    const [tooltipData, _setTooltipData] = useState<{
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
    // Circular dependency: useChartDataWithHistory needs a date range to filter history,
    // but for pay period mode, we need history to know which income events anchor periods.
    // Solution: fetch ALL history first (unfiltered), calculate boundaries, then pass to hook.
    //
    // Cache reactivity: The service cache isn't reactive, so we use historyItems.length
    // as a signal that SSE updated the cache, triggering a re-read via cacheVersion.
    const [cacheVersion, setCacheVersion] = useState(0);

    // Subscribe to optimistically unresolved events (events being undone) for pay period calculation
    // This ensures pay period boundaries update immediately when an income event is undone
    const emptyUndoMap = useMemo(() => new Map<string, ItemEvent>(), []);
    const subscribeToOptimisticUndo = useCallback(
      (onStoreChange: () => void) => {
        if (!budgetTrackerService) return () => {};
        const subscription = budgetTrackerService.optimisticallyUnresolved$.subscribe(onStoreChange);
        return () => subscription.unsubscribe();
      },
      [budgetTrackerService],
    );
    const getOptimisticUndoSnapshot = useCallback(() => {
      if (!budgetTrackerService) return emptyUndoMap;
      return budgetTrackerService.getOptimisticallyUnresolved();
    }, [budgetTrackerService, emptyUndoMap]);
    const optimisticallyUnresolved = useSyncExternalStore(
      subscribeToOptimisticUndo,
      getOptimisticUndoSnapshot,
    );

    const allCachedHistoryForPayPeriod = useMemo(() => {
      if (selectedPeriod !== 'payperiod' || !budgetTrackerService) return [];
      const currentYear = new Date().getFullYear();
      return budgetTrackerService.getHistoryItemsForYears([currentYear, currentYear + 1, currentYear + 2]);
    }, [selectedPeriod, budgetTrackerService, cacheVersion]);

    // Combine scheduled + resolved income (excluding deleted) for period boundary calculation
    // Also include optimistically unresolved income events (being undone) so boundaries update immediately
    const eventsForPeriodCalc = useMemo(() => {
      if (selectedPeriod !== 'payperiod') return itemEvents;
      const baseEvents = combineEventsForPayPeriodCalculation(itemEvents, allCachedHistoryForPayPeriod, categories);

      // Add income events from optimisticallyUnresolved that aren't already in baseEvents
      if (optimisticallyUnresolved.size === 0) return baseEvents;

      const existingKeys = new Set(
        baseEvents
          .filter((e): e is ItemEvent => !e.header)
          .map((e) => `${e.item?.id}_${e.pos}`),
      );

      const undoIncomeEvents: ItemEvent[] = [];
      for (const [eventKey, undoEvent] of optimisticallyUnresolved) {
        // Skip if already in base events
        if (existingKeys.has(eventKey)) continue;
        // Only include income events for pay period calculation
        const category = undoEvent.item?.category || categories.find((c) => c.id === undoEvent.item?.cat);
        if (category?.typ === 'I') {
          undoIncomeEvents.push(undoEvent);
        }
      }

      if (undoIncomeEvents.length === 0) return baseEvents;
      return [...baseEvents, ...undoIncomeEvents];
    }, [selectedPeriod, itemEvents, allCachedHistoryForPayPeriod, categories, optimisticallyUnresolved]);

    const periodDateRange = useMemo(
      () => getDateRangeForPeriod(selectedPeriod, DateUtils.toDateAtNoon(new Date()), eventsForPeriodCalc, categories, periodOffset),
      [selectedPeriod, eventsForPeriodCalc, categories, periodOffset],
    );

    // Show toast when pay period boundaries shift automatically (e.g., after delete/undo of income event)
    // Only show if offset didn't change (i.e., not normal navigation)
    const prevPeriodStateRef = useRef<{ startDate: Date; endDate: Date; offset: number } | null>(null);
    const toast = useAppToast();
    useEffect(() => {
      if (selectedPeriod !== 'payperiod') {
        prevPeriodStateRef.current = null;
        return;
      }

      const prev = prevPeriodStateRef.current;
      const dateRangeChanged = prev && (
        prev.startDate.getTime() !== periodDateRange.startDate.getTime() ||
        prev.endDate.getTime() !== periodDateRange.endDate.getTime()
      );
      const offsetUnchanged = prev && prev.offset === periodOffset;

      // Only show toast if boundaries shifted but user didn't navigate (offset unchanged)
      if (dateRangeChanged && offsetUnchanged) {
        toast.presentInfo('Pay period boundaries updated', 2000);
      }
      prevPeriodStateRef.current = { ...periodDateRange, offset: periodOffset };
    }, [selectedPeriod, periodDateRange, periodOffset, toast]);

    // Fetch and merge resolved items from history (pass calculated date range for pay period mode)
    const {
      events: mergedEvents,
      historyItems,
      isLoadingHistory,
      error,
      isLoadingYears,
      loadingYearsMessage,
    } = useChartDataWithHistory(
      itemEvents, selectedPeriod, periodOffset, categories, budgetTrackerService, accounts,
      selectedPeriod === 'payperiod' ? periodDateRange : undefined,
    );

    // Trigger cache re-read when SSE updates history
    useEffect(() => { setCacheVersion((v) => v + 1); }, [historyItems.length]);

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

    // Filter out headers from eventsForPeriodCalc for navigation functions
    const nonHeaderEventsForPeriodCalc = useMemo(
      () => eventsForPeriodCalc.filter((e): e is ItemEvent => !e.header),
      [eventsForPeriodCalc],
    );

    // Navigation state - use eventsForPeriodCalc for consistent period boundaries
    // This ensures navigation matches the displayed period boundaries
    // Pass nonHeaderMergedEvents as dataEvents to check for actual data in previous periods
    const canNavigatePrevious = useMemo(() => {
      return canNavigateToPreviousPeriod(
        nonHeaderEventsForPeriodCalc,
        selectedPeriod,
        periodOffset,
        categories,
        { dataType: 'all' },
        nonHeaderMergedEvents,
      );
    }, [
      nonHeaderEventsForPeriodCalc,
      selectedPeriod,
      periodOffset,
      categories,
      nonHeaderMergedEvents,
    ]);

    // Use eventsForPeriodCalc for consistent navigation with displayed period boundaries
    const canNavigateNext = useMemo(() => {
      return canNavigateToNextPeriod(
        nonHeaderEventsForPeriodCalc,
        selectedPeriod,
        periodOffset,
        categories,
        { dataType: 'all', checkFutureData: true },
      );
    }, [nonHeaderEventsForPeriodCalc, selectedPeriod, periodOffset, categories]);

    useEffect(() => {
      onNavigationStateChange?.(canNavigatePrevious, canNavigateNext);
    }, [canNavigatePrevious, canNavigateNext, onNavigationStateChange]);

    // Clear selection when period, offset, or chart mode changes
    useEffect(() => {
      setSelectedNode(null);
      onSelectionChange?.(null);
    }, [selectedPeriod, periodOffset, chartMode, onSelectionChange]);

    // Reset bar chart animation ref when structural changes occur (period, offset, chart mode)
    // This ensures the initial animation plays when navigating periods or switching modes,
    // but NOT when just resolving an event (which only changes fromHistory flag)
    useEffect(() => {
      hasAnimatedBarChartRef.current = false;
    }, [selectedPeriod, periodOffset, chartMode]);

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
        nonHeaderMergedEvents,
        categories,
        currency,
        selectedPeriod,
        periodOffset,
        displayLevels,
        periodDateRange,
      ]);

    // Compute stacked bar data from chartData for bar chart mode
    const stackedChartData = useMemo((): StackedChartDataPoint[] => {
      return chartData.map((dataPoint) => {
        // Sort events by amount (largest first) with stable secondary sort by item+position
        // Using item.id + pos as the key ensures stability across resolution status changes
        // (event.id changes when transitioning from scheduled to history-backed)
        const sortedIncome = [...dataPoint.incomeEvents].sort((a, b) => {
          const amountCompare = Math.abs(b.amt) - Math.abs(a.amt);
          if (amountCompare !== 0) return amountCompare;
          // Stable key: item ID + position (never changes regardless of resolution)
          const aKey = `${a.item?.id ?? ''}_${a.pos ?? 0}`;
          const bKey = `${b.item?.id ?? ''}_${b.pos ?? 0}`;
          return aKey.localeCompare(bKey);
        });
        const sortedExpense = [...dataPoint.expenseEvents].sort((a, b) => {
          const amountCompare = Math.abs(b.amt) - Math.abs(a.amt);
          if (amountCompare !== 0) return amountCompare;
          // Stable key: item ID + position (never changes regardless of resolution)
          const aKey = `${a.item?.id ?? ''}_${a.pos ?? 0}`;
          const bKey = `${b.item?.id ?? ''}_${b.pos ?? 0}`;
          return aKey.localeCompare(bKey);
        });

        // Build income stack
        let yAccumulator = 0;
        const incomeStack: StackSegment[] = sortedIncome.map((event) => {
          const amount = NumberUtils.currencyToMajorUnits(
            Math.abs(event.amt),
            currency,
          );
          const segment: StackSegment = {
            eventId: event.id,
            stableKey: `${event.item?.id ?? ''}_${event.pos ?? 0}`,
            amount,
            yStart: yAccumulator,
            yEnd: yAccumulator + amount,
            fromHistory: event.fromHistory ?? false,
            isDeleted: event.sts === ItemEventStatus.Deleted,
            event,
          };
          yAccumulator += amount;
          return segment;
        });

        // Build expense stack (same logic)
        yAccumulator = 0;
        const expenseStack: StackSegment[] = sortedExpense.map((event) => {
          const amount = NumberUtils.currencyToMajorUnits(
            Math.abs(event.amt),
            currency,
          );
          const segment: StackSegment = {
            eventId: event.id,
            stableKey: `${event.item?.id ?? ''}_${event.pos ?? 0}`,
            amount,
            yStart: yAccumulator,
            yEnd: yAccumulator + amount,
            fromHistory: event.fromHistory ?? false,
            isDeleted: event.sts === ItemEventStatus.Deleted,
            event,
          };
          yAccumulator += amount;
          return segment;
        });

        return {
          ...dataPoint,
          incomeStack,
          expenseStack,
        };
      });
    }, [chartData, currency]);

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
      [onSelectionChange, budgetTrackerService, presentInfo],
    );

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

    // Handle legend clicks in bar chart mode - select the corresponding bar segment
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
        if (legendItem.metadata?.isEvent) {
          const event = allEvents.find((e) => e.id === legendItem.id);
          if (event) {
            const selection: SankeySelection = {
              type: 'itemEvent',
              id: event.id,
              nodeId: event.id,
              legendId: event.id,
              entity: event,
            };
            setSelectedNode(selection);
            setHoveredSegmentId(event.id);
            onSelectionChange?.(selection);
          }
        } else {
          // Grouped item - find first event and select it
          const rawId = legendItem.id.startsWith('item__')
            ? legendItem.id.slice(6)
            : legendItem.id;
          const eventIds = rawId.split(',');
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

        // Create or update income bar group using data join
        const incomeGroup = group
          .selectAll('g.income-bar-group')
          .data([null])
          .join('g')
          .attr('class', 'income-bar-group')
          .append('g')
          .attr('class', 'income-bar-group')
          .attr('transform', `translate(${incomeX}, 0)`);

        // Draw base segments for income (solid color)
        const incomeSegments = incomeGroup
          .selectAll('.segment-income')
          .data(dataPoint.incomeStack, (d) => (d as StackSegment).stableKey)
          .join('rect')
          .attr('class', 'segment-income bar-income')
          .attr('data-event-id', (d) => d.eventId)
          .attr('x', 0)
          .attr('width', barWidth)
          .attr('fill', incomeBarColor)
          .attr('rx', (d, i, nodes) => (i === nodes.length - 1 ? 4 : 0))
          .attr('ry', (d, i, nodes) => (i === nodes.length - 1 ? 4 : 0))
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

        // Apply position: animate on first render, immediate on subsequent renders
        if (hasAnimatedBarChartRef.current) {
          incomeSegments
            .attr('y', (d) => yScale(d.yEnd))
            .attr('height', (d) =>
              Math.max(0, yScale(d.yStart) - yScale(d.yEnd)),
            );
        } else {
          incomeSegments
            .attr('y', yScale(0))
            .attr('height', 0)
            .transition()
            .duration(600)
            .delay(periodIndex * 50)
            .attr('y', (d) => yScale(d.yEnd))
            .attr('height', (d) =>
              Math.max(0, yScale(d.yStart) - yScale(d.yEnd)),
            );
        }

        // Draw stripe overlays for resolved/deleted income segments
        // Use diagonal stripes for resolved, cross-hatch (X) for deleted
        const incomeStripes = incomeGroup
          .selectAll('.segment-income-stripe')
          .data(
            dataPoint.incomeStack.filter((s) => s.fromHistory),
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
          .attr('rx', (d, i, nodes) => (i === nodes.length - 1 ? 4 : 0))
          .attr('ry', (d, i, nodes) => (i === nodes.length - 1 ? 4 : 0))
          .style('pointer-events', 'none');

        if (hasAnimatedBarChartRef.current) {
          incomeStripes
            .attr('y', (d) => yScale(d.yEnd))
            .attr('height', (d) =>
              Math.max(0, yScale(d.yStart) - yScale(d.yEnd)),
            );
        } else {
          incomeStripes
            .attr('y', yScale(0))
            .attr('height', 0)
            .transition()
            .duration(600)
            .delay(periodIndex * 50)
            .attr('y', (d) => yScale(d.yEnd))
            .attr('height', (d) =>
              Math.max(0, yScale(d.yStart) - yScale(d.yEnd)),
            );
        }

        // Draw separator lines between income segments (skip first segment)
        const incomeSeparators = incomeGroup
          .selectAll('.segment-income-separator')
          .data(
            dataPoint.incomeStack.filter((_, i) => i > 0),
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

        // Create or update expense bar group using data join
        const expenseGroup = group
          .selectAll('g.expense-bar-group')
          .data([null])
          .join('g')
          .attr('class', 'expense-bar-group')
          .attr('transform', `translate(${expenseX}, 0)`);

        // Draw base segments for expense (solid color)
        const expenseSegments = expenseGroup
          .selectAll('.segment-expense')
          .data(dataPoint.expenseStack, (d) => (d as StackSegment).stableKey)
          .join('rect')
          .attr('class', 'segment-expense bar-expense')
          .attr('data-event-id', (d) => d.eventId)
          .attr('x', 0)
          .attr('width', barWidth)
          .attr('fill', expenseBarColor)
          .attr('rx', (d, i, nodes) => (i === nodes.length - 1 ? 4 : 0))
          .attr('ry', (d, i, nodes) => (i === nodes.length - 1 ? 4 : 0))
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
            .attr('height', (d) =>
              Math.max(0, yScale(d.yStart) - yScale(d.yEnd)),
            );
        } else {
          expenseSegments
            .attr('y', yScale(0))
            .attr('height', 0)
            .transition()
            .duration(600)
            .delay(periodIndex * 50)
            .attr('y', (d) => yScale(d.yEnd))
            .attr('height', (d) =>
              Math.max(0, yScale(d.yStart) - yScale(d.yEnd)),
            );
        }

        // Draw stripe overlays for resolved/deleted expense segments
        // Use diagonal stripes for resolved, cross-hatch (X) for deleted
        const expenseStripes = expenseGroup
          .selectAll('.segment-expense-stripe')
          .data(
            dataPoint.expenseStack.filter((s) => s.fromHistory),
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
          .attr('rx', (d, i, nodes) => (i === nodes.length - 1 ? 4 : 0))
          .attr('ry', (d, i, nodes) => (i === nodes.length - 1 ? 4 : 0))
          .style('pointer-events', 'none');

        if (hasAnimatedBarChartRef.current) {
          expenseStripes
            .attr('y', (d) => yScale(d.yEnd))
            .attr('height', (d) =>
              Math.max(0, yScale(d.yStart) - yScale(d.yEnd)),
            );
        } else {
          expenseStripes
            .attr('y', yScale(0))
            .attr('height', 0)
            .transition()
            .duration(600)
            .delay(periodIndex * 50)
            .attr('y', (d) => yScale(d.yEnd))
            .attr('height', (d) =>
              Math.max(0, yScale(d.yStart) - yScale(d.yEnd)),
            );
        }

        // Draw separator lines between expense segments (skip first segment)
        const expenseSeparators = expenseGroup
          .selectAll('.segment-expense-separator')
          .data(
            dataPoint.expenseStack.filter((_, i) => i > 0),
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

      // Add income total labels above bars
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
        .attr('y', (d) => (d.income > 0 ? yScale(d.income) - 8 : yScale(0) - 8))
        .attr('text-anchor', 'middle')
        .attr('fill', 'var(--ion-text-color)')
        .style('font-size', `${scaledFontSizes.xAxisTick}px`)
        .style('font-weight', '500')
        .text((d) =>
          d.income > 0
            ? new Intl.NumberFormat('en-US', {
                style: 'currency',
                currency,
                notation: 'compact',
                maximumFractionDigits: 1,
              }).format(d.income)
            : '',
        );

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

      // Add expense total labels above bars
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
          d.expense > 0 ? yScale(d.expense) - 8 : yScale(0) - 8,
        )
        .attr('text-anchor', 'middle')
        .attr('fill', 'var(--ion-text-color)')
        .style('font-size', `${scaledFontSizes.xAxisTick}px`)
        .style('font-weight', '500')
        .text((d) =>
          d.expense > 0
            ? new Intl.NumberFormat('en-US', {
                style: 'currency',
                currency,
                notation: 'compact',
                maximumFractionDigits: 1,
              }).format(d.expense)
            : '',
        );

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

      // Draw net flow line (using band scale centers for alignment)
      const netLine = line<ChartDataPoint>()
        .curve(curveMonotoneX)
        .x((d) => (xBandScale(d.label) ?? 0) + bandWidth / 2)
        .y((d) => yScale(d.net));

      // Use data join for net path to avoid duplicates on updates
      const netPath = g
        .selectAll('path.line-net')
        .data([chartData])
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

      // Add count badge if more than one event - use data join pattern
      const badgeGroups = dotGroups
        .selectAll('g.badge-group')
        .data((d) => (d.totalEvents > 1 ? [d] : []))
        .join('g')
        .attr('class', 'badge-group')
        .attr('transform', 'translate(6, -6)');

      // Badge circle
      badgeGroups
        .selectAll('circle')
        .data((d) => [d])
        .join('circle')
        .attr('r', 8)
        .attr('fill', (d) => (d.net >= 0 ? netLineColor : expenseBarColor))
        .attr('stroke', 'var(--ion-background-color)')
        .attr('stroke-width', 1.5);

      // Badge text
      badgeGroups
        .selectAll('text')
        .data((d) => [d])
        .join('text')
        .attr('text-anchor', 'middle')
        .attr('dy', '0.35em')
        .attr('fill', 'var(--ion-background-color)')
        .style('font-size', '10px')
        .style('font-weight', '600')
        .text((d) => d.totalEvents);

      // Add X axis using band scale for proper alignment
      const xAxis = axisBottom(xBandScale).tickFormat((d) => d as string);

      // Use data join for x-axis group
      const xAxisGroup = g
        .selectAll<SVGGElement, unknown>('g.x-axis')
        .data([null])
        .join('g')
        .attr('class', 'x-axis')
        .attr('transform', `translate(0,${dims.innerHeight})`);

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

      // Mark that initial animation has completed (for bar chart mode)
      // This must be at the end of the bar chart rendering section
      if (chartMode === 'bars' && !hasAnimatedBarChartRef.current) {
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
      // Note: hoveredLegendItem, hoveredNodeId, selectedNode intentionally excluded
      // to prevent re-animation. Opacity updates handled in separate effect below.
      handleNodeClick,
      handleNodeDoubleClick,
      handleBackgroundClick,
      handleNodeHover,
      handleBarSegmentClick,
      handleBarSegmentDoubleClick,
      showIndividualIncomeEvents,
      includeIncomeEventName,
      showIndividualExpenseEvents,
      includeExpenseEventName,
      isDark,
      backgroundColor,
    ]);

    // Handle hover and selection effects for bar chart mode
    // This is a separate effect to avoid re-animating the chart on hover/selection changes
    useEffect(() => {
      if (!svgRef.current || !chartData.length) return;
      if (chartMode !== 'bars') return; // Only for bar chart mode

      const svg = select(svgRef.current);

      // Determine what should be highlighted
      // Priority: selection > segment hover > legend hover
      const selectedEventId = selectedNode?.id ?? null;
      const isEventSelection = selectedNode?.type === 'itemEvent';

      // Get event IDs from legend hover (if any)
      let legendEventIds: Set<string> | null = null;
      if (hoveredLegendItem) {
        const type = hoveredLegendItem.id;
        // Skip parent items (income, expense, net) - they highlight entire bars, not segments
        if (type !== 'income' && type !== 'expense' && type !== 'net') {
          const rawId = type.startsWith('item__') ? type.slice(6) : type;
          legendEventIds = new Set(rawId.split(','));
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
    }, [
      chartMode,
      chartData,
      selectedNode,
      hoveredSegmentId,
      hoveredLegendItem,
    ]);

    if (error) {
      console.error('Chart history error:', error);
    }

    // Use eventsForPeriodCalc for consistent period boundaries (includes resolved income from history)
    const today = DateUtils.toDateAtNoon(new Date());
    const { startDate, endDate } = getDateRangeForPeriod(
      selectedPeriod,
      today,
      eventsForPeriodCalc,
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
          ref={chartContainerRef}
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

          {/* Info bar for hovered segment (bars mode only) */}
          {chartMode === 'bars' &&
            hoveredSegmentInfo?.segment &&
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
                    gap: isMobile ? '4px' : '16px',
                    whiteSpace: 'nowrap',
                    fontSize: `${scaledFontSizes.tooltip}px`,
                    boxShadow: '0 2px 8px rgba(0, 0, 0, 0.1)',
                  }}
                >
                  <span style={{ fontWeight: 600 }}>
                    {hoveredSegmentInfo.segment.event.item?.nm || 'Unknown'}
                    {(hoveredSegmentInfo.segment.event.sts ===
                      ItemEventStatus.Resolved ||
                      hoveredSegmentInfo.segment.event.sts ===
                        ItemEventStatus.Paid) && (
                      <span style={{ color: 'var(--ion-color-success)', marginLeft: '6px' }}>
                        ✓
                      </span>
                    )}
                    {hoveredSegmentInfo.segment.event.sts ===
                      ItemEventStatus.Deleted && (
                      <span style={{ color: 'var(--ion-color-danger)', marginLeft: '6px' }}>
                        ✗
                      </span>
                    )}
                  </span>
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
          onItemClick={
            chartMode === 'sankey' ? handleLegendClick : handleBarLegendClick
          }
          onItemDoubleClick={handleLegendDoubleClick}
          selectedItemId={selectedNode?.legendId || selectedNode?.id || null}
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
      </>
    );
  },
);

export default D3CashFlowChart;
