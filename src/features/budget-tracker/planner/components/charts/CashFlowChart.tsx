import React, { useMemo, useState } from 'react';
import { ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from 'recharts';
import { IonSpinner } from '@ionic/react';
import ChartWrapper from './ChartWrapper';
import PeriodSelector, { PeriodType } from './PeriodSelector';
import DateRangeNavigator from './DateRangeNavigator';
import { getDateRangeForPeriod, formatDateRange, canNavigateToPreviousPeriod, canNavigateToNextPeriod } from '../../utils/chartUtils';
import { getEventsForPeriod, aggregatePeriodData } from './periodUtils';
import { ItemEvent, Category } from '@/features/budget-tracker/types';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import { useChartDataWithHistory } from '../../hooks/useChartDataWithHistory';

interface CashFlowChartProps {
  itemEvents: ItemEvent[];
  categories: Category[];
  currency: string;
  budgetTrackerService: IBudgetTrackerService;
}

const CashFlowChart: React.FC<CashFlowChartProps> = ({ itemEvents, categories, currency, budgetTrackerService }) => {
  const [selectedPeriod, setSelectedPeriod] = useState<PeriodType>('daily');
  const [periodOffset, setPeriodOffset] = useState<number>(0);
  
  // Fetch and merge resolved items from history
  const { events: mergedEvents, isLoadingHistory, error } = useChartDataWithHistory(
    itemEvents,
    selectedPeriod,
    periodOffset,
    categories,
    budgetTrackerService
  );
  
  // Reset offset when period changes
  const handlePeriodChange = (newPeriod: PeriodType) => {
    setSelectedPeriod(newPeriod);
    setPeriodOffset(0);
  };
  
  // Calculate date range for display
  const dateRangeText = useMemo(() => {
    const { startDate, endDate } = getDateRangeForPeriod(selectedPeriod, new Date(), mergedEvents, categories, periodOffset);
    return formatDateRange(startDate, endDate);
  }, [selectedPeriod, mergedEvents, categories, periodOffset]);
  
  // Check if we can navigate to previous/next periods
  const canNavigatePrevious = useMemo(() => {
    return canNavigateToPreviousPeriod(
      mergedEvents,
      selectedPeriod,
      periodOffset,
      categories,
      { dataType: 'all' }
    );
  }, [mergedEvents, selectedPeriod, periodOffset, categories]);
  
  const canNavigateNext = useMemo(() => {
    return canNavigateToNextPeriod(
      mergedEvents,
      selectedPeriod,
      periodOffset,
      categories,
      { dataType: 'all', checkFutureData: true }
    );
  }, [mergedEvents, selectedPeriod, periodOffset, categories]);

  const chartData = useMemo(() => {
    // Use shared utility to get events for the period
    const { dailyData, periodStart, periodEnd } = getEventsForPeriod(
      mergedEvents,
      categories,
      currency,
      selectedPeriod,
      periodOffset
    );
    
    // Use shared aggregation logic
    const aggregatedData = aggregatePeriodData(dailyData, periodStart, periodEnd, selectedPeriod);
    
    // Transform to chart format
    return aggregatedData.map(item => ({
      label: item.label,
      income: item.income,
      expense: item.expense,
      net: item.net
    }));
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
      const income = payload.find((p: any) => p.dataKey === 'income')?.value || 0;
      const expense = payload.find((p: any) => p.dataKey === 'expense')?.value || 0;
      const net = payload.find((p: any) => p.dataKey === 'net')?.value || 0;
      
      return (
        <div style={{
          backgroundColor: 'var(--ion-background-color)',
          padding: '12px',
          border: '1px solid var(--ion-color-light)',
          borderRadius: '4px',
          boxShadow: '0 2px 8px rgba(0, 0, 0, 0.1)',
        }}>
          <p style={{ margin: 0, fontWeight: 600, marginBottom: '8px' }}>
            {label}
          </p>
          <p style={{ margin: '4px 0', fontSize: '14px', color: '#10b981' }}>
            Income: {formatTooltipCurrency(income)}
          </p>
          <p style={{ margin: '4px 0', fontSize: '14px', color: '#ef4444' }}>
            Expenses: {formatTooltipCurrency(expense)}
          </p>
          <p style={{ 
            margin: '4px 0', 
            fontSize: '14px', 
            fontWeight: 600,
            color: net >= 0 ? '#3b82f6' : '#ef4444',
            borderTop: '1px solid var(--ion-color-light)',
            paddingTop: '4px',
            marginTop: '8px'
          }}>
            Net Flow: {formatTooltipCurrency(net)}
          </p>
        </div>
      );
    }
    return null;
  };

  const getChartTitle = () => {
    switch (selectedPeriod) {
      case 'daily': return '30-Day Cash Flow Forecast';
      case 'weekly': return '12-Week Cash Flow Analysis';
      case 'payperiod': return 'Pay Period Cash Flow';
      case 'monthly': return 'Monthly Cash Flow (12 Months)';
      case 'quarterly': return 'Quarterly Cash Flow (2 Years)';
      case 'yearly': return 'Annual Cash Flow (6 Years)';
      default: return 'Cash Flow Analysis';
    }
  };

  // Show loading state while fetching history
  if (isLoadingHistory) {
    return (
      <div style={{ 
        position: 'relative', 
        height: '400px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center'
      }}>
        <div style={{ 
          textAlign: 'center'
        }}>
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

  if (!chartData.length) {
    return (
      <div style={{ 
        display: 'flex', 
        alignItems: 'center', 
        justifyContent: 'center', 
        height: '400px',
        color: 'var(--ion-color-medium)' 
      }}>
        No cash flow data available for the selected period
      </div>
    );
  }

  const shouldRotateLabels = selectedPeriod === 'daily' || 
    (selectedPeriod === 'weekly' && chartData.length > 8) ||
    (selectedPeriod === 'monthly' && chartData.length > 10);

  return (
    <div style={{ width: '100%', height: '100%' }}>
      <div style={{ marginBottom: '16px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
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
            />
          </div>
        </div>
      </div>
      
      <ChartWrapper height={400}>
        <ComposedChart 
          data={chartData}
          margin={{ top: 20, right: 30, left: 20, bottom: shouldRotateLabels ? 100 : 60 }}
        >
          <CartesianGrid strokeDasharray="3 3" stroke="var(--ion-color-light)" />
          <XAxis 
            dataKey="label" 
            tick={{ fontSize: 11 }}
            angle={shouldRotateLabels ? -45 : 0}
            textAnchor={shouldRotateLabels ? 'end' : 'middle'}
            height={shouldRotateLabels ? 80 : 40}
            stroke="var(--ion-text-color)"
            interval={selectedPeriod === 'yearly' ? 0 : 'preserveStartEnd'}
          />
          <YAxis 
            tickFormatter={formatCurrency}
            tick={{ fontSize: 12 }}
            stroke="var(--ion-text-color)"
          />
          <Tooltip content={<CustomTooltip />} />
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
          />
          <Bar 
            dataKey="expense" 
            name="Expenses"
            fill="#ef4444" 
            radius={[4, 4, 0, 0]}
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
  );
};

export default CashFlowChart;