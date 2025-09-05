import React, { useMemo, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Cell } from 'recharts';
import { IonSpinner } from '@ionic/react';
import ChartWrapper from './ChartWrapper';
import PeriodSelector, { PeriodType } from './PeriodSelector';
import DateRangeNavigator from './DateRangeNavigator';
import { getDateRangeForPeriod, formatDateRange } from './chartUtils';
import { getUpcomingBills } from './periodUtils';
import { ItemEvent, ItemEventStatus, Category } from '@/features/budget-tracker/types';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import { useChartDataWithHistory } from '../../hooks/useChartDataWithHistory';

interface UpcomingBillsChartProps {
  itemEvents: ItemEvent[];
  categories: Category[];
  currency: string;
  budgetTrackerService: IBudgetTrackerService;
}

const UpcomingBillsChart: React.FC<UpcomingBillsChartProps> = ({ itemEvents, categories, currency, budgetTrackerService }) => {
  const [selectedPeriod, setSelectedPeriod] = useState<PeriodType>('weekly');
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
  
  // Check if we can navigate to previous/next periods (specifically for bills/expenses)
  const canNavigatePrevious = useMemo(() => {
    const { startDate, endDate } = getDateRangeForPeriod(selectedPeriod, new Date(), mergedEvents, categories, periodOffset - 1);
    return mergedEvents.some(event => {
      if (event.sts === ItemEventStatus.Deleted || event.sts === ItemEventStatus.Paid) return false;
      const category = categories.find(c => c.id === event.item?.cat);
      if (category?.typ === 'I') return false; // Only expenses
      const eventDate = event.dueOn.toDate();
      return eventDate >= startDate && eventDate < endDate;
    });
  }, [mergedEvents, selectedPeriod, periodOffset, categories]);
  
  const canNavigateNext = useMemo(() => {
    const { startDate, endDate } = getDateRangeForPeriod(selectedPeriod, new Date(), mergedEvents, categories, periodOffset + 1);
    return mergedEvents.some(event => {
      if (event.sts === ItemEventStatus.Deleted || event.sts === ItemEventStatus.Paid) return false;
      const category = categories.find(c => c.id === event.item?.cat);
      if (category?.typ === 'I') return false; // Only expenses
      const eventDate = event.dueOn.toDate();
      return eventDate >= startDate && eventDate < endDate;
    });
  }, [mergedEvents, selectedPeriod, periodOffset, categories]);
  
  const { chartData, totalBills, isGrouped } = useMemo(() => {
    const today = new Date();
    
    // Use shared utility to get upcoming bills
    const { bills: allBills } = getUpcomingBills(
      mergedEvents,
      categories,
      currency,
      selectedPeriod,
      periodOffset
    );

    const totalBills = allBills.length;

    // If more than 20 bills and not daily view, group by week
    if (totalBills > 20 && selectedPeriod !== 'daily') {
      const weeklyGroups = new Map<number, { 
        name: string; 
        amount: number; 
        count: number; 
        urgency: string;
        daysUntil: number;
        displayName: string;
      }>();

      allBills.forEach(bill => {
        const weekNum = Math.floor(bill.daysUntil / 7);
        const weekName = weekNum === 0 ? 'Week 1 (Due Soon)' 
                       : weekNum === 1 ? 'Week 2'
                       : weekNum === 2 ? 'Week 3'
                       : weekNum === 3 ? 'Week 4'
                       : 'Week 5+';
        
        if (!weeklyGroups.has(weekNum)) {
          weeklyGroups.set(weekNum, {
            name: weekName,
            amount: 0,
            count: 0,
            urgency: weekNum === 0 ? 'critical' : weekNum === 1 ? 'warning' : 'normal',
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
        .filter(bill => bill.urgency === 'critical')
        .slice(0, 5)
        .map(bill => ({
          ...bill,
          name: `📌 ${bill.name}`,
          displayName: bill.name.length > 15 ? `${bill.name.substring(0, 15)}...` : bill.name,
        }));

      const weeklyData = Array.from(weeklyGroups.values())
        .map(group => ({
          ...group,
          name: `${group.name} (${group.count} bills)`,
          displayName: group.name,
          category: 'Weekly Summary',
          dueDate: '',
        }));

      return { 
        chartData: [...urgentBills, ...weeklyData],
        totalBills,
        isGrouped: true
      };
    }

    // For manageable number of bills, show top 15
    const displayData = allBills.slice(0, 15).map(bill => ({
      ...bill,
      displayName: bill.name.length > 15 ? `${bill.name.substring(0, 15)}...` : bill.name,
    }));
    
    return { 
      chartData: displayData,
      totalBills,
      isGrouped: false
    };
  }, [mergedEvents, categories, currency, selectedPeriod]);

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
      const urgencyText = data.urgency === 'critical' ? ' ⚠️ Due Soon!'
        : data.urgency === 'warning' ? ' ⏰ This Week'
        : '';
      
      return (
        <div style={{
          backgroundColor: 'var(--ion-background-color)',
          padding: '12px',
          border: '1px solid var(--ion-color-light)',
          borderRadius: '4px',
          boxShadow: '0 2px 8px rgba(0, 0, 0, 0.1)',
        }}>
          <p style={{ margin: 0, fontWeight: 600, marginBottom: '8px' }}>
            {data.name}
          </p>
          <p style={{ margin: '4px 0', fontSize: '14px' }}>
            Amount: {formatTooltipCurrency(data.amount)}
          </p>
          {data.dueDate && (
            <p style={{ margin: '4px 0', fontSize: '14px' }}>
              Due: {data.dueDate} ({data.daysUntil} days)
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

  // Calculate summary statistics for large datasets
  const summaryStats = useMemo(() => {
    if (!isGrouped) return null;
    
    // Use shared utility to get bill summary
    const { summary } = getUpcomingBills(
      itemEvents,
      categories,
      currency,
      selectedPeriod,
      periodOffset
    );

    return summary;
  }, [isGrouped, itemEvents, categories, currency, selectedPeriod, periodOffset]);

  if (!chartData.length) {
    return (
      <div style={{ 
        display: 'flex', 
        alignItems: 'center', 
        justifyContent: 'center', 
        height: '400px',
        color: 'var(--ion-color-medium)' 
      }}>
        No upcoming bills in the selected period
      </div>
    );
  }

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

  return (
    <div style={{ width: '100%', height: '100%', minHeight: '450px' }}>
      <div style={{ marginBottom: '16px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 600 }}>
              {isGrouped ? `Upcoming Bills (${totalBills} total)` : 'Upcoming Bills'}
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
              storageKey="upcomingBillsPeriod"
            />
          </div>
        </div>
      </div>

      <ChartWrapper height={400}>
        <BarChart data={chartData}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--ion-color-light)" />
          <XAxis 
            dataKey="displayName"
            tick={{ fontSize: 11 }}
            angle={-45}
            textAnchor="end"
            height={100}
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
              <Cell key={`cell-${index}`} fill={getBarColor(entry.urgency)} />
            ))}
          </Bar>
        </BarChart>
      </ChartWrapper>
      
      {summaryStats && (
        <div style={{
          margin: '15px 10px',
          padding: '12px',
          backgroundColor: 'var(--ion-color-light)',
          borderRadius: '8px',
          fontSize: '13px',
        }}>
          <div style={{ 
            display: 'grid', 
            gridTemplateColumns: window.innerWidth < 500 ? '1fr 1fr' : 'repeat(4, 1fr)',
            gap: '10px',
            textAlign: 'center'
          }}>
            <div>
              <div style={{ fontWeight: 'bold', color: '#ef4444' }}>
                {summaryStats.criticalCount}
              </div>
              <div style={{ fontSize: '11px', color: 'var(--ion-color-medium)' }}>Critical Bills</div>
            </div>
            <div>
              <div style={{ fontWeight: 'bold', color: '#3b82f6' }}>
                {formatCurrency(summaryStats.totalAmount)}
              </div>
              <div style={{ fontSize: '11px', color: 'var(--ion-color-medium)' }}>Total Due</div>
            </div>
            <div>
              <div style={{ fontWeight: 'bold', color: '#10b981' }}>
                {formatCurrency(summaryStats.avgBill)}
              </div>
              <div style={{ fontSize: '11px', color: 'var(--ion-color-medium)' }}>Avg Bill</div>
            </div>
            <div>
              <div style={{ fontWeight: 'bold', color: '#f59e0b' }}>
                {formatCurrency(summaryStats.largestBill)}
              </div>
              <div style={{ fontSize: '11px', color: 'var(--ion-color-medium)' }}>Largest Bill</div>
            </div>
          </div>
        </div>
      )}

      <div style={{ 
        marginTop: '10px', 
        fontSize: '12px', 
        color: 'var(--ion-color-medium)',
        display: 'flex',
        flexWrap: 'wrap',
        gap: '10px',
        justifyContent: 'center'
      }}>
        <span style={{ color: '#ef4444' }}>● Critical (≤3 days)</span>
        <span style={{ color: '#f59e0b' }}>● Warning (≤7 days)</span>
        <span style={{ color: '#3b82f6' }}>● Normal</span>
      </div>
    </div>
  );
};

export default UpcomingBillsChart;