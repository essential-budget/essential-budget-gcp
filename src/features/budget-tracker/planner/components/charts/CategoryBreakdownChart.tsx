import React, { useMemo, useState } from 'react';
import { PieChart, Pie, Cell, Tooltip, Legend } from 'recharts';
import ChartWrapper from './ChartWrapper';
import PeriodSelector, { PeriodType } from './PeriodSelector';
import DateRangeNavigator from './DateRangeNavigator';
import { getDateRangeForPeriod, formatDateRange } from './chartUtils';
import { getExpensesByCategory } from './periodUtils';
import { ItemEvent, ItemEventStatus, Category } from '@/features/budget-tracker/types';

interface CategoryBreakdownChartProps {
  itemEvents: ItemEvent[];
  categories: Category[];
  currency: string;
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

const CategoryBreakdownChart: React.FC<CategoryBreakdownChartProps> = ({ itemEvents, categories, currency }) => {
  const [selectedPeriod, setSelectedPeriod] = useState<PeriodType>('monthly');
  const [periodOffset, setPeriodOffset] = useState<number>(0);
  
  // Reset offset when period changes
  const handlePeriodChange = (newPeriod: PeriodType) => {
    setSelectedPeriod(newPeriod);
    setPeriodOffset(0);
  };
  
  // Calculate date range for display
  const dateRangeText = useMemo(() => {
    const { startDate, endDate } = getDateRangeForPeriod(selectedPeriod, new Date(), itemEvents, categories, periodOffset);
    return formatDateRange(startDate, endDate);
  }, [selectedPeriod, itemEvents, categories, periodOffset]);
  
  // Check if we can navigate to previous/next periods (specifically for expense data)
  const canNavigatePrevious = useMemo(() => {
    const { startDate, endDate } = getDateRangeForPeriod(selectedPeriod, new Date(), itemEvents, categories, periodOffset - 1);
    return itemEvents.some(event => {
      const eventDate = event.dueOn.toDate();
      const category = categories.find(c => c.id === event.item?.cat);
      return eventDate >= startDate && eventDate < endDate && 
             event.sts !== ItemEventStatus.Deleted && 
             category?.typ === 'E'; // Only check for expenses
    });
  }, [itemEvents, selectedPeriod, periodOffset, categories]);
  
  const canNavigateNext = useMemo(() => {
    const { startDate, endDate } = getDateRangeForPeriod(selectedPeriod, new Date(), itemEvents, categories, periodOffset + 1);
    return itemEvents.some(event => {
      const eventDate = event.dueOn.toDate();
      const category = categories.find(c => c.id === event.item?.cat);
      return eventDate >= startDate && eventDate < endDate && 
             event.sts !== ItemEventStatus.Deleted && 
             category?.typ === 'E'; // Only check for expenses
    });
  }, [itemEvents, selectedPeriod, periodOffset, categories]);
  const chartData = useMemo(() => {
    // Use shared utility to get expenses by category
    const allCategories = getExpensesByCategory(
      itemEvents,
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
  }, [itemEvents, categories, currency, selectedPeriod, periodOffset]);

  const totalExpenses = chartData.reduce((sum, item) => sum + item.value, 0);

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency,
    }).format(value);
  };

  const renderCustomizedLabel = ({ cx, cy, midAngle, innerRadius, outerRadius, percent }: any) => {
    if (percent < 0.05) return null; // Don't show label for small slices
    
    const RADIAN = Math.PI / 180;
    const radius = innerRadius + (outerRadius - innerRadius) * 0.5;
    const x = cx + radius * Math.cos(-midAngle * RADIAN);
    const y = cy + radius * Math.sin(-midAngle * RADIAN);

    return (
      <text 
        x={x} 
        y={y} 
        fill="white" 
        textAnchor={x > cx ? 'start' : 'end'} 
        dominantBaseline="central"
        fontSize="12"
        fontWeight="600"
      >
        {`${(percent * 100).toFixed(0)}%`}
      </text>
    );
  };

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
            label={renderCustomizedLabel}
            outerRadius={120}
            fill="#8884d8"
            dataKey="value"
          >
            {chartData.map((entry, index) => (
              <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
            ))}
          </Pie>
          <Tooltip content={<CustomTooltip />} />
          <Legend 
            verticalAlign="bottom" 
            height={36}
            formatter={(value: string) => (
              <span style={{ fontSize: '14px' }}>{value}</span>
            )}
          />
        </PieChart>
      </ChartWrapper>
    </div>
  );
};

export default CategoryBreakdownChart;