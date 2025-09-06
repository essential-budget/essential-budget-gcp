import React, { useMemo, useState, useEffect } from 'react';
import { PieChart, Pie, Cell, Tooltip, Legend } from 'recharts';
import { IonSpinner, IonIcon, IonToggle, IonLabel } from '@ionic/react';
import { checkmarkCircle } from 'ionicons/icons';
import ChartWrapper from './ChartWrapper';
import { PeriodType } from './PeriodSelector';
import {
  getDateRangeForPeriod,
  formatDateRange,
  canNavigateToPreviousPeriod,
  canNavigateToNextPeriod,
} from '../../utils/chartUtils';
import { getExpensesByCategory, getPeriodDisplayName } from './periodUtils';
import {
  ItemEvent,
  ItemEventStatus,
  Category,
} from '@/features/budget-tracker/types';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import { useChartDataWithHistory } from '../../hooks/useChartDataWithHistory';

interface CategoryBreakdownChartProps {
  itemEvents: ItemEvent[];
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

const CategoryBreakdownChart: React.FC<CategoryBreakdownChartProps> = ({
  itemEvents,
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
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [isMobile, setIsMobile] = useState(
    typeof window !== 'undefined' && window.innerWidth < 768
  );
  const [groupByParent, setGroupByParent] = useState(false);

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

  // Calculate date range for display and update parent
  const dateRangeText = useMemo(() => {
    const { startDate, endDate } = getDateRangeForPeriod(
      selectedPeriod,
      new Date(),
      mergedEvents,
      categories,
      periodOffset,
    );
    const text = formatDateRange(startDate, endDate);
    onDateRangeChange?.(text);
    return text;
  }, [selectedPeriod, mergedEvents, categories, periodOffset, onDateRangeChange]);

  // Check if we can navigate to previous/next periods (specifically for expense data)
  const canNavigatePrevious = useMemo(() => {
    const canPrev = canNavigateToPreviousPeriod(
      mergedEvents,
      selectedPeriod,
      periodOffset,
      categories,
      { dataType: 'expenses' },
    );
    return canPrev;
  }, [mergedEvents, selectedPeriod, periodOffset, categories]);

  const canNavigateNext = useMemo(() => {
    const canNext = canNavigateToNextPeriod(
      mergedEvents,
      selectedPeriod,
      periodOffset,
      categories,
      { dataType: 'expenses', checkFutureData: true },
    );
    return canNext;
  }, [mergedEvents, selectedPeriod, periodOffset, categories]);

  // Update navigation state in parent
  useEffect(() => {
    onNavigationStateChange?.(canNavigatePrevious, canNavigateNext);
  }, [canNavigatePrevious, canNavigateNext, onNavigationStateChange]);
  const { chartData, summaryStats } = useMemo(() => {
    // Use shared utility to get expenses by category
    let allCategories = getExpensesByCategory(
      mergedEvents,
      categories,
      currency,
      selectedPeriod,
      periodOffset,
    );

    // Group by parent categories if toggle is on
    if (groupByParent) {
      const parentTotals = new Map<string, { value: number; category: Category | undefined }>();
      
      // First, identify all parent categories and initialize their totals
      categories.forEach(cat => {
        if (!cat.par && cat.typ === 'E') {
          // This is a parent category (no parent field)
          parentTotals.set(cat.id, { value: 0, category: cat });
        }
      });

      // Process each expense category
      allCategories.forEach(item => {
        if (item.category) {
          // Check if this category has a parent
          if (item.category.par) {
            // Add to parent's total
            const parentData = parentTotals.get(item.category.par);
            if (parentData) {
              parentData.value += item.value;
            } else {
              // Parent not found in current categories, treat as standalone
              parentTotals.set(item.category.id, { value: item.value, category: item.category });
            }
          } else {
            // This is already a parent category or standalone category
            const existingData = parentTotals.get(item.category.id);
            if (existingData) {
              existingData.value += item.value;
            } else {
              parentTotals.set(item.category.id, { value: item.value, category: item.category });
            }
          }
        } else {
          // No category object (e.g., "Uncategorized"), add as is
          parentTotals.set(item.name, { value: item.value, category: undefined });
        }
      });

      // Convert map to array and sort by value
      allCategories = Array.from(parentTotals.values())
        .map(data => ({
          name: data.category?.nm || 'Uncategorized',
          value: data.value,
          category: data.category,
        }))
        .filter(item => item.value > 0) // Only include categories with expenses
        .sort((a, b) => b.value - a.value);
    }

    // Calculate summary statistics after grouping
    const totalExpenses = allCategories.reduce(
      (sum, item) => sum + item.value,
      0,
    );
    const avgCategory =
      allCategories.length > 0 ? totalExpenses / allCategories.length : 0;
    const topCategory = allCategories.length > 0 ? allCategories[0] : null;
    const categoryCount = allCategories.length;

    // If more than 8 categories, group smaller ones as "Other"
    let displayData = allCategories;
    if (allCategories.length > 8) {
      const topCategories = allCategories.slice(0, 7);
      const otherCategories = allCategories.slice(7);
      const otherTotal = otherCategories.reduce(
        (sum, cat) => sum + cat.value,
        0,
      );

      if (otherTotal > 0) {
        topCategories.push({
          name: `Other (${otherCategories.length} categories)`,
          value: otherTotal,
          category: undefined,
        });
      }

      displayData = topCategories;
    }

    return {
      chartData: displayData,
      summaryStats: {
        totalExpenses,
        avgCategory,
        topCategory,
        categoryCount,
      },
    };
  }, [mergedEvents, categories, currency, selectedPeriod, periodOffset, groupByParent]);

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
        <div
          style={{
            backgroundColor: 'var(--ion-background-color)',
            padding: '8px 12px',
            border: '1px solid var(--ion-color-light)',
            borderRadius: '4px',
            boxShadow: '0 2px 8px rgba(0, 0, 0, 0.1)',
          }}
        >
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
              {periodOffset < 0 ? 'Past ' : periodOffset > 0 ? 'Future ' : ''}
              Expense Categories
            </h3>
          </div>
          <div style={{ 
            display: 'flex', 
            alignItems: 'center', 
            gap: '8px',
            fontSize: '14px'
          }}>
            <IonLabel style={{ margin: 0 }}>Group</IonLabel>
            <IonToggle
              checked={groupByParent}
              onIonChange={(e) => setGroupByParent(e.detail.checked)}
              style={{ 
                '--handle-height': '18px',
                '--handle-width': '18px',
                height: '24px'
              }}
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
                {formatCurrency(summaryStats.totalExpenses)}
              </div>
              <div
                style={{ fontSize: '11px', color: 'var(--ion-color-medium)' }}
              >
                Total Expenses
              </div>
            </div>
            <div>
              <div style={{ fontWeight: 'bold', color: '#3b82f6' }}>
                {summaryStats.categoryCount}
              </div>
              <div
                style={{ fontSize: '11px', color: 'var(--ion-color-medium)' }}
              >
                Categories
              </div>
            </div>
            <div>
              <div style={{ fontWeight: 'bold', color: '#10b981' }}>
                {formatCurrency(summaryStats.avgCategory)}
              </div>
              <div
                style={{ fontSize: '11px', color: 'var(--ion-color-medium)' }}
              >
                Avg per Category
              </div>
            </div>
            {summaryStats.topCategory && (
              <div>
                <div style={{ fontWeight: 'bold', color: '#f59e0b' }}>
                  {summaryStats.topCategory.name}
                </div>
                <div
                  style={{ fontSize: '11px', color: 'var(--ion-color-medium)' }}
                >
                  Top Category
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {!chartData.length ? (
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
                    No expenses!
                  </p>
                </div>
                <p style={{ margin: '8px 0 0 0', fontSize: '14px' }}>
                  No expenses recorded for{' '}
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
                  No expense data for{' '}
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
              <PieChart>
                <Pie
                  data={chartData}
                  cx="50%"
                  cy="50%"
                  labelLine={false}
                  label={false}
                  outerRadius={isMobile ? 120 : 180}
                  fill="#8884d8"
                  dataKey="value"
                  animationBegin={0}
                  animationDuration={0}
                  isAnimationActive={false}
                  onMouseEnter={(_data, index) => setHoveredIndex(index)}
                  onMouseLeave={() => setHoveredIndex(null)}
                >
                  {chartData.map((_entry, index) => (
                    <Cell
                      key={`cell-${index}`}
                      fill={COLORS[index % COLORS.length]}
                      style={{
                        cursor: 'pointer',
                        opacity:
                          hoveredIndex === null || hoveredIndex === index
                            ? 1
                            : 0.3,
                        transition: 'opacity 0.2s ease',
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
              </PieChart>
            </ChartWrapper>
          </div>

          {chartData.length > 0 && (
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '10px',
                justifyContent: 'center',
                marginTop: '4px',
                fontSize: '12px',
              }}
            >
              {chartData.map((item, index) => (
                <span
                  key={item.name}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    cursor: 'pointer',
                    opacity:
                      hoveredIndex === null || hoveredIndex === index ? 1 : 0.3,
                    transition: 'opacity 0.2s ease',
                  }}
                  onMouseEnter={() => setHoveredIndex(index)}
                  onMouseLeave={() => setHoveredIndex(null)}
                >
                  <span
                    style={{
                      display: 'inline-block',
                      width: '12px',
                      height: '12px',
                      backgroundColor: COLORS[index % COLORS.length],
                      borderRadius: '2px',
                    }}
                  ></span>
                  {item.name}
                </span>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default CategoryBreakdownChart;
