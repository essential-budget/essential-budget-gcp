import React, { useMemo, useState, useEffect, useRef } from 'react';
import { IonSpinner } from '@ionic/react';
import { PeriodType } from './PeriodSelector';
import D3SunburstChart from './D3SunburstChart';
import {
  getDateRangeForPeriod,
  formatDateRange,
  canNavigateToPreviousPeriod,
  canNavigateToNextPeriod,
} from '../../utils/chartUtils';
import { getPeriodDisplayName } from '../../utils/periodUtils';
import {
  ItemEvent,
  ItemEventStatus,
  Category,
  GridItemEvent,
} from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils } from '@my-eb-app/shared';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import { useChartDataWithHistory } from '../../hooks/useChartDataWithHistory';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts, getFontScale } from '@/core/utils/FontScaleUtils';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useTheme } from '@/core/contexts/ThemeContext';

interface CategoryBreakdown3LevelChartProps {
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
  /** Header content rendered at top of legend area (desktop only) */
  legendHeader?: React.ReactNode;
}

// Fallback colors if theme palette is not available
const DEFAULT_COLORS = [
  '#3b82f6', // blue
  '#10b981', // emerald
  '#f59e0b', // amber
  '#ef4444', // red
  '#8b5cf6', // violet
  '#ec4899', // pink
  '#14b8a6', // teal
  '#f97316', // orange
];

// Utility to adjust color brightness (for shading)
const adjustColor = (color: string, percent: number): string => {
  const num = parseInt(color.replace('#', ''), 16);
  const amt = Math.round(2.55 * percent);
  const R = (num >> 16) + amt;
  const G = ((num >> 8) & 0x00ff) + amt;
  const B = (num & 0x0000ff) + amt;
  return `#${(
    0x1000000 +
    (R < 255 ? (R < 1 ? 0 : R) : 255) * 0x10000 +
    (G < 255 ? (G < 1 ? 0 : G) : 255) * 0x100 +
    (B < 255 ? (B < 1 ? 0 : B) : 255)
  )
    .toString(16)
    .slice(1)}`;
};

const CategoryBreakdown3LevelChart: React.FC<
  CategoryBreakdown3LevelChartProps
