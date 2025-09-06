import React, { useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Cell,
} from 'recharts';
import { IonSpinner } from '@ionic/react';
import ChartWrapper from './ChartWrapper';
import PeriodSelector, { PeriodType } from './PeriodSelector';
import DateRangeNavigator from './DateRangeNavigator';
import {
  getDateRangeForPeriod,
  formatDateRange,
  canNavigateToPreviousPeriod,
  canNavigateToNextPeriod,
} from '../../utils/chartUtils';
import { getUpcomingBills } from './periodUtils';
import {
  ItemEvent,
  ItemEventStatus,
  Category,
} from '@/features/budget-tracker/types';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import { useChartDataWithHistory } from '../../hooks/useChartDataWithHistory';

interface UpcomingBillsChartProps {
  itemEvents: ItemEvent[];
  categories: Category[];
  currency: string;
  budgetTrackerService: IBudgetTrackerService;
}

const UpcomingBillsChart: React.FC<UpcomingBillsChartProps> = ({
  itemEvents,
  categories,
  currency,
  budgetTrackerService,
}) => {
  const [selectedPeriod, setSelectedPeriod] = useState<PeriodType>('weekly');
  const [periodOffset, setPeriodOffset] = useState<number>(0); // Only allow 0 or positive for future periods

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
    setPeriodOffset(0); // Always reset to current period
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

  // For upcoming bills, never allow navigation to past periods
  const canNavigatePrevious = useMemo(() => {
    // Only allow going back if we're in a future period (offset > 0)
    return periodOffset > 0;
  }, [periodOffset]);

  const canNavigateNext = useMemo(() => {
    return canNavigateToNextPeriod(
      mergedEvents,
      selectedPeriod,
      periodOffset,
      categories,
      { dataType: 'unpaid-expenses', checkFutureData: true },
    );
  }, [mergedEvents, selectedPeriod, periodOffset, categories]);

  const { chartData, totalBills, isGrouped } = useMemo(() => {
    // Use shared utility to get upcoming bills
    const { bills: allBills } = getUpcomingBills(
      mergedEvents,
      categories,
      currency,
      selectedPeriod,
      periodOffset,
    );

    const totalBills = allBills.length;

    // If more than 20 bills and not daily view, group by week
    if (totalBills > 20 && selectedPeriod !== 'daily') {
      const weeklyGroups = new Map<
        number,
        {
          name: string;
          amount: number;
          count: number;
          urgency: string;
          daysUntil: number;
          displayName: string;
        }
      >();

      allBills.forEach((bill) => {
        const weekNum = Math.floor(bill.daysUntil / 7);
        const weekName =
          weekNum === 0
            ? 'Week 1 (Due Soon)'
            : weekNum === 1
              ? 'Week 2'
              : weekNum === 2
                ? 'Week 3'
                : weekNum === 3
                  ? 'Week 4'
                  : 'Week 5+';

        if (!weeklyGroups.has(weekNum)) {
          weeklyGroups.set(weekNum, {
            name: weekName,
            amount: 0,
            count: 0,
            urgency:
              weekNum === 0 ? 'critical' : weekNum === 1 ? 'warning' : 'normal',
            daysUntil: weekNum * 7,
            displayName: '',
          });
        }

        const group = weeklyGroups.get(weekNum)!;
        group.amount += bill.amount;
        group.count += 1;
      });

      // Also add top 5 individual urgent bills if space permits
      const urgentBills = allBills
        .filter((bill) => bill.urgency === 'critical')
        .slice(0, 5)
        .map((bill) => ({
          ...bill,
          name: `📌 ${bill.name}`,
          displayName: bill.name,
        }));

      const weeklyData = Array.from(weeklyGroups.values()).map((group) => ({
        ...group,
        name: `${group.name} (${group.count} bills)`,
        displayName: group.name,
        category: 'Weekly Summary',
        dueDate: '',
      }));

      return {
        chartData: [...urgentBills, ...weeklyData],
        totalBills,
        isGrouped: true,
      };
    }

    // For manageable number of bills, show top 15
    const displayData = allBills.slice(0, 15).map((bill) => ({
      ...bill,
      displayName: bill.name,
    }));

    return {
      chartData: displayData,
      totalBills,
      isGrouped: false,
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

  const CustomTooltip = ({ active, payload }: any) => {
    if (active && payload && payload.length) {
      const data = payload[0].payload;
      const urgencyText =
        data.urgency === 'critical'
          ? ' ⚠️ Due Soon!'
          : data.urgency === 'warning'
            ? ' ⏰ This Week'
            : '';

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
            {data.name}
          </p>
          <p style={{ margin: '4px 0', fontSize: '14px' }}>
            Amount: {formatTooltipCurrency(data.amount)}
          </p>
          {data.dueDate && (
            <p style={{ margin: '4px 0', fontSize: '14px' }}>
              Due: {data.dueDate}
              {data.daysUntil !== undefined && (
                <span>
                  {' '}
                  ({Math.abs(data.daysUntil)} day
                  {Math.abs(data.daysUntil) !== 1 ? 's' : ''}
                  {data.daysUntil < 0
                    ? ' ago'
                    : data.daysUntil === 0
                      ? ' - today'
                      : ''}
                  )
                </span>
              )}
            </p>
          )}
          {data.category && data.category !== 'Weekly Summary' && (
            <p style={{ margin: '4px 0', fontSize: '14px' }}>
              Category: {data.category}
            </p>
          )}
          {urgencyText && (
            <p style={{ margin: '4px 0', fontSize: '14px', fontWeight: 600 }}>
              {urgencyText}
            </p>
          )}
          {data.isPaid && (
            <p
              style={{
                margin: '4px 0',
                fontSize: '14px',
                fontWeight: 600,
                color: '#10b981',
              }}
            >
              ✓ Resolved
            </p>
          )}
        </div>
      );
    }
    return null;
  };

  const getBarColor = (urgency: string) => {
    if (urgency === 'critical') return '#ef4444';
    if (urgency === 'warning') return '#f59e0b';
    return '#3b82f6';
  };

  // Always calculate summary statistics
  const summaryStats = useMemo(() => {
    // Use shared utility to get bill summary
    const { summary } = getUpcomingBills(
      mergedEvents,
      categories,
      currency,
      selectedPeriod,
      periodOffset,
    );

    return summary;
  }, [mergedEvents, categories, currency, selectedPeriod, periodOffset]);

  const hasData = chartData.length > 0;

  // Don't show full-screen loading state - keep navigation controls visible
  // Loading state will be shown inline with the chart

  // Show error if history fetch failed
  if (error) {
    console.error('Chart history error:', error);
    // Continue showing chart with calculated data only
  }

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
              Upcoming Bills
              {isGrouped
                ? ` (${totalBills} total)`
                : totalBills > 0
                  ? ` (${totalBills})`
                  : ''}
            </h3>
            <DateRangeNavigator
              dateRangeText={dateRangeText}
              onPrevious={() => setPeriodOffset(Math.max(0, periodOffset - 1))}
              onNext={() => setPeriodOffset(periodOffset + 1)}
              canGoPrevious={canNavigatePrevious}
              canGoNext={canNavigateNext}
            />
          </div>
          <div style={{ marginLeft: 'auto' }}>
            <PeriodSelector
              value={selectedPeriod}
              onChange={handlePeriodChange}
              storageKey="upcomingBillsPeriod"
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
                window.innerWidth < 500 ? '1fr 1fr' : 'repeat(4, 1fr)',
              gap: '10px',
              textAlign: 'center',
            }}
          >
            <div>
              <div style={{ fontWeight: 'bold', color: '#ef4444' }}>
                {summaryStats.criticalCount}
              </div>
              <div
                style={{
                  fontSize: '11px',
                  color: 'var(--ion-color-medium)',
                }}
              >
                Critical Bills
              </div>
            </div>
            <div>
              <div style={{ fontWeight: 'bold', color: '#3b82f6' }}>
                {formatCurrency(summaryStats.totalAmount)}
              </div>
              <div
                style={{
                  fontSize: '11px',
                  color: 'var(--ion-color-medium)',
                }}
              >
                Total Due
              </div>
            </div>
            <div>
              <div style={{ fontWeight: 'bold', color: '#10b981' }}>
                {formatCurrency(summaryStats.avgBill)}
              </div>
              <div
                style={{
                  fontSize: '11px',
                  color: 'var(--ion-color-medium)',
                }}
              >
                Avg Bill
              </div>
            </div>
            <div>
              <div style={{ fontWeight: 'bold', color: '#f59e0b' }}>
                {formatCurrency(summaryStats.largestBill)}
              </div>
              <div
                style={{
                  fontSize: '11px',
                  color: 'var(--ion-color-medium)',
                }}
              >
                Largest Bill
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
            <p style={{ marginTop: '16px' }}>Loading bills...</p>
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
            border: '1px dashed var(--ion-color-light)',
            borderRadius: '8px',
            backgroundColor: 'var(--ion-color-light-tint)',
          }}
        >
          <div style={{ textAlign: 'center' }}>
            <p style={{ margin: 0, fontSize: '16px', fontWeight: 500 }}>
              No bills found in{' '}
              {selectedPeriod === 'daily' ? 'this day' : 'the selected period'}
            </p>
            <p style={{ margin: '8px 0 0 0', fontSize: '14px' }}>
              Try navigating to a different{' '}
              {selectedPeriod === 'daily' ? 'day' : 'date range'} or changing
              the period
            </p>
          </div>
        </div>
      ) : (
        <>
          <ChartWrapper height={400}>
            <BarChart
              data={chartData}
              margin={{ top: 20, right: 30, left: 20, bottom: 140 }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="var(--ion-color-light)"
              />
              <XAxis
                dataKey="displayName"
                tick={{ fontSize: 11 }}
                angle={-45}
                textAnchor="end"
                height={140}
                stroke="var(--ion-text-color)"
                interval={0}
              />
              <YAxis
                tickFormatter={formatCurrency}
                tick={{ fontSize: 12 }}
                stroke="var(--ion-text-color)"
              />
              <Tooltip content={<CustomTooltip />} />
              <Bar dataKey="amount" radius={[4, 4, 0, 0]}>
                {chartData.map((entry, index) => (
                  <Cell
                    key={`cell-${index}`}
                    fill={getBarColor(entry.urgency)}
                  />
                ))}
              </Bar>
            </BarChart>
          </ChartWrapper>

          <div
            style={{
              marginTop: '10px',
              fontSize: '12px',
              color: 'var(--ion-color-medium)',
              display: 'flex',
              flexWrap: 'wrap',
              gap: '10px',
              justifyContent: 'center',
            }}
          >
            <span style={{ color: '#ef4444' }}>
              ● Due within 3 days (≤3 days)
            </span>
            <span style={{ color: '#f59e0b' }}>
              ● Due within 7 days (≤7 days)
            </span>
            <span style={{ color: '#3b82f6' }}>● Normal</span>
          </div>
        </>
      )}
    </div>
  );
};

export default UpcomingBillsChart;
