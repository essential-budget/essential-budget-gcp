import React, { useMemo, useState } from 'react';
import { PieChart, Pie, Cell, Tooltip, Legend } from 'recharts';
import { IonSpinner } from '@ionic/react';
import ChartWrapper from './ChartWrapper';
import PeriodSelector, { PeriodType } from './PeriodSelector';
import DateRangeNavigator from './DateRangeNavigator';
import { getDateRangeForPeriod, formatDateRange } from './chartUtils';
import { getExpensesByCategory } from './periodUtils';
import { ItemEvent, ItemEventStatus, Category } from '@/features/budget-tracker/types';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import { useChartDataWithHistory } from '../../hooks/useChartDataWithHistory';

interface CategoryBreakdownChartProps {
  itemEvents: ItemEvent[];
  categories: Category[];
  currency: string;
  budgetTrackerService: IBudgetTrackerService;
}

const COLORS = [
  '#3b82f6', // blue
  '#10b981', // emerald
  '#f59e0b', // amber
  '#ef4444', // red
  '#8b5cf6', // violet
  '#ec4899', // pink
  '#14b8a6', // teal
  '#f97316', // orange
];

const CategoryBreakdownChart: React.FC<CategoryBreakdownChartProps> = ({ itemEvents, categories, currency, budgetTrackerService }) => {
  const [selectedPeriod, setSelectedPeriod] = useState<PeriodType>('monthly');
  const [periodOffset, setPeriodOffset] = useState<number>(0);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  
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
  
  // Check if we can navigate to previous/next periods (specifically for expense data)
  const canNavigatePrevious = useMemo(() => {
    const { startDate, endDate } = getDateRangeForPeriod(selectedPeriod, new Date(), mergedEvents, categories, periodOffset - 1);
    return mergedEvents.some(event => {
      const eventDate = event.dueOn.toDate();
      const category = categories.find(c => c.id === event.item?.cat);
      return eventDate >= startDate && eventDate < endDate && 
             event.sts !== ItemEventStatus.Deleted && 
             category?.typ === 'E'; // Only check for expenses
    });
  }, [mergedEvents, selectedPeriod, periodOffset, categories]);
  
  const canNavigateNext = useMemo(() => {
    const { startDate, endDate } = getDateRangeForPeriod(selectedPeriod, new Date(), mergedEvents, categories, periodOffset + 1);
    return mergedEvents.some(event => {
      const eventDate = event.dueOn.toDate();
      const category = categories.find(c => c.id === event.item?.cat);
      return eventDate >= startDate && eventDate < endDate && 
             event.sts !== ItemEventStatus.Deleted && 
             category?.typ === 'E'; // Only check for expenses
    });
  }, [mergedEvents, selectedPeriod, periodOffset, categories]);
  const chartData = useMemo(() => {
    // Use shared utility to get expenses by category
    const allCategories = getExpensesByCategory(
      mergedEvents,
      categories,
      currency,
      selectedPeriod,
      periodOffset
    );
    
    // If more than 8 categories, group smaller ones as "Other"
    if (allCategories.length > 8) {
      const topCategories = allCategories.slice(0, 7);
      const otherCategories = allCategories.slice(7);
      const otherTotal = otherCategories.reduce((sum, cat) => sum + cat.value, 0);
      
      if (otherTotal > 0) {
        topCategories.push({
          name: `Other (${otherCategories.length} categories)`,
          value: otherTotal,
          category: undefined,
        });
      }
      
      return topCategories;
    }
    
    return allCategories;
  }, [mergedEvents, categories, currency, selectedPeriod, periodOffset]);

  const totalExpenses = chartData.reduce((sum, item) => sum + item.value, 0);

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency,
    }).format(value);
  };

  // Removed the label function to prevent fly-in animations
  // Percentages will be shown in tooltip instead

  const CustomTooltip = ({ active, payload }: any) => {
    if (active && payload && payload[0]) {
      const data = payload[0];
      const percentage = ((data.value / totalExpenses) * 100).toFixed(1);
      
      return (
        <div style={{
          backgroundColor: 'var(--ion-background-color)',
          padding: '8px 12px',
          border: '1px solid var(--ion-color-light)',
          borderRadius: '4px',
          boxShadow: '0 2px 8px rgba(0, 0, 0, 0.1)',
        }}>
          <p style={{ margin: 0, fontWeight: 600, marginBottom: '4px' }}>
            {data.name}
          </p>
          <p style={{ margin: 0, fontSize: '14px' }}>
            {formatCurrency(data.value)} ({percentage}%)
          </p>
        </div>
      );
    }
    return null;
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
        No expense data available
      </div>
    );
  }

  return (
    <div style={{ width: '100%', height: '100%' }}>
      <div style={{ marginBottom: '16px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 600 }}>Expense Categories</h3>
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
              storageKey="categoryBreakdownPeriod"
            />
          </div>
        </div>
      </div>
      
      <ChartWrapper height={400}>
        <PieChart>
          <Pie
            data={chartData}
            cx="50%"
            cy="50%"
            labelLine={false}
            label={false}
            outerRadius={120}
            fill="#8884d8"
            dataKey="value"
            animationBegin={0}
            animationDuration={0}
            isAnimationActive={false}
            onMouseEnter={(data, index) => setHoveredIndex(index)}
            onMouseLeave={() => setHoveredIndex(null)}
          >
            {chartData.map((entry, index) => (
              <Cell 
                key={`cell-${index}`} 
                fill={COLORS[index % COLORS.length]}
                style={{ 
                  cursor: 'pointer',
                  opacity: hoveredIndex === null || hoveredIndex === index ? 1 : 0.3,
                  transition: 'opacity 0.2s ease'
                }}
              />
            ))}
          </Pie>
          <Tooltip 
            content={<CustomTooltip />} 
            wrapperStyle={{ zIndex: 1000 }}
            animationDuration={0}
            isAnimationActive={false}
          />
          <Legend 
            verticalAlign="bottom" 
            height={36}
            wrapperStyle={{
              paddingTop: '20px',
            }}
            onMouseEnter={(o) => {
              const index = chartData.findIndex(item => item.name === o.value);
              if (index !== -1) setHoveredIndex(index);
            }}
            onMouseLeave={() => setHoveredIndex(null)}
            formatter={(value: string) => {
              const index = chartData.findIndex(item => item.name === value);
              return (
                <span 
                  style={{ 
                    fontSize: '14px',
                    fontWeight: hoveredIndex === index ? 'bold' : 'normal',
                    opacity: hoveredIndex === null || hoveredIndex === index ? 1 : 0.3,
                    cursor: 'pointer',
                    transition: 'all 0.2s ease'
                  }}
                >
                  {value}
                </span>
              );
            }}
          />
        </PieChart>
      </ChartWrapper>
    </div>
  );
};

export default CategoryBreakdownChart;