import React, { useMemo, useState, useEffect } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Cell,
} from 'recharts';
import { IonSpinner, IonIcon } from '@ionic/react';
import { checkmarkCircle, informationCircleOutline } from 'ionicons/icons';
import ChartWrapper from './ChartWrapper';
import { PeriodType } from './PeriodSelector';
import {
  getDateRangeForPeriod,
  formatDateRange,
  canNavigateToPreviousPeriod,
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
  GridItemEvent,
} from '@my-eb-app/shared/types/budget-tracker';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import { useChartDataWithHistory } from '../../hooks/useChartDataWithHistory';
import { DateUtils } from '@my-eb-app/shared';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';

interface UpcomingBillsChartProps {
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

const UpcomingBillsChart: React.FC<UpcomingBillsChartProps> = ({
  itemEvents: gridItemEvents,
  categories,
  currency,
  budgetTrackerService,
  selectedPeriod = 'weekly',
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
  const [isMobile, setIsMobile] = useState(
    typeof window !== 'undefined' && window.innerWidth < 768,
  );
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const { fontSize } = useFontSize(); // Triggers re-render when font size changes

  // Recalculate scaled font sizes when fontSize changes
  const scaledFontSizes = useMemo(() => getScaledChartFonts(), [fontSize]);

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 768);
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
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
      mergedEvents,
      categories,
      periodOffset,
    );
    return formatDateRange(startDate, endDate);
  }, [selectedPeriod, mergedEvents, categories, periodOffset]);

  // Update parent with date range text
  useEffect(() => {
    if (onDateRangeChange) {
      onDateRangeChange(dateRangeText);
    }
  }, [dateRangeText, onDateRangeChange]);

  // For upcoming expenses, never allow navigation to past periods
  const canNavigatePrevious = useMemo(() => {
    // Only allow going back if we're in a future period (offset > 0)
    return periodOffset > 0;
  }, [periodOffset]);

  const canNavigateNext = useMemo(() => {
    // Filter out header events for navigation check
    const nonHeaderEvents = mergedEvents.filter((e): e is ItemEvent => !e.header);
    return canNavigateToNextPeriod(
      nonHeaderEvents,
      selectedPeriod,
      periodOffset,
      categories,
      { dataType: 'unpaid-expenses', checkFutureData: true },
    );
  }, [mergedEvents, selectedPeriod, periodOffset, categories]);

  // Update parent with navigation state
  useEffect(() => {
    if (onNavigationStateChange) {
      onNavigationStateChange(canNavigatePrevious, canNavigateNext);
    }
  }, [canNavigatePrevious, canNavigateNext, onNavigationStateChange]);

  // Filter out header events for chart operations
  const nonHeaderEventsForChart = useMemo(
    () => mergedEvents.filter((e): e is ItemEvent => !e.header),
    [mergedEvents]
  );

  const { chartData, totalBills, isGrouped } = useMemo(() => {

    // Get date range for the period
    const { startDate } = getDateRangeForPeriod(
      selectedPeriod,
      DateUtils.toDateAtNoon(new Date()),
      nonHeaderEventsForChart,
      categories,
      periodOffset,
    );

    // Use shared utility to get upcoming bills
    const { bills: allBills } = getUpcomingBills(
      nonHeaderEventsForChart,
      categories,
      currency,
      selectedPeriod,
      periodOffset,
    );

    const totalBills = allBills.length;

    // If more than 20 bills, group them appropriately
    if (totalBills > 20 && selectedPeriod !== 'daily') {
      // For weekly view, group by day. For other views, group by week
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
          // For weekly view, group by day of week
          const billDate = DateUtils.toDateAtNoon(bill.event.dueOn);
          const dayName = DateUtils.formatDate(billDate, 'EEE');
          groupKey = bill.dueDate; // Use the date as key to ensure uniqueness
          groupName = `${dayName} ${bill.dueDate}`;
        } else {
          // For monthly/quarterly/yearly views, group by week within the period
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

        // Use the minimum daysUntil (soonest bill in the group)
        if (bill.daysUntil < group.daysUntil) {
          group.daysUntil = bill.daysUntil;
        }

        // Update group urgency to the most urgent bill in the group
        if (bill.urgency === 'critical' || group.urgency === 'critical') {
          group.urgency = 'critical';
        } else if (bill.urgency === 'warning' || group.urgency === 'warning') {
          group.urgency = 'warning';
        }
      });

      // Sort groups by their minimum daysUntil value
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

    // For manageable number of bills, ensure they're sorted and show top 15
    const sortedBills = [...allBills].sort((a, b) => {
      // Sort by eventDate to ensure chronological order
      // Use the eventDate field if available, otherwise fall back to event.dueOn
      const aDate = (a as any).eventDate
        ? (a as any).eventDate.getTime()
        : a.event.dueOn.getTime();
      const bDate = (b as any).eventDate
        ? (b as any).eventDate.getTime()
        : b.event.dueOn.getTime();
      return aDate - bDate;
    });

    // Track duplicate names to make them unique
    const nameCount = new Map<string, number>();

    const displayData = sortedBills.slice(0, 15).map((bill, index) => {
      // Make display names unique by adding a counter for duplicates
      const count = nameCount.get(bill.name) || 0;
      nameCount.set(bill.name, count + 1);
      const uniqueDisplayName =
        count > 0 ? `${bill.name} (${count + 1})` : bill.name;

      return {
        ...bill,
        displayName: uniqueDisplayName,
        originalName: bill.name, // Keep original for tooltip
        sortIndex: index, // Add explicit sort index
      };
    });

    // Final sort to ensure chronological order is maintained
    const finalData = [...displayData].sort((a, b) => {
      // Use sortIndex if available, otherwise sort by days
      if (a.sortIndex !== undefined && b.sortIndex !== undefined) {
        return a.sortIndex - b.sortIndex;
      }
      // Sort by actual event date if available
      const aDate = (a as any).eventDate?.getTime() || 0;
      const bDate = (b as any).eventDate?.getTime() || 0;
      if (aDate && bDate) {
        return aDate - bDate;
      }
      // Fall back to daysUntil
      return a.daysUntil - b.daysUntil;
    });

    return {
      chartData: finalData,
      totalBills,
      isGrouped: false,
    };
  }, [nonHeaderEventsForChart, categories, currency, selectedPeriod, periodOffset]);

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
            {data.originalName || data.name}
          </p>
          <p
            style={{
              margin: '4px 0',
              fontSize: `${scaledFontSizes.tooltip}px`,
            }}
          >
            Amount: {formatTooltipCurrency(data.amount)}
          </p>
          {data.dueDate && (
            <p
              style={{
                margin: '4px 0',
                fontSize: `${scaledFontSizes.tooltip}px`,
              }}
            >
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
            <p
              style={{
                margin: '4px 0',
                fontSize: `${scaledFontSizes.tooltip}px`,
              }}
            >
              Category: {data.category}
            </p>
          )}
          {urgencyText && (
            <p
              style={{
                margin: '4px 0',
                fontSize: `${scaledFontSizes.tooltip}px`,
                fontWeight: 600,
              }}
            >
              {urgencyText}
            </p>
          )}
          {data.isPaid && (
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
      nonHeaderEventsForChart,
      categories,
      currency,
      selectedPeriod,
      periodOffset,
    );

    return summary;
  }, [nonHeaderEventsForChart, categories, currency, selectedPeriod, periodOffset]);

  const hasData = chartData.length > 0;

  // Check if we're viewing the current period (includes today)
  const today = DateUtils.toDateAtNoon(new Date());
  const { startDate, endDate } = getDateRangeForPeriod(
    selectedPeriod,
    today,
    mergedEvents,
    categories,
    periodOffset,
  );
  const isCurrentPeriod = today >= startDate && today < endDate;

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
        // height: '100%',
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
                  fontSize: `${scaledFontSizes.summaryLabel}px`,
                  color: 'var(--ion-color-medium)',
                }}
              >
                Within 3 Days
              </div>
            </div>
            <div>
              <div style={{ fontWeight: 'bold', color: '#3b82f6' }}>
                {formatCurrency(summaryStats.totalAmount)}
              </div>
              <div
                style={{
                  fontSize: `${scaledFontSizes.summaryLabel}px`,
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
                  fontSize: `${scaledFontSizes.summaryLabel}px`,
                  color: 'var(--ion-color-medium)',
                }}
              >
                Avg Expense
              </div>
            </div>
            <div>
              <div style={{ fontWeight: 'bold', color: '#f59e0b' }}>
                {formatCurrency(summaryStats.largestBill)}
              </div>
              <div
                style={{
                  fontSize: `${scaledFontSizes.summaryLabel}px`,
                  color: 'var(--ion-color-medium)',
                }}
              >
                Largest Expense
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
            height: 'fit-content',
            minHeight: '200px',
            color: 'var(--ion-color-medium)',
          }}
        >
          <div style={{ textAlign: 'center' }}>
            <IonSpinner name="crescent" />
            <p style={{ marginTop: '16px' }}>Loading expenses...</p>
          </div>
        </div>
      ) : !hasData ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            // height: 'fit-content',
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
        <>
          <ChartWrapper>
            <BarChart
              key={`chart-${fontSize}`}
              data={chartData}
              margin={{
                top: 5,
                right: isMobile ? 10 : 20,
                left: isMobile ? 5 : 10,
                bottom: isMobile
                  ? Math.round(-30 * fontSize)
                  : Math.round(-20 * fontSize),
              }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="var(--ion-color-light)"
              />
              <XAxis
                dataKey="displayName"
                tick={{ fontSize: scaledFontSizes.xAxisTick }}
                angle={-45}
                textAnchor="end"
                height={Math.round(140 * fontSize)}
                stroke="var(--ion-text-color)"
                interval={0}
                allowDuplicatedCategory={false}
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
              <Bar
                dataKey="amount"
                radius={[4, 4, 0, 0]}
                onMouseEnter={(_data, index) => setHoveredIndex(index)}
                onMouseLeave={() => setHoveredIndex(null)}
              >
                {chartData.map((entry, index) => (
                  <Cell
                    key={`cell-${index}`}
                    fill={getBarColor(entry.urgency)}
                    fillOpacity={
                      hoveredIndex === null || hoveredIndex === index ? 1 : 0.5
                    }
                    stroke={
                      hoveredIndex === index
                        ? getBarColor(entry.urgency)
                        : 'none'
                    }
                    strokeWidth={hoveredIndex === index ? 2 : 0}
                  />
                ))}
              </Bar>
            </BarChart>
          </ChartWrapper>

          <div
            style={{
              marginTop: isGrouped ? '2px' : '8px',
              fontSize: `${scaledFontSizes.pieLabel}px`,
              color: 'var(--ion-color-medium)',
              display: 'flex',
              flexWrap: 'wrap',
              gap: '10px',
              justifyContent: 'center',
            }}
          >
            <span style={{ color: '#ef4444' }}>● Due within 3 days</span>
            <span style={{ color: '#f59e0b' }}>● Due within 7 days</span>
            <span style={{ color: '#3b82f6' }}>● Not due</span>
          </div>

          {isGrouped && (
            <div
              style={{
                marginTop: '8px',
                marginBottom: '6px',
                padding: '10px 14px',
                border: '1px solid var(--ion-color-warning)',
                borderRadius: '6px',
                fontSize: `${scaledFontSizes.summaryValue}px`,
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                width: 'fit-content',
                margin: '10px auto 0 auto',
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
        </>
      )}
    </div>
  );
};

export default UpcomingBillsChart;
