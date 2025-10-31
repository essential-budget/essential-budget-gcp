import React, { useMemo, useState, useEffect, useRef, useCallback } from 'react';
import { select } from 'd3-selection';
import { scaleTime } from 'd3-scale';
import { axisBottom, axisLeft } from 'd3-axis';
import { line, curveMonotoneX } from 'd3-shape';
import 'd3-transition';
import { IonSpinner, IonIcon } from '@ionic/react';
import { checkmarkCircle } from 'ionicons/icons';
import { useApp } from '@/core/features/app/contexts/AppContext';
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
import { ItemEvent, Category, GridItemEvent } from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils } from '@my-eb-app/shared';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import { useChartDataWithHistory } from '../../hooks/useChartDataWithHistory';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';
import D3Tooltip, { TooltipPosition } from './d3/D3Tooltip';
import TreeLegend, { TreeLegendItem } from './d3/TreeLegend';
import {
  calculateDimensions,
  createLinearScale,
  formatCurrency,
  formatTooltipCurrency,
} from './d3/d3ChartUtils';
import ChartLayout from './ChartLayout';

interface CashFlowChartProps {
  itemEvents: GridItemEvent[];
  categories: Category[];
  currency: string;
  budgetTrackerService: IBudgetTrackerService;
  selectedPeriod?: PeriodType;
  onPeriodChange?: (period: PeriodType) => void;
  periodOffset?: number;
  onPeriodOffsetChange?: (offset: number) => void;
  onDateRangeChange?: (text: string) => void;
  onNavigationStateChange?: (canPrev: boolean, canNext: boolean) => void;
}

interface ChartDataPoint {
  label: string;
  date: Date;
  income: number;
  expense: number;
  net: number;
}

