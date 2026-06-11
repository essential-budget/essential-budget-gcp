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
import { select } from 'd3-selection';
// Note: scaleBand, axisBottom, axisLeft, line, curveMonotoneX were removed - they were only used by bar chart mode
import 'd3-transition';
import {
  SankeySettingsModal,
  SANKEY_DEFAULTS,
  SankeyDisplayLevels,
} from './SankeySettingsModal';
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
  ItemEventStatus,
  Category,
  GridItemEvent,
  Account,
  Item,
} from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils, NumberUtils } from '@my-eb-app/shared';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import { useChartDataWithHistory } from '../../hooks/useChartDataWithHistory';
import { useHistoryDateRange } from '../../hooks/useHistoryDateRange';
import { useChartZoom } from '../../hooks/useChartZoom';
import { useFontSize } from '@/core/hooks/useFontSize';
import { useAppToast } from '@/core/hooks/useAppToast';
import { getScaledChartFonts, getFontScale } from '@/core/utils/FontScaleUtils';
import { StorageUtils } from '@/core/utils/StorageUtils';
import TreeLegend, { TreeLegendItem } from './d3/TreeLegend';
// Note: calculateDimensions and createLinearScale were removed - they were only used by bar chart mode
import { renderSankeyChart } from './d3/D3SankeyRenderer';
import ChartLayout from './ChartLayout';
import AccountEditModal from '@/features/budget-tracker/accounts-mgmt/components/AccountEditModal';
import CategoryEditModal from '@/features/budget-tracker/categories-mgmt/components/CategoryEditModal';
import ItemEditModal from '@/features/budget-tracker/items-mgmt/components/ItemEditModal';
import ItemEventEditModal from '@/features/budget-tracker/planner/components/ItemEventEditModal';
import HistoryViewModal from '@/features/budget-tracker/history/components/HistoryViewModal';
import './D3CashFlowChart.scss';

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
  /** Callback when selection changes */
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

    // Attach zoom behavior to scroll container
    useEffect(() => {
      if (scrollContainerNode) {
        zoomContainerRef(scrollContainerNode);
      } else {
        zoomContainerRef(null);
      }
    }, [scrollContainerNode, zoomContainerRef]);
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

    // Use ref instead of state to avoid re-render/scrunch when dimensions are calculated
    const sankeyDimensionsRef = useRef({
      width: 0,
      height: 0,
    }); // Track effective Sankey dimensions for minimum sizing
    const [svgElement, setSvgElement] = useState<SVGSVGElement | null>(null);
    const [hoveredLegendItem, setHoveredLegendItem] =
      useState<TreeLegendItem | null>(null);
    const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
    const [isSettingsOpen, setIsSettingsOpen] = useState(false);
    const [displayLevels, setDisplayLevels] = useState<SankeyDisplayLevels>(
      SANKEY_DEFAULTS.DISPLAY_LEVELS,
    );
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
    // Layout settings stored in em for font-size scaling (defaults from SANKEY_DEFAULTS)
    const [columnSpacingEm, setColumnSpacingEm] = useState(
      isMobile
        ? SANKEY_DEFAULTS.COLUMN_SPACING_EM_MOBILE
        : SANKEY_DEFAULTS.COLUMN_SPACING_EM_DESKTOP,
    );
    const [nodeWidthEm, setNodeWidthEm] = useState(
      SANKEY_DEFAULTS.NODE_WIDTH_EM,
    );
    const [nodePaddingEm, setNodePaddingEm] = useState(
      SANKEY_DEFAULTS.NODE_PADDING_EM,
    );
    const [isSettingsLoaded, setIsSettingsLoaded] = useState(false);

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
        try {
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
        } finally {
          // Always mark settings as loaded to prevent infinite loading state
          setIsSettingsLoaded(true);
        }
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

    // Fetch and merge resolved items from history
    // IMPORTANT: Pass periodDateRange as dateRangeOverride to ensure history is fetched for
    // the correct period boundaries. Without this, the hook calculates its own date range
    // using itemEvents alone, which doesn't include resolved income events for pay periods.
    const {
      events: mergedEvents,
      historyItems,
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

    // Register settings click handler with toolbar
    // Note: We wrap in () => () => to avoid React's functional update pattern
    // which would call the inner function immediately as a state updater
    useEffect(() => {
      onToolbarSettingsClick?.(() => () => setIsSettingsOpen(true));

      return () => {
        onToolbarSettingsClick?.(() => null);
      };
    }, [onToolbarSettingsClick]);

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

        // Handle subcategory items - open CategoryEditModal (subcategories are categories)
        // Format: {accountId}__subcategory__{subcategoryId}
        if (legendItem.id.includes('__subcategory__')) {
          const subcategoryId = legendItem.id.split('__subcategory__')[1];
          const subcategory = categories.find((c) => c.id === subcategoryId);
          if (subcategory) {
            setEditingCategory(subcategory);
          } else {
            presentInfo(
              'This subcategory no longer exists or has been renamed.',
            );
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
        // or with subcategory: {accountId}__{categoryId}__{subcategoryId}__item__{eventIds}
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

        // Handle category-level legend items
        // Format: "accountId__category__categoryId"
        if (legendItem.id.includes('__category__')) {
          const parts = legendItem.id.split('__category__');
          const accountId = parts[0];
          const categoryId = parts[1];
          const isIncome = legendItem.metadata?.isIncome;
          selectCategory(accountId, categoryId, isIncome);
          return;
        }

        // Handle subcategory-level legend items
        // Format: "accountId__subcategory__subcategoryId"
        if (legendItem.id.includes('__subcategory__')) {
          const parts = legendItem.id.split('__subcategory__');
          const accountId = parts[0];
          const subcategoryId = parts[1];
          const isIncome = legendItem.metadata?.isIncome;
          const subcategoriesVisible = isIncome
            ? displayLevels.incomeSubcategories
            : displayLevels.expenseSubcategories;

          if (!subcategoriesVisible) {
            // Subcategory not visible, try to select parent category
            const subcategory = categories.find((c) => c.id === subcategoryId);
            if (subcategory?.par) {
              selectCategory(accountId, subcategory.par, isIncome);
            } else {
              selectAccount(accountId);
            }
            return;
          }

          // Select the subcategory node in the chart
          // Subcategory nodes use category__ prefix in the chart
          const subcategory = categories.find((c) => c.id === subcategoryId);
          if (subcategory) {
            const prefix = isIncome ? 'income-category__' : 'category__';
            const nodeId = `${prefix}${accountId}__${subcategoryId}`;
            const selection: SankeySelection = {
              type: 'category',
              id: subcategoryId,
              nodeId,
              legendId: legendItem.id,
              entity: subcategory,
            };
            setSelectedNode(selection);
            onSelectionChange?.(selection);
            scrollToChartNode(nodeId);
          }
          return;
        }

        // Check if this is an individual event
        // Format: "accountId__categoryId__item__eventIds__event__eventId"
        if (legendItem.metadata?.isEvent) {
          // Extract event ID from hierarchical format
          const eventId = legendItem.id.includes('__event__')
            ? legendItem.id.split('__event__')[1]
            : legendItem.id;
          const event = allEvents.find((e) => e.id === eventId);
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
                legendId: legendItem.id,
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
          // This is a grouped item - extract event IDs from hierarchical format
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

    // Legend items grouped by account → category → item → event
    // Filtered based on displayLevels to match what's visible in the chart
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

      // Check if a category type is visible based on displayLevels
      const isCategoryTypeVisible = (categoryType: string | undefined) => {
        if (categoryType === 'I') return displayLevels.incomeCategories;
        return displayLevels.expenseCategories; // Expense or Transfer
      };

      // Check if subcategories of a category type are visible
      const areSubcategoriesVisible = (categoryType: string | undefined) => {
        if (categoryType === 'I') return displayLevels.incomeSubcategories;
        return displayLevels.expenseSubcategories; // Expense or Transfer
      };

      // Check if items of a category type are visible
      const areItemsVisible = (categoryType: string | undefined) => {
        if (categoryType === 'I') return displayLevels.incomeItems;
        return displayLevels.expenseItems; // Expense or Transfer
      };

      // Nested structure: Account → Category → Subcategory → Item → Events
      type ItemData = {
        total: number;
        ids: string[];
        events: ItemEvent[];
        isIncome: boolean;
      };
      type SubcategoryData = {
        subcategoryName: string;
        categoryType: string | undefined;
        items: Map<string, ItemData>;
      };
      type CategoryData = {
        categoryName: string;
        categoryType: string | undefined;
        subcategories: Map<string, SubcategoryData>;
        items: Map<string, ItemData>; // Items directly under category (no subcategory)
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

        // Skip hidden accounts
        if (hiddenAccounts.includes(accountId)) return;

        const accountName =
          event.item?.account?.nm ||
          accounts.find((a) => a.id === accountId)?.nm ||
          'Unknown Account';
        const categoryId =
          event.item?.category?.id || event.item?.cat || 'unknown';
        const category =
          event.item?.category || categories.find((c) => c.id === categoryId);
        const categoryType = category?.typ;
        const itemName = event.item?.nm || 'Unknown';
        const isIncome = allIncomeEvents.includes(event);

        // Determine if this is a subcategory (has parent)
        const isSubcategory = !!category?.par;
        const parentCategoryId = category?.par || categoryId;
        const parentCategory = isSubcategory
          ? categories.find((c) => c.id === parentCategoryId)
          : category;

        // Initialize account
        if (!eventsByAccount.has(accountId)) {
          eventsByAccount.set(accountId, {
            accountName,
            categories: new Map(),
          });
        }
        const accountData = eventsByAccount.get(accountId)!;

        // Initialize parent category within account
        if (!accountData.categories.has(parentCategoryId)) {
          accountData.categories.set(parentCategoryId, {
            categoryName: parentCategory?.nm || 'Unknown Category',
            categoryType: parentCategory?.typ || categoryType,
            subcategories: new Map(),
            items: new Map(),
          });
        }
        const categoryData = accountData.categories.get(parentCategoryId)!;

        if (isSubcategory) {
          // Initialize subcategory within category
          if (!categoryData.subcategories.has(categoryId)) {
            categoryData.subcategories.set(categoryId, {
              subcategoryName: category?.nm || 'Unknown Subcategory',
              categoryType,
              items: new Map(),
            });
          }
          const subcategoryData = categoryData.subcategories.get(categoryId)!;

          // Initialize item within subcategory
          if (!subcategoryData.items.has(itemName)) {
            subcategoryData.items.set(itemName, {
              total: 0,
              ids: [],
              events: [],
              isIncome,
            });
          }
          const itemData = subcategoryData.items.get(itemName)!;
          itemData.total += event.effAmt || 0;
          itemData.ids.push(event.id);
          itemData.events.push(event);
        } else {
          // Initialize item directly under category (no subcategory)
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
        }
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

        // Build category children (filtered by displayLevels)
        // When a level is hidden, its children are promoted to the parent
        const categoryChildren: TreeLegendItem[] = [];

        sortedCategoryIds.forEach((categoryId) => {
          const categoryData = accountData.categories.get(categoryId)!;
          const categoryColor = getTypeColor(categoryData.categoryType);
          let categoryTotal = 0;
          const isIncome = categoryData.categoryType === 'I';
          const categoryVisible = isCategoryTypeVisible(
            categoryData.categoryType,
          );
          const subcategoriesVisible = areSubcategoriesVisible(
            categoryData.categoryType,
          );
          const itemsVisible = areItemsVisible(categoryData.categoryType);

          // Helper to build item legend nodes
          const buildItemNode = (
            itemName: string,
            data: ItemData,
            parentId: string,
          ): TreeLegendItem => {
            // Individual events are disabled for quarterly/yearly periods (too many nodes)
            const isLargePeriod =
              selectedPeriod === 'quarterly' || selectedPeriod === 'yearly';
            const showIndividualEvents =
              !isLargePeriod &&
              (data.isIncome
                ? showIndividualIncomeEvents
                : showIndividualExpenseEvents);

            const itemId = `${parentId}__item__${data.ids.join(',')}`;

            // Build event children for this item
            // When items are hidden, include item name in event display: "ItemName: Date"
            const eventChildren = showIndividualEvents
              ? data.events
                  .sort((a, b) => a.payOn.getTime() - b.payOn.getTime())
                  .map((event) => {
                    const isPaid =
                      event.sts === ItemEventStatus.Paid ||
                      event.sts === ItemEventStatus.Resolved;
                    return {
                      id: `${itemId}__event__${event.id}`,
                      name: itemsVisible
                        ? `${formatEventDate(event.payOn)}${isPaid ? ' ✓' : ''}`
                        : `${itemName}: ${formatEventDate(event.payOn)}${isPaid ? ' ✓' : ''}`,
                      value: event.effAmt || 0,
                      color: categoryColor,
                      metadata: {
                        isEvent: true,
                        isIncome: data.isIncome,
                        fromHistory: event.fromHistory,
                      },
                    };
                  })
              : undefined;

            return {
              id: itemId,
              name: itemName,
              value: data.total,
              color: categoryColor,
              children:
                eventChildren && eventChildren.length > 0
                  ? eventChildren
                  : undefined,
              metadata: {
                isIncome: data.isIncome,
                categoryType: categoryData.categoryType,
              },
            };
          };

          // Helper to collect and flatten item children based on visibility
          const collectItemChildren = (
            itemsMap: Map<string, ItemData>,
            parentId: string,
          ): TreeLegendItem[] => {
            const result: TreeLegendItem[] = [];
            const sortedItemNames = Array.from(itemsMap.keys()).sort((a, b) =>
              a.localeCompare(b),
            );

            sortedItemNames.forEach((itemName) => {
              const data = itemsMap.get(itemName)!;
              categoryTotal += data.isIncome ? data.total : -data.total;

              if (itemsVisible) {
                result.push(buildItemNode(itemName, data, parentId));
              } else {
                // Items not visible - collect events for promotion
                const itemNode = buildItemNode(itemName, data, parentId);
                if (itemNode.children) {
                  result.push(...itemNode.children);
                }
              }
            });

            return result;
          };

          // Build subcategory children
          const subcategoryChildren: TreeLegendItem[] = [];
          const sortedSubcategoryIds = Array.from(
            categoryData.subcategories.keys(),
          ).sort((a, b) => {
            const subA = categoryData.subcategories.get(a)!;
            const subB = categoryData.subcategories.get(b)!;
            return subA.subcategoryName.localeCompare(subB.subcategoryName);
          });

          sortedSubcategoryIds.forEach((subcategoryId) => {
            const subcategoryData =
              categoryData.subcategories.get(subcategoryId)!;
            const subcategoryParentId = `${accountId}__${categoryId}__${subcategoryId}`;
            const itemNodes = collectItemChildren(
              subcategoryData.items,
              subcategoryParentId,
            );

            if (subcategoriesVisible) {
              // Subcategory is visible - add as a node with item children
              subcategoryChildren.push({
                id: `${accountId}__subcategory__${subcategoryId}`,
                name: subcategoryData.subcategoryName,
                value: itemNodes.reduce(
                  (sum, item) => sum + (item.value || 0),
                  0,
                ),
                color: categoryColor,
                children: itemNodes.length > 0 ? itemNodes : undefined,
                metadata: {
                  isSubcategory: true,
                  isIncome,
                },
              });
            } else {
              // Subcategories hidden - promote items/events to category level
              subcategoryChildren.push(...itemNodes);
            }
          });

          // Build direct item children (items not under a subcategory)
          const directItemParentId = `${accountId}__${categoryId}`;
          const directItemChildren = collectItemChildren(
            categoryData.items,
            directItemParentId,
          );

          // Combine subcategory children and direct items
          const allCategoryChildren = [
            ...subcategoryChildren,
            ...directItemChildren,
          ];

          accountTotal += categoryTotal;

          // If categories not visible, promote children to account level
          if (!categoryVisible) {
            categoryChildren.push(...allCategoryChildren);
            return;
          }

          // Category is visible
          categoryChildren.push({
            id: `${accountId}__category__${categoryId}`,
            name: categoryData.categoryName,
            value: categoryTotal,
            color: categoryColor,
            children:
              allCategoryChildren.length > 0 ? allCategoryChildren : undefined,
            metadata: {
              isCategory: true,
              isIncome,
            },
          });
        });

        // Only add account if it has visible children or accounts are shown
        if (displayLevels.accounts) {
          items.push({
            id: `account-${accountId}`,
            name: accountName,
            value: accountTotal,
            color: accountColor,
            children:
              categoryChildren.length > 0 ? categoryChildren : undefined,
            metadata: { isAccount: true },
          });
        } else {
          // Accounts hidden - add categories (or their promoted children) directly to top level
          items.push(...categoryChildren);
        }
      });

      return items;
    }, [
      allIncomeEvents,
      allExpenseEvents,
      accounts,
      categories,
      chartColors,
      palette.pal,
      showIndividualIncomeEvents,
      showIndividualExpenseEvents,
      displayLevels,
      hiddenAccounts,
      selectedPeriod,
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
        return;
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
        // Extract chart-relevant ID from hierarchical legend ID
        // Chart node ID formats:
        //   Account: account-{accountId}
        //   Category: [income-]category__{accountId}__{categoryId}
        //   Item: [income-]item__{accountId}__{categoryId}__{itemName}
        //   Event: [income-]event-{eventId}
        hoveredEventId: (() => {
          if (hoveredNodeId) return hoveredNodeId;
          if (!hoveredLegendItem) return null;
          const id = hoveredLegendItem.id;
          const isIncome = hoveredLegendItem.metadata?.isIncome;
          const prefix = isIncome ? 'income-' : '';

          // Account level: pass through (format: account-{accountId})
          if (id.startsWith('account-')) return id;
          // Special parent items
          if (id === 'income' || id === 'expense') return id;

          // Event level: extract event ID (format: ...item__ids__event__eventId)
          // Chart node ID: income-event-{eventId} or expense-event-{eventId}
          if (id.includes('__event__')) {
            const eventId = id.split('__event__')[1];
            const eventPrefix = isIncome ? 'income-' : 'expense-';
            return eventId ? `${eventPrefix}event-${eventId}` : null;
          }
          // Item level (format: accountId__categoryId__item__eventIds)
          // Chart node ID: [income-]item__{accountId}__{categoryId}__{itemName}
          if (id.includes('__item__')) {
            const beforeItem = id.split('__item__')[0]; // accountId__categoryId
            const parts = beforeItem.split('__');
            if (parts.length >= 2) {
              const accountId = parts[0];
              const categoryId = parts[1];

              // Check if items are visible in the chart
              const itemsVisible = isIncome
                ? displayLevels.incomeItems
                : displayLevels.expenseItems;

              if (itemsVisible) {
                // Items are visible, highlight the item node
                const itemName = hoveredLegendItem.name;
                return `${prefix}item__${accountId}__${categoryId}__${itemName}`;
              } else {
                // Items not visible, fall back to category
                return `${prefix}category__${accountId}__${categoryId}`;
              }
            }
            return null;
          }
          // Category level (format: accountId__category__categoryId)
          // Chart node ID: [income-]category__{accountId}__{categoryId}
          if (id.includes('__category__')) {
            const parts = id.split('__category__');
            const accountId = parts[0];
            const categoryId = parts[1];
            return `${prefix}category__${accountId}__${categoryId}`;
          }
          return id;
        })(),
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

      // Store effective dimensions for SVG sizing (using ref to avoid re-render/scrunch)
      if (
        result &&
        (result.effectiveWidth !== sankeyDimensionsRef.current.width ||
          result.effectiveHeight !== sankeyDimensionsRef.current.height)
      ) {
        sankeyDimensionsRef.current = {
          width: result.effectiveWidth,
          height: result.effectiveHeight,
        };
      }
    }, [
      svgElement,
      chartData,
      fontSize,
      scaledFontSizes,
      currency,
      dimensionsKey,
      categories,
      displayLevels,
      hiddenAccounts,
      showInnerLabels,
      showAmountsInDiagram,
      showPercentagesInDiagram,
      percentDecimals,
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

    // Check if all accounts with data are hidden
    const accountsWithData = useMemo(() => {
      const allEvents = [...allIncomeEvents, ...allExpenseEvents];
      const accountIds = new Set<string>();
      allEvents.forEach((event) => {
        const accountId = event.item?.account?.id || event.item?.act;
        if (accountId) accountIds.add(accountId);
      });
      return accountIds;
    }, [allIncomeEvents, allExpenseEvents]);

    const allAccountsHidden =
      accountsWithData.size > 0 &&
      Array.from(accountsWithData).every((id) => hiddenAccounts.includes(id));

    // Check if all display levels are off (nothing would be shown in the chart)
    const allLevelsHidden =
      !displayLevels.incomeCategories &&
      !displayLevels.incomeSubcategories &&
      !displayLevels.incomeItems &&
      !displayLevels.expenseCategories &&
      !displayLevels.expenseSubcategories &&
      !displayLevels.expenseItems;

    // Empty message - different messages for filtered vs no data
    const emptyMessage = allLevelsHidden ? (
      <p
        style={{
          textAlign: 'center',
          fontSize: `${scaledFontSizes.emptyStateSubtext}px`,
          fontWeight: 500,
          margin: 0,
        }}
      >
        No data to display
        <br />
        <span style={{ fontWeight: 400, opacity: 0.7 }}>
          All display levels are hidden in chart settings
        </span>
      </p>
    ) : allAccountsHidden ? (
      <p
        style={{
          textAlign: 'center',
          fontSize: `${scaledFontSizes.emptyStateSubtext}px`,
          fontWeight: 500,
          margin: 0,
        }}
      >
        No data to display
        <br />
        <span style={{ fontWeight: 400, opacity: 0.7 }}>
          Some accounts are hidden in chart settings
        </span>
      </p>
    ) : (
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

    // Render chart content
    const renderChartContent = (layoutDimensions: {
      width: number;
      height: number;
    }) => {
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

          {/* Chart scroll container */}
          <div
            ref={scrollContainerRef}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              overflow: 'auto',
              WebkitOverflowScrolling: 'touch',
              overscrollBehavior: 'contain',
            }}
          >
            <svg
              ref={svgCallbackRef}
              width={Math.max(
                layoutDimensions.width,
                sankeyDimensionsRef.current.width,
              )}
              height={Math.max(
                layoutDimensions.height,
                sankeyDimensionsRef.current.height,
              )}
              style={{
                display: 'block',
                minWidth: 'auto',
                // Apply zoom transform - scales everything including click targets
                ...(zoomLevel !== 1
                  ? {
                      transform: `scale(${zoomLevel})`,
                      transformOrigin: 'top left',
                    }
                  : {}),
              }}
            />
            {/* Spacer div to make scroll container aware of zoomed SVG size */}
            {zoomLevel > 1 && (
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width:
                    Math.max(
                      layoutDimensions.width,
                      sankeyDimensionsRef.current.width,
                    ) * zoomLevel,
                  height:
                    Math.max(
                      layoutDimensions.height,
                      sankeyDimensionsRef.current.height,
                    ) * zoomLevel,
                  pointerEvents: 'none',
                }}
              />
            )}
          </div>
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
          onItemClick={handleLegendClick}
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
          isLoading={isLoadingYears || !isSettingsLoaded}
          loadingMessage={loadingYearsMessage}
          isEmpty={!hasData || allAccountsHidden || allLevelsHidden}
          emptyMessage={emptyMessage}
        />
        <SankeySettingsModal
          isOpen={isSettingsOpen}
          onClose={() => setIsSettingsOpen(false)}
          isMobile={isMobile}
          accounts={accounts}
          showInnerLabels={showInnerLabels}
          onShowInnerLabelsChange={setShowInnerLabels}
          showAmountsInDiagram={showAmountsInDiagram}
          onShowAmountsInDiagramChange={setShowAmountsInDiagram}
          showPercentagesInDiagram={showPercentagesInDiagram}
          onShowPercentagesInDiagramChange={setShowPercentagesInDiagram}
          percentDecimals={percentDecimals}
          onPercentDecimalsChange={setPercentDecimals}
          zoomLevel={zoomLevel}
          canZoomIn={canZoomIn}
          canZoomOut={canZoomOut}
          isDefaultZoom={isDefaultZoom}
          onZoomIn={zoomIn}
          onZoomOut={zoomOut}
          onResetZoom={resetZoom}
          nodePaddingEm={nodePaddingEm}
          onNodePaddingEmChange={setNodePaddingEm}
          nodeWidthEm={nodeWidthEm}
          onNodeWidthEmChange={setNodeWidthEm}
          columnSpacingEm={columnSpacingEm}
          onColumnSpacingEmChange={setColumnSpacingEm}
          displayLevels={displayLevels}
          onDisplayLevelsChange={setDisplayLevels}
          hiddenAccounts={hiddenAccounts}
          onHiddenAccountsChange={setHiddenAccounts}
          showIndividualIncomeEvents={showIndividualIncomeEvents}
          onShowIndividualIncomeEventsChange={setShowIndividualIncomeEvents}
          includeIncomeEventName={includeIncomeEventName}
          onIncludeIncomeEventNameChange={setIncludeIncomeEventName}
          showIndividualExpenseEvents={showIndividualExpenseEvents}
          onShowIndividualExpenseEventsChange={setShowIndividualExpenseEvents}
          includeExpenseEventName={includeExpenseEventName}
          onIncludeExpenseEventNameChange={setIncludeExpenseEventName}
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

// React.memo (R-M4): ChartsPage holds ~30 state slices; without memo
// every page state change re-rendered the mounted 2-3k-line chart
// component (draw effects were guarded, but the render pass was not).
export default React.memo(D3CashFlowChart);
