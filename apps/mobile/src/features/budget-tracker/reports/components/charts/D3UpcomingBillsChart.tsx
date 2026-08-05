import React, {
  useMemo,
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
  useImperativeHandle,
  forwardRef,
} from 'react';
import { select } from 'd3-selection';
import { axisBottom, axisLeft } from 'd3-axis';
import 'd3-transition'; // Import to add .transition() to selections
import { IonItem, IonLabel, IonList, IonListHeader } from '@ionic/react';
import { checkmarkCircleOutline, checkmarkOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { EBToggle } from '@/core/components/EBToggle';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { PeriodType } from './PeriodSelector';
import {
  getDateRangeForPeriod,
  formatDateRange,
  canNavigateToNextPeriod,
} from '../../utils/chartUtils';
import {
  getUpcomingBills,
  getPeriodDisplayName,
} from '../../utils/periodUtils';
import {
  FlowEvent,
  Category,
  Account,
} from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils, NumberUtils } from '@my-eb-app/shared';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';
import D3Tooltip, { TooltipPosition } from './d3/D3Tooltip';
import TreeLegend, { TreeLegendItem } from './d3/TreeLegend';
import {
  calculateDimensions,
  createLinearScale,
  createBandScale,
  formatBarLabel,
  sqrtScale,
  sqrtUnscale,
  calculateOutlierCap,
} from './d3/d3ChartUtils';
import ChartLayout from './ChartLayout';
import { useTheme } from '@/core/contexts/ThemeContext';
import { StorageUtils } from '@/core/utils/StorageUtils';
import { useChartZoom } from '../../hooks/useChartZoom';
import { ZoomControls } from './ZoomControls';

// Selection type for upcoming expenses chart
export interface UpcomingExpenseSelection {
  type: 'itemEvent';
  id: string;
  nodeId: string; // Bar identifier for highlighting
  legendId?: string; // For legend sync
  entity: FlowEvent;
}

// Handle type for imperative methods
export interface D3UpcomingBillsChartHandle {
  deselect: () => void;
}

interface UpcomingBillsChartProps {
  itemEvents: FlowEvent[];
  categories: Category[];
  accounts: Account[];
  currency: string;
  selectedPeriod?: PeriodType;
  onPeriodChange?: (period: PeriodType) => void;
  periodOffset?: number;
  onPeriodOffsetChange?: (offset: number) => void;
  onDateRangeChange?: (text: string) => void;
  onNavigationStateChange?: (canPrev: boolean, canNext: boolean) => void;
  onToolbarSettingsClick?: (handler: (() => void) | null) => void;
  /** Header content rendered at top of legend area (desktop only) */
  legendHeader?: React.ReactNode;
  /** Callback when selection changes */
  onSelectionChange?: (selection: UpcomingExpenseSelection | null) => void;
  /** Callback when user double-clicks/taps to edit an event */
  onEventDoubleClick?: (event: FlowEvent) => void;
  /** Callback when user double-clicks/taps to edit an account */
  onAccountDoubleClick?: (account: Account) => void;
  /**
   * Pay-period anchors computed by the page over the FULL event list
   * (resolved income included), so period boundaries do not depend on which
   * event stream this chart happens to receive.
   */
  payPeriodIncomeDates?: Date[];
}

interface ChartDataItem {
  id: string;
  name: string;
  displayName: string;
  amount: number;
  scaledAmount: number; // Sqrt-scaled amount for visual height (when normalized)
  isCapped: boolean; // True if amount was capped to prevent outlier dominance
  urgency: string;
  daysUntil: number;
  dueDate?: string;
  category?: string;
  count?: number;
  isPaid?: boolean;
  originalName?: string;
  sortIndex?: number;
  event: FlowEvent; // Reference to the original FlowEvent for selection/editing
}

const D3UpcomingBillsChart = forwardRef<
  D3UpcomingBillsChartHandle,
  UpcomingBillsChartProps
