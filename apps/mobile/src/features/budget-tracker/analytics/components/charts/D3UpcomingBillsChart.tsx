import React, { useMemo, useState, useEffect, useRef } from 'react';
import { select } from 'd3-selection';
import { axisBottom, axisLeft } from 'd3-axis';
import 'd3-transition'; // Import to add .transition() to selections
import { IonSpinner, IonIcon } from '@ionic/react';
import { checkmarkCircle, informationCircleOutline } from 'ionicons/icons';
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
  ItemEvent,
  ItemEventStatus,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils } from '@my-eb-app/shared';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';
import D3Tooltip, { TooltipPosition } from './d3/D3Tooltip';
import TreeLegend, { TreeLegendItem } from './d3/TreeLegend';
import {
  calculateDimensions,
  createLinearScale,
  createBandScale,
  formatCurrency,
  formatTooltipCurrency,
} from './d3/d3ChartUtils';

interface UpcomingBillsChartProps {
  itemEvents: ItemEvent[];
  categories: Category[];
  currency: string;
  selectedPeriod?: PeriodType;
  onPeriodChange?: (period: PeriodType) => void;
  periodOffset?: number;
  onPeriodOffsetChange?: (offset: number) => void;
  onDateRangeChange?: (text: string) => void;
  onNavigationStateChange?: (canPrev: boolean, canNext: boolean) => void;
}

interface ChartDataItem {
  name: string;
  displayName: string;
  amount: number;
  urgency: string;
  daysUntil: number;
  dueDate?: string;
  category?: string;
  count?: number;
  isPaid?: boolean;
  originalName?: string;
  sortIndex?: number;
}

const D3UpcomingBillsChart: React.FC<UpcomingBillsChartProps> = ({
  itemEvents,
  categories,
  currency,
  selectedPeriod = 'weekly',
  onPeriodChange,
  periodOffset = 0,
  onPeriodOffsetChange,
  onDateRangeChange,
  onNavigationStateChange,
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState({ width: 800, height: 400 });
  const [hoveredBar, setHoveredBar] = useState<number | null>(null);
  const [hoveredLegendItem, setHoveredLegendItem] = useState<TreeLegendItem | null>(null);
  const [tooltipData, setTooltipData] = useState<{
    visible: boolean;
    position: TooltipPosition;
    data: ChartDataItem | null;
  }>({ visible: false, position: { x: 0, y: 0 }, data: null });
  const [isMobile, setIsMobile] = useState(
    typeof window !== 'undefined' && window.innerWidth < 768,
  );

  const { fontSize } = useFontSize(); // Triggers re-render when font size changes

  // Recalculate scaled font sizes when fontSize changes
  const scaledFontSizes = useMemo(() => getScaledChartFonts(), [fontSize]);

  // Handle window resize for mobile detection
  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 768);
    };

    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Handle container resize for chart dimensions
  useEffect(() => {
    const updateDimensions = () => {
      if (!containerRef.current) return;

      const { width, height } = containerRef.current.getBoundingClientRect();
      if (width > 0 && height > 0) {
        setDimensions({ width, height });
      }
    };

    // Initial measurement
    updateDimensions();

    // Observe container size changes
    const resizeObserver = new ResizeObserver(() => {
      // Use requestAnimationFrame to batch updates and avoid layout thrashing
      requestAnimationFrame(updateDimensions);
    });

    if (containerRef.current) {
      resizeObserver.observe(containerRef.current);
    }

    return () => resizeObserver.disconnect();
  }, []);

  // Reset offset when period changes
  useEffect(() => {
    if (onPeriodOffsetChange) {
      onPeriodOffsetChange(0);
    }
  }, [selectedPeriod, onPeriodOffsetChange]);

  // Calculate date range for display
  const dateRangeText = useMemo(() => {
    const { startDate, endDate } = getDateRangeForPeriod(
      selectedPeriod,
      DateUtils.toDateAtNoon(new Date()),
      itemEvents,
      categories,
      periodOffset,
    );
    return formatDateRange(startDate, endDate);
  }, [selectedPeriod, itemEvents, categories, periodOffset]);

  // Update parent with date range text
  useEffect(() => {
    if (onDateRangeChange) {
      onDateRangeChange(dateRangeText);
    }
  }, [dateRangeText, onDateRangeChange]);

  // Navigation state
  const canNavigatePrevious = useMemo(() => {
    // For Unpaid Expenses, prevent going into the past (offset < 0)
    // Can only navigate back to the current period (offset 0)
    return periodOffset > 0;
  }, [periodOffset]);

  const canNavigateNext = useMemo(() => {
    return canNavigateToNextPeriod(
      itemEvents,
      selectedPeriod,
      periodOffset,
      categories,
      { dataType: 'unpaid-expenses', checkFutureData: true },
    );
  }, [itemEvents, selectedPeriod, periodOffset, categories]);

  // Update parent with navigation state
  useEffect(() => {
    if (onNavigationStateChange) {
      onNavigationStateChange(canNavigatePrevious, canNavigateNext);
    }
  }, [canNavigatePrevious, canNavigateNext, onNavigationStateChange]);

  const { chartData, totalBills, isGrouped } = useMemo(() => {
    const { startDate } = getDateRangeForPeriod(
      selectedPeriod,
      DateUtils.toDateAtNoon(new Date()),
      itemEvents,
      categories,
      periodOffset,
    );

    const { bills: allBills } = getUpcomingBills(
      itemEvents,
      categories,
      currency,
      selectedPeriod,
      periodOffset,
    );

    const totalBills = allBills.length;

    if (totalBills > 20 && selectedPeriod !== 'daily') {
      const isWeeklyView = selectedPeriod === 'weekly';
      const groups = new Map<
        string,
        {
          name: string;
          amount: number;
          count: number;
          urgency: string;
          daysUntil: number;
          displayName: string;
          dueDate: string;
        }
      >();

      allBills.forEach((bill) => {
        let groupKey: string;
        let groupName: string;

        if (isWeeklyView) {
          const billDate = DateUtils.toDateAtNoon(bill.event.dueOn);
          const dayName = DateUtils.formatDate(billDate, 'EEE');
          groupKey = bill.dueDate;
          groupName = `${dayName} ${bill.dueDate}`;
        } else {
          const periodStartDate = DateUtils.toDateAtNoon(startDate);
          const billDate = DateUtils.toDateAtNoon(bill.event.dueOn);
          const daysFromPeriodStart = Math.floor(
            (billDate.getTime() - periodStartDate.getTime()) /
              (24 * 60 * 60 * 1000),
          );
          const weekNum = Math.floor(daysFromPeriodStart / 7);
          groupKey = `week_${weekNum}`;
          groupName = `Week ${weekNum + 1}`;
        }

        if (!groups.has(groupKey)) {
          groups.set(groupKey, {
            name: groupName,
            amount: 0,
            count: 0,
            urgency: 'normal',
            daysUntil: bill.daysUntil,
            displayName: groupName,
            dueDate: isWeeklyView ? groupKey : '',
          });
        }

        const group = groups.get(groupKey)!;
        group.amount += bill.amount;
        group.count += 1;

        if (bill.daysUntil < group.daysUntil) {
          group.daysUntil = bill.daysUntil;
        }

        if (bill.urgency === 'critical' || group.urgency === 'critical') {
          group.urgency = 'critical';
        } else if (bill.urgency === 'warning' || group.urgency === 'warning') {
          group.urgency = 'warning';
        }
      });

      const groupedData = Array.from(groups.values())
        .sort((a, b) => a.daysUntil - b.daysUntil)
        .map((group) => ({
          ...group,
          name: `${group.name} (${group.count} bills)`,
          displayName: group.displayName,
          category: isWeeklyView ? 'Daily Summary' : 'Weekly Summary',
        }));

      return {
        chartData: groupedData,
        totalBills,
        isGrouped: true,
      };
    }

    const sortedBills = [...allBills].sort((a, b) => {
      const aDate = (a as any).eventDate
        ? (a as any).eventDate.getTime()
        : a.event.dueOn.getTime();
      const bDate = (b as any).eventDate
        ? (b as any).eventDate.getTime()
        : b.event.dueOn.getTime();
      return aDate - bDate;
    });

    const nameCount = new Map<string, number>();

    const displayData = sortedBills.slice(0, 15).map((bill, index) => {
      const count = nameCount.get(bill.name) || 0;
      nameCount.set(bill.name, count + 1);
      const uniqueDisplayName =
        count > 0 ? `${bill.name} (${count + 1})` : bill.name;

      return {
        ...bill,
        displayName: uniqueDisplayName,
        originalName: bill.name,
        sortIndex: index,
      };
    });

    const finalData = [...displayData].sort((a, b) => {
      if (a.sortIndex !== undefined && b.sortIndex !== undefined) {
        return a.sortIndex - b.sortIndex;
      }
      const aDate = (a as any).eventDate?.getTime() || 0;
      const bDate = (b as any).eventDate?.getTime() || 0;
      if (aDate && bDate) {
        return aDate - bDate;
      }
      return a.daysUntil - b.daysUntil;
    });

    return {
      chartData: finalData,
      totalBills,
      isGrouped: false,
    };
  }, [itemEvents, categories, currency, selectedPeriod, periodOffset]);

  const getBarColor = (urgency: string) => {
    if (urgency === 'overdue') return '#ef4444'; // red - overdue
    if (urgency === 'critical') return '#eab308'; // yellow - due within 3 days
    if (urgency === 'warning') return '#3b82f6'; // blue - due within 7 days
    return '#22c55e'; // green - due later
  };

  // Convert chart data to TreeLegendItem format
  const legendItems = useMemo<TreeLegendItem[]>(() => {
    const urgencyOrder = ['overdue', 'critical', 'warning', 'normal'];
    const urgencyLabels = {
      overdue: 'Overdue',
      critical: 'Due within 3 days',
      warning: 'Due within 7 days',
      normal: 'Not due yet',
    };

    const groups: (TreeLegendItem | null)[] = urgencyOrder
      .map((urgency) => {
        const items = chartData.filter((item) => item.urgency === urgency);
        if (items.length === 0) return null;

        const total = items.reduce((sum, item) => sum + item.amount, 0);
        const children: TreeLegendItem[] = items.map((item) => ({
          name: ('originalName' in item && item.originalName) ? item.originalName : item.name,
          value: item.amount,
          color: getBarColor(urgency),
        }));

        return {
          name: urgencyLabels[urgency as keyof typeof urgencyLabels],
          value: total,
          color: getBarColor(urgency),
          children,
        };
      });

    return groups.filter((group): group is TreeLegendItem => group !== null);
  }, [chartData]);

  // Render chart with D3
  useEffect(() => {
    if (!svgRef.current || !chartData.length || dimensions.width === 0) {
      return;
    }

    const svg = select(svgRef.current);
    const isMobile = dimensions.width < 768;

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
      .style('font-family', 'var(--ion-font-family)')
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

    // Calculate margins with measured dimensions
    // Cap bottom margin at 40% on mobile (smaller viewport), 35% on desktop
    // This ensures labels aren't cropped when chart is in 60% of mobile screen
    const maxBottomMargin = Math.floor(dimensions.height * (isMobile ? 0.4 : 0.35));
    const bottomMargin = Math.min(Math.ceil(rotatedHeight) + 20, maxBottomMargin);

    const margins = {
      top: 10,
      right: isMobile ? 10 : 20,
      bottom: bottomMargin,
      left: 70, // Currency labels are consistently sized
    };

    const dims = calculateDimensions(
      dimensions.width,
      dimensions.height,
      margins,
    );

    // Clear previous content
    svg.selectAll('*').remove();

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
      0.2,
    );

    const yScale = createLinearScale(
      [0, Math.max(...chartData.map((d) => d.amount))],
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

    // Add bars with animation
    const bars = g
      .selectAll('.bar')
      .data(chartDataWithTruncated as any[])
      .join('rect')
      .attr('class', 'bar')
      .attr('x', (d: any) => xScale(d.displayName)!)
      .attr('width', xScale.bandwidth())
      .attr('y', dims.innerHeight)
      .attr('height', 0)
      .attr('fill', (d: any) => getBarColor(d.urgency))
      .attr('rx', 4)
      .attr('ry', 4)
      .style('cursor', 'pointer')
      .on('mouseenter', function (event: any, d: any) {
        const index = chartDataWithTruncated.findIndex((item) => item === d);
        setHoveredBar(index);

        const rect = (event.target as SVGRectElement).getBoundingClientRect();
        const container = containerRef.current?.getBoundingClientRect();

        if (container) {
          setTooltipData({
            visible: true,
            position: {
              x: rect.left - container.left + rect.width / 2,
              y: rect.top - container.top,
            },
            data: d,
          });
        }

        select(this)
          .transition()
          .duration(150)
          .attr('stroke', getBarColor(d.urgency))
          .attr('stroke-width', 2);
      })
      .on('mouseleave', function () {
        setHoveredBar(null);
        setTooltipData({
          visible: false,
          position: { x: 0, y: 0 },
          data: null,
        });

        select(this)
          .transition()
          .duration(150)
          .attr('stroke', 'none')
          .attr('stroke-width', 0);
      });

    // Animate bars
    bars
      .transition()
      .duration(400)
      .delay((_d: any, i: number) => i * 30)
      .attr('y', (d: any) => yScale(d.amount))
      .attr('height', (d: any) => dims.innerHeight - yScale(d.amount));

    // Add X axis with truncated labels
    // Create a map of displayName -> truncatedLabel
    const labelMap = new Map(
      chartDataWithTruncated.map((d) => [d.displayName, d.truncatedLabel])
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

    // Add Y axis
    const yAxis = axisLeft(yScale)
      .ticks(5)
      .tickFormat((d) => formatCurrency(d as number, currency, true));

    g.append('g')
      .attr('class', 'y-axis')
      .call(yAxis)
      .selectAll('text')
      .style('font-size', `${scaledFontSizes.yAxisTick}px`)
      .style('fill', 'var(--ion-text-color)');

    g.select('.y-axis').select('.domain').remove();
    g.selectAll('.y-axis .tick line').remove();
  }, [chartData, dimensions, fontSize, scaledFontSizes, currency]);

  // Separate effect for hover opacity updates (doesn't trigger re-render of entire chart)
  useEffect(() => {
    if (!svgRef.current) return;

    const svg = select(svgRef.current);

    // Build set of highlighted indices
    const highlightedIndices = new Set<number>();

    // If hovering a legend item
    if (hoveredLegendItem) {
      // If it has children, highlight all bars for those children (group hover)
      if (hoveredLegendItem.children) {
        hoveredLegendItem.children.forEach((child) => {
          const index = chartData.findIndex(
            (chartItem) => {
              const itemName = ('originalName' in chartItem && chartItem.originalName) ? chartItem.originalName : chartItem.name;
              return itemName === child.name;
            },
          );
          if (index !== -1) {
            highlightedIndices.add(index);
          }
        });
      } else {
        // Single item hover
        const index = chartData.findIndex(
          (chartItem) => {
            const itemName = ('originalName' in chartItem && chartItem.originalName) ? chartItem.originalName : chartItem.name;
            return itemName === hoveredLegendItem.name;
          },
        );
        if (index !== -1) {
          highlightedIndices.add(index);
        }
      }
    }
    // If hovering a bar directly
    else if (hoveredBar !== null) {
      highlightedIndices.add(hoveredBar);
    }

    svg
      .selectAll('.bar')
      .attr('fill-opacity', (_d: any, i: number) =>
        highlightedIndices.size === 0 || highlightedIndices.has(i) ? 1 : 0.3,
      );
  }, [hoveredBar, hoveredLegendItem, chartData]);

  const hasData = chartData.length > 0;
  const today = DateUtils.toDateAtNoon(new Date());
  const { startDate, endDate } = getDateRangeForPeriod(
    selectedPeriod,
    today,
    itemEvents,
    categories,
    periodOffset,
  );
  const isCurrentPeriod = today >= startDate && today < endDate;

  return (
    <div
      style={{
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        flex: '1 1 auto',
        minHeight: 0,
      }}
    >
      {!hasData ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: '200px',
            color: 'var(--ion-color-medium)',
            border: '1px solid var(--ion-color-light)',
            borderRadius: '8px',
            backgroundColor: 'var(--ion-color-light-tint)',
          }}
        >
          <div style={{ textAlign: 'center' }}>
            {isCurrentPeriod ? (
              <>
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
              </>
            ) : (
              <>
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
              </>
            )}
          </div>
        </div>
      ) : (
        <div
          style={{
            display: 'flex',
            flexDirection: isMobile ? 'column' : 'row',
            gap: '20px',
            alignItems: 'stretch',
            flex: '1 1 auto',
            minHeight: 0,
            overflow: isMobile ? 'visible' : 'hidden',
          }}
        >
          {/* Chart Container */}
          <div
            style={{
              flex: isMobile ? '0 0 calc(60vh - 180px)' : '1 1 auto',
              minWidth: 0,
              minHeight: 0,
              display: 'flex',
              justifyContent: 'center',
            }}
          >
            <div
              ref={containerRef}
              style={{
                position: 'relative',
                width: '100%',
                height: '100%',
              }}
            >
              <svg
                ref={svgRef}
                width={dimensions.width}
                height={dimensions.height}
                style={{ display: 'block' }}
              />
              <D3Tooltip
                visible={tooltipData.visible}
                position={tooltipData.position}
                containerWidth={dimensions.width}
                containerHeight={dimensions.height}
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
                      {formatTooltipCurrency(tooltipData.data.amount, currency)}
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
                            {Math.abs(tooltipData.data.daysUntil) !== 1
                              ? 's'
                              : ''}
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
                        }}
                      >
                        ✓ Resolved
                      </p>
                    )}
                  </>
                )}
              </D3Tooltip>
            </div>
          </div>

          {/* Sidebar: Summary Stats and Legend */}
          <div
            style={{
              width: isMobile ? '100%' : '300px',
              flex: 'none',
              display: 'flex',
              flexDirection: 'column',
              gap: '20px',
              flexShrink: 0,
            }}
          >
            {/* Legend - Tree View */}
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                flex: isMobile ? 'none' : 'auto',
              }}
            >
              {/* Legend Title */}
              <div
                style={{
                  fontSize: `${scaledFontSizes.emptyStateSubtext}px`,
                  fontWeight: '600',
                  color: 'var(--ion-text-color)',
                  paddingLeft: '4px',
                  marginBottom: '8px',
                  flexShrink: 0,
                }}
              >
                Total Unpaid: {formatCurrency(chartData.reduce((sum, item) => sum + item.amount, 0), currency)}
              </div>

              {/* Legend Container */}
              <TreeLegend
                items={legendItems}
                formatValue={(value) => formatCurrency(value, currency)}
                onItemHover={setHoveredLegendItem}
                isMobile={isMobile}
                fontSize={scaledFontSizes.summaryValue}
              />
            </div>

            {/* Grouped Info */}
            {isGrouped && (
              <div
                style={{
                  padding: '10px 14px',
                  border: '1px solid var(--ion-color-warning)',
                  borderRadius: '6px',
                  fontSize: `${scaledFontSizes.summaryValue}px`,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <IonIcon
                  icon={informationCircleOutline}
                  style={{
                    fontSize: `${scaledFontSizes.title}px`,
                    color: 'var(--ion-color-warning-shade)',
                    flexShrink: 0,
                  }}
                />
                <span>
                  <strong>{totalBills} expenses</strong> were found. They have
                  been grouped by {selectedPeriod === 'weekly' ? 'day' : 'week'}{' '}
                  for better visualization.
                </span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default D3UpcomingBillsChart;