const D3CashFlowChart: React.FC<CashFlowChartProps> = ({
  itemEvents: gridItemEvents,
  categories,
  currency,
  budgetTrackerService,
  selectedPeriod = 'monthly',
  onPeriodChange,
  periodOffset = 0,
  onPeriodOffsetChange,
  onDateRangeChange,
  onNavigationStateChange,
}) => {
  // Filter out header events for this chart
  const itemEvents = useMemo(() =>
    gridItemEvents.filter((e): e is ItemEvent => !e.header),
    [gridItemEvents]
  );

  const { isMobile } = useApp();
  const svgRef = useRef<SVGSVGElement>(null);
  const dimensionsRef = useRef({ width: 0, height: 0 });
  const [dimensionsKey, setDimensionsKey] = useState(0);
  const [svgElement, setSvgElement] = useState<SVGSVGElement | null>(null);
  const [hoveredBar, setHoveredBar] = useState<{ index: number; type: 'income' | 'expense' } | null>(null);
  const [hoveredLegendItem, setHoveredLegendItem] = useState<TreeLegendItem | null>(null);
  const [tooltipData, setTooltipData] = useState<{
    visible: boolean;
    position: TooltipPosition;
    data: ChartDataPoint | null;
    type: 'income' | 'expense' | 'net' | null;
  }>({ visible: false, position: { x: 0, y: 0 }, data: null, type: null });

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
    [mergedEvents]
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

  // Process data
  const { chartData, summaryStats } = useMemo(() => {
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

    // Convert to chart format with dates
    const data: ChartDataPoint[] = aggregatedData.map((item) => ({
      label: item.label,
      date: item.startDate,
      income: item.income,
      expense: item.expense,
      net: item.net,
    }));

    const totalIncome = aggregatedData.reduce((sum, item) => sum + item.income, 0);
    const totalExpense = aggregatedData.reduce((sum, item) => sum + item.expense, 0);
    const netFlow = totalIncome - totalExpense;

    return {
      chartData: data,
      summaryStats: {
        totalIncome,
        totalExpense,
        netFlow,
      },
    };
  }, [nonHeaderMergedEvents, categories, currency, selectedPeriod, periodOffset]);

  // Legend items
  const legendItems = useMemo<TreeLegendItem[]>(() => [
    {
      id: 'income',
      name: 'Income',
      value: summaryStats.totalIncome,
      color: '#10b981',
    },
    {
      id: 'expense',
      name: 'Expenses',
      value: summaryStats.totalExpense,
      color: '#ef4444',
    },
    {
      id: 'net',
      name: 'Net Flow',
      value: summaryStats.netFlow,
      color: '#3b82f6',
    },
  ], [summaryStats]);

  // Render chart
  useEffect(() => {
    const dimensions = dimensionsRef.current;
    if (!svgElement || !chartData.length || dimensions.width === 0) {
      return;
    }

    const svg = select(svgElement);
    const isMobile = dimensions.width < 768;

    const margins = {
      top: 20,
      right: isMobile ? 10 : 20,
      bottom: 60,
      left: 70,
    };

    const dims = calculateDimensions(dimensions.width, dimensions.height, margins);

    // Clear previous content
    svg.selectAll('*').remove();

    // Create scales
    const xScale = scaleTime()
      .domain([chartData[0].date, chartData[chartData.length - 1].date])
      .range([0, dims.innerWidth]);

    const maxValue = Math.max(
      ...chartData.map((d) => Math.max(d.income, d.expense)),
      Math.abs(Math.min(...chartData.map((d) => d.net), 0)),
    );

    const yScale = createLinearScale(
      [-maxValue * 0.2, maxValue * 1.1],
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

    // Calculate bar width
    const barPadding = 0.3;
    const groupWidth = dims.innerWidth / chartData.length;
    const barWidth = (groupWidth * (1 - barPadding)) / 2;
    const barGap = 4;

    // Draw income bars
    const incomeBars = g
      .selectAll('.bar-income')
      .data(chartData)
      .join('rect')
      .attr('class', 'bar-income')
      .attr('x', (d, i) => xScale(d.date) - barWidth - barGap / 2)
      .attr('width', barWidth)
      .attr('y', dims.innerHeight)
      .attr('height', 0)
      .attr('fill', '#10b981')
      .attr('rx', 4)
      .attr('ry', 4)
      .style('cursor', 'pointer')
      .on('mouseenter', function (event, d) {
        const index = chartData.indexOf(d);
        setHoveredBar({ index, type: 'income' });

        select(this)
          .transition()
          .duration(150)
          .attr('fill', '#059669');

        const container = svgElement?.parentElement?.getBoundingClientRect();
        if (container) {
          setTooltipData({
            visible: true,
            position: {
              x: event.clientX - container.left,
              y: event.clientY - container.top,
            },
            data: d,
            type: 'income',
          });
        }
      })
      .on('mousemove', (event, d) => {
        const container = svgElement?.parentElement?.getBoundingClientRect();
        if (container) {
          setTooltipData({
            visible: true,
            position: {
              x: event.clientX - container.left,
              y: event.clientY - container.top,
            },
            data: d,
            type: 'income',
          });
        }
      })
      .on('mouseleave', function () {
        setHoveredBar(null);
        select(this)
          .transition()
          .duration(150)
          .attr('fill', '#10b981');

        setTooltipData({
          visible: false,
          position: { x: 0, y: 0 },
          data: null,
          type: null,
        });
      });

    // Animate income bars
    incomeBars
      .transition()
      .duration(600)
      .delay((d, i) => i * 50)
      .attr('y', (d) => yScale(d.income))
      .attr('height', (d) => dims.innerHeight - yScale(d.income));

    // Draw expense bars
    const expenseBars = g
      .selectAll('.bar-expense')
      .data(chartData)
      .join('rect')
      .attr('class', 'bar-expense')
      .attr('x', (d, i) => xScale(d.date) + barGap / 2)
      .attr('width', barWidth)
      .attr('y', dims.innerHeight)
      .attr('height', 0)
      .attr('fill', '#ef4444')
      .attr('rx', 4)
      .attr('ry', 4)
      .style('cursor', 'pointer')
      .on('mouseenter', function (event, d) {
        const index = chartData.indexOf(d);
        setHoveredBar({ index, type: 'expense' });

        select(this)
          .transition()
          .duration(150)
          .attr('fill', '#dc2626');

        const container = svgElement?.parentElement?.getBoundingClientRect();
        if (container) {
          setTooltipData({
            visible: true,
            position: {
              x: event.clientX - container.left,
              y: event.clientY - container.top,
            },
            data: d,
            type: 'expense',
          });
        }
      })
      .on('mousemove', (event, d) => {
        const container = svgElement?.parentElement?.getBoundingClientRect();
        if (container) {
          setTooltipData({
            visible: true,
            position: {
              x: event.clientX - container.left,
              y: event.clientY - container.top,
            },
            data: d,
            type: 'expense',
          });
        }
      })
      .on('mouseleave', function () {
        setHoveredBar(null);
        select(this)
          .transition()
          .duration(150)
          .attr('fill', '#ef4444');

        setTooltipData({
          visible: false,
          position: { x: 0, y: 0 },
          data: null,
          type: null,
        });
      });

    // Animate expense bars
    expenseBars
      .transition()
      .duration(600)
      .delay((d, i) => i * 50)
      .attr('y', (d) => yScale(d.expense))
      .attr('height', (d) => dims.innerHeight - yScale(d.expense));

    // Draw net flow line
    const netLine = line<ChartDataPoint>()
      .curve(curveMonotoneX)
      .x((d) => xScale(d.date))
      .y((d) => yScale(d.net));

    const netPath = g
      .append('path')
      .datum(chartData)
      .attr('class', 'line-net')
      .attr('fill', 'none')
      .attr('stroke', '#3b82f6')
      .attr('stroke-width', 3)
      .attr('d', netLine)
      .style('filter', 'drop-shadow(0 2px 4px rgba(59, 130, 246, 0.3))');

    // Animate net line
    const totalLength = (netPath.node() as SVGPathElement).getTotalLength();
    netPath
      .attr('stroke-dasharray', `${totalLength} ${totalLength}`)
      .attr('stroke-dashoffset', totalLength)
      .transition()
      .duration(1000)
      .delay(300)
      .attr('stroke-dashoffset', 0);

    // Add net flow dots
    g.selectAll('.dot-net')
      .data(chartData)
      .join('circle')
      .attr('class', 'dot-net')
      .attr('cx', (d) => xScale(d.date))
      .attr('cy', (d) => yScale(d.net))
      .attr('r', 0)
      .attr('fill', (d) => (d.net >= 0 ? '#3b82f6' : '#ef4444'))
      .attr('stroke', 'var(--ion-background-color)')
      .attr('stroke-width', 2)
      .style('cursor', 'pointer')
      .on('mouseenter', function (event, d) {
        select(this).transition().duration(150).attr('r', 7);

        const container = svgElement?.parentElement?.getBoundingClientRect();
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
      })
      .on('mousemove', (event, d) => {
        const container = svgElement?.parentElement?.getBoundingClientRect();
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
      })
      .on('mouseleave', function () {
        select(this).transition().duration(150).attr('r', 4);
        setTooltipData({
          visible: false,
          position: { x: 0, y: 0 },
          data: null,
          type: null,
        });
      })
      .transition()
      .duration(400)
      .delay((d, i) => 1000 + i * 50)
      .attr('r', 4);

    // Add X axis
    const xAxis = axisBottom(xScale)
      .ticks(isMobile ? 4 : 6)
      .tickFormat((d) => {
        const date = d as Date;
        return `${date.getMonth() + 1}/${date.getDate()}`;
      });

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
  }, [svgElement, chartData, fontSize, scaledFontSizes, currency, dimensionsKey]);

  // Handle hover effects
  useEffect(() => {
    if (!svgRef.current) return;

    const svg = select(svgRef.current);

    if (hoveredLegendItem) {
      const type = hoveredLegendItem.id;

      svg.selectAll('.bar-income').style('opacity', type === 'income' ? 1 : 0.3);
      svg.selectAll('.bar-expense').style('opacity', type === 'expense' ? 1 : 0.3);
      svg.select('.line-net').style('opacity', type === 'net' ? 1 : 0.3);
      svg.selectAll('.dot-net').style('opacity', type === 'net' ? 1 : 0.3);
    } else {
      svg.selectAll('.bar-income').style('opacity', 1);
      svg.selectAll('.bar-expense').style('opacity', 1);
      svg.select('.line-net').style('opacity', 1);
      svg.selectAll('.dot-net').style('opacity', 1);
    }
  }, [hoveredBar, hoveredLegendItem]);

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
  const hasData = chartData.length > 0;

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
        {getPeriodDisplayName(selectedPeriod, startDate, endDate, isCurrentPeriod)}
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
        {getPeriodDisplayName(selectedPeriod, startDate, endDate, isCurrentPeriod)}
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
  const renderChartContent = (containerRef: React.RefObject<HTMLDivElement | null>, layoutDimensions: { width: number; height: number }) => {
    // Store the latest dimensions for the chart rendering effect
    const prevDimensions = dimensionsRef.current;
    if (prevDimensions.width !== layoutDimensions.width || prevDimensions.height !== layoutDimensions.height) {
      dimensionsRef.current = layoutDimensions;
      setDimensionsKey(prev => prev + 1);
    }

    return (
      <div
        ref={containerRef}
        style={{
          position: 'relative',
          width: '100%',
          height: '100%',
        }}
      >
        <svg
          ref={svgCallbackRef}
          width={layoutDimensions.width}
          height={layoutDimensions.height}
          style={{ display: 'block' }}
        />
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
                    color: '#10b981',
                    fontWeight: 600,
                  }}
                >
                  Income: {formatTooltipCurrency(tooltipData.data.income, currency)}
                </p>
              )}
              {tooltipData.type === 'expense' && (
                <p
                  style={{
                    margin: '4px 0',
                    fontSize: `${scaledFontSizes.tooltip}px`,
                    color: '#ef4444',
                    fontWeight: 600,
                  }}
                >
                  Expenses: {formatTooltipCurrency(tooltipData.data.expense, currency)}
                </p>
              )}
              {tooltipData.type === 'net' && (
                <>
                  <p
                    style={{
                      margin: '4px 0',
                      fontSize: `${scaledFontSizes.tooltip}px`,
                      color: '#10b981',
                    }}
                  >
                    Income: {formatTooltipCurrency(tooltipData.data.income, currency)}
                  </p>
                  <p
                    style={{
                      margin: '4px 0',
                      fontSize: `${scaledFontSizes.tooltip}px`,
                      color: '#ef4444',
                    }}
                  >
                    Expenses: {formatTooltipCurrency(tooltipData.data.expense, currency)}
                  </p>
                  <p
                    style={{
                      margin: '4px 0',
                      fontSize: `${scaledFontSizes.tooltip}px`,
                      fontWeight: 600,
                      color: tooltipData.data.net >= 0 ? '#3b82f6' : '#ef4444',
                      borderTop: '1px solid var(--ion-color-light)',
                      paddingTop: '4px',
                      marginTop: '8px',
                    }}
                  >
                    Net Flow: {formatTooltipCurrency(tooltipData.data.net, currency)}
                  </p>
                </>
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
          paddingLeft: '4px',
          marginBottom: '8px',
          flexShrink: 0,
        }}
      >
        Summary
      </div>
      <TreeLegend
        items={legendItems}
        formatValue={(value) => formatCurrency(value, currency)}
        onItemHover={setHoveredLegendItem}
        isMobile={isMobile}
        fontSize={scaledFontSizes.summaryValue}
      />
    </>
  );

  return (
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
  );
};

export default D3CashFlowChart;
