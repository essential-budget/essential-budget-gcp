import React, { useMemo, useState, useEffect } from 'react';
import {
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { IonSpinner, IonIcon } from '@ionic/react';
import { checkmarkCircle } from 'ionicons/icons';
import ChartWrapper from './ChartWrapper';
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

const CashFlowChart: React.FC<CashFlowChartProps> = ({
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
  const [hoveredBar, setHoveredBar] = useState<string | null>(null);
  const { fontSize } = useFontSize(); // Triggers re-render when font size changes

  // Recalculate scaled font sizes when fontSize changes
  const scaledFontSizes = useMemo(() => getScaledChartFonts(), [fontSize]);

  // Custom legend renderer to control order: Income, Expenses, Net Flow
  const renderCustomLegend = (props: any) => {
    const { payload } = props;

    // Define the desired order
    const orderMap: { [key: string]: number } = {
      Income: 1,
      Expenses: 2,
      'Net Flow': 3,
    };

    // Sort payload according to our desired order
    const sortedPayload = [...payload].sort((a, b) => {
      const orderA = orderMap[a.value] || 999;
      const orderB = orderMap[b.value] || 999;
      return orderA - orderB;
    });

    return (
      <ul
        style={{
          display: 'flex',
          justifyContent: 'center',
          listStyle: 'none',
          padding: 0,
          margin: 0,
          fontSize: `${scaledFontSizes.tooltip}px`,
          flexWrap: 'wrap',
          gap: '16px',
        }}
      >
        {sortedPayload.map((entry: any, index: number) => (
          <li
            key={`item-${index}`}
            style={{
              display: 'flex',
              alignItems: 'center',
            }}
          >
            {entry.type === 'line' ? (
              <span
                style={{
                  display: 'inline-block',
                  width: '14px',
                  height: '2px',
                  backgroundColor: entry.color,
                  marginRight: '6px',
                }}
              ></span>
            ) : (
              <span
                style={{
                  display: 'inline-block',
                  width: '10px',
                  height: '10px',
                  backgroundColor: entry.color,
                  marginRight: '6px',
                  borderRadius: '2px',
                }}
              ></span>
            )}
            <span style={{ color: 'var(--ion-text-color)' }}>
              {entry.value}
            </span>
          </li>
        ))}
      </ul>
    );
  };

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

  // Calculate date range for display
  const dateRangeText = useMemo(() => {
    const { startDate, endDate } = getDateRangeForPeriod(
      selectedPeriod,
      DateUtils.toDateAtNoon(new Date()),
      mergedEvents,
      categories,
      periodOffset,
    );
    return formatDateRange(startDate, endDate);
  }, [selectedPeriod, mergedEvents, categories, periodOffset]);

  // Update parent with date range change
  useEffect(() => {
    onDateRangeChange?.(dateRangeText);
  }, [dateRangeText, onDateRangeChange]);

  // Check if we can navigate to previous/next periods and update parent
  const canNavigatePrevious = useMemo(() => {
    // Don't allow going to past periods since we don't have historical balance data
    // Only allow going back if we're in a future period (offset > 0)
    const canPrev = periodOffset > 0;
    return canPrev;
  }, [periodOffset]);

  const canNavigateNext = useMemo(() => {
    // Filter to only non-header events for navigation check
    const filteredEvents = mergedEvents.filter((e): e is ItemEvent => !e.header);
    const canNext = canNavigateToNextPeriod(
      filteredEvents,
      selectedPeriod,
      periodOffset,
      categories,
      { dataType: 'all', checkFutureData: true },
    );
    return canNext;
  }, [mergedEvents, selectedPeriod, periodOffset, categories]);

  // Update navigation state in parent
  useEffect(() => {
    onNavigationStateChange?.(canNavigatePrevious, canNavigateNext);
  }, [canNavigatePrevious, canNavigateNext, onNavigationStateChange]);

  const { chartData, summaryStats } = useMemo(() => {
    // Use shared utility to get events for the period
    // Filter to only non-header events
    const filteredEvents = mergedEvents.filter((e): e is ItemEvent => !e.header);
    const { dailyData, periodStart, periodEnd } = getEventsForPeriod(
      filteredEvents,
      categories,
      currency,
      selectedPeriod,
      periodOffset,
    );

    // Use shared aggregation logic
    const aggregatedData = aggregatePeriodData(
      dailyData,
      periodStart,
      periodEnd,
      selectedPeriod,
    );

    // Transform to chart format
    const data = aggregatedData.map((item) => ({
      label: item.label,
      income: item.income,
      expense: item.expense,
      net: item.net,
    }));

    // Calculate summary statistics
    const totalIncome = aggregatedData.reduce(
      (sum, item) => sum + item.income,
      0,
    );
    const totalExpense = aggregatedData.reduce(
      (sum, item) => sum + item.expense,
      0,
    );
    const netFlow = totalIncome - totalExpense;
    const avgIncome =
      aggregatedData.length > 0 ? totalIncome / aggregatedData.length : 0;
    const avgExpense =
      aggregatedData.length > 0 ? totalExpense / aggregatedData.length : 0;

    return {
      chartData: data,
      summaryStats: {
        totalIncome,
        totalExpense,
        netFlow,
        avgIncome,
        avgExpense,
        periodCount: aggregatedData.length,
      },
    };
  }, [mergedEvents, categories, currency, selectedPeriod, periodOffset]);

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(value);
  };

  const formatTooltipCurrency = (value: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency,
    }).format(value);
  };

  const CustomTooltip = ({ active, payload, label }: any) => {
    if (active && payload && payload.length) {
      const income =
        payload.find((p: any) => p.dataKey === 'income')?.value || 0;
      const expense =
        payload.find((p: any) => p.dataKey === 'expense')?.value || 0;
      const net = payload.find((p: any) => p.dataKey === 'net')?.value || 0;

      return (
        <div
          style={{
            backgroundColor: 'var(--ion-background-color)',
            padding: '12px',
            border: '1px solid var(--ion-color-light)',
            borderRadius: '4px',
            boxShadow: '0 2px 8px rgba(0, 0, 0, 0.1)',
          }}
        >
          <p style={{ margin: 0, fontWeight: 600, marginBottom: '8px' }}>
            {label}
          </p>
          <p style={{ margin: '4px 0', fontSize: `${scaledFontSizes.tooltip}px`, color: '#10b981' }}>
            Income: {formatTooltipCurrency(income)}
          </p>
          <p style={{ margin: '4px 0', fontSize: `${scaledFontSizes.tooltip}px`, color: '#ef4444' }}>
            Expenses: {formatTooltipCurrency(expense)}
          </p>
          <p
            style={{
              margin: '4px 0',
              fontSize: `${scaledFontSizes.tooltip}px`,
              fontWeight: 600,
              color: net >= 0 ? '#3b82f6' : '#ef4444',
              borderTop: '1px solid var(--ion-color-light)',
              paddingTop: '4px',
              marginTop: '8px',
            }}
          >
            Net Flow: {formatTooltipCurrency(net)}
          </p>
        </div>
      );
    }
    return null;
  };

  const getChartTitle = () => {
    const baseTitle =
      periodOffset < 0 ? 'Past' : periodOffset > 0 ? 'Future' : '';
    switch (selectedPeriod) {
      case 'weekly':
        return `${baseTitle} Weekly Cash Flow`.trim();
      case 'payperiod':
        return `${baseTitle} Pay Period Cash Flow`.trim();
      case 'monthly':
        return `${baseTitle} Monthly Cash Flow`.trim();
      case 'quarterly':
        return `${baseTitle} Quarterly Cash Flow`.trim();
      case 'yearly':
        return `${baseTitle} Annual Cash Flow`.trim();
      default:
        return 'Cash Flow Analysis';
    }
  };

  // Don't show full-screen loading state - keep navigation controls visible
  // Loading state will be shown inline with the chart

  // Show error if history fetch failed
  if (error) {
    console.error('Chart history error:', error);
    // Continue showing chart with calculated data only
  }

  const hasData = chartData.length > 0;

  const shouldRotateLabels =
    selectedPeriod === 'daily' ||
    (selectedPeriod === 'weekly' && chartData.length > 8) ||
    (selectedPeriod === 'monthly' && chartData.length > 10);

  // Check if we're viewing the current period
  const today = DateUtils.toDateAtNoon(new Date());
  const { startDate, endDate } = getDateRangeForPeriod(
    selectedPeriod,
    today,
    mergedEvents,
    categories,
    periodOffset,
  );
  const isCurrentPeriod = today >= startDate && today < endDate;

  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {summaryStats && chartData.length > 0 && (
        <div
          style={{
            margin: '10px 10px 15px 10px',
            padding: '12px',
            backgroundColor: 'var(--ion-color-light)',
            borderRadius: '8px',
            fontSize: `${scaledFontSizes.summaryValue}px`,
          }}
        >
          <div
            style={{
              display: 'grid',
              gridTemplateColumns:
                window.innerWidth < 500 ? '1fr 1fr' : 'repeat(3, 1fr)',
              gap: '10px',
              textAlign: 'center',
            }}
          >
            <div>
              <div style={{ fontWeight: 'bold', color: '#10b981' }}>
                {formatCurrency(summaryStats.totalIncome)}
              </div>
              <div
                style={{ fontSize: `${scaledFontSizes.summaryLabel}px`, color: 'var(--ion-color-medium)' }}
              >
                Total Income
              </div>
            </div>
            <div>
              <div style={{ fontWeight: 'bold', color: '#ef4444' }}>
                {formatCurrency(summaryStats.totalExpense)}
              </div>
              <div
                style={{ fontSize: `${scaledFontSizes.summaryLabel}px`, color: 'var(--ion-color-medium)' }}
              >
                Total Expenses
              </div>
            </div>
            <div>
              <div
                style={{
                  fontWeight: 'bold',
                  color: summaryStats.netFlow >= 0 ? '#3b82f6' : '#ef4444',
                }}
              >
                {formatCurrency(summaryStats.netFlow)}
              </div>
              <div
                style={{ fontSize: `${scaledFontSizes.summaryLabel}px`, color: 'var(--ion-color-medium)' }}
              >
                Net Flow
              </div>
            </div>
          </div>
        </div>
      )}

      {isLoadingHistory ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            height: '400px',
            color: 'var(--ion-color-medium)',
          }}
        >
          <div style={{ textAlign: 'center' }}>
            <IonSpinner name="crescent" />
            <p style={{ marginTop: '16px' }}>
              Loading resolved transactions...
            </p>
          </div>
        </div>
      ) : !hasData ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            height: '400px',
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
                    Zero cash flow!
                  </p>
                </div>
                <p style={{ margin: '8px 0 0 0', fontSize: `${scaledFontSizes.tooltip}px` }}>
                  No transactions recorded for{' '}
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
                <p style={{ margin: 0, fontSize: `${scaledFontSizes.emptyStateSubtext}px`, fontWeight: 500 }}>
                  No cash flow data for{' '}
                  {getPeriodDisplayName(
                    selectedPeriod,
                    startDate,
                    endDate,
                    isCurrentPeriod,
                  )}
                </p>
                <p style={{ margin: '8px 0 0 0', fontSize: `${scaledFontSizes.tooltip}px` }}>
                  Try navigating to a different period or changing the view
                </p>
              </>
            )}
          </div>
        </div>
      ) : (
        <>
          <div
            style={{
              flex: 1,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <ChartWrapper>
              <ComposedChart
                key={`chart-${fontSize}`}
                data={chartData}
                margin={{
                  top: 20,
                  right: 30,
                  left: 20,
                  bottom: Math.round((shouldRotateLabels ? 100 : 60) * fontSize),
                }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="var(--ion-color-light)"
                />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: scaledFontSizes.xAxisTick }}
                  angle={shouldRotateLabels ? -45 : 0}
                  textAnchor={shouldRotateLabels ? 'end' : 'middle'}
                  height={Math.round((shouldRotateLabels ? 80 : 40) * fontSize)}
                  stroke="var(--ion-text-color)"
                  interval={
                    selectedPeriod === 'yearly' ? 0 : 'preserveStartEnd'
                  }
                />
                <YAxis
                  tickFormatter={formatCurrency}
                  tick={{ fontSize: scaledFontSizes.yAxisTick }}
                  stroke="var(--ion-text-color)"
                />
                <Tooltip
                  content={<CustomTooltip />}
                  cursor={{ fill: 'transparent' }}
                />
                <Legend
                  verticalAlign="bottom"
                  height={36}
                  content={renderCustomLegend}
                />
                <Bar
                  dataKey="income"
                  name="Income"
                  fill="#10b981"
                  radius={[4, 4, 0, 0]}
                  fillOpacity={
                    hoveredBar === null || hoveredBar === 'income' ? 1 : 0.5
                  }
                  onMouseEnter={() => setHoveredBar('income')}
                  onMouseLeave={() => setHoveredBar(null)}
                />
                <Bar
                  dataKey="expense"
                  name="Expenses"
                  fill="#ef4444"
                  radius={[4, 4, 0, 0]}
                  fillOpacity={
                    hoveredBar === null || hoveredBar === 'expense' ? 1 : 0.5
                  }
                  onMouseEnter={() => setHoveredBar('expense')}
                  onMouseLeave={() => setHoveredBar(null)}
                />
                <Line
                  type="monotone"
                  dataKey="net"
                  name="Net Flow"
                  stroke="#3b82f6"
                  strokeWidth={2}
                  dot={{ fill: '#3b82f6', r: 3 }}
                  activeDot={{ r: 5 }}
                />
              </ComposedChart>
            </ChartWrapper>
          </div>
        </>
      )}
    </div>
  );
};

export default CashFlowChart;