>(
  (
    {
      itemEvents,
      categories,
      accounts,
      currency,
      selectedPeriod = 'weekly',
      periodOffset = 0,
      onDateRangeChange,
      onNavigationStateChange,
      onToolbarSettingsClick,
      legendHeader,
      onSelectionChange,
      onEventDoubleClick,
      onAccountDoubleClick,
      payPeriodIncomeDates,
    },
    ref,
  ) => {
    const { isMobile } = useApp();
    const { customTheme, palette, isDark } = useTheme();
    const svgRef = useRef<SVGSVGElement>(null);
    const yAxisSvgRef = useRef<SVGSVGElement>(null); // Fixed Y-axis SVG
    const [scrollContainerNode, setScrollContainerNode] =
      useState<HTMLDivElement | null>(null);
    const scrollContainerRef = useCallback((node: HTMLDivElement | null) => {
      if (node) {
        setScrollContainerNode(node);
      }
    }, []);
    const dimensionsRef = useRef({ width: 0, height: 0 });
    const [dimensionsKey, setDimensionsKey] = useState(0);
    // Track last dimensions to detect changes and trigger D3 re-render
    const lastDimensionsRef = useRef({ width: 0, height: 0 });
    // Tooltip rAF throttle state (R-M1)
    const pendingTooltipRef = useRef<{ event: any; d: any } | null>(null);
    const tooltipRafRef = useRef<number | null>(null);
    const hasAnimatedRef = useRef(false);
    const svgWidthRef = useRef(800); // Track actual SVG width for D3 effect
    const [hoveredBar, setHoveredBar] = useState<number | null>(null);
    const [hoveredLegendItem, setHoveredLegendItem] =
      useState<TreeLegendItem | null>(null);
    const [tooltipData, setTooltipData] = useState<{
      visible: boolean;
      position: TooltipPosition;
      data: ChartDataItem | null;
    }>({ visible: false, position: { x: 0, y: 0 }, data: null });
    const [isSettingsOpen, setIsSettingsOpen] = useState(false);
    const [showDateRangeExpenses, setShowDateRangeExpenses] = useState(false);
    const [normalizeBarHeights, setNormalizeBarHeights] = useState(true);
    // Y-axis width: 0 when normalized (Y-axis hidden), 50 when showing actual values
    const yAxisWidth = normalizeBarHeights ? 0 : 50;
    const [hiddenAccountIds, setHiddenAccountIds] = useState<string[]>([]);
    const [isSettingsLoaded, setIsSettingsLoaded] = useState(false);

    // Selection state
    const [selectedNode, setSelectedNode] =
      useState<UpcomingExpenseSelection | null>(null);

    // Expose deselect method via ref
    useImperativeHandle(
      ref,
      () => ({
        deselect: () => {
          setSelectedNode(null);
          onSelectionChange?.(null);
        },
      }),
      [onSelectionChange],
    );

    // Clear selection when period changes
    useEffect(() => {
      setSelectedNode(null);
      onSelectionChange?.(null);
    }, [selectedPeriod, periodOffset, onSelectionChange]);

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

    // Filter out date-range expenses and hidden accounts. Status filtering
    // (resolved/deleted) is owned by getUpcomingBills, which this chart feeds
    // every remaining event through.
    const filteredEvents = useMemo(
      () =>
        itemEvents.filter((e) => {
          // A spending window (groceries across the month) cannot be "late",
          // so it joins the urgency queue only when the toggle asks for it.
          if (!showDateRangeExpenses && e.item?.rng) return false;
          // Filter out hidden accounts
          if (hiddenAccountIds.length > 0) {
            const accountId = e.item?.account?.id || e.item?.act;
            if (accountId && hiddenAccountIds.includes(accountId)) return false;
          }
          return true;
        }),
      [itemEvents, showDateRangeExpenses, hiddenAccountIds],
    );

    const { fontSize } = useFontSize(); // Triggers re-render when font size changes

    // Recalculate scaled font sizes when fontSize changes
    const scaledFontSizes = useMemo(
      () => getScaledChartFonts(fontSize),
      [fontSize],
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

    // Calculate date range for display
    const dateRangeText = useMemo(() => {
      const { startDate, endDate } = getDateRangeForPeriod(
        selectedPeriod,
        DateUtils.toDateAtNoon(new Date()),
        filteredEvents,
        categories,
        periodOffset,
        payPeriodIncomeDates,
      );
      return formatDateRange(startDate, endDate);
    }, [
      selectedPeriod,
      filteredEvents,
      categories,
      periodOffset,
      payPeriodIncomeDates,
    ]);

    // Update parent with date range text
    useEffect(() => {
      if (onDateRangeChange) {
        onDateRangeChange(dateRangeText);
      }
    }, [dateRangeText, onDateRangeChange]);

    // Navigation state
    const canNavigatePrevious = useMemo(() => {
      // For Unresolved expenses, prevent going into the past (offset < 0)
      // Can only navigate back to the current period (offset 0)
      return periodOffset > 0;
    }, [periodOffset]);

    const canNavigateNext = useMemo(() => {
      return canNavigateToNextPeriod(
        filteredEvents,
        selectedPeriod,
        periodOffset,
        categories,
        { dataType: 'unresolved-expenses', checkFutureData: true },
        payPeriodIncomeDates,
      );
    }, [
      filteredEvents,
      selectedPeriod,
      periodOffset,
      categories,
      payPeriodIncomeDates,
    ]);

    // Update parent with navigation state
    useEffect(() => {
      if (onNavigationStateChange) {
        onNavigationStateChange(canNavigatePrevious, canNavigateNext);
      }
    }, [canNavigatePrevious, canNavigateNext, onNavigationStateChange]);

    // Register settings click handler with toolbar
    // Note: We wrap in () => () => to avoid React's functional update pattern
    // which would call the inner function immediately as a state updater
    useEffect(() => {
      onToolbarSettingsClick?.(() => () => setIsSettingsOpen(true));

      return () => {
        onToolbarSettingsClick?.(() => null);
      };
    }, [onToolbarSettingsClick]);

    // Load settings from storage
    useEffect(() => {
      const loadSettings = async () => {
        const saved = await StorageUtils.getUnpaidExpensesSettings();
        if (saved) {
          if (saved.hiddenAccountIds) {
            setHiddenAccountIds(saved.hiddenAccountIds);
          }
          if (saved.showDateRangeExpenses !== undefined) {
            setShowDateRangeExpenses(saved.showDateRangeExpenses);
          }
          if (saved.normalizeBarHeights !== undefined) {
            setNormalizeBarHeights(saved.normalizeBarHeights);
          }
        }
        setIsSettingsLoaded(true);
      };
      loadSettings();
    }, []);

    // Save settings to storage when they change
    useEffect(() => {
      if (!isSettingsLoaded) return;
      StorageUtils.saveUnpaidExpensesSettings({
        hiddenAccountIds,
        showDateRangeExpenses,
        normalizeBarHeights,
      });
    }, [
      hiddenAccountIds,
      showDateRangeExpenses,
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

    const { chartData } = useMemo(() => {
      const { bills: allBills } = getUpcomingBills(
        filteredEvents,
        categories,
        currency,
        selectedPeriod,
        periodOffset,
        payPeriodIncomeDates,
      );

      const totalBills = allBills.length;

      // Sort bills chronologically by event date
      const sortedBills = [...allBills].sort((a, b) => {
        const aDate = (a as any).eventDate
          ? (a as any).eventDate.getTime()
          : a.event.payOn.getTime();
        const bDate = (b as any).eventDate
          ? (b as any).eventDate.getTime()
          : b.event.payOn.getTime();
        return aDate - bDate;
      });

      // Track duplicate names to make them unique
      const nameCount = new Map<string, number>();

      // Scale function: sqrt when normalized, identity when not
      const scaleAmount = normalizeBarHeights ? sqrtScale : (v: number) => v;

      // Calculate cap for outliers when normalized: median × 4 (in scaled space)
      const scaledCap = normalizeBarHeights
        ? calculateOutlierCap(sortedBills.map((b) => b.amount))
        : Infinity;

      const displayData = sortedBills.map((bill, index) => {
        const count = nameCount.get(bill.name) || 0;
        nameCount.set(bill.name, count + 1);
        const uniqueDisplayName =
          count > 0 ? `${bill.name} (${count + 1})` : bill.name;

        const rawScaled = scaleAmount(bill.amount);
        const isCapped = rawScaled > scaledCap;

        return {
          ...bill,
          id: bill.event.id || `bill-${index}`,
          displayName: uniqueDisplayName,
          originalName: bill.name,
          sortIndex: index,
          scaledAmount: Math.min(rawScaled, scaledCap), // Cap to prevent outlier dominance
          isCapped,
        };
      });

      return {
        chartData: displayData,
        totalBills,
      };
    }, [
      filteredEvents,
      categories,
      currency,
      selectedPeriod,
      periodOffset,
      normalizeBarHeights,
    ]);

    // Semantic colors for urgency - use theme colors if available, otherwise defaults.
    // Resolve the variant from isDark, matching D3CashFlowChart: a `light ||
    // dark` fallback would pin the bars to the light variant whenever it
    // exists, so a theme that retunes danger/warning for dark mode never
    // reached this chart.
    const urgencyColors = useMemo(() => {
      const variant = isDark
        ? customTheme.themeData?.dark
        : customTheme.themeData?.light;
      const colors = variant?.colors;
      return {
        overdue: colors?.danger || '#ef4444', // danger/red - overdue
        critical: colors?.warning || '#eab308', // warning/yellow - due within 3 days
        warning: colors?.info || '#3b82f6', // info/blue - due within 7 days
        normal: colors?.success || '#22c55e', // success/green - due later
      };
    }, [customTheme.themeData, isDark]);

    const getBarColor = (urgency: string) => {
      if (urgency === 'overdue') return urgencyColors.overdue;
      if (urgency === 'critical') return urgencyColors.critical;
      if (urgency === 'warning') return urgencyColors.warning;
      return urgencyColors.normal;
    };

    // Convert chart data to TreeLegendItem format - grouped by account at top level
    const legendItems = useMemo<TreeLegendItem[]>(() => {
      const accountColors = palette.pal.slice(0, 4);

      // Group items by account
      type AccountData = {
        accountName: string;
        items: ChartDataItem[];
        total: number;
      };
      const itemsByAccount = new Map<string, AccountData>();

      chartData.forEach((item) => {
        const accountId =
          item.event.item?.account?.id || item.event.item?.act || 'unknown';
        const accountName =
          item.event.item?.account?.nm ||
          accounts.find((a) => a.id === accountId)?.nm ||
          'Unknown Account';

        if (!itemsByAccount.has(accountId)) {
          itemsByAccount.set(accountId, {
            accountName,
            items: [],
            total: 0,
          });
        }
        const accountData = itemsByAccount.get(accountId)!;
        accountData.items.push(item);
        accountData.total += item.amount;
      });

      // Sort accounts alphabetically by name
      const sortedAccountIds = Array.from(itemsByAccount.keys()).sort(
        (a, b) => {
          const nameA = itemsByAccount.get(a)?.accountName || '';
          const nameB = itemsByAccount.get(b)?.accountName || '';
          return nameA.localeCompare(nameB);
        },
      );

      // Build legend items
      let accountColorIndex = 0;
      return sortedAccountIds.map((accountId) => {
        const accountData = itemsByAccount.get(accountId)!;
        const accountColor =
          accountColors[accountColorIndex % accountColors.length];
        accountColorIndex++;

        // Sort items alphabetically by name
        const sortedItems = [...accountData.items].sort((a, b) =>
          a.displayName.localeCompare(b.displayName),
        );

        const children: TreeLegendItem[] = sortedItems.map((item) => {
          // Format date as short date (e.g., "Jan 15")
          const shortDate = item.event.payOn.toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
          });
          const eventName = `${item.event.item?.nm || item.displayName}: ${shortDate}${item.isPaid ? ' ✓' : ''}`;

          return {
            id: `${accountId}__${item.id}`,
            name: eventName,
            value: item.amount,
            color: getBarColor(item.urgency), // Use urgency color for individual items
            metadata: {
              entityType: 'itemEvent' as const,
              entity: item.event,
            },
          };
        });

        return {
          id: `account-${accountId}`,
          name: accountData.accountName,
          value: accountData.total,
          color: accountColor,
          children,
          metadata: { isAccount: true },
        };
      });
    }, [chartData, accounts, palette.pal]);

    // Handle legend item click for selection
    const handleLegendItemClick = useCallback(
      (item: TreeLegendItem | null) => {
        if (!item || !item.metadata?.entity) {
          // Clicked on group or background - clear selection
          setSelectedNode(null);
          onSelectionChange?.(null);
          return;
        }

        const selection: UpcomingExpenseSelection = {
          type: 'itemEvent',
          id: item.id,
          nodeId: item.id,
          legendId: item.id,
          entity: item.metadata.entity as FlowEvent,
        };
        setSelectedNode(selection);
        onSelectionChange?.(selection);
      },
      [onSelectionChange],
    );

    // Handle legend item double-click for editing
    const handleLegendItemDoubleClick = useCallback(
      (item: TreeLegendItem) => {
        // Handle account nodes
        if (item.metadata?.isAccount && item.id.startsWith('account-')) {
          const accountId = item.id.replace('account-', '');
          const account = accounts.find((a) => a.id === accountId);
          if (account) {
            onAccountDoubleClick?.(account);
          }
          return;
        }

        // Handle flow event nodes
        if (item.metadata?.entity) {
          onEventDoubleClick?.(item.metadata.entity as FlowEvent);
        }
      },
      [accounts, onAccountDoubleClick, onEventDoubleClick],
    );

    // Render chart with D3
    useEffect(() => {
      const dimensions = dimensionsRef.current;
      if (!svgRef.current || !yAxisSvgRef.current || dimensions.width === 0) {
        return;
      }

      const svg = select(svgRef.current);
      const yAxisSvg = select(yAxisSvgRef.current);

      // Clear previous content first (before data check to remove stale bars)
      svg.selectAll('*').remove();
      yAxisSvg.selectAll('*').remove();

      // If no data, return after clearing
      if (!chartData.length) {
        return;
      }

      const jaggedTeethHeight = 6;

      const isMobile = dimensions.width < 768;

      // Minimum bar width for horizontal scrolling (em-based for accessibility)
      const MIN_BAR_WIDTH_EM = 5; // Minimum width per bar in em units
      const MIN_BAR_WIDTH = MIN_BAR_WIDTH_EM * scaledFontSizes.xAxisTick; // Convert to pixels
      const BAR_PADDING = 0.2; // Padding between bars (20%)

      // Calculate required width based on number of bars
      const numBars = chartData.length;
      const totalBarWidth = numBars * MIN_BAR_WIDTH;

      // Available width for chart content (excluding fixed Y-axis)
      const availableWidth = dimensions.width - yAxisWidth;

      // Use either available width or calculated width (whichever is larger)
      const chartContentWidth = Math.max(availableWidth, totalBarWidth);

      // Truncate long labels to prevent cropping
      const MAX_LABEL_LENGTH = isMobile ? 12 : 15;
      const truncateLabel = (label: string): string => {
        if (label.length <= MAX_LABEL_LENGTH) return label;
        return `${label.substring(0, MAX_LABEL_LENGTH)}...`;
      };

      // Find the longest label in the actual data (use truncated version for margin calculation)
      const longestLabel = chartData.reduce((longest, item) => {
        const truncated = truncateLabel(item.displayName);
        return truncated.length > longest.length ? truncated : longest;
      }, '');

      // Measure actual text dimensions using SVG getBBox() - the proper D3 way
      // Create temporary text element to measure
      const tempText = svg
        .append('text')
        .style('font-size', `${scaledFontSizes.xAxisTick}px`)
        .style(
          'font-family',
          'var(--eb-theme-font-data, var(--ion-font-family))',
        )
        .style('visibility', 'hidden')
        .text(longestLabel);

      const bbox = tempText.node()!.getBBox();
      tempText.remove();

      // Calculate rotated bounding box for -45 degree rotation
      // Formula: rotated dimensions = original width/height rotated by angle
      const angle = (-45 * Math.PI) / 180;
      const cos = Math.abs(Math.cos(angle));
      const sin = Math.abs(Math.sin(angle));
      const rotatedHeight = bbox.width * sin + bbox.height * cos;

      // Calculate left margin for first label (measure first label specifically)
      const firstLabel = truncateLabel(chartData[0]?.displayName || '');
      const firstLabelText = svg
        .append('text')
        .style('font-size', `${scaledFontSizes.xAxisTick}px`)
        .style(
          'font-family',
          'var(--eb-theme-font-data, var(--ion-font-family))',
        )
        .style('visibility', 'hidden')
        .text(firstLabel);
      const firstLabelBbox = firstLabelText.node()!.getBBox();
      firstLabelText.remove();

      // When rotated -45° with text-anchor: end, text extends to the left
      // The horizontal extent is approximately: width * cos(45°)
      const rotatedLeftExtent = firstLabelBbox.width * cos;
      // When normalized (no Y-axis), use smaller margin but enough to show first label
      const leftMargin = normalizeBarHeights
        ? Math.ceil(rotatedLeftExtent * 0.6) + 5
        : Math.ceil(rotatedLeftExtent) + 5;

      // Calculate margins with measured dimensions
      // Cap bottom margin at 40% on mobile (smaller viewport), 35% on desktop
      // This ensures labels aren't cropped when chart is in 60% of mobile screen
      const maxBottomMargin = Math.floor(
        dimensions.height * (isMobile ? 0.4 : 0.35),
      );
      const bottomMargin = Math.min(
        Math.ceil(rotatedHeight) + 20,
        maxBottomMargin,
      );

      // Margins for scrollable chart
      const chartMargins = {
        top: 10,
        right: isMobile ? 10 : 20,
        bottom: bottomMargin,
        left: leftMargin,
      };

      const dims = calculateDimensions(
        chartContentWidth,
        dimensions.height,
        chartMargins,
      );

      // Update SVG width ref (render function calculates its own value)
      svgWidthRef.current = chartContentWidth;

      // Create data with truncated labels for x-axis, preserving original order
      const chartDataWithTruncated = chartData.map((d, index) => ({
        ...d,
        truncatedLabel: truncateLabel(d.displayName),
        originalIndex: index, // Preserve original chronological order
      }));

      // Create scales using original displayName (for positioning) but will render truncated
      const xScale = createBandScale(
        chartData.map((d) => d.displayName),
        [0, dims.innerWidth],
        BAR_PADDING,
      );

      // Use scaledAmount for Y scale domain (sqrt-transformed when normalized)
      // Add 5% padding to max to ensure bars don't overflow when .nice() rounds down
      const maxScaled = Math.max(...chartData.map((d) => d.scaledAmount));
      const yScale = createLinearScale(
        [0, maxScaled * 1.05],
        [dims.innerHeight, 0],
      );

      // Calculate bar width for jagged edge
      const barWidth = xScale.bandwidth();
      const jaggedTeethCount = Math.max(3, Math.floor(barWidth / 12));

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

      // Create chart group with left margin for first rotated label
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

      // Create clip-paths for capped bars inside the chart group
      // Using a local defs inside g so coordinates are relative to the group
      const gDefs = g.append('defs');
      chartDataWithTruncated.forEach((d: any) => {
        if (d.isCapped) {
          const clipId = `bar-clip-${d.id.replace(/[^a-zA-Z0-9]/g, '-')}`;
          const barX = xScale(d.displayName)!;
          const barTop = yScale(d.scaledAmount);
          const barHeight = dims.innerHeight - barTop + jaggedTeethHeight;

          gDefs
            .append('clipPath')
            .attr('id', clipId)
            .append('path')
            .attr(
              'd',
              createJaggedClipPath(
                barWidth,
                barHeight,
                jaggedTeethHeight,
                jaggedTeethCount,
              ),
            )
            .attr('transform', `translate(${barX}, ${barTop})`);
        }
      });

      // Add bars (animate only on first render)
      const shouldAnimate = !hasAnimatedRef.current;
      const bars = g
        .selectAll('.bar')
        .data(chartDataWithTruncated as any[])
        .join('rect')
        .attr('class', 'bar')
        .attr('x', (d: any) => xScale(d.displayName)!)
        .attr('width', xScale.bandwidth())
        .attr(
          'y',
          shouldAnimate ? dims.innerHeight : (d: any) => yScale(d.scaledAmount),
        )
        .attr(
          'height',
          shouldAnimate
            ? 0
            : (d: any) => dims.innerHeight - yScale(d.scaledAmount),
        )
        .attr('fill', (d: any) => getBarColor(d.urgency))
        .attr('rx', (d: any) => (d.isCapped ? 0 : 4))
        .attr('ry', (d: any) => (d.isCapped ? 0 : 4))
        .attr('stroke', 'none')
        .attr('clip-path', (d: any) => {
          if (d.isCapped) {
            const clipId = `bar-clip-${d.id.replace(/[^a-zA-Z0-9]/g, '-')}`;
            return `url(#${clipId})`;
          }
          return null;
        })
        .style('cursor', 'pointer')
        .on('mouseenter', (event: any, d: any) => {
          const index = chartDataWithTruncated.findIndex((item) => item === d);
          setHoveredBar(index);

          const container = scrollContainerNode?.getBoundingClientRect();

          if (container) {
            setTooltipData({
              visible: true,
              position: {
                x: event.clientX - container.left + yAxisWidth,
                y: event.clientY - container.top,
              },
              data: d,
            });
          }
        })
        .on('mousemove', (event: any, d: any) => {
          // rAF-throttled (R-M1): raw mousemove fired setTooltipData up to
          // 60x/sec, re-rendering this whole component per pixel. Store the
          // latest event and commit at most one state update per frame.
          pendingTooltipRef.current = { event, d };
          if (tooltipRafRef.current !== null) return;
          tooltipRafRef.current = requestAnimationFrame(() => {
            tooltipRafRef.current = null;
            const pending = pendingTooltipRef.current;
            if (!pending) return;
            const container = scrollContainerNode?.getBoundingClientRect();
            if (container) {
              setTooltipData({
                visible: true,
                position: {
                  x: pending.event.clientX - container.left + yAxisWidth,
                  y: pending.event.clientY - container.top,
                },
                data: pending.d,
              });
            }
          });
        })
        .on('mouseleave', () => {
          setHoveredBar(null);
          setTooltipData({
            visible: false,
            position: { x: 0, y: 0 },
            data: null,
          });
        })
        // Click handler for selection
        .on('click', (event: any, d: any) => {
          event.stopPropagation();
          const accountId =
            d.event.item?.account?.id || d.event.item?.act || 'unknown';
          const hierarchicalId = `${accountId}__${d.id}`;
          const selection: UpcomingExpenseSelection = {
            type: 'itemEvent',
            id: d.id,
            nodeId: d.id,
            legendId: hierarchicalId,
            entity: d.event,
          };
          setSelectedNode(selection);
          onSelectionChange?.(selection);
        })
        // Double-click handler for editing
        .on('dblclick', (event: any, d: any) => {
          event.stopPropagation();
          onEventDoubleClick?.(d.event);
        })
        // Prevent iOS double-tap zoom
        .style('touch-action', 'manipulation');

      // iOS touch support for tap and double-tap
      const DOUBLE_TAP_THRESHOLD = 300;
      bars.each(function () {
        let lastTapTime = 0;
        let singleTapTimeout: ReturnType<typeof setTimeout> | null = null;

        select(this).on('touchend', (event: any, d: any) => {
          event.preventDefault();
          event.stopPropagation();

          const currentTime = Date.now();
          const timeSinceLastTap = currentTime - lastTapTime;

          if (timeSinceLastTap < DOUBLE_TAP_THRESHOLD && timeSinceLastTap > 0) {
            // Double-tap detected - cancel pending single tap
            if (singleTapTimeout) {
              clearTimeout(singleTapTimeout);
              singleTapTimeout = null;
            }
            // Open edit modal
            onEventDoubleClick?.(d.event);
            lastTapTime = 0; // Reset for next tap
          } else {
            // Potential single tap - wait to see if double-tap follows
            lastTapTime = currentTime;
            singleTapTimeout = setTimeout(() => {
              // Single tap - select the bar
              const accountId =
                d.event.item?.account?.id || d.event.item?.act || 'unknown';
              const hierarchicalId = `${accountId}__${d.id}`;
              const selection: UpcomingExpenseSelection = {
                type: 'itemEvent',
                id: d.id,
                nodeId: d.id,
                legendId: hierarchicalId,
                entity: d.event,
              };
              setSelectedNode(selection);
              onSelectionChange?.(selection);
              singleTapTimeout = null;
            }, DOUBLE_TAP_THRESHOLD);
          }
        });
      });

      // Animate bars only on first render
      if (shouldAnimate) {
        bars
          .transition()
          .duration(400)
          .delay((_d: any, i: number) => i * 30)
          .attr('y', (d: any) => yScale(d.scaledAmount))
          .attr(
            'height',
            (d: any) => dims.innerHeight - yScale(d.scaledAmount),
          );
        hasAnimatedRef.current = true;
      }

      // Add amount labels above bars (text shows raw amount, position uses scaledAmount)
      const barLabels = g
        .selectAll('.bar-label')
        .data(chartDataWithTruncated as any[])
        .join('text')
        .attr('class', 'bar-label')
        .attr('x', (d: any) => xScale(d.displayName)! + xScale.bandwidth() / 2)
        .attr('text-anchor', 'middle')
        .attr('fill', 'var(--ion-text-color)')
        .style('font-size', `${scaledFontSizes.xAxisTick}px`)
        .style('font-weight', '500')
        .text((d: any) => formatBarLabel(d.amount, currency)); // Raw amount for label text

      // Position labels - animate if bars are animating (use scaledAmount for positioning)
      if (shouldAnimate) {
        barLabels
          .attr('y', dims.innerHeight)
          .style('opacity', 0)
          .transition()
          .duration(400)
          .delay((_d: any, i: number) => i * 30)
          .attr('y', (d: any) => yScale(d.scaledAmount) - 8)
          .style('opacity', 1);
      } else {
        barLabels.attr('y', (d: any) => yScale(d.scaledAmount) - 8);
      }

      // Add checkmark in center of bars for paid items
      const paidItems = chartDataWithTruncated.filter((d: any) => d.isPaid);
      if (paidItems.length > 0) {
        const checkmarks = g
          .selectAll('.paid-checkmark')
          .data(paidItems as any[])
          .join('text')
          .attr('class', 'paid-checkmark')
          .attr(
            'x',
            (d: any) => xScale(d.displayName)! + xScale.bandwidth() / 2,
          )
          .attr('text-anchor', 'middle')
          .attr('dominant-baseline', 'middle')
          .attr('fill', 'white')
          .style(
            'font-size',
            `${Math.max(scaledFontSizes.xAxisTick * 1.2, 16)}px`,
          )
          .style('font-weight', '600')
          .style('pointer-events', 'none')
          .text('✓');

        // Position checkmarks - animate if bars are animating
        if (shouldAnimate) {
          checkmarks
            .attr('y', dims.innerHeight)
            .style('opacity', 0)
            .transition()
            .duration(400)
            .delay((_d: any) => {
              // Find index in original data for correct delay
              const originalIndex = chartDataWithTruncated.findIndex(
                (item) => item.id === (_d as any).id,
              );
              return originalIndex * 30;
            })
            .attr('y', (d: any) => {
              const barTop = yScale(d.scaledAmount);
              const barHeight = dims.innerHeight - barTop;
              return barTop + barHeight / 2;
            })
            .style('opacity', 1);
        } else {
          checkmarks.attr('y', (d: any) => {
            const barTop = yScale(d.scaledAmount);
            const barHeight = dims.innerHeight - barTop;
            return barTop + barHeight / 2;
          });
        }
      }

      // Add X axis with truncated labels
      // Create a map of displayName -> truncatedLabel
      const labelMap = new Map(
        chartDataWithTruncated.map((d) => [d.displayName, d.truncatedLabel]),
      );

      const xAxis = axisBottom(xScale)
        .tickSize(0)
        .tickPadding(8)
        .tickFormat((d) => labelMap.get(d as string) || (d as string));

      g.append('g')
        .attr('class', 'x-axis')
        .attr('transform', `translate(0,${dims.innerHeight})`)
        .call(xAxis)
        .selectAll('text')
        .style('text-anchor', 'end')
        .attr('dx', '-.8em')
        .attr('dy', '.15em')
        .attr('transform', 'rotate(-45)')
        .style('font-size', `${scaledFontSizes.xAxisTick}px`)
        .style('fill', 'var(--ion-text-color)');

      g.select('.x-axis').select('.domain').remove();

      // Render Y-axis in fixed SVG
      // When normalized, tick values are in sqrt-space - convert back to dollars for display
      const formatYAxisValue = (tickValue: number) => {
        // If normalized, convert sqrt-space value back to dollar value
        const dollarValue = normalizeBarHeights
          ? sqrtUnscale(tickValue)
          : tickValue;
        // For values >= 1000, use compact notation
        if (Math.abs(dollarValue) >= 1000) {
          return new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency,
            notation: 'compact',
            maximumFractionDigits: 1,
          }).format(dollarValue);
        }
        // For smaller values, use standard formatting with no decimals
        return new Intl.NumberFormat('en-US', {
          style: 'currency',
          currency,
          minimumFractionDigits: 0,
          maximumFractionDigits: 0,
        }).format(dollarValue);
      };

      // When normalized, hide Y-axis (sqrt+capping makes dollar labels misleading)
      // Bar labels already show actual amounts
      if (!normalizeBarHeights) {
        const rightPadding = 6;

        const yAxis = axisLeft(yScale)
          .ticks(5)
          .tickFormat((d) => formatYAxisValue(d as number));

        // Position axis using fixed yAxisWidth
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
    }, [
      chartData,
      fontSize,
      scaledFontSizes,
      currency,
      dimensionsKey,
      yAxisWidth,
      normalizeBarHeights,
    ]);

    // Separate effect for hover/selection opacity updates (doesn't trigger re-render of entire chart)
    // Selection takes priority over hover
    useEffect(() => {
      if (!svgRef.current) return;

      const svg = select(svgRef.current);
      const bars = svg.selectAll('.bar');

      // Helper to extract item ID from hierarchical legend ID
      // Format: "accountId__itemId" → "itemId"
      const extractItemId = (hierarchicalId: string): string => {
        if (hierarchicalId.includes('__')) {
          const parts = hierarchicalId.split('__');
          return parts[parts.length - 1]; // Last part is the item ID
        }
        return hierarchicalId;
      };

      // Build set of highlighted indices
      const highlightedIndices = new Set<number>();
      let scrollToIndex: number | null = null;

      // Selection takes priority over hover
      if (selectedNode) {
        const itemId = extractItemId(selectedNode.nodeId);
        const index = chartData.findIndex(
          (chartItem) => chartItem.id === itemId,
        );
        if (index !== -1) {
          highlightedIndices.add(index);
          scrollToIndex = index;
        }

        // Clear any strokes - selection is indicated by opacity only
        bars.attr('stroke', 'none').attr('stroke-width', 0);
      }
      // If hovering a legend item (and no selection)
      else if (hoveredLegendItem) {
        // Clear any strokes
        bars.attr('stroke', 'none').attr('stroke-width', 0);

        // If it has children, highlight all bars for those children (group hover)
        if (hoveredLegendItem.children) {
          // For groups, match children by ID (extract item ID from hierarchical format)
          hoveredLegendItem.children.forEach((child) => {
            const itemId = extractItemId(child.id);
            const index = chartData.findIndex(
              (chartItem) => chartItem.id === itemId,
            );
            if (index !== -1) {
              highlightedIndices.add(index);
            }
          });
        } else {
          // Single item hover - extract item ID from hierarchical format
          const itemId = extractItemId(hoveredLegendItem.id);
          const index = chartData.findIndex(
            (chartItem) => chartItem.id === itemId,
          );
          if (index !== -1) {
            highlightedIndices.add(index);
            scrollToIndex = index; // Scroll to this bar
          }
        }
      }
      // If hovering a bar directly (and no selection)
      else if (hoveredBar !== null) {
        // Clear any strokes (hover stroke is handled in mouseenter/leave)
        highlightedIndices.add(hoveredBar);
      } else {
        // No selection or hover - clear all strokes
        bars.attr('stroke', 'none').attr('stroke-width', 0);
      }

      bars.attr('fill-opacity', (_d: any, i: number) =>
        highlightedIndices.size === 0 || highlightedIndices.has(i) ? 1 : 0.3,
      );

      // Scroll the highlighted bar into view
      if (scrollToIndex !== null && scrollContainerNode) {
        const bar = bars.nodes()[scrollToIndex] as SVGRectElement;
        if (bar) {
          const barBBox = bar.getBBox();
          const barX = barBBox.x;
          const barWidth = barBBox.width;
          const containerScrollLeft = scrollContainerNode.scrollLeft;
          const containerWidth = scrollContainerNode.clientWidth;

          // Calculate if bar is outside the visible area
          const barLeft = barX;
          const barRight = barX + barWidth;
          const visibleLeft = containerScrollLeft;
          const visibleRight = containerScrollLeft + containerWidth;

          // Scroll to center the bar if it's not fully visible
          if (barLeft < visibleLeft || barRight > visibleRight) {
            const scrollTarget = barLeft - containerWidth / 2 + barWidth / 2;
            scrollContainerNode.scrollTo({
              left: Math.max(0, scrollTarget),
              behavior: 'smooth',
            });
          }
        }
      }
    }, [
      hoveredBar,
      hoveredLegendItem,
      selectedNode,
      chartData,
      scrollContainerNode,
    ]);

    const hasData = chartData.length > 0;
    const today = DateUtils.toDateAtNoon(new Date());
    const { startDate, endDate } = getDateRangeForPeriod(
      selectedPeriod,
      today,
      filteredEvents,
      categories,
      periodOffset,
      payPeriodIncomeDates,
    );
    const isCurrentPeriod = today >= startDate && today < endDate;

    // Empty message for no data
    const emptyMessage = isCurrentPeriod ? (
      <div style={{ textAlign: 'center' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
          }}
        >
          <Icon
            ionIcon={checkmarkCircleOutline}
            style={{
              fontSize: `${scaledFontSizes.emptyStateIcon}px`,
              color: 'var(--ion-color-success)',
            }}
          />
          <p
            style={{
              margin: 0,
              fontSize: `${scaledFontSizes.title}px`,
              fontWeight: 600,
              color: 'var(--ion-color-success)',
            }}
          >
            You're all caught up!
          </p>
        </div>
        <p
          style={{
            margin: '8px 0 0 0',
            fontSize: `${scaledFontSizes.tooltip}px`,
          }}
        >
          No upcoming expenses for{' '}
          {getPeriodDisplayName(
            selectedPeriod,
            startDate,
            endDate,
            isCurrentPeriod,
          )}
        </p>
      </div>
    ) : (
      <div style={{ textAlign: 'center' }}>
        <p
          style={{
            margin: 0,
            fontSize: `${scaledFontSizes.emptyStateSubtext}px`,
            fontWeight: 500,
          }}
        >
          No expenses scheduled for{' '}
          {getPeriodDisplayName(
            selectedPeriod,
            startDate,
            endDate,
            isCurrentPeriod,
          )}
        </p>
        <p
          style={{
            margin: '8px 0 0 0',
            fontSize: `${scaledFontSizes.tooltip}px`,
          }}
        >
          Try navigating to a different period or changing the view
        </p>
      </div>
    );

    // Minimum bar width for SVG width calculation
    const MIN_BAR_WIDTH_APPROX = 70; // Approximate minimum width per bar in pixels
    // Buffer for margins (left margin for rotated labels + right margin)
    const MARGIN_BUFFER = 60;

    // Render chart content
    const renderChartContent = (layoutDimensions: {
      width: number;
      height: number;
    }) => {
      // Calculate SVG width inline to avoid state-based re-renders
      const numBars = chartData.length || 1;
      const totalBarWidth = numBars * MIN_BAR_WIDTH_APPROX + MARGIN_BUFFER;
      const availableWidth = layoutDimensions.width - yAxisWidth;
      const calculatedSvgWidth = Math.max(availableWidth, totalBarWidth);

      // Update ref for D3 effect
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
          style={{
            position: 'relative',
            width: layoutDimensions.width,
            height: layoutDimensions.height,
          }}
        >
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
              ref={svgRef}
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

          <D3Tooltip
            visible={tooltipData.visible}
            position={tooltipData.position}
            containerWidth={layoutDimensions.width}
            containerHeight={layoutDimensions.height}
          >
            {tooltipData.data && (
              <>
                <p
                  style={{
                    margin: 0,
                    fontWeight: 600,
                    marginBottom: '8px',
                  }}
                >
                  {tooltipData.data.originalName || tooltipData.data.name}
                </p>
                <p
                  style={{
                    margin: '4px 0',
                    fontSize: `${scaledFontSizes.tooltip}px`,
                  }}
                >
                  Amount:{' '}
                  {NumberUtils.getFormatter(currency).format(
                    tooltipData.data.amount,
                  )}
                </p>
                {tooltipData.data.dueDate && (
                  <p
                    style={{
                      margin: '4px 0',
                      fontSize: `${scaledFontSizes.tooltip}px`,
                    }}
                  >
                    Due: {tooltipData.data.dueDate}
                    {tooltipData.data.daysUntil !== undefined && (
                      <span>
                        {' '}
                        ({Math.abs(tooltipData.data.daysUntil)} day
                        {Math.abs(tooltipData.data.daysUntil) !== 1 ? 's' : ''}
                        {tooltipData.data.daysUntil < 0
                          ? ' ago'
                          : tooltipData.data.daysUntil === 0
                            ? ' - today'
                            : ''}
                        )
                      </span>
                    )}
                  </p>
                )}
                {tooltipData.data.category &&
                  tooltipData.data.category !== 'Weekly Summary' && (
                    <p
                      style={{
                        margin: '4px 0',
                        fontSize: `${scaledFontSizes.tooltip}px`,
                      }}
                    >
                      Category: {tooltipData.data.category}
                    </p>
                  )}
                {tooltipData.data.urgency === 'critical' && (
                  <p
                    style={{
                      margin: '4px 0',
                      fontSize: `${scaledFontSizes.tooltip}px`,
                      fontWeight: 600,
                    }}
                  >
                    ⚠️ Due Soon!
                  </p>
                )}
                {tooltipData.data.urgency === 'warning' && (
                  <p
                    style={{
                      margin: '4px 0',
                      fontSize: `${scaledFontSizes.tooltip}px`,
                      fontWeight: 600,
                    }}
                  >
                    ⏰ This Week
                  </p>
                )}
                {tooltipData.data.isPaid && (
                  <p
                    style={{
                      margin: '4px 0',
                      fontSize: `${scaledFontSizes.tooltip}px`,
                      fontWeight: 600,
                      color: '#10b981',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                    }}
                  >
                    <Icon
                      ionIcon={checkmarkOutline}
                      style={{
                        fontSize: `${scaledFontSizes.tooltip}px`,
                        width: `${scaledFontSizes.tooltip}px`,
                        height: `${scaledFontSizes.tooltip}px`,
                      }}
                    />
                    Paid
                  </p>
                )}
              </>
            )}
          </D3Tooltip>
        </div>
      );
    };

    // Legend content
    const legendContent = (
      <>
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
          <span>Total Unpaid</span>
          <span>
            {NumberUtils.getFormatter(currency).format(
              chartData.reduce((sum, item) => sum + item.amount, 0),
            )}
          </span>
        </div>
        <TreeLegend
          items={legendItems}
          formatValue={(value) =>
            NumberUtils.getFormatter(currency).format(value)
          }
          onItemHover={setHoveredLegendItem}
          onItemClick={handleLegendItemClick}
          onItemDoubleClick={handleLegendItemDoubleClick}
          selectedItemId={selectedNode?.legendId ?? null}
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
          isEmpty={!hasData}
          emptyMessage={emptyMessage}
        />

        <StandardModalLayout
          isOpen={isSettingsOpen}
          onClose={() => setIsSettingsOpen(false)}
          title="Chart Settings - Unresolved Expenses"
          hideSave
        >
          <IonList>
            <IonListHeader>General</IonListHeader>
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
            <IonListHeader style={{ marginTop: '8px' }}>
              Display Options
            </IonListHeader>
            <IonItem
              button
              detail={false}
              onClick={() => setShowDateRangeExpenses((prev) => !prev)}
            >
              <IonLabel style={{ fontSize: '1rem' }}>
                Show Date Range Expenses
              </IonLabel>
              <EBToggle slot="end" checked={showDateRangeExpenses} />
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
                <IonListHeader style={{ marginTop: '8px' }}>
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
          </IonList>
        </StandardModalLayout>
      </>
    );
  },
);

D3UpcomingBillsChart.displayName = 'D3UpcomingBillsChart';

// React.memo (R-M4): ChartsPage holds ~30 state slices; without memo
// every page state change re-rendered the mounted 2-3k-line chart
// component (draw effects were guarded, but the render pass was not).
export default React.memo(D3UpcomingBillsChart);
