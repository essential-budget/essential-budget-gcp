import React, {
  useMemo,
  useState,
  useEffect,
  useRef,
  useCallback,
} from 'react';
import { select } from 'd3-selection';
import { scaleBand } from 'd3-scale';
import { axisBottom, axisLeft } from 'd3-axis';
import { line, curveMonotoneX } from 'd3-shape';
import 'd3-transition';
import {
  IonSpinner,
  IonIcon,
  IonToggle,
  IonLabel,
  IonButton,
} from '@ionic/react';
import { checkmarkCircle } from 'ionicons/icons';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useTheme } from '@/core/contexts/ThemeContext';
import { PeriodType } from './PeriodSelector';
import {
  getDateRangeForPeriod,
  formatDateRange,
  canNavigateToNextPeriod,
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
} from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils, NumberUtils } from '@my-eb-app/shared';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import { useChartDataWithHistory } from '../../hooks/useChartDataWithHistory';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';
import { StorageUtils } from '@/core/utils/StorageUtils';
import D3Tooltip, { TooltipPosition } from './d3/D3Tooltip';
import TreeLegend, { TreeLegendItem } from './d3/TreeLegend';
import {
  calculateDimensions,
  createLinearScale,
} from './d3/d3ChartUtils';
import { renderSankeyChart } from './d3/D3SankeyRenderer';
import ChartLayout from './ChartLayout';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import './D3CashFlowChart.scss';
import { settingsOutline } from 'ionicons/icons';
import { IonItem, IonList, IonListHeader } from '@ionic/react';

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
  onToolbarSettingsButtonChange?: (button: React.ReactNode) => void;
  /** Chart display mode - 'bars' for bar chart, 'sankey' for flow diagram */
  chartMode: 'bars' | 'sankey';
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

const D3CashFlowChart: React.FC<CashFlowChartProps> = ({
  itemEvents: gridItemEvents,
  categories,
  accounts,
  currency,
  budgetTrackerService,
  selectedPeriod = 'monthly',
  periodOffset = 0,
  onDateRangeChange,
  onNavigationStateChange,
  onToolbarSettingsButtonChange,
  chartMode,
}) => {
  // Filter out header events for this chart
  const itemEvents = useMemo(
    () => gridItemEvents.filter((e): e is ItemEvent => !e.header),
    [gridItemEvents],
  );

  const { isMobile } = useApp();
  const { palette, customTheme, isDark } = useTheme();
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
  const svgWidthRef = useRef(800); // Track actual SVG width for scrolling (use ref to avoid recreating renderChartContent)
  const [yAxisWidth, setYAxisWidth] = useState(70); // Dynamic width for Y-axis area
  const [sankeyDimensions, setSankeyDimensions] = useState({ width: 0, height: 0 }); // Track effective Sankey dimensions for minimum sizing
  const [svgElement, setSvgElement] = useState<SVGSVGElement | null>(null);
  const [hoveredLegendItem, setHoveredLegendItem] =
    useState<TreeLegendItem | null>(null);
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
  const [showAmountsInDiagram, setShowAmountsInDiagram] = useState(false);
  const [isSettingsLoaded, setIsSettingsLoaded] = useState(false);
  const [tooltipData, setTooltipData] = useState<{
    visible: boolean;
    position: TooltipPosition;
    data: ChartDataPoint | null;
    type: 'income' | 'expense' | 'net' | null;
  }>({ visible: false, position: { x: 0, y: 0 }, data: null, type: null });

  // Load saved settings on mount
  useEffect(() => {
    const loadSettings = async () => {
      const saved = await StorageUtils.getSankeySettings();
      if (saved) {
        if (saved.displayLevels) {
          // Ensure we merge with defaults in case new keys are added later
          setDisplayLevels(prev => ({ ...prev, ...saved.displayLevels }));
        }
        if (saved.showAmountsInDiagram !== undefined) {
          setShowAmountsInDiagram(saved.showAmountsInDiagram);
        }
        if (saved.hiddenAccounts) {
          setHiddenAccounts(saved.hiddenAccounts);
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
      showAmountsInDiagram,
      hiddenAccounts,
    });
  }, [displayLevels, showAmountsInDiagram, hiddenAccounts, isSettingsLoaded]);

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

    scrollContainerNode.addEventListener('touchstart', handleTouchStart, { passive: true });
    scrollContainerNode.addEventListener('touchmove', handleTouchMove, { passive: false });

    return () => {
      scrollContainerNode.removeEventListener('touchstart', handleTouchStart);
      scrollContainerNode.removeEventListener('touchmove', handleTouchMove);
    };
  }, [scrollContainerNode]);

  const { fontSize } = useFontSize();
  const scaledFontSizes = useMemo(() => getScaledChartFonts(), [fontSize]);

  // Callback ref to capture SVG element
  const svgCallbackRef = useCallback((node: SVGSVGElement | null) => {
    svgRef.current = node;
    setSvgElement(node);
  }, []);

  // Fetch and merge resolved items from history
  const {
    events: mergedEvents,
    isLoadingHistory,
    error,
  } = useChartDataWithHistory(
    itemEvents,
    selectedPeriod,
    periodOffset,
    categories,
    budgetTrackerService,
  );

  // Filter out header events for utility functions
  const nonHeaderMergedEvents = useMemo(
    () => mergedEvents.filter((e): e is ItemEvent => !e.header),
    [mergedEvents],
  );

  // Calculate date range for display
  const dateRangeText = useMemo(() => {
    const { startDate, endDate } = getDateRangeForPeriod(
      selectedPeriod,
      DateUtils.toDateAtNoon(new Date()),
      nonHeaderMergedEvents,
      categories,
      periodOffset,
    );
    return formatDateRange(startDate, endDate);
  }, [selectedPeriod, nonHeaderMergedEvents, categories, periodOffset]);

  useEffect(() => {
    onDateRangeChange?.(dateRangeText);
  }, [dateRangeText, onDateRangeChange]);

  // Navigation state
  const canNavigatePrevious = useMemo(() => periodOffset > 0, [periodOffset]);

  const canNavigateNext = useMemo(() => {
    return canNavigateToNextPeriod(
      nonHeaderMergedEvents,
      selectedPeriod,
      periodOffset,
      categories,
      { dataType: 'all', checkFutureData: true },
    );
  }, [nonHeaderMergedEvents, selectedPeriod, periodOffset, categories]);

  useEffect(() => {
    onNavigationStateChange?.(canNavigatePrevious, canNavigateNext);
  }, [canNavigatePrevious, canNavigateNext, onNavigationStateChange]);

  // Register settings button with toolbar when in sankey mode
  useEffect(() => {
    if (chartMode === 'sankey') {
      const settingsButton = (
        <IonButton fill="clear" onClick={() => setIsSettingsOpen(true)}>
          <IonIcon slot="icon-only" icon={settingsOutline} />
        </IonButton>
      );
      onToolbarSettingsButtonChange?.(settingsButton);
    } else {
      onToolbarSettingsButtonChange?.(null);
    }

    return () => {
      onToolbarSettingsButtonChange?.(null);
    };
  }, [chartMode, onToolbarSettingsButtonChange]);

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

      const { dailyData, periodStart, periodEnd } = getEventsForPeriod(
        nonHeaderMergedEvents,
        categories,
        currency,
        selectedPeriod,
        periodOffset,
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
        const dayTime = dayData.date.getTime();

        // Find which aggregated period this day belongs to
        for (const period of aggregatedData) {
          // Use <= for endDate to include single-day periods where startDate === endDate
          if (
            dayTime >= period.startDate.getTime() &&
            dayTime <= period.endDate.getTime()
          ) {
            const periodEvents = eventsByPeriod.get(period.label)!;

            // Categorize each event from this day
            dayData.events.forEach((event) => {
              const catId = event.item?.cat || event.item?.category?.id;
              const category =
                event.item?.category || categories.find((c) => c.id === catId);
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
    ]);

  // Chart colors from theme - use direct theme colors for consistency with other charts
  const chartColors = useMemo(() => {
    const variant = isDark ? customTheme.themeData?.dark : customTheme.themeData?.light;
    const colors = variant?.colors;
    return {
      income: colors?.success || '#22c55e',
      expense: colors?.danger || '#ef4444',
      net: palette.pal.length > 1 ? palette.pal[1] : '#3b82f6',
    };
  }, [customTheme.themeData, isDark, palette]);

  // Legend items (Income and Expenses only - Net Flow shown separately above)
  const legendItems = useMemo<TreeLegendItem[]>(() => {
    const items: TreeLegendItem[] = [];

    // Use theme colors for income and first palette color for expenses
    const incomeColor = chartColors.income;
    const expenseColor = chartColors.expense;

    // Convert totals from major units (dollars) back to minor units (cents)
    // because children (event.amt) are in minor units and formatValue expects minor units
    const decimals = NumberUtils.getDecimalPlaces(currency);
    const totalIncomeInMinorUnits = Math.round(
      summaryStats.totalIncome * Math.pow(10, decimals),
    );
    const totalExpenseInMinorUnits = Math.round(
      summaryStats.totalExpense * Math.pow(10, decimals),
    );

    // Income with children (individual income events)
    const incomeChildren: TreeLegendItem[] = allIncomeEvents.map((event) => ({
      id: event.id,
      name: event.item?.nm || 'Unknown',
      value: event.amt || 0,
      color: incomeColor,
    }));

    items.push({
      id: 'income',
      name: 'Income',
      value: totalIncomeInMinorUnits,
      color: incomeColor,
      children: incomeChildren,
    });

    // Expenses with children (individual expense events)
    const expenseChildren: TreeLegendItem[] = allExpenseEvents.map((event) => ({
      id: event.id,
      name: event.item?.nm || 'Unknown',
      value: event.amt || 0,
      color: expenseColor,
    }));

    items.push({
      id: 'expense',
      name: 'Expenses',
      value: totalExpenseInMinorUnits,
      color: expenseColor,
      children: expenseChildren,
    });

    return items;
  }, [summaryStats, allIncomeEvents, allExpenseEvents, currency, chartColors]);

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

      const result = renderSankeyChart({
        svgElement,
        chartData,
        categories,
        currency,
        width: dimensions.width,
        height: dimensions.height,
        fontSize: scaledFontSizes.xAxisTick,
        showAmounts: showAmountsInDiagram,
        displayLevels: { ...displayLevels, hiddenAccounts },
        hoveredEventId: hoveredLegendItem?.id || null,
        palette,
      });

      // Store effective dimensions for SVG sizing (triggers re-render to update SVG size)
      if (result && (result.effectiveWidth !== sankeyDimensions.width || result.effectiveHeight !== sankeyDimensions.height)) {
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

    const dims = calculateDimensions(chartContentWidth, dimensions.height, margins);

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
          (xBandScale(d.label) ?? 0) + (bandWidth - 2 * barWidth - barGap) / 2,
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
          .style('font-family', 'var(--eb-theme-font-data, var(--ion-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif))')
          .style('visibility', 'hidden')
          .text(labelText);
        const labelWidth = (tempText.node() as SVGTextElement)?.getComputedTextLength() || 0;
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
        .attr('transform', `translate(${calculatedYAxisWidth - rightPadding},${dims.marginTop})`);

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

            const container = svgElement.parentElement?.getBoundingClientRect();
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
    showAmountsInDiagram,
    chartColors,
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
        svg.selectAll('.dot-group').style('opacity', type === 'net' ? 1 : 0.3);
      } else {
        // Hovering over child (individual event) - find which period contains this event
        const eventId = type;
        let periodIndex = -1;
        let eventType: 'income' | 'expense' | null = null;

        // Find which period contains this event
        chartData.forEach((d, i) => {
          const hasIncomeEvent = d.incomeEvents.some((e) => e.id === eventId);
          const hasExpenseEvent = d.expenseEvents.some((e) => e.id === eventId);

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

  const today = DateUtils.toDateAtNoon(new Date());
  const { startDate, endDate } = getDateRangeForPeriod(
    selectedPeriod,
    today,
    nonHeaderMergedEvents,
    categories,
    periodOffset,
  );
  const isCurrentPeriod = today >= startDate && today < endDate;
  // Check if there's actual cash flow data (non-zero income or expenses)
  const hasData =
    chartData.length > 0 &&
    (summaryStats.totalIncome > 0 || summaryStats.totalExpense > 0);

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
        <IonIcon
          icon={checkmarkCircle}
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
          Zero cash flow!
        </p>
      </div>
      <p
        style={{
          margin: '8px 0 0 0',
          fontSize: `${scaledFontSizes.tooltip}px`,
        }}
      >
        No transactions recorded for{' '}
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
        No cash flow data for{' '}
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

  // Render chart content
  const renderChartContent = (
    _containerRef: React.RefObject<HTMLDivElement | null>,
    layoutDimensions: { width: number; height: number },
  ) => {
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
                chartMode === 'sankey' ? 'auto' : layoutDimensions.width - yAxisWidth,
            }}
          />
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
                  {NumberUtils.getFormatter(currency).format(tooltipData.data.income)}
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
                  {NumberUtils.getFormatter(currency).format(tooltipData.data.expense)}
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
                        Income: {NumberUtils.getFormatter(currency).format(tooltipData.data.income)}
                      </p>
                      {(() => {
                        // Group events by name and count occurrences
                        const nameCounts = new Map<string, number>();
                        tooltipData.data.incomeEvents.forEach((event) => {
                          const name = event.item?.nm || 'Unknown';
                          nameCounts.set(name, (nameCounts.get(name) || 0) + 1);
                        });

                        // Sort by count (descending) then by name
                        const sortedNames = Array.from(nameCounts.entries()).sort(
                          (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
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
                                • {name}{count > 1 ? ` (${count})` : ''}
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
                        Expenses: {NumberUtils.getFormatter(currency).format(tooltipData.data.expense)}
                      </p>
                      {(() => {
                        // Group events by name and count occurrences
                        const nameCounts = new Map<string, number>();
                        tooltipData.data.expenseEvents.forEach((event) => {
                          const name = event.item?.nm || 'Unknown';
                          nameCounts.set(name, (nameCounts.get(name) || 0) + 1);
                        });

                        // Sort by count (descending) then by name
                        const sortedNames = Array.from(nameCounts.entries()).sort(
                          (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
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
                                • {name}{count > 1 ? ` (${count})` : ''}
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
                      color: tooltipData.data.net >= 0 ? chartColors.net : chartColors.expense,
                      borderTop: '1px solid var(--ion-color-light)',
                      paddingTop: '4px',
                      marginTop: '8px',
                    }}
                  >
                    Net Flow:{' '}
                    {NumberUtils.getFormatter(currency).format(tooltipData.data.net)}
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
    const incomeLevels = ['incomeCategories', 'incomeSubcategories', 'incomeItems'] as const;
    const expenseLevels = ['expenseCategories', 'expenseSubcategories', 'expenseItems'] as const;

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
        title="Flow Diagram"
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
            onClick={() => setShowAmountsInDiagram((prev) => !prev)}
          >
            <IonLabel style={{ fontSize: '1rem' }}>Show amounts</IonLabel>
            <IonToggle slot="end" checked={showAmountsInDiagram} />
          </IonItem>

          <IonListHeader style={{ fontSize: '1.125rem', fontWeight: 500, marginTop: '8px' }}>
            Accounts
          </IonListHeader>
          <IonItem
            button
            style={nestedItemStyle}
            onClick={() =>
              setDisplayLevels((prev) => ({ ...prev, accounts: !prev.accounts }))
            }
          >
            <IonLabel style={{ fontSize: '1rem' }}>Show account level</IonLabel>
            <IonToggle slot="end" checked={displayLevels.accounts} />
          </IonItem>
          {accounts.length > 1 && (
            <>
              <IonItem style={nestedItemStyle} lines="none">
                <IonLabel style={{ fontSize: '0.8125rem', fontWeight: 500, color: 'var(--ion-color-medium)' }}>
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
                          setHiddenAccounts((prev) => prev.filter((id) => id !== accountId));
                        }
                      }}
                    >
                      <IonLabel style={{ fontSize: '1rem' }}>{account.nm}</IonLabel>
                      <IonToggle slot="end" checked={isVisible} />
                    </IonItem>
                  );
                })}
            </>
          )}

          <IonListHeader style={{ fontSize: '1.125rem', fontWeight: 500, marginTop: '8px' }}>
            Income
          </IonListHeader>
          {incomeLevels.map((level) => (
            <IonItem
              key={level}
              button
              style={nestedItemStyle}
              onClick={() =>
                setDisplayLevels((prev) => ({ ...prev, [level]: !prev[level] }))
              }
            >
              <IonLabel style={{ fontSize: '1rem' }}>{formatLevelName(level)}</IonLabel>
              <IonToggle slot="end" checked={displayLevels[level]} />
            </IonItem>
          ))}

          <IonListHeader style={{ fontSize: '1.125rem', fontWeight: 500, marginTop: '8px' }}>
            Expenses
          </IonListHeader>
          {expenseLevels.map((level) => (
            <IonItem
              key={level}
              button
              style={nestedItemStyle}
              onClick={() =>
                setDisplayLevels((prev) => ({ ...prev, [level]: !prev[level] }))
              }
            >
              <IonLabel style={{ fontSize: '1rem' }}>{formatLevelName(level)}</IonLabel>
              <IonToggle slot="end" checked={displayLevels[level]} />
            </IonItem>
          ))}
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
        <span style={{ color: summaryStats.netFlow >= 0 ? chartColors.income : chartColors.expense }}>
          {NumberUtils.getFormatter(currency).format(summaryStats.netFlow)}
        </span>
      </div>

      <TreeLegend
        items={legendItems}
        formatValue={(value) => NumberUtils.formatCurrency(value, currency)}
        onItemHover={setHoveredLegendItem}
        isMobile={isMobile}
        fontSize={scaledFontSizes.summaryValue}
      />
    </>
  );

  return (
    <>
      <ChartLayout
        chart={renderChartContent}
        legend={legendContent}
        isLoading={isLoadingHistory}
        loadingMessage={
          <div style={{ textAlign: 'center' }}>
            <IonSpinner name="crescent" />
            <p style={{ marginTop: '16px', color: 'var(--ion-color-medium)' }}>
              Loading resolved transactions...
            </p>
          </div>
        }
        isEmpty={!hasData}
        emptyMessage={emptyMessage}
      />
      {renderSettingsModal()}
    </>
  );
};

export default D3CashFlowChart;
