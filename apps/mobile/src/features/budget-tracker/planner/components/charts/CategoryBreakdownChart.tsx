import React, { useMemo, useState, useEffect } from 'react';
import { PieChart, Pie, Cell, Tooltip, Legend } from 'recharts';
import {
  IonSpinner,
  IonIcon,
  IonToggle,
  IonLabel,
  IonButton,
} from '@ionic/react';
import {
  checkmarkCircle,
  arrowBack,
} from 'ionicons/icons';
import InfoPopover from '@/core/components/InfoPopover';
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
} from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils } from '@my-eb-app/shared';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import { useChartDataWithHistory } from '../../hooks/useChartDataWithHistory';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';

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
    typeof window !== 'undefined' && window.innerWidth < 768,
  );
  const [groupByParent, setGroupByParent] = useState(false);
  const { fontSize } = useFontSize(); // Triggers re-render when font size changes

  // Recalculate scaled font sizes when fontSize changes
  const scaledFontSizes = useMemo(() => getScaledChartFonts(), [fontSize]);
  const [viewLevel, setViewLevel] = useState<
    'main' | 'subcategories' | 'items'
  >('main');
  const [skippedSubcategories, setSkippedSubcategories] = useState(false);
  const [selectedParentCategory, setSelectedParentCategory] = useState<{
    name: string;
    categoryId?: string;
    total: number;
  } | null>(null);
  const [selectedSubcategory, setSelectedSubcategory] = useState<{
    name: string;
    categoryId?: string;
    total: number;
  } | null>(null);

  // Touch/click timing state for mobile interaction
  const [touchStartTime, setTouchStartTime] = useState<number | null>(null);
  const [pressedIndex, setPressedIndex] = useState<number | null>(null);
  const [longPressTimer, setLongPressTimer] = useState<ReturnType<
    typeof setTimeout
  > | null>(null);

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 768);
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Cleanup timer on unmount
  useEffect(() => {
    return () => {
      if (longPressTimer) {
        clearTimeout(longPressTimer);
      }
    };
  }, [longPressTimer]);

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

  // Reset view when period or date range changes
  useEffect(() => {
    setViewLevel('main');
    setSelectedParentCategory(null);
    setSelectedSubcategory(null);
    setSkippedSubcategories(false);
  }, [selectedPeriod, periodOffset]);

  const { chartData, summaryStats, categoryMap } = useMemo(() => {
    // Use shared utility to get expenses by category
    let allCategories = getExpensesByCategory(
      mergedEvents,
      categories,
      currency,
      selectedPeriod,
      periodOffset,
    );

    // Store original categories for drill-down
    const originalCategories = [...allCategories];

    // Group by parent categories if toggle is on
    const parentCategoryIds = new Set<string>();
    if (groupByParent) {
      const parentTotals = new Map<
        string,
        {
          value: number;
          category: Category | undefined;
          categoryId: string;
          eventCount: number;
        }
      >();

      // First, identify all parent categories and initialize their totals
      categories.forEach((cat) => {
        if (!cat.par && cat.typ === 'E') {
          // This is a parent category (no parent field)
          parentTotals.set(cat.id, {
            value: 0,
            category: cat,
            categoryId: cat.id,
            eventCount: 0,
          });
          parentCategoryIds.add(cat.id);
        }
      });

      // Process each expense category
      allCategories.forEach((item) => {
        if (item.category) {
          // Check if this category has a parent
          if (item.category.par) {
            // Add to parent's total
            const parentData = parentTotals.get(item.category.par);
            if (parentData) {
              parentData.value += item.value;
              parentData.eventCount += item.eventCount;
              parentCategoryIds.add(item.category.par);
            } else {
              // Parent not found in current categories, treat as standalone
              parentTotals.set(item.category.id, {
                value: item.value,
                category: item.category,
                categoryId: item.category.id,
                eventCount: item.eventCount,
              });
            }
          } else {
            // This is already a parent category or standalone category
            const existingData = parentTotals.get(item.category.id);
            if (existingData) {
              existingData.value += item.value;
              existingData.eventCount += item.eventCount;
            } else {
              parentTotals.set(item.category.id, {
                value: item.value,
                category: item.category,
                categoryId: item.category.id,
                eventCount: item.eventCount,
              });
              if (!item.category.par) {
                parentCategoryIds.add(item.category.id);
              }
            }
          }
        } else {
          // No category object (e.g., "Uncategorized"), add as is
          parentTotals.set(item.name, {
            value: item.value,
            category: undefined,
            categoryId: item.name,
            eventCount: item.eventCount,
          });
        }
      });

      // Convert map to array and sort by value
      allCategories = Array.from(parentTotals.values())
        .map((data) => ({
          name: data.category?.nm || 'Uncategorized',
          value: data.value,
          category: data.category,
          categoryId: data.categoryId,
          eventCount: data.eventCount,
        }))
        .filter((item) => item.value > 0) // Only include categories with expenses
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
      const otherEventCount = otherCategories.reduce(
        (sum, cat) => sum + cat.eventCount,
        0,
      );

      if (otherTotal > 0) {
        topCategories.push({
          name: `Other (${otherCategories.length} categories)`,
          value: otherTotal,
          category: undefined,
          eventCount: otherEventCount,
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
      categoryMap: {
        originalCategories,
        parentCategoryIds,
        categories,
      },
    };
  }, [
    mergedEvents,
    categories,
    currency,
    selectedPeriod,
    periodOffset,
    groupByParent,
  ]);

  const totalExpenses = chartData.reduce((sum, item) => sum + item.value, 0);

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency,
    }).format(value);
  };

  // Calculate drill-down data for selected parent category
  const drillDownData = useMemo(() => {
    if (!selectedParentCategory || !categoryMap) return [];

    const parentId = selectedParentCategory.categoryId;
    if (!parentId) return [];

    // Find all subcategories and direct expenses for this parent
    const subcategoryData: {
      name: string;
      value: number;
      categoryId?: string;
      eventCount: number;
    }[] = [];
    let directExpenses = 0;
    let directEventCount = 0;
    let directCategoryId: string | undefined;

    categoryMap.originalCategories.forEach((item) => {
      if (item.category) {
        if (item.category.par === parentId) {
          // This is a subcategory
          subcategoryData.push({
            name: item.category.nm,
            value: item.value,
            categoryId: item.category.id,
            eventCount: item.eventCount,
          });
        } else if (item.category.id === parentId) {
          // This is the parent category itself (direct expenses)
          directExpenses = item.value;
          directEventCount = item.eventCount;
          directCategoryId = item.category.id;
        }
      }
    });

    // Add direct expenses if any
    if (directExpenses > 0) {
      subcategoryData.push({
        name: `${selectedParentCategory.name} (Direct)`,
        value: directExpenses,
        categoryId: directCategoryId,
        eventCount: directEventCount,
      });
    }

    // Sort by value
    return subcategoryData.sort((a, b) => b.value - a.value);
  }, [selectedParentCategory, categoryMap]);

  // Calculate items data for the selected category or subcategory
  const itemsData = useMemo(() => {
    if (!mergedEvents) return [];

    const targetCategoryId =
      selectedSubcategory?.categoryId || selectedParentCategory?.categoryId;
    if (!targetCategoryId) return [];

    const { startDate, endDate } = getDateRangeForPeriod(
      selectedPeriod,
      DateUtils.toDateAtNoon(new Date()),
      mergedEvents,
      categories,
      periodOffset,
    );

    // Aggregate expenses by item name and count events
    const itemTotals = new Map<string, { value: number; eventCount: number }>();

    mergedEvents
      .filter((event) => {
        const eventDate = event.dueOn;
        const category =
          event.item?.category ||
          categories.find((c) => c.id === event.item?.cat);

        // Check if this event belongs to the selected category or its parent
        const belongsToCategory =
          category?.id === targetCategoryId ||
          (selectedSubcategory &&
            category?.par === selectedParentCategory?.categoryId &&
            category?.id === targetCategoryId);

        return (
          event.sts !== ItemEventStatus.Deleted &&
          belongsToCategory &&
          eventDate >= startDate &&
          eventDate < endDate
        );
      })
      .forEach((event) => {
        const itemName = event.item?.nm || event.displayName || 'Unknown Item';
        const current = itemTotals.get(itemName) || { value: 0, eventCount: 0 };
        itemTotals.set(itemName, {
          value:
            current.value +
            NumberUtils.currencyToMajorUnits(Math.abs(event.amt), currency),
          eventCount: current.eventCount + 1,
        });
      });

    // Convert to array and sort
    return Array.from(itemTotals.entries())
      .map(([name, data]) => ({
        name,
        value: data.value,
        eventCount: data.eventCount,
      }))
      .sort((a, b) => b.value - a.value);
  }, [
    selectedParentCategory,
    selectedSubcategory,
    mergedEvents,
    categories,
    selectedPeriod,
    periodOffset,
    currency,
  ]);

  const handleCategoryClick = (_data: any, index: number) => {
    // On mobile, only navigate if this was a long press or if it's been triggered programmatically
    if (isMobile && !touchStartTime) {
      // This is a programmatic trigger from long press, proceed with navigation
    } else if (isMobile && touchStartTime) {
      // Check if this was a quick tap (less than 250ms)
      const touchDuration = Date.now() - touchStartTime;
      if (touchDuration < 250) {
        // Quick tap - don't navigate, just show tooltip
        setTouchStartTime(null);
        return;
      }
    }

    const clickedCategory = chartData[index];

    if (clickedCategory.category?.id) {
      // Check if this category has subcategories (only relevant when grouped)
      const hasSubcategories =
        groupByParent && categoryMap
          ? categoryMap.categories.some(
              (cat) => cat.par === clickedCategory.category?.id,
            )
          : false;

      setSelectedParentCategory({
        name: clickedCategory.name,
        categoryId: clickedCategory.category.id,
        total: clickedCategory.value,
      });
      setSelectedSubcategory(null);

      // Track if we're skipping subcategories view
      setSkippedSubcategories(!hasSubcategories);

      // If grouped and has subcategories, show subcategories view
      // Otherwise, go directly to items view
      setViewLevel(hasSubcategories ? 'subcategories' : 'items');
    }

    // Clear touch tracking state
    setTouchStartTime(null);
    setPressedIndex(null);
  };

  const handleSubcategoryClick = (_data: any, index: number) => {
    // On mobile, only navigate if this was a long press or if it's been triggered programmatically
    if (isMobile && !touchStartTime) {
      // This is a programmatic trigger from long press, proceed with navigation
    } else if (isMobile && touchStartTime) {
      // Check if this was a quick tap (less than 250ms)
      const touchDuration = Date.now() - touchStartTime;
      if (touchDuration < 250) {
        // Quick tap - don't navigate, just show tooltip
        setTouchStartTime(null);
        return;
      }
    }

    // The drillDownData has the subcategory info
    const subcategory = drillDownData[index];
    if (subcategory && subcategory.value > 0) {
      setSelectedSubcategory({
        name: subcategory.name,
        categoryId:
          subcategory.categoryId || selectedParentCategory?.categoryId,
        total: subcategory.value,
      });
      // Clear the flag since we're coming from subcategories
      setSkippedSubcategories(false);
      setViewLevel('items');
    }

    // Clear touch tracking state
    setTouchStartTime(null);
    setPressedIndex(null);
  };

  // Handle touch/mouse start for long press detection
  const handlePressStart = (
    index: number,
    callback: (data: any, index: number) => void,
  ) => {
    if (!isMobile) {
      // On desktop, immediately execute the callback
      callback(null, index);
      return;
    }

    // On mobile, start tracking the press
    setTouchStartTime(Date.now());
    setPressedIndex(index);

    // Set up long press timer (300ms)
    const timer = setTimeout(() => {
      setTouchStartTime(null); // Clear to indicate programmatic trigger
      callback(null, index);
      setLongPressTimer(null);
    }, 300);

    setLongPressTimer(timer);
  };

  // Handle touch/mouse end
  const handlePressEnd = () => {
    // Clear the long press timer if it hasn't fired yet
    if (longPressTimer) {
      clearTimeout(longPressTimer);
      setLongPressTimer(null);
    }

    // Don't clear touchStartTime here - let the click handler decide what to do
    setPressedIndex(null);
  };

  const handleBackClick = () => {
    if (viewLevel === 'items') {
      if (skippedSubcategories) {
        // Go directly back to main if we skipped subcategories
        setViewLevel('main');
        setSelectedParentCategory(null);
        setSelectedSubcategory(null);
        setSkippedSubcategories(false);
      } else if (drillDownData.length > 0) {
        // Go back to subcategories
        setViewLevel('subcategories');
        setSelectedSubcategory(null);
      } else {
        // Fallback to main
        setViewLevel('main');
        setSelectedParentCategory(null);
        setSelectedSubcategory(null);
      }
    } else {
      // Go back to main
      setViewLevel('main');
      setSelectedParentCategory(null);
      setSelectedSubcategory(null);
      setSkippedSubcategories(false);
    }
  };

  // Removed the label function to prevent fly-in animations
  // Percentages will be shown in tooltip instead

  const CustomTooltip = ({ active, payload }: any) => {
    if (active && payload && payload[0]) {
      const data = payload[0];
      const percentage = ((data.value / totalExpenses) * 100).toFixed(1);

      // Count subcategories or expenses
      let subcategoryCount = 0;
      let hasRealSubcategories = false;
      const eventCount = data.payload.eventCount || 0;

      // If not grouped by parent, use the eventCount directly
      if (!groupByParent && data.payload.eventCount !== undefined) {
        subcategoryCount = data.payload.eventCount;
      } else if (groupByParent && categoryMap && data.payload.categoryId) {
        // Count only subcategories that have expenses
        categoryMap.originalCategories.forEach((item) => {
          if (
            item.category &&
            item.category.par === data.payload.categoryId &&
            item.value > 0
          ) {
            subcategoryCount++;
            hasRealSubcategories = true;
          }
        });

        // Check if there are direct expenses on the parent category
        const hasDirectExpenses = categoryMap.originalCategories.some(
          (item) =>
            item.category?.id === data.payload.categoryId &&
            !item.category?.par &&
            item.value > 0,
        );
        if (hasDirectExpenses && subcategoryCount > 0) {
          subcategoryCount++; // Count direct expenses as an additional "subcategory"
        } else if (hasDirectExpenses && subcategoryCount === 0) {
          // No subcategories, use pre-calculated event count
          subcategoryCount = data.payload.eventCount || 0;
        }
      }

      // Calculate unique items count for better clarity
      let uniqueItemsEstimate = 0;
      if (eventCount > 0 && mergedEvents && data.payload.categoryId) {
        const { startDate, endDate } = getDateRangeForPeriod(
          selectedPeriod,
          DateUtils.toDateAtNoon(new Date()),
          mergedEvents,
          categories,
          periodOffset,
        );

        const uniqueItems = new Set<string>();
        mergedEvents
          .filter((event) => {
            const eventDate = event.dueOn;
            const category =
              event.item?.category ||
              categories.find((c) => c.id === event.item?.cat);
            return (
              event.sts !== ItemEventStatus.Deleted &&
              (category?.id === data.payload.categoryId ||
                category?.par === data.payload.categoryId) &&
              eventDate >= startDate &&
              eventDate < endDate
            );
          })
          .forEach((event) => {
            const itemName =
              event.item?.nm || event.displayName || 'Unknown Item';
            uniqueItems.add(itemName);
          });
        uniqueItemsEstimate = uniqueItems.size;
      }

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
          <p style={{ margin: 0, fontSize: `${scaledFontSizes.tooltip}px` }}>
            {formatCurrency(data.value)} ({percentage}%)
          </p>
          {groupByParent && hasRealSubcategories ? (
            <p
              style={{
                margin: '4px 0 0 0',
                fontSize: `${scaledFontSizes.pieLabel}px`,
                color: 'var(--ion-color-medium)',
              }}
            >
              {subcategoryCount}{' '}
              {subcategoryCount === 1 ? 'subcategory' : 'subcategories'}
            </p>
          ) : eventCount > 0 ? (
            <>
              <p
                style={{
                  margin: '4px 0 0 0',
                  fontSize: `${scaledFontSizes.pieLabel}px`,
                  color: 'var(--ion-color-medium)',
                }}
              >
                {eventCount} {eventCount === 1 ? 'event' : 'events'}
                {uniqueItemsEstimate > 0 &&
                  uniqueItemsEstimate !== eventCount && (
                    <span>
                      {' '}
                      from {uniqueItemsEstimate}{' '}
                      {uniqueItemsEstimate === 1 ? 'item' : 'items'}
                    </span>
                  )}
              </p>
            </>
          ) : null}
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
              Expense Categories
            </h3>
          </div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '12px',
              fontSize: `${scaledFontSizes.summaryValue}px`,
            }}
          >
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-end',
                gap: '2px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <InfoPopover
                  triggerId="group-info-trigger"
                  iconSize={18}
                  content={
                    <div>
                      <div style={{ fontWeight: 600, marginBottom: '8px' }}>
                        Category Grouping
                      </div>
                      <div style={{ marginBottom: '8px' }}>
                        <strong>All Categories:</strong> Shows every category
                        and subcategory as separate slices
                      </div>
                      <div>
                        <strong>Grouped View:</strong> Combines subcategories
                        under their parent category. Click on a parent to see
                        its subcategories.
                      </div>
                    </div>
                  }
                />
                <IonLabel
                  style={{
                    margin: 0,
                    fontSize: `${scaledFontSizes.summaryValue}px`,
                    fontWeight: 500,
                  }}
                >
                  {groupByParent ? 'Grouped' : 'All'}
                </IonLabel>
                <IonToggle
                  checked={groupByParent}
                  onIonChange={(e) => setGroupByParent(e.detail.checked)}
                  style={{
                    '--handle-height': '18px',
                    '--handle-width': '18px',
                    height: '24px',
                  }}
                />
              </div>
              <div
                style={{
                  fontSize: `${scaledFontSizes.summaryLabel}px`,
                  color: 'var(--ion-color-medium)',
                  textAlign: 'right',
                  maxWidth: '150px',
                }}
              >
                {groupByParent
                  ? 'Combining subcategories'
                  : 'Showing all separately'}
              </div>
            </div>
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
              <div style={{ fontWeight: 'bold', color: '#ef4444' }}>
                {formatCurrency(summaryStats.totalExpenses)}
              </div>
              <div
                style={{ fontSize: `${scaledFontSizes.summaryLabel}px`, color: 'var(--ion-color-medium)' }}
              >
                Total Expenses
              </div>
            </div>
            <div>
              <div style={{ fontWeight: 'bold', color: '#3b82f6' }}>
                {summaryStats.categoryCount}
              </div>
              <div
                style={{ fontSize: `${scaledFontSizes.summaryLabel}px`, color: 'var(--ion-color-medium)' }}
              >
                Categories
              </div>
            </div>
            <div>
              <div style={{ fontWeight: 'bold', color: '#10b981' }}>
                {formatCurrency(summaryStats.avgCategory)}
              </div>
              <div
                style={{ fontSize: `${scaledFontSizes.summaryLabel}px`, color: 'var(--ion-color-medium)' }}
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
                  style={{ fontSize: `${scaledFontSizes.summaryLabel}px`, color: 'var(--ion-color-medium)' }}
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
                    No expenses!
                  </p>
                </div>
                <p style={{ margin: '8px 0 0 0', fontSize: `${scaledFontSizes.tooltip}px` }}>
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
                <p style={{ margin: 0, fontSize: `${scaledFontSizes.emptyStateSubtext}px`, fontWeight: 500 }}>
                  No expense data for{' '}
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
          {/* Back button for drill-down views */}
          {viewLevel !== 'main' && (
            <div
              style={{
                display: 'flex',
                justifyContent: 'center',
                marginBottom: '8px',
                marginTop: '8px',
              }}
            >
              <IonButton fill="clear" size="small" onClick={handleBackClick}>
                <IonIcon slot="start" icon={arrowBack} />
                {viewLevel === 'items'
                  ? skippedSubcategories
                    ? 'Back to Categories'
                    : 'Back to Subcategories'
                  : 'Back to Categories'}
              </IonButton>
            </div>
          )}

          {/* Chart container with sliding animation */}
          <div
            style={{
              flex: 1,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              position: 'relative',
              overflow: 'hidden',
              minHeight: isMobile ? '300px' : '400px',
            }}
          >
            {/* Main chart */}
            <div
              style={{
                position: 'absolute',
                width: '100%',
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                transform:
                  viewLevel === 'main' ? 'translateX(0)' : 'translateX(-20%)',
                transition:
                  'transform 0.3s ease-in-out, opacity 0.3s ease-in-out',
                opacity: viewLevel === 'main' ? 1 : 0,
                pointerEvents: viewLevel === 'main' ? 'auto' : 'none',
              }}
            >
              <ChartWrapper>
                <PieChart key={`chart-${fontSize}`}>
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
                    onClick={handleCategoryClick}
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
                          filter:
                            pressedIndex === index ? 'brightness(0.8)' : 'none',
                          transition: 'opacity 0.2s ease, filter 0.1s ease',
                        }}
                        onMouseDown={() =>
                          !isMobile &&
                          handlePressStart(index, handleCategoryClick)
                        }
                        onMouseUp={!isMobile ? handlePressEnd : undefined}
                        onMouseLeave={!isMobile ? handlePressEnd : undefined}
                        onTouchStart={() =>
                          isMobile &&
                          handlePressStart(index, handleCategoryClick)
                        }
                        onTouchEnd={isMobile ? handlePressEnd : undefined}
                        onClick={() =>
                          isMobile && handleCategoryClick(null, index)
                        }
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

            {/* Subcategories chart */}
            <div
              style={{
                position: 'absolute',
                width: '100%',
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                transform:
                  viewLevel === 'subcategories'
                    ? 'translateX(0)'
                    : viewLevel === 'main'
                      ? 'translateX(20%)'
                      : 'translateX(-20%)',
                transition:
                  'transform 0.3s ease-in-out, opacity 0.3s ease-in-out',
                opacity: viewLevel === 'subcategories' ? 1 : 0,
                pointerEvents: viewLevel === 'subcategories' ? 'auto' : 'none',
              }}
            >
              {drillDownData.length > 0 && (
                <ChartWrapper>
                  <PieChart key={`chart-${fontSize}`}>
                    <Pie
                      data={drillDownData}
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
                    >
                      {drillDownData.map((entry, index) => (
                        <Cell
                          key={`subcategory-cell-${index}`}
                          fill={COLORS[index % COLORS.length]}
                          style={{
                            cursor: 'pointer',
                            filter:
                              pressedIndex === index
                                ? 'brightness(0.8)'
                                : 'none',
                            transition: 'filter 0.1s ease',
                          }}
                          onMouseDown={() =>
                            !isMobile &&
                            handlePressStart(index, handleSubcategoryClick)
                          }
                          onMouseUp={!isMobile ? handlePressEnd : undefined}
                          onMouseLeave={!isMobile ? handlePressEnd : undefined}
                          onTouchStart={() =>
                            isMobile &&
                            handlePressStart(index, handleSubcategoryClick)
                          }
                          onTouchEnd={isMobile ? handlePressEnd : undefined}
                          onClick={() =>
                            isMobile && handleSubcategoryClick(entry, index)
                          }
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      content={({ active, payload }) => {
                        if (active && payload && payload[0]) {
                          const data = payload[0];
                          const percentage = selectedParentCategory
                            ? (
                                (data.value / selectedParentCategory.total) *
                                100
                              ).toFixed(1)
                            : '0';

                          // Use pre-calculated event count from the data
                          const itemCount = data.payload.eventCount || 0;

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
                              <p
                                style={{
                                  margin: 0,
                                  fontWeight: 600,
                                  marginBottom: '4px',
                                }}
                              >
                                {data.name}
                              </p>
                              <p style={{ margin: 0, fontSize: `${scaledFontSizes.tooltip}px` }}>
                                {formatCurrency(data.value)} ({percentage}%)
                              </p>
                              {itemCount > 0 && (
                                <p
                                  style={{
                                    margin: '4px 0 0 0',
                                    fontSize: `${scaledFontSizes.pieLabel}px`,
                                    color: 'var(--ion-color-medium)',
                                  }}
                                >
                                  {itemCount}{' '}
                                  {itemCount === 1 ? 'event' : 'events'}
                                </p>
                              )}
                            </div>
                          );
                        }
                        return null;
                      }}
                      wrapperStyle={{ zIndex: 1000 }}
                      animationDuration={0}
                      isAnimationActive={false}
                    />
                  </PieChart>
                </ChartWrapper>
              )}
            </div>

            {/* Items chart */}
            <div
              style={{
                position: 'absolute',
                width: '100%',
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                transform:
                  viewLevel === 'items' ? 'translateX(0)' : 'translateX(20%)',
                transition:
                  'transform 0.3s ease-in-out, opacity 0.3s ease-in-out',
                opacity: viewLevel === 'items' ? 1 : 0,
                pointerEvents: viewLevel === 'items' ? 'auto' : 'none',
              }}
            >
              {itemsData.length > 0 && (
                <ChartWrapper>
                  <PieChart key={`chart-${fontSize}`}>
                    <Pie
                      data={itemsData}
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
                    >
                      {itemsData.map((_entry, index) => (
                        <Cell
                          key={`item-cell-${index}`}
                          fill={COLORS[index % COLORS.length]}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      content={({ active, payload }) => {
                        if (active && payload && payload[0]) {
                          const data = payload[0];
                          const total =
                            selectedSubcategory?.total ||
                            selectedParentCategory?.total ||
                            0;
                          const percentage =
                            total > 0
                              ? ((data.value / total) * 100).toFixed(1)
                              : '0';
                          const eventCount = data.payload.eventCount || 0;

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
                              <p
                                style={{
                                  margin: 0,
                                  fontWeight: 600,
                                  marginBottom: '4px',
                                }}
                              >
                                {data.name}
                              </p>
                              <p style={{ margin: 0, fontSize: `${scaledFontSizes.tooltip}px` }}>
                                {formatCurrency(data.value)} ({percentage}%)
                              </p>
                              {eventCount > 0 && (
                                <p
                                  style={{
                                    margin: '4px 0 0 0',
                                    fontSize: `${scaledFontSizes.pieLabel}px`,
                                    color: 'var(--ion-color-medium)',
                                  }}
                                >
                                  {eventCount}{' '}
                                  {eventCount === 1 ? 'event' : 'events'}
                                </p>
                              )}
                            </div>
                          );
                        }
                        return null;
                      }}
                      wrapperStyle={{ zIndex: 1000 }}
                      animationDuration={0}
                      isAnimationActive={false}
                    />
                  </PieChart>
                </ChartWrapper>
              )}
            </div>
          </div>

          {chartData.length > 0 && viewLevel === 'main' && (
            <>
              {isMobile && groupByParent && (
                <div
                  style={{
                    textAlign: 'center',
                    fontSize: `${scaledFontSizes.summaryLabel}px`,
                    color: 'var(--ion-color-medium)',
                    marginTop: isMobile ? '-20px' : '8px',
                    marginBottom: '4px',
                    fontStyle: 'italic',
                  }}
                >
                  Tap to view details • Press and hold to drill down
                </div>
              )}
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '10px',
                  justifyContent: 'center',
                  marginTop: isMobile ? '2px' : '4px',
                  fontSize: `${scaledFontSizes.pieLabel}px`,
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
                        hoveredIndex === null || hoveredIndex === index
                          ? 1
                          : 0.3,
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
            </>
          )}

          {/* Legend for subcategories view */}
          {drillDownData.length > 0 && viewLevel === 'subcategories' && (
            <>
              {isMobile && (
                <div
                  style={{
                    textAlign: 'center',
                    fontSize: `${scaledFontSizes.summaryLabel}px`,
                    color: 'var(--ion-color-medium)',
                    marginTop: isMobile ? '-20px' : '8px',
                    marginBottom: '4px',
                    fontStyle: 'italic',
                  }}
                >
                  Tap to view details • Press and hold to see items
                </div>
              )}
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '10px',
                  justifyContent: 'center',
                  marginTop: isMobile ? '2px' : '4px',
                  fontSize: `${scaledFontSizes.pieLabel}px`,
                }}
              >
                {drillDownData.map((item, index) => {
                  const percentage = selectedParentCategory
                    ? (
                        (item.value / selectedParentCategory.total) *
                        100
                      ).toFixed(1)
                    : '0';
                  // Check if this represents actual subcategories or just expense groupings
                  const hasRealSubcategories =
                    selectedParentCategory?.categoryId &&
                    categoryMap?.categories.some(
                      (cat) => cat.par === selectedParentCategory.categoryId,
                    );
                  const labelText = hasRealSubcategories
                    ? item.name
                    : `${item.name}`;

                  return (
                    <span
                      key={item.name}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px',
                        cursor: 'pointer',
                      }}
                      onClick={() => handleSubcategoryClick(item, index)}
                    >
                      <span
                        style={{
                          display: 'inline-block',
                          width: '12px',
                          height: '12px',
                          backgroundColor: COLORS[index % COLORS.length],
                          borderRadius: '2px',
                        }}
                      />
                      {labelText} ({percentage}%)
                    </span>
                  );
                })}
              </div>
            </>
          )}

          {/* Legend for items view */}
          {itemsData.length > 0 && viewLevel === 'items' && (
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '10px',
                justifyContent: 'center',
                marginTop: isMobile ? '-15px' : '4px',
                fontSize: `${scaledFontSizes.pieLabel}px`,
              }}
            >
              {itemsData.slice(0, 10).map((item, index) => {
                const total =
                  selectedSubcategory?.total ||
                  selectedParentCategory?.total ||
                  0;
                const percentage =
                  total > 0 ? ((item.value / total) * 100).toFixed(1) : '0';
                return (
                  <span
                    key={item.name}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                    }}
                  >
                    <span
                      style={{
                        display: 'inline-block',
                        width: '12px',
                        height: '12px',
                        backgroundColor: COLORS[index % COLORS.length],
                        borderRadius: '2px',
                      }}
                    />
                    {item.name} ({percentage}%)
                  </span>
                );
              })}
              {itemsData.length > 10 && (
                <span
                  style={{
                    fontStyle: 'italic',
                    color: 'var(--ion-color-medium)',
                  }}
                >
                  +{itemsData.length - 10} more
                </span>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default CategoryBreakdownChart;