> = ({
  itemEvents: gridItemEvents,
  categories,
  currency,
  budgetTrackerService,
  selectedPeriod = 'monthly',
  periodOffset = 0,
  onDateRangeChange,
  onNavigationStateChange,
  legendHeader,
}) => {
  // Filter out header events for this chart
  const itemEvents = useMemo(
    () => gridItemEvents.filter((e): e is ItemEvent => !e.header),
    [gridItemEvents],
  );

  const { isMobile } = useApp();
  const { fontSize } = useFontSize();
  const { palette } = useTheme();

  // Use theme palette colors or fallback to defaults
  const colors = palette.pal.length > 0 ? palette.pal : DEFAULT_COLORS;
  const scaledFontSizes = useMemo(() => getScaledChartFonts(fontSize), [fontSize]);
  const containerRef = useRef<HTMLDivElement>(null);
  const setDimensions = useState({ width: 500, height: 500 })[1];

  // Handle container resize for chart dimensions
  useEffect(() => {
    const updateDimensions = () => {
      if (!containerRef.current) return;

      const { width, height } = containerRef.current.getBoundingClientRect();
      if (width > 0 && height > 0) {
        if (isMobile) {
          // Mobile: chart is stacked above legend, so use full width
          const size = Math.min(width, height);
          setDimensions({ width: size, height: size });
        } else {
          // Desktop: chart and legend are side-by-side
          // Account for legend width (300px scaled) + gap (50px)
          const fontScale = getFontScale();
          const legendWidth = Math.round(300 * fontScale);
          const gap = 50;
          const availableWidth = width - legendWidth - gap;

          // Use the smaller of available width or height to keep it square
          const size = Math.min(availableWidth, height);
          setDimensions({ width: size, height: size });
        }
      }
    };

    // Initial measurement
    updateDimensions();

    // Observe container size changes
    const resizeObserver = new ResizeObserver(() => {
      // Use requestAnimationFrame to batch updates and avoid layout thrashing
      requestAnimationFrame(updateDimensions);
    });

    if (containerRef.current) {
      resizeObserver.observe(containerRef.current);
    }

    return () => resizeObserver.disconnect();
  }, [isMobile, fontSize]);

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

  // IMPORTANT: Use itemEvents (not merged) because getDateRangeForPeriod uses income events
  // to determine pay period boundaries. History items would add extra income events from past
  // periods, shifting the calculated boundaries unexpectedly.
  const dateRangeText = useMemo(() => {
    const { startDate, endDate } = getDateRangeForPeriod(
      selectedPeriod,
      DateUtils.toDateAtNoon(new Date()),
      itemEvents,
      categories,
      periodOffset,
    );
    return formatDateRange(startDate, endDate);
  }, [selectedPeriod, itemEvents, categories, periodOffset]);

  useEffect(() => {
    onDateRangeChange?.(dateRangeText);
  }, [dateRangeText, onDateRangeChange]);

  const canNavigatePrevious = useMemo(() => {
    // Filter out header events for navigation check
    const nonHeaderEvents = mergedEvents.filter(
      (e): e is ItemEvent => !e.header,
    );
    return canNavigateToPreviousPeriod(
      nonHeaderEvents,
      selectedPeriod,
      periodOffset,
      categories,
      { dataType: 'expenses' },
    );
  }, [mergedEvents, selectedPeriod, periodOffset, categories]);

  const canNavigateNext = useMemo(() => {
    // Filter out header events for navigation check
    const nonHeaderEvents = mergedEvents.filter(
      (e): e is ItemEvent => !e.header,
    );
    return canNavigateToNextPeriod(
      nonHeaderEvents,
      selectedPeriod,
      periodOffset,
      categories,
      { dataType: 'expenses', checkFutureData: true },
    );
  }, [mergedEvents, selectedPeriod, periodOffset, categories]);

  useEffect(() => {
    onNavigationStateChange?.(canNavigatePrevious, canNavigateNext);
  }, [canNavigatePrevious, canNavigateNext, onNavigationStateChange]);

  // Build hierarchical data for Nivo Sunburst
  // IMPORTANT: Use itemEvents (not merged) for date range - see comment above
  const { sunburstData, summaryStats } = useMemo(() => {
    const { startDate, endDate } = getDateRangeForPeriod(
      selectedPeriod,
      DateUtils.toDateAtNoon(new Date()),
      itemEvents,
      categories,
      periodOffset,
    );

    // Maps for aggregation (in minor units - cents)
    // Ring 1: Top-level categories
    const categoryTotals = new Map<string, number>();
    // Ring 2: Subcategories and category-level items
    const subcategoryTotals = new Map<
      string,
      { value: number; parentId: string }
    >();
    const categoryLevelItems = new Map<
      string,
      { value: number; categoryId: string; itemName: string }
    >();
    // Ring 3: Subcategory-level items
    const subcategoryLevelItems = new Map<
      string,
      { value: number; subcategoryId: string; itemName: string }
    >();

    // Aggregate data in minor units (cents)
    mergedEvents
      .filter((event): event is ItemEvent => {
        // Skip header events
        if (event.header) return false;

        const eventDate = event.payOn;
        const category =
          event.item?.category ||
          categories.find((c) => c.id === event.item?.cat);
        return (
          event.sts !== ItemEventStatus.Deleted &&
          category?.typ === 'E' &&
          eventDate >= startDate &&
          eventDate < endDate
        );
      })
      .forEach((event) => {
        const category =
          event.item?.category ||
          categories.find((c) => c.id === event.item?.cat);
        if (!category) return;

        // Keep amount in minor units (cents) for accurate calculations
        const amountInMinorUnits = Math.abs(event.amt);
        const itemName = event.item?.nm || event.displayName || 'Unknown Item';
        const itemKey = `${category.id}-${itemName}`;

        // Determine if this item belongs to a subcategory or top-level category
        if (category.par) {
          // Item belongs to a subcategory
          const existing = subcategoryLevelItems.get(itemKey) || {
            value: 0,
            subcategoryId: category.id,
            itemName,
          };
          subcategoryLevelItems.set(itemKey, {
            value: existing.value + amountInMinorUnits,
            subcategoryId: category.id,
            itemName,
          });

          // Aggregate subcategory total
          const existingSubcat = subcategoryTotals.get(category.id) || {
            value: 0,
            parentId: category.par,
          };
          subcategoryTotals.set(category.id, {
            value: existingSubcat.value + amountInMinorUnits,
            parentId: category.par,
          });

          // Aggregate to parent category
          categoryTotals.set(
            category.par,
            (categoryTotals.get(category.par) || 0) + amountInMinorUnits,
          );
        } else {
          // Item belongs directly to a top-level category
          const existing = categoryLevelItems.get(itemKey) || {
            value: 0,
            categoryId: category.id,
            itemName,
          };
          categoryLevelItems.set(itemKey, {
            value: existing.value + amountInMinorUnits,
            categoryId: category.id,
            itemName,
          });

          // Aggregate to category
          categoryTotals.set(
            category.id,
            (categoryTotals.get(category.id) || 0) + amountInMinorUnits,
          );
        }
      });

    const totalExpensesInMinorUnits = Array.from(
      categoryTotals.values(),
    ).reduce((sum, val) => sum + val, 0);

    // Build hierarchical tree structure for D3 Sunburst
    const categoryEntries = Array.from(categoryTotals.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([catId], index) => {
        const cat = categories.find((c) => c.id === catId);
        const baseColor = colors[index % colors.length];

        // Get subcategories for this category
        const subcatsForThisCategory = Array.from(subcategoryTotals.entries())
          .filter(([_, data]) => data.parentId === catId)
          .sort((a, b) => b[1].value - a[1].value);

        // Get category-level items
        const categoryItems = Array.from(categoryLevelItems.entries())
          .filter(([_, data]) => data.categoryId === catId)
          .sort((a, b) => b[1].value - a[1].value);

        const children: any[] = [];

        // Add subcategories as children
        subcatsForThisCategory.forEach(([subcatId]) => {
          const subcat = categories.find((c) => c.id === subcatId);
          const subcatColor = adjustColor(baseColor, 20);

          // Get items for this subcategory
          const subcatItems = Array.from(subcategoryLevelItems.entries())
            .filter(([_, itemData]) => itemData.subcategoryId === subcatId)
            .sort((a, b) => b[1].value - a[1].value);

          const subcatChildren = subcatItems.map(([itemKey, itemData]) => ({
            id: `item-${itemKey}`,
            name: itemData.itemName,
            value: itemData.value,
            color: adjustColor(subcatColor, 20),
          }));

          children.push({
            id: `cat-${subcatId}`,
            name: subcat?.nm || 'Unknown',
            color: subcatColor,
            children: subcatChildren.length > 0 ? subcatChildren : undefined,
          });
        });

        // Add category-level items as children
        categoryItems.forEach(([itemKey, itemData]) => {
          children.push({
            id: `item-${itemKey}`,
            name: itemData.itemName,
            value: itemData.value,
            color: adjustColor(baseColor, 20),
          });
        });

        return {
          id: `cat-${catId}`,
          name: cat?.nm || 'Unknown',
          color: baseColor,
          children: children.length > 0 ? children : undefined,
        };
      });

    const sunburstRoot = {
      id: 'root',
      name: 'Expenses',
      color: 'transparent',
      children: categoryEntries,
    };

    const avgCategoryInMinorUnits =
      categoryEntries.length > 0
        ? totalExpensesInMinorUnits / categoryEntries.length
        : 0;
    const topCategory = categoryEntries.length > 0 ? categoryEntries[0] : null;

    return {
      sunburstData: sunburstRoot,
      summaryStats: {
        totalExpensesInMinorUnits,
        avgCategoryInMinorUnits,
        topCategory,
        categoryCount: categoryEntries.length,
      },
    };
  }, [
    mergedEvents,
    categories,
    currency,
    selectedPeriod,
    periodOffset,
    colors,
    itemEvents,
  ]);

  // Use NumberUtils.formatCurrency which converts minor units to major units and formats
  const formatCurrency = (valueInMinorUnits: number) => {
    return NumberUtils.formatCurrency(valueInMinorUnits, currency);
  };

  if (isLoadingHistory) {
    return (
      <div
        style={{
          position: 'relative',
          flex: '1 1 auto',
          minHeight: '200px',
        }}
      >
        <div
          style={{
            position: 'absolute',
            left: '50%',
            top: '50%',
            transform: 'translate(-50%, -50%)',
          }}
        >
          <IonSpinner
            name="lines-sharp-small"
            style={{ transform: 'scale(2)' }}
          />
        </div>
      </div>
    );
  }

  if (error) {
    console.error('Chart history error:', error);
  }

  // IMPORTANT: Use itemEvents (not merged) for date range - see comment at top of useMemo
  const today = DateUtils.toDateAtNoon(new Date());
  const { startDate, endDate } = getDateRangeForPeriod(
    selectedPeriod,
    today,
    itemEvents,
    categories,
    periodOffset,
  );
  const isCurrentPeriod = today >= startDate && today < endDate;
  const hasData =
    sunburstData && sunburstData.children && sunburstData.children.length > 0;

  return (
    <div
      ref={containerRef}
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        flex: '1 1 auto',
        minHeight: 0,
      }}
    >
      {!hasData ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flex: 1,
            color: 'var(--ion-color-medium)',
          }}
        >
          <div style={{ textAlign: 'center' }}>
            <p
              style={{
                margin: 0,
                fontSize: `${scaledFontSizes.emptyStateSubtext}px`,
                fontWeight: 500,
              }}
            >
              No expense data for{' '}
              {getPeriodDisplayName(
                selectedPeriod,
                startDate,
                endDate,
                isCurrentPeriod,
              )}
            </p>
          </div>
        </div>
      ) : (
        <D3SunburstChart
          data={sunburstData}
          formatValue={(value) => formatCurrency(value)}
          legendTitle="Total Expenses"
          legendValue={formatCurrency(summaryStats.totalExpensesInMinorUnits)}
          chartStyle={isMobile ? undefined : { paddingRight: '16px' }}
          legendHeader={legendHeader}
        />
      )}
    </div>
  );
};

export default CategoryBreakdown3LevelChart;
