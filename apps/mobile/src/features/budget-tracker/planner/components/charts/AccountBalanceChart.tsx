import React, { useMemo, useState, useEffect } from 'react';
import {
  LineChart,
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
  getAccountBalanceProjections,
  getPeriodDisplayName,
} from './periodUtils';
import {
  ItemEvent,
  Account,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils } from '@my-eb-app/shared';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import { useChartDataWithHistory } from '../../hooks/useChartDataWithHistory';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';

interface AccountBalanceChartProps {
  itemEvents: ItemEvent[];
  accounts: Account[];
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

const AccountBalanceChart: React.FC<AccountBalanceChartProps> = ({
  itemEvents,
  accounts,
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
  const [hiddenLines, setHiddenLines] = useState<Set<string>>(new Set());
  const { fontSize } = useFontSize(); // Triggers re-render when font size changes

  // Recalculate scaled font sizes when fontSize changes
  const scaledFontSizes = useMemo(() => getScaledChartFonts(), [fontSize]);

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
    accounts,
  );

  // Reset offset when period changes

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

  // Update parent component with date range text
  useEffect(() => {
    if (onDateRangeChange) {
      onDateRangeChange(dateRangeText);
    }
  }, [dateRangeText, onDateRangeChange]);

  // Check if we can navigate to previous/next periods
  const canNavigatePrevious = useMemo(() => {
    // Don't allow going to past periods since we don't have historical balance data
    // Only allow going back if we're in a future period (offset > 0)
    return periodOffset > 0;
  }, [periodOffset]);

  const canNavigateNext = useMemo(() => {
    // Limit to 5 years in the future
    const maxFutureOffset = {
      daily: 365 * 5,
      weekly: 52 * 5,
      monthly: 12 * 5,
      quarterly: 4 * 5,
      yearly: 5,
      payperiod: 26 * 5, // Approximately biweekly for 5 years
    };

    if (periodOffset >= maxFutureOffset[selectedPeriod]) {
      return false;
    }

    return canNavigateToNextPeriod(
      mergedEvents,
      selectedPeriod,
      periodOffset,
      categories,
      { dataType: 'all', checkFutureData: true },
    );
  }, [mergedEvents, selectedPeriod, periodOffset, categories]);

  // Update parent component with navigation state
  useEffect(() => {
    if (onNavigationStateChange) {
      onNavigationStateChange(canNavigatePrevious, canNavigateNext);
    }
  }, [canNavigatePrevious, canNavigateNext, onNavigationStateChange]);

  const { chartData, summaryStats } = useMemo(() => {
    // Use shared utility to get account balance projections
    const data = getAccountBalanceProjections(
      mergedEvents,
      accounts,
      categories,
      currency,
      selectedPeriod,
      periodOffset,
    );

    // Calculate summary statistics
    const finalBalances = data.length > 0 ? data[data.length - 1] : null;
    let totalBalance = 0;
    let highestBalance = 0;
    let lowestBalance = Number.MAX_VALUE;
    const accountCount = accounts.length;

    if (finalBalances) {
      totalBalance = finalBalances.total || 0;

      // Calculate highest and lowest individual account balances
      accounts.forEach((account) => {
        const balance = (finalBalances[account.nm] as number) || 0;
        if (balance > highestBalance) highestBalance = balance;
        if (balance < lowestBalance) lowestBalance = balance;
      });
    }

    return {
      chartData: data,
      summaryStats:
        data.length > 0
          ? {
              totalBalance,
              highestBalance,
              lowestBalance,
              accountCount,
            }
          : null,
    };
  }, [
    mergedEvents,
    accounts,
    categories,
    currency,
    selectedPeriod,
    periodOffset,
  ]);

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
      const visiblePayload = payload.filter(
        (p: any) => !hiddenLines.has(p.dataKey),
      );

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
          {visiblePayload.map((entry: any, index: number) => (
            <p
              key={index}
              style={{ margin: '4px 0', fontSize: `${scaledFontSizes.tooltip}px`, color: entry.stroke }}
            >
              {entry.name}: {formatTooltipCurrency(entry.value)}
            </p>
          ))}
        </div>
      );
    }
    return null;
  };

  const handleLegendClick = (data: any) => {
    const dataKey = data.dataKey;
    setHiddenLines((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(dataKey)) {
        newSet.delete(dataKey);
      } else {
        newSet.add(dataKey);
      }
      return newSet;
    });
  };

  // Custom legend renderer to control order
  const renderCustomLegend = (props: any) => {
    const { payload } = props;

    // Reorder payload to put "Total Balance" at the end
    const reorderedPayload = [...payload].sort((a, b) => {
      if (a.value === 'Total Balance') return 1;
      if (b.value === 'Total Balance') return -1;
      return 0;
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
        {reorderedPayload.map((entry: any, index: number) => (
          <li
            key={`item-${index}`}
            style={{
              display: 'flex',
              alignItems: 'center',
              cursor: 'pointer',
              opacity: hiddenLines.has(entry.dataKey) ? 0.3 : 1,
            }}
            onClick={() => handleLegendClick(entry)}
          >
            <span
              style={{
                display: 'inline-block',
                width: '14px',
                height: '2px',
                backgroundColor: entry.color,
                marginRight: '6px',
              }}
            ></span>
            <span style={{ color: 'var(--ion-text-color)' }}>
              {entry.value}
            </span>
          </li>
        ))}
      </ul>
    );
  };

  const accountColors = ['#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899'];

  // Show loading state while fetching history
  if (isLoadingHistory) {
    return (
      <div
        style={{
          position: 'relative',
          height: '400px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <div
          style={{
            textAlign: 'center',
          }}
        >
          <IonSpinner name="crescent" />
          <p style={{ marginTop: '16px', color: 'var(--ion-color-medium)' }}>
            Loading resolved transactions...
          </p>
        </div>
      </div>
    );
  }

  // Show error if history fetch failed
  if (error) {
    console.error('Chart history error:', error);
    // Continue showing chart with calculated data only
  }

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

  if (!chartData.length) {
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
              <h3 style={{ margin: 0, fontSize: `${scaledFontSizes.title}px`, fontWeight: 600 }}>
                {periodOffset < 0 ? 'Past ' : periodOffset > 0 ? 'Future ' : ''}
                Account Balances
              </h3>
            </div>
          </div>
        </div>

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
                    Accounts balanced!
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
                  No transactions found for{' '}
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
      </div>
    );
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
            <h3 style={{ margin: 0, fontSize: `${scaledFontSizes.title}px`, fontWeight: 600 }}>
              {periodOffset < 0 ? 'Past ' : periodOffset > 0 ? 'Future ' : ''}
              Account Balances
            </h3>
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
              <div
                style={{
                  fontWeight: 'bold',
                  color: summaryStats.totalBalance >= 0 ? '#10b981' : '#ef4444',
                }}
              >
                {formatCurrency(summaryStats.totalBalance)}
              </div>
              <div
                style={{ fontSize: `${scaledFontSizes.summaryLabel}px`, color: 'var(--ion-color-medium)' }}
              >
                Total Balance
              </div>
            </div>
            <div>
              <div style={{ fontWeight: 'bold', color: '#3b82f6' }}>
                {summaryStats.accountCount}
              </div>
              <div
                style={{ fontSize: `${scaledFontSizes.summaryLabel}px`, color: 'var(--ion-color-medium)' }}
              >
                Accounts
              </div>
            </div>
            <div>
              <div style={{ fontWeight: 'bold', color: '#10b981' }}>
                {formatCurrency(summaryStats.highestBalance)}
              </div>
              <div
                style={{ fontSize: `${scaledFontSizes.summaryLabel}px`, color: 'var(--ion-color-medium)' }}
              >
                Highest Account
              </div>
            </div>
            <div>
              <div
                style={{
                  fontWeight: 'bold',
                  color: summaryStats.lowestBalance < 0 ? '#ef4444' : '#f59e0b',
                }}
              >
                {formatCurrency(summaryStats.lowestBalance)}
              </div>
              <div
                style={{ fontSize: `${scaledFontSizes.summaryLabel}px`, color: 'var(--ion-color-medium)' }}
              >
                Lowest Account
              </div>
            </div>
          </div>
        </div>
      )}

      <div
        style={{
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <ChartWrapper>
          <LineChart
            key={`chart-${fontSize}`}
            data={chartData}
            margin={{
              top: 20,
              right: 30,
              left: 20,
              bottom: Math.round((chartData.length > 15 ? 90 : 50) * fontSize),
            }}
          >
            <CartesianGrid
              strokeDasharray="3 3"
              stroke="var(--ion-color-light)"
            />
            <XAxis
              dataKey="date"
              tick={{ fontSize: scaledFontSizes.xAxisTick }}
              angle={chartData.length > 15 ? -45 : 0}
              textAnchor={chartData.length > 15 ? 'end' : 'middle'}
              height={Math.round((chartData.length > 15 ? 70 : 30) * fontSize)}
              stroke="var(--ion-text-color)"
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

            {accounts.slice(0, 5).map((account, index) => (
              <Line
                key={account.id}
                type="monotone"
                dataKey={account.nm}
                name={account.nm}
                stroke={accountColors[index % accountColors.length]}
                strokeWidth={2}
                dot={{ r: 2 }}
                activeDot={{ r: 4 }}
                hide={hiddenLines.has(account.nm)}
                strokeOpacity={hiddenLines.has(account.nm) ? 0.3 : 1}
              />
            ))}

            <Line
              type="monotone"
              dataKey="total"
              name="Total Balance"
              stroke="#3b82f6"
              strokeWidth={3}
              dot={{ r: 3 }}
              activeDot={{ r: 5 }}
              hide={hiddenLines.has('total')}
              strokeOpacity={hiddenLines.has('total') ? 0.3 : 1}
            />
          </LineChart>
        </ChartWrapper>
      </div>
    </div>
  );
};

export default AccountBalanceChart;
