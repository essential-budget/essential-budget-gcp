import React, { useMemo, useState } from 'react';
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
import PeriodSelector, { PeriodType } from './PeriodSelector';
import DateRangeNavigator from './DateRangeNavigator';
import {
  getDateRangeForPeriod,
  formatDateRange,
  canNavigateToPreviousPeriod,
  canNavigateToNextPeriod,
} from '../../utils/chartUtils';
import {
  getEventsForPeriod,
  aggregatePeriodData,
  getPeriodDisplayName,
} from './periodUtils';
import { ItemEvent, Category } from '@/features/budget-tracker/types';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import { useChartDataWithHistory } from '../../hooks/useChartDataWithHistory';

interface CashFlowChartProps {
  itemEvents: ItemEvent[];
  categories: Category[];
  currency: string;
  budgetTrackerService: IBudgetTrackerService;
}

const CashFlowChart: React.FC<CashFlowChartProps> = ({
  itemEvents,
  categories,
  currency,
  budgetTrackerService,
}) => {
  const [selectedPeriod, setSelectedPeriod] = useState<PeriodType>('monthly');
  const [periodOffset, setPeriodOffset] = useState<number>(0);
  const [hoveredBar, setHoveredBar] = useState<string | null>(null);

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

  // Reset offset when period changes
  const handlePeriodChange = (newPeriod: PeriodType) => {
    setSelectedPeriod(newPeriod);
    setPeriodOffset(0);
  };

  // Calculate date range for display
  const dateRangeText = useMemo(() => {
    const { startDate, endDate } = getDateRangeForPeriod(
      selectedPeriod,
      new Date(),
      mergedEvents,
      categories,
      periodOffset,
    );
    return formatDateRange(startDate, endDate);
  }, [selectedPeriod, mergedEvents, categories, periodOffset]);

  // Check if we can navigate to previous/next periods
  const canNavigatePrevious = useMemo(() => {
    return canNavigateToPreviousPeriod(
      mergedEvents,
      selectedPeriod,
      periodOffset,
      categories,
      { dataType: 'all' },
    );
  }, [mergedEvents, selectedPeriod, periodOffset, categories]);

  const canNavigateNext = useMemo(() => {
    return canNavigateToNextPeriod(
      mergedEvents,
      selectedPeriod,
      periodOffset,
      categories,
      { dataType: 'all', checkFutureData: true },
    );
  }, [mergedEvents, selectedPeriod, periodOffset, categories]);

  const { chartData, summaryStats } = useMemo(() => {
    // Use shared utility to get events for the period
    const { dailyData, periodStart, periodEnd } = getEventsForPeriod(
      mergedEvents,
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
          <p style={{ margin: '4px 0', fontSize: '14px', color: '#10b981' }}>
            Income: {formatTooltipCurrency(income)}
          </p>
          <p style={{ margin: '4px 0', fontSize: '14px', color: '#ef4444' }}>
            Expenses: {formatTooltipCurrency(expense)}
          </p>
          <p
            style={{
              margin: '4px 0',
              fontSize: '14px',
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
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const { startDate, endDate } = getDateRangeForPeriod(
    selectedPeriod,
    new Date(),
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
      <div style={{ marginBottom: '16px' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: '8px',
          }}
        >
          <div>
            <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 600 }}>
              {getChartTitle()}
            </h3>
            <DateRangeNavigator
              dateRangeText={dateRangeText}
              onPrevious={() => setPeriodOffset(periodOffset - 1)}
              onNext={() => setPeriodOffset(periodOffset + 1)}
              canGoPrevious={canNavigatePrevious}
              canGoNext={canNavigateNext}
            />
          </div>
          <div style={{ marginLeft: 'auto' }}>
            <PeriodSelector
              value={selectedPeriod}
              onChange={handlePeriodChange}
              storageKey="cashFlowPeriod"
              excludePeriods={['daily']}
            />
          </div>
        </div>
      </div>

      {summaryStats && chartData.length > 0 && (
        <div
          style={{
            margin: '10px 10px 15px 10px',
            padding: '12px',
            backgroundColor: 'var(--ion-color-light)',
            borderRadius: '8px',
            fontSize: '13px',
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
                style={{ fontSize: '11px', color: 'var(--ion-color-medium)' }}
              >
                Total Income
              </div>
            </div>
            <div>
              <div style={{ fontWeight: 'bold', color: '#ef4444' }}>
                {formatCurrency(summaryStats.totalExpense)}
              </div>
              <div
                style={{ fontSize: '11px', color: 'var(--ion-color-medium)' }}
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
                style={{ fontSize: '11px', color: 'var(--ion-color-medium)' }}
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
                      fontSize: '32px',
                      color: 'var(--ion-color-success)',
                    }}
                  />
                  <p
                    style={{
                      margin: 0,
                      fontSize: '18px',
                      fontWeight: 600,
                      color: 'var(--ion-color-success)',
                    }}
                  >
                    Zero cash flow!
                  </p>
                </div>
                <p style={{ margin: '8px 0 0 0', fontSize: '14px' }}>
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
                <p style={{ margin: 0, fontSize: '16px', fontWeight: 500 }}>
                  No cash flow data for{' '}
                  {getPeriodDisplayName(
                    selectedPeriod,
                    startDate,
                    endDate,
                    isCurrentPeriod,
                  )}
                </p>
                <p style={{ margin: '8px 0 0 0', fontSize: '14px' }}>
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
                data={chartData}
                margin={{
                  top: 20,
                  right: 30,
                  left: 20,
                  bottom: shouldRotateLabels ? 100 : 60,
                }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="var(--ion-color-light)"
                />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11 }}
                  angle={shouldRotateLabels ? -45 : 0}
                  textAnchor={shouldRotateLabels ? 'end' : 'middle'}
                  height={shouldRotateLabels ? 80 : 40}
                  stroke="var(--ion-text-color)"
                  interval={
                    selectedPeriod === 'yearly' ? 0 : 'preserveStartEnd'
                  }
                />
                <YAxis
                  tickFormatter={formatCurrency}
                  tick={{ fontSize: 12 }}
                  stroke="var(--ion-text-color)"
                />
                <Tooltip 
                  content={<CustomTooltip />}
                  cursor={{ fill: 'transparent' }}
                />
                <Legend
                  verticalAlign="bottom"
                  height={36}
                  wrapperStyle={{ fontSize: '14px' }}
                />
                <Bar
                  dataKey="income"
                  name="Income"
                  fill="#10b981"
                  radius={[4, 4, 0, 0]}
                  fillOpacity={hoveredBar === null || hoveredBar === 'income' ? 1 : 0.5}
                  onMouseEnter={() => setHoveredBar('income')}
                  onMouseLeave={() => setHoveredBar(null)}
                />
                <Bar
                  dataKey="expense"
                  name="Expenses"
                  fill="#ef4444"
                  radius={[4, 4, 0, 0]}
                  fillOpacity={hoveredBar === null || hoveredBar === 'expense' ? 1 : 0.5}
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
