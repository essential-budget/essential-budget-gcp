import React, {
  useMemo,
  useState,
  useEffect,
  useRef,
  useCallback,
  forwardRef,
  useImperativeHandle,
} from 'react';
import {
  IonSpinner,
  IonItem,
  IonLabel,
  IonList,
  IonListHeader,
} from '@ionic/react';
import { refreshOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { EBToggle } from '@/core/components/EBToggle';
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
  Account,
  Item,
} from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils } from '@my-eb-app/shared';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import { useChartDataWithHistory } from '../../hooks/useChartDataWithHistory';
import { useHistoryDateRange } from '../../hooks/useHistoryDateRange';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts, getFontScale } from '@/core/utils/FontScaleUtils';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useTheme } from '@/core/contexts/ThemeContext';
import { StorageUtils } from '@/core/utils/StorageUtils';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import AccountEditModal from '@/features/budget-tracker/accounts-mgmt/components/AccountEditModal';
import CategoryEditModal from '@/features/budget-tracker/categories-mgmt/components/CategoryEditModal';
import ItemEditModal from '@/features/budget-tracker/items-mgmt/components/ItemEditModal';
import ItemEventEditModal from '@/features/budget-tracker/planner/components/ItemEventEditModal';
import HistoryViewModal from '@/features/budget-tracker/history/components/HistoryViewModal';
import type { TreeLegendItem } from './d3/TreeLegend';
import { useChartZoom } from '../../hooks/useChartZoom';
import { ZoomControls } from './ZoomControls';

/** Selection type for Sunburst nodes */
export type SunburstSelectionType =
  | 'account'
  | 'category'
  | 'subcategory'
  | 'item'
  | 'event';

export interface SunburstSelection {
  type: SunburstSelectionType;
  id: string;
  nodeId: string;
  legendId?: string;
  entity: Account | Category | Item | ItemEvent;
  fromHistory?: boolean;
}

interface CategoryBreakdown3LevelChartProps {
  itemEvents: GridItemEvent[];
  categories: Category[];
  accounts: Account[];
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
  /** Callback to register settings click handler with toolbar */
  onToolbarSettingsClick?: (handler: (() => void) | null) => void;
  /** Callback when selection changes */
  onSelectionChange?: (selection: SunburstSelection | null) => void;
  /** Callback when history loading state changes */
  onLoadingStateChange?: (isLoading: boolean) => void;
}

/** Handle for imperative actions on the chart */
export interface CategoryBreakdown3LevelChartHandle {
  /** Clear the current selection */
  deselect: () => void;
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

// Format event date for display
const formatEventDate = (date: Date): string => {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
  }).format(date);
};

const CategoryBreakdown3LevelChart = forwardRef<
  CategoryBreakdown3LevelChartHandle,
  CategoryBreakdown3LevelChartProps
>(
  (
    {
      itemEvents: gridItemEvents,
      categories,
      accounts,
      currency,
      budgetTrackerService,
      selectedPeriod = 'monthly',
      periodOffset = 0,
      onDateRangeChange,
      onNavigationStateChange,
      legendHeader,
      onToolbarSettingsClick,
      onSelectionChange,
      onLoadingStateChange,
    },
    ref,
  ) => {
    // Filter out header events for this chart
    const itemEvents = useMemo(
      () => gridItemEvents.filter((e): e is ItemEvent => !e.header),
      [gridItemEvents],
    );

    const { isMobile } = useApp();
    const { fontSize } = useFontSize();
    const { palette, isDark } = useTheme();

    // Use theme palette colors or fallback to defaults
    const colors = palette.pal.length > 0 ? palette.pal : DEFAULT_COLORS;

    // Color adjustment direction based on theme
    // Light mode: lighten outer rings, Dark mode: darken outer rings
    const colorDir = isDark ? -1 : 1;
    const scaledFontSizes = useMemo(
      () => getScaledChartFonts(fontSize),
      [fontSize],
    );
    const containerRef = useRef<HTMLDivElement>(null);

    // Zoom functionality
    const {
      zoomLevel,
      resetZoom,
      zoomIn,
      zoomOut,
      canZoomIn,
      canZoomOut,
      isDefaultZoom,
      containerRef: zoomContainerRef,
    } = useChartZoom();
    const setDimensions = useState({ width: 500, height: 500 })[1];

    // Settings state
    const [isSettingsOpen, setIsSettingsOpen] = useState(false);
    const [showIndividualEvents, setShowIndividualEvents] = useState(true);
    const [hiddenAccountIds, setHiddenAccountIds] = useState<string[]>([]);
    const [displayLevels, setDisplayLevels] = useState({
      accounts: true,
      categories: true,
      subcategories: true,
      items: true,
    });
    const [isSettingsLoaded, setIsSettingsLoaded] = useState(false);

    // Refresh key to force chart rebuild after edits
    const [refreshKey, setRefreshKey] = useState(0);

    // Selection state
    const [selectedNode, setSelectedNode] = useState<SunburstSelection | null>(
      null,
    );

    // Edit modal state
    const [editingAccount, setEditingAccount] = useState<Account | null>(null);
    const [editingCategory, setEditingCategory] = useState<Category | null>(
      null,
    );
    const [editingItem, setEditingItem] = useState<Item | null>(null);
    const [editingItemEvent, setEditingItemEvent] = useState<ItemEvent | null>(
      null,
    );
    const [viewingHistoryEventId, setViewingHistoryEventId] = useState<
      string | null
    >(null);

    // Full items list with schedules (for editing)
    const [fullItems, setFullItems] = useState<Item[]>([]);

    // Expose deselect method via ref
    useImperativeHandle(
      ref,
      () => ({
        deselect: () => {
          setSelectedNode(null);
          onSelectionChange?.(null);
        },
      }),
      [onSelectionChange],
    );

    // Load saved settings on mount
    useEffect(() => {
      const loadSettings = async () => {
        const saved = await StorageUtils.getSunburstSettings();
        if (saved) {
          if (saved.showIndividualEvents !== undefined) {
            setShowIndividualEvents(saved.showIndividualEvents);
          }
          if (saved.hiddenAccountIds) {
            setHiddenAccountIds(saved.hiddenAccountIds);
          }
          if (saved.displayLevels) {
            setDisplayLevels((prev) => ({ ...prev, ...saved.displayLevels }));
          }
        }
        setIsSettingsLoaded(true);
      };
      loadSettings();
    }, []);

    // Save settings when they change
    useEffect(() => {
      if (!isSettingsLoaded) return;
      StorageUtils.saveSunburstSettings({
        showIndividualEvents,
        hiddenAccountIds,
        displayLevels,
      });
    }, [
      showIndividualEvents,
      hiddenAccountIds,
      displayLevels,
      isSettingsLoaded,
    ]);

    // Subscribe to full items list (with schedules) for editing
    useEffect(() => {
      const subscription = budgetTrackerService.items$.subscribe((items) => {
        setFullItems(items || []);
      });
      return () => subscription.unsubscribe();
    }, [budgetTrackerService]);

    // Register settings click handler with toolbar
    useEffect(() => {
      onToolbarSettingsClick?.(() => () => setIsSettingsOpen(true));
      return () => {
        onToolbarSettingsClick?.(() => null);
      };
    }, [onToolbarSettingsClick]);

    // Clear selection when period or offset changes
    useEffect(() => {
      setSelectedNode(null);
      onSelectionChange?.(null);
    }, [selectedPeriod, periodOffset, onSelectionChange]);

    // Get history data and loading state (must be before ResizeObserver effect that depends on isLoadingYears)
    const {
      events: mergedEvents,
      historyItems,
      error,
      // Year-based loading state for cache
      isLoadingYears,
      loadingYearsMessage,
      loadingYearsError,
    } = useChartDataWithHistory(
      itemEvents,
      selectedPeriod,
      periodOffset,
      categories,
      budgetTrackerService,
      accounts,
    );

    // Fetch history date range for navigation bounds (once per budget)
    // Also updates locally if historyItems contains an earlier date than what was fetched
    const { earliestHistoryDate } = useHistoryDateRange(
      budgetTrackerService,
      historyItems,
    );

    // Handle container resize for chart dimensions
    // NOTE: isLoadingYears is in dependencies so ResizeObserver re-attaches when loading completes.
    // Without this, the observer would never attach if loading is true on mount
    // (because containerRef.current would be null - only the spinner is rendered).
    useEffect(() => {
      const updateDimensions = () => {
        if (!containerRef.current) return;

        const { width, height } = containerRef.current.getBoundingClientRect();
        if (width > 0 && height > 0) {
          if (isMobile) {
            const size = Math.min(width, height);
            setDimensions({ width: size, height: size });
          } else {
            const fontScale = getFontScale();
            const legendWidth = Math.round(300 * fontScale);
            const gap = 50;
            const availableWidth = width - legendWidth - gap;
            const size = Math.min(availableWidth, height);
            setDimensions({ width: size, height: size });
          }
        }
      };

      updateDimensions();

      const resizeObserver = new ResizeObserver(() => {
        requestAnimationFrame(updateDimensions);
      });

      if (containerRef.current) {
        resizeObserver.observe(containerRef.current);
      }

      return () => resizeObserver.disconnect();
    }, [isMobile, fontSize, isLoadingYears]);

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

    // Notify parent of loading state changes
    useEffect(() => {
      onLoadingStateChange?.(isLoadingYears);
    }, [isLoadingYears, onLoadingStateChange]);

    const canNavigatePrevious = useMemo(() => {
      const nonHeaderEvents = mergedEvents.filter(
        (e): e is ItemEvent => !e.header,
      );
      return canNavigateToPreviousPeriod(
        nonHeaderEvents,
        selectedPeriod,
        periodOffset,
        categories,
        { dataType: 'expenses' },
        nonHeaderEvents, // Also pass as dataEvents to check for actual data
        undefined, // payPeriodIncomeDates - not needed for expenses chart
        earliestHistoryDate,
      );
    }, [
      mergedEvents,
      selectedPeriod,
      periodOffset,
      categories,
      earliestHistoryDate,
    ]);

    const canNavigateNext = useMemo(() => {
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

    // Build hierarchical data for D3 Sunburst with events support
    // Hierarchy: Account → Category → Subcategory → Item → Event
    const { sunburstData, summaryStats } = useMemo(() => {
      const { startDate, endDate } = getDateRangeForPeriod(
        selectedPeriod,
        DateUtils.toDateAtNoon(new Date()),
        itemEvents,
        categories,
        periodOffset,
      );

      // Nested structure: Account → Category → Subcategory → Item → Events
      type ItemData = {
        value: number;
        itemName: string;
        itemId?: string;
        events: ItemEvent[];
        subcategoryId?: string;
        categoryId: string;
      };
      type SubcategoryData = {
        value: number;
        parentCategoryId: string;
        items: Map<string, ItemData>;
      };
      type CategoryData = {
        value: number;
        subcategories: Map<string, SubcategoryData>;
        items: Map<string, ItemData>; // Items directly under category (no subcategory)
      };
      type AccountData = {
        value: number;
        accountName: string;
        categories: Map<string, CategoryData>;
      };

      const accountsMap = new Map<string, AccountData>();

      // Filter and process events
      const filteredEvents = mergedEvents.filter(
        (event): event is ItemEvent => {
          if (event.header) return false;
          const eventDate = event.payOn;
          const category =
            event.item?.category ||
            categories.find((c) => c.id === event.item?.cat);
          const accountId =
            event.item?.account?.id || event.item?.act || 'unknown';
          return (
            event.sts !== ItemEventStatus.Deleted &&
            category?.typ === 'E' &&
            eventDate >= startDate &&
            eventDate < endDate &&
            !hiddenAccountIds.includes(accountId)
          );
        },
      );

      filteredEvents.forEach((event) => {
        const category =
          event.item?.category ||
          categories.find((c) => c.id === event.item?.cat);
        if (!category) return;

        // Sunburst aggregates spending per category — period-aggregation
        // amount per ItemEventSchema. effAmt = actuals for resolved
        // events, max(budget, actuals) for unresolved tracking with txs.
        const amountInMinorUnits = Math.abs(event.effAmt);
        const accountId =
          event.item?.account?.id || event.item?.act || 'unknown';
        const accountName =
          event.item?.account?.nm ||
          accounts.find((a) => a.id === accountId)?.nm ||
          'Unknown Account';
        const currentItem = event.item?.id
          ? fullItems.find((i) => i.id === event.item?.id)
          : null;
        const itemName =
          currentItem?.nm ||
          event.item?.nm ||
          event.displayName ||
          'Unknown Item';

        // Get or create account
        if (!accountsMap.has(accountId)) {
          accountsMap.set(accountId, {
            value: 0,
            accountName,
            categories: new Map(),
          });
        }
        const accountData = accountsMap.get(accountId)!;
        accountData.value += amountInMinorUnits;

        // Determine parent category ID (for subcategories, use the parent; otherwise, the category itself)
        const parentCategoryId = category.par || category.id;
        const isSubcategory = !!category.par;

        // Get or create category under this account
        if (!accountData.categories.has(parentCategoryId)) {
          accountData.categories.set(parentCategoryId, {
            value: 0,
            subcategories: new Map(),
            items: new Map(),
          });
        }
        const categoryData = accountData.categories.get(parentCategoryId)!;
        categoryData.value += amountInMinorUnits;

        // Item key includes account to keep items separate per account
        const itemKey = `${accountId}-${category.id}-${event.item?.id || itemName}`;

        if (isSubcategory) {
          // Get or create subcategory
          if (!categoryData.subcategories.has(category.id)) {
            categoryData.subcategories.set(category.id, {
              value: 0,
              parentCategoryId,
              items: new Map(),
            });
          }
          const subcategoryData = categoryData.subcategories.get(category.id)!;
          subcategoryData.value += amountInMinorUnits;

          // Get or create item under subcategory
          if (!subcategoryData.items.has(itemKey)) {
            subcategoryData.items.set(itemKey, {
              value: 0,
              itemName,
              itemId: event.item?.id,
              events: [],
              subcategoryId: category.id,
              categoryId: parentCategoryId,
            });
          }
          const itemData = subcategoryData.items.get(itemKey)!;
          itemData.value += amountInMinorUnits;
          // Deduplicate events - include schId to distinguish one-time schedules (all have pos=1)
          const eventKey = event.schId
            ? `${event.item?.id}_${event.schId}_${event.pos}`
            : `${event.item?.id}_${event.pos}`;
          const isDuplicate = itemData.events.some((e) => {
            const eKey = e.schId
              ? `${e.item?.id}_${e.schId}_${e.pos}`
              : `${e.item?.id}_${e.pos}`;
            return eKey === eventKey;
          });
          if (!isDuplicate) {
            itemData.events.push(event);
          }
        } else {
          // Get or create item directly under category
          if (!categoryData.items.has(itemKey)) {
            categoryData.items.set(itemKey, {
              value: 0,
              itemName,
              itemId: event.item?.id,
              events: [],
              categoryId: category.id,
            });
          }
          const itemData = categoryData.items.get(itemKey)!;
          itemData.value += amountInMinorUnits;
          // Deduplicate events - include schId to distinguish one-time schedules (all have pos=1)
          const eventKey = event.schId
            ? `${event.item?.id}_${event.schId}_${event.pos}`
            : `${event.item?.id}_${event.pos}`;
          const isDuplicate = itemData.events.some((e) => {
            const eKey = e.schId
              ? `${e.item?.id}_${e.schId}_${e.pos}`
              : `${e.item?.id}_${e.pos}`;
            return eKey === eventKey;
          });
          if (!isDuplicate) {
            itemData.events.push(event);
          }
        }
      });

      const totalExpensesInMinorUnits = Array.from(accountsMap.values()).reduce(
        (sum, acc) => sum + acc.value,
        0,
      );

      // Build hierarchical tree structure: Account → Category → Subcategory → Item → Event
      // Use a global category color index so each category gets a unique color from the palette
      // (like the sankey chart does), rather than deriving from account colors
      let globalCategoryColorIndex = 0;
      let accountColorIndex = 0;
      const accountEntries = Array.from(accountsMap.entries())
        .sort((a, b) => a[1].accountName.localeCompare(b[1].accountName))
        .map(([accountId, accountData]) => {
          const account = accounts.find((a) => a.id === accountId);
          const accountColor = colors[accountColorIndex % colors.length];
          accountColorIndex++;

          // Build category children for this account
          const categoryChildren = Array.from(accountData.categories.entries())
            .sort((a, b) => b[1].value - a[1].value)
            .map(([catId, categoryData]) => {
              const cat = categories.find((c) => c.id === catId);
              // Each category gets its own color from the full palette
              const categoryColor =
                colors[globalCategoryColorIndex % colors.length];
              globalCategoryColorIndex++;

              const categoryChildren: any[] = [];

              // Add subcategories
              Array.from(categoryData.subcategories.entries())
                .sort((a, b) => b[1].value - a[1].value)
                .forEach(([subcatId, subcatData]) => {
                  const subcat = categories.find((c) => c.id === subcatId);
                  const subcatColor = adjustColor(categoryColor, colorDir * 10);
                  const subcatIdPrefix = `${accountId}__${catId}__${subcatId}`;

                  // Build item children for subcategory
                  const subcatItemChildren = Array.from(
                    subcatData.items.entries(),
                  )
                    .sort((a, b) => b[1].value - a[1].value)
                    .map(([itemKey, itemData]) => {
                      const itemEntity =
                        itemData.events[0]?.item ||
                        fullItems.find((i) => i.id === itemData.itemId);
                      const itemColor = adjustColor(subcatColor, colorDir * 12);
                      const itemIdPrefix = `${subcatIdPrefix}__item__${itemKey}`;

                      const itemNode: any = {
                        id: itemIdPrefix,
                        name: itemData.itemName,
                        value: showIndividualEvents
                          ? undefined
                          : itemData.value,
                        color: itemColor,
                        entityType: 'item' as const,
                        entity: itemEntity,
                      };

                      if (showIndividualEvents && itemData.events.length > 0) {
                        itemNode.children = itemData.events
                          .sort((a, b) => a.payOn.getTime() - b.payOn.getTime())
                          .map((event) => {
                            const freshItem = fullItems.find(
                              (i) => i.id === event.item?.id,
                            );
                            const updatedEvent = freshItem
                              ? { ...event, item: freshItem }
                              : event;
                            // When items are hidden, include item name: "ItemName: Date"
                            const isPaid =
                              event.sts === ItemEventStatus.Paid ||
                              event.sts === ItemEventStatus.Resolved;
                            const eventName = displayLevels.items
                              ? `${formatEventDate(event.payOn)}${isPaid ? ' ✓' : ''}`
                              : `${itemData.itemName}: ${formatEventDate(event.payOn)}${isPaid ? ' ✓' : ''}`;
                            return {
                              id: `${itemIdPrefix}__event__${event.id}`,
                              name: eventName,
                              value: Math.abs(event.effAmt),
                              color: adjustColor(itemColor, colorDir * 10),
                              fromHistory: event.fromHistory,
                              entityType: 'event' as const,
                              entity: updatedEvent,
                            };
                          });
                      }

                      return itemNode;
                    });

                  categoryChildren.push({
                    id: subcatIdPrefix,
                    name: subcat?.nm || 'Unknown',
                    color: subcatColor,
                    entityType: 'subcategory' as const,
                    entity: subcat,
                    children:
                      subcatItemChildren.length > 0
                        ? subcatItemChildren
                        : undefined,
                  });
                });

              // Add category-level items (no subcategory)
              const catIdPrefix = `${accountId}__${catId}`;
              Array.from(categoryData.items.entries())
                .sort((a, b) => b[1].value - a[1].value)
                .forEach(([itemKey, itemData]) => {
                  const itemEntity =
                    itemData.events[0]?.item ||
                    fullItems.find((i) => i.id === itemData.itemId);
                  const itemColor = adjustColor(categoryColor, colorDir * 15);
                  const itemIdPrefix = `${catIdPrefix}__item__${itemKey}`;

                  const itemNode: any = {
                    id: itemIdPrefix,
                    name: itemData.itemName,
                    value: showIndividualEvents ? undefined : itemData.value,
                    color: itemColor,
                    entityType: 'item' as const,
                    entity: itemEntity,
                  };

                  if (showIndividualEvents && itemData.events.length > 0) {
                    itemNode.children = itemData.events
                      .sort((a, b) => a.payOn.getTime() - b.payOn.getTime())
                      .map((event) => {
                        const freshItem = fullItems.find(
                          (i) => i.id === event.item?.id,
                        );
                        const updatedEvent = freshItem
                          ? { ...event, item: freshItem }
                          : event;
                        // When items are hidden, include item name: "ItemName: Date"
                        const isPaid =
                          event.sts === ItemEventStatus.Paid ||
                          event.sts === ItemEventStatus.Resolved;
                        const eventName = displayLevels.items
                          ? `${formatEventDate(event.payOn)}${isPaid ? ' ✓' : ''}`
                          : `${itemData.itemName}: ${formatEventDate(event.payOn)}${isPaid ? ' ✓' : ''}`;
                        return {
                          id: `${itemIdPrefix}__event__${event.id}`,
                          name: eventName,
                          value: Math.abs(event.effAmt),
                          color: adjustColor(itemColor, colorDir * 10),
                          fromHistory: event.fromHistory,
                          entityType: 'event' as const,
                          entity: updatedEvent,
                        };
                      });
                  }

                  categoryChildren.push(itemNode);
                });

              return {
                id: catIdPrefix,
                name: cat?.nm || 'Unknown',
                color: categoryColor,
                entityType: 'category' as const,
                entity: cat,
                children:
                  categoryChildren.length > 0 ? categoryChildren : undefined,
              };
            });

          return {
            id: `account-${accountId}`,
            name: accountData.accountName,
            color: accountColor,
            entityType: 'account' as const,
            entity: account,
            children:
              categoryChildren.length > 0 ? categoryChildren : undefined,
          };
        });

      // Helper to flatten children when a level is hidden
      const flattenChildren = (nodes: any[]): any[] => {
        return nodes.flatMap((node) => node.children || [node]);
      };

      // Apply display level settings to build final hierarchy
      let rootChildren = accountEntries;

      // If accounts level is hidden, flatten to show categories directly
      if (!displayLevels.accounts) {
        rootChildren = flattenChildren(rootChildren);
      }

      // If categories level is hidden, flatten to show subcategories/items
      if (!displayLevels.categories) {
        rootChildren = rootChildren.map((node) => ({
          ...node,
          children: node.children ? flattenChildren(node.children) : undefined,
        }));
      }

      // If subcategories level is hidden, flatten subcategory children into their parent category
      if (!displayLevels.subcategories) {
        const flattenSubcategoriesInCategory = (
          categoryChildren: any[],
        ): any[] => {
          return categoryChildren.flatMap((child) => {
            if (child.entityType === 'subcategory') {
              return child.children || [];
            }
            return [child];
          });
        };
        // Apply to each category's children (subcategories are children of categories)
        const processNode = (node: any): any => {
          if (!node.children) return node;
          if (node.entityType === 'category') {
            // Flatten subcategories within this category
            return {
              ...node,
              children: flattenSubcategoriesInCategory(node.children),
            };
          }
          // Recurse into accounts to find categories
          return {
            ...node,
            children: node.children.map(processNode),
          };
        };
        rootChildren = rootChildren.map(processNode);
      }

      // If items level is hidden, flatten item children (events) into their parent
      if (!displayLevels.items) {
        const flattenItems = (children: any[]): any[] => {
          return children.flatMap((child) => {
            if (child.entityType === 'item' && child.children) {
              return child.children;
            }
            if (child.entityType === 'item') {
              // Item with no event children - convert to event-like leaf
              return [
                {
                  ...child,
                  entityType: 'event' as const,
                  value: child.value || 0,
                },
              ];
            }
            // Recursively handle nested structures (categories, subcategories)
            if (child.children) {
              return [
                {
                  ...child,
                  children: flattenItems(child.children),
                },
              ];
            }
            return [child];
          });
        };
        rootChildren = rootChildren.map((node) => ({
          ...node,
          children: node.children ? flattenItems(node.children) : undefined,
        }));
      }

      const sunburstRoot = {
        id: 'root',
        name: 'Expenses',
        color: 'transparent',
        children: rootChildren,
      };

      const avgCategoryInMinorUnits =
        accountEntries.length > 0
          ? totalExpensesInMinorUnits / accountEntries.length
          : 0;
      const topCategory = accountEntries.length > 0 ? accountEntries[0] : null;

      return {
        sunburstData: sunburstRoot,
        summaryStats: {
          totalExpensesInMinorUnits,
          avgCategoryInMinorUnits,
          topCategory,
          categoryCount: accountEntries.length,
        },
      };
    }, [
      mergedEvents,
      categories,
      accounts,
      selectedPeriod,
      periodOffset,
      colors,
      colorDir,
      itemEvents,
      showIndividualEvents,
      hiddenAccountIds,
      displayLevels,
      fullItems,
      refreshKey,
    ]);

    // Sync selection entity with current sunburst data when data changes
    // This ensures that when user clicks "paid" button, the toggle logic
    // uses the current status (not the stale status from when event was first selected)
    useEffect(() => {
      if (!selectedNode?.nodeId) return;

      // Recursively find node by ID in the sunburst tree
      const findNodeInTree = (node: any, targetId: string): any => {
        if (node.id === targetId) return node;
        if (node.children) {
          for (const child of node.children) {
            const found = findNodeInTree(child, targetId);
            if (found) return found;
          }
        }
        return null;
      };

      const currentNode = findNodeInTree(sunburstData, selectedNode.nodeId);
      if (!currentNode?.entity) return;

      const currentEntity = currentNode.entity as ItemEvent;

      // Use functional update to avoid race conditions if user selects
      // a different node while this effect is pending
      setSelectedNode((prev) => {
        if (!prev) return prev;
        // If user selected a different node, don't overwrite their selection
        if (prev.nodeId !== selectedNode.nodeId) return prev;

        const prevEntity = prev.entity as ItemEvent;

        // Check if key properties changed that would affect toolbar operations
        if (
          currentEntity.sts !== prevEntity?.sts ||
          currentEntity.amt !== prevEntity?.amt ||
          currentEntity.payOn?.getTime() !== prevEntity?.payOn?.getTime()
        ) {
          const updatedSelection: SunburstSelection = {
            ...prev,
            entity: currentEntity,
          };
          // Mark for parent notification (handled in separate effect)
          pendingEntitySyncRef.current = updatedSelection;
          return updatedSelection;
        }
        return prev;
      });
    }, [sunburstData, selectedNode?.nodeId]);

    // Track pending entity sync notification - set by sync effect, cleared after notification
    const pendingEntitySyncRef = useRef<SunburstSelection | null>(null);

    // Notify parent when selection entity is synced (not on regular clicks, which already notify)
    useEffect(() => {
      if (pendingEntitySyncRef.current) {
        onSelectionChange?.(pendingEntitySyncRef.current);
        pendingEntitySyncRef.current = null;
      }
    }, [selectedNode, onSelectionChange]);

    // Stable identity (R-H3): this is a dependency of D3SunburstChart's main
    // draw effect, which begins with a full selectAll('*').remove(). As an
    // inline closure it forced a complete sunburst wipe-and-rebuild on every
    // parent re-render (tooltips, SSE-driven state, resolved counts).
    const formatCurrency = useCallback(
      (valueInMinorUnits: number) => {
        return NumberUtils.formatCurrency(valueInMinorUnits, currency);
      },
      [currency],
    );

    // Handle segment click (selection)
    const handleSegmentClick = useCallback(
      (node: any) => {
        if (!node.entityType || node.id === 'root') {
          setSelectedNode(null);
          onSelectionChange?.(null);
          return;
        }

        const selection: SunburstSelection = {
          type: node.entityType,
          id: node.entity?.id || node.id,
          nodeId: node.id,
          legendId: node.id,
          entity: node.entity,
          fromHistory: node.fromHistory,
        };

        setSelectedNode(selection);
        onSelectionChange?.(selection);
      },
      [onSelectionChange],
    );

    // Handle segment double-click (editing)
    const handleSegmentDoubleClick = useCallback(
      (node: any) => {
        if (!node.entityType || node.id === 'root') return;

        // Explicitly set selection before opening modal
        // This ensures the slice stays highlighted regardless of whether
        // the click event fired (iOS double-tap cancels the single-tap click)
        const selection: SunburstSelection = {
          type: node.entityType,
          id: node.entity?.id || node.id,
          nodeId: node.id,
          legendId: node.id,
          entity: node.entity,
          fromHistory: node.fromHistory,
        };
        setSelectedNode(selection);
        onSelectionChange?.(selection);

        switch (node.entityType) {
          case 'account':
            if (node.entity) {
              setEditingAccount(node.entity as Account);
            }
            break;
          case 'category':
          case 'subcategory':
            if (node.entity) {
              setEditingCategory(node.entity as Category);
            }
            break;
          case 'item':
            if (node.entity) {
              setEditingItem(node.entity as Item);
            }
            break;
          case 'event':
            if (node.entity) {
              const event = node.entity as ItemEvent;
              if (event.fromHistory) {
                // Find history item ID for viewing
                const historyItem = historyItems.find(
                  (h) => h.itmId === event.item?.id && h.pos === event.pos,
                );
                if (historyItem) {
                  setViewingHistoryEventId(historyItem.id!);
                }
              } else {
                budgetTrackerService.selectItemEvent(event);
                setEditingItemEvent(event);
              }
            }
            break;
        }
      },
      [historyItems, budgetTrackerService, onSelectionChange],
    );

    // Handle legend item click
    const handleLegendItemClick = useCallback(
      (item: TreeLegendItem) => {
        if (!item.metadata?.entityType || item.id === 'root') {
          setSelectedNode(null);
          onSelectionChange?.(null);
          return;
        }

        const selection: SunburstSelection = {
          type: item.metadata.entityType,
          id: item.metadata.entity?.id || item.id,
          nodeId: item.id,
          legendId: item.id,
          entity: item.metadata.entity,
          fromHistory: item.metadata.fromHistory,
        };

        setSelectedNode(selection);
        onSelectionChange?.(selection);
      },
      [onSelectionChange],
    );

    // Handle legend item double-click
    const handleLegendItemDoubleClick = useCallback(
      (item: TreeLegendItem) => {
        if (!item.metadata?.entityType || item.id === 'root') return;

        // Explicitly set selection before opening modal
        // This ensures the slice stays highlighted regardless of whether
        // the click event fired (iOS double-tap cancels the single-tap click)
        const selection: SunburstSelection = {
          type: item.metadata.entityType,
          id: item.metadata.entity?.id || item.id,
          nodeId: item.id,
          legendId: item.id,
          entity: item.metadata.entity,
          fromHistory: item.metadata.fromHistory,
        };
        setSelectedNode(selection);
        onSelectionChange?.(selection);

        switch (item.metadata.entityType) {
          case 'account':
            if (item.metadata.entity) {
              setEditingAccount(item.metadata.entity as Account);
            }
            break;
          case 'category':
          case 'subcategory':
            if (item.metadata.entity) {
              setEditingCategory(item.metadata.entity as Category);
            }
            break;
          case 'item':
            if (item.metadata.entity) {
              setEditingItem(item.metadata.entity as Item);
            }
            break;
          case 'event':
            if (item.metadata.entity) {
              const event = item.metadata.entity as ItemEvent;
              if (event.fromHistory) {
                const historyItem = historyItems.find(
                  (h) => h.itmId === event.item?.id && h.pos === event.pos,
                );
                if (historyItem) {
                  setViewingHistoryEventId(historyItem.id!);
                }
              } else {
                budgetTrackerService.selectItemEvent(event);
                setEditingItemEvent(event);
              }
            }
            break;
        }
      },
      [historyItems, budgetTrackerService, onSelectionChange],
    );

    // Toggle account visibility
    const toggleAccountVisibility = (accountId: string) => {
      setHiddenAccountIds((prev) =>
        prev.includes(accountId)
          ? prev.filter((id) => id !== accountId)
          : [...prev, accountId],
      );
    };

    // Render settings modal
    const renderSettingsModal = () => {
      const nestedItemStyle = { paddingLeft: '24px' };
      const deepNestedItemStyle = { paddingLeft: '40px' };

      const resetToDefaults = () => {
        setShowIndividualEvents(true);
        setHiddenAccountIds([]);
        setDisplayLevels({
          accounts: true,
          categories: true,
          subcategories: true,
          items: true,
        });
      };

      return (
        <StandardModalLayout
          isOpen={isSettingsOpen}
          onClose={() => setIsSettingsOpen(false)}
          title="Chart Settings - Category Breakdown"
          hideSave
          className="sunburst-settings-modal"
        >
          <IonList>
            {/* General Section */}
            <IonListHeader style={{ fontSize: '1.125rem', fontWeight: 500 }}>
              General
            </IonListHeader>
            <ZoomControls
              zoomLevel={zoomLevel}
              canZoomIn={canZoomIn}
              canZoomOut={canZoomOut}
              isDefaultZoom={isDefaultZoom}
              onZoomIn={zoomIn}
              onZoomOut={zoomOut}
              onResetZoom={resetZoom}
              style={{ paddingLeft: '24px' }}
            />

            {/* Accounts Section */}
            <IonListHeader
              style={{
                fontSize: '1.125rem',
                fontWeight: 500,
                marginTop: '8px',
              }}
            >
              Accounts
            </IonListHeader>
            <IonItem
              button
              style={nestedItemStyle}
              onClick={() =>
                setDisplayLevels((prev) => ({
                  ...prev,
                  accounts: !prev.accounts,
                }))
              }
            >
              <IonLabel style={{ fontSize: '1rem' }}>Show accounts</IonLabel>
              <EBToggle slot="end" checked={displayLevels.accounts} />
            </IonItem>
            {displayLevels.accounts && (
              <>
                {accounts
                  .slice()
                  .sort((a, b) => (a.nm || '').localeCompare(b.nm || ''))
                  .map((account) => (
                    <IonItem
                      key={account.id}
                      button
                      style={deepNestedItemStyle}
                      onClick={() => toggleAccountVisibility(account.id)}
                    >
                      <IonLabel style={{ fontSize: '1rem' }}>
                        {account.nm}
                      </IonLabel>
                      <EBToggle
                        slot="end"
                        checked={!hiddenAccountIds.includes(account.id)}
                      />
                    </IonItem>
                  ))}
              </>
            )}

            {/* Expenses Section */}
            <IonListHeader
              style={{
                fontSize: '1.125rem',
                fontWeight: 500,
                marginTop: '8px',
              }}
            >
              Expenses
            </IonListHeader>
            <IonItem
              button
              style={nestedItemStyle}
              onClick={() =>
                setDisplayLevels((prev) => ({
                  ...prev,
                  categories: !prev.categories,
                }))
              }
            >
              <IonLabel style={{ fontSize: '1rem' }}>Show categories</IonLabel>
              <EBToggle slot="end" checked={displayLevels.categories} />
            </IonItem>
            <IonItem
              button
              style={nestedItemStyle}
              onClick={() =>
                setDisplayLevels((prev) => ({
                  ...prev,
                  subcategories: !prev.subcategories,
                }))
              }
            >
              <IonLabel style={{ fontSize: '1rem' }}>
                Show subcategories
              </IonLabel>
              <EBToggle slot="end" checked={displayLevels.subcategories} />
            </IonItem>
            <IonItem
              button
              style={nestedItemStyle}
              onClick={() =>
                setDisplayLevels((prev) => ({ ...prev, items: !prev.items }))
              }
            >
              <IonLabel style={{ fontSize: '1rem' }}>Show items</IonLabel>
              <EBToggle slot="end" checked={displayLevels.items} />
            </IonItem>
            <IonItem
              button
              style={nestedItemStyle}
              onClick={() => setShowIndividualEvents((prev) => !prev)}
            >
              <IonLabel className="ion-text-wrap" style={{ fontSize: '1rem' }}>
                Show individual events
                <p
                  style={{
                    fontSize: '0.75rem',
                    color: 'var(--ion-color-medium)',
                    marginTop: '4px',
                  }}
                >
                  Display each event as a segment in the outer ring
                </p>
              </IonLabel>
              <EBToggle slot="end" checked={showIndividualEvents} />
            </IonItem>

            {/* Reset Button */}
            <IonItem lines="none" style={{ marginTop: '8px' }} />
            <IonItem
              button
              onClick={resetToDefaults}
              detail={false}
              lines="none"
              className="ion-text-center"
            >
              <IonLabel color="primary">
                <Icon
                  ionIcon={refreshOutline}
                  style={{ verticalAlign: 'middle', marginRight: '8px' }}
                />
                Reset to Defaults
              </IonLabel>
            </IonItem>
          </IonList>
        </StandardModalLayout>
      );
    };

    // Handle year-based loading state (blocking UI while fetching years)
    if (isLoadingYears) {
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
              textAlign: 'center',
            }}
          >
            <IonSpinner
              name="lines-sharp-small"
              style={{ transform: 'scale(2)' }}
            />
            {loadingYearsMessage && (
              <p
                style={{
                  marginTop: '16px',
                  color: 'var(--ion-color-medium)',
                  fontSize: `${scaledFontSizes.legend}px`,
                }}
              >
                {loadingYearsMessage}
              </p>
            )}
          </div>
        </div>
      );
    }

    // Handle year loading errors
    if (loadingYearsError) {
      return (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flex: 1,
            color: 'var(--ion-color-danger)',
          }}
        >
          <div style={{ textAlign: 'center' }}>
            <p
              style={{
                margin: 0,
                fontSize: `${scaledFontSizes.emptyStateSubtext}px`,
              }}
            >
              Failed to load history: {loadingYearsError.message}
            </p>
          </div>
        </div>
      );
    }

    if (error) {
      console.error('Chart history error:', error);
    }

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

    // Check if all display levels are hidden
    const allLevelsHidden =
      !displayLevels.accounts &&
      !displayLevels.categories &&
      !displayLevels.subcategories &&
      !displayLevels.items;

    // Determine empty state message
    const getEmptyMessage = () => {
      if (allLevelsHidden) {
        return {
          main: 'No data to display',
          sub: 'All display levels are hidden in chart settings',
        };
      }
      if (hiddenAccountIds.length > 0) {
        return {
          main: 'No data to display',
          sub: 'Some accounts are hidden in chart settings',
        };
      }
      return {
        main: `No expense data for ${getPeriodDisplayName(
          selectedPeriod,
          startDate,
          endDate,
          isCurrentPeriod,
        )}`,
        sub: null,
      };
    };

    const emptyMessage = getEmptyMessage();

    return (
      <>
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
                  {emptyMessage.main}
                </p>
                {emptyMessage.sub && (
                  <p
                    style={{
                      margin: '8px 0 0 0',
                      fontSize: `${scaledFontSizes.emptyStateSubtext * 0.85}px`,
                      fontWeight: 400,
                    }}
                  >
                    {emptyMessage.sub}
                  </p>
                )}
              </div>
            </div>
          ) : (
            <D3SunburstChart
              data={sunburstData}
              formatValue={formatCurrency}
              legendTitle="Total Expenses"
              legendValue={formatCurrency(
                summaryStats.totalExpensesInMinorUnits,
              )}
              chartStyle={isMobile ? undefined : { paddingRight: '16px' }}
              legendHeader={legendHeader}
              onSegmentClick={handleSegmentClick}
              onSegmentDoubleClick={handleSegmentDoubleClick}
              selectedNodeId={selectedNode?.nodeId || null}
              onLegendItemClick={handleLegendItemClick}
              onLegendItemDoubleClick={handleLegendItemDoubleClick}
              zoomLevel={zoomLevel}
              zoomContainerRef={zoomContainerRef}
            />
          )}
        </div>

        {renderSettingsModal()}

        {/* Edit Modals */}
        <AccountEditModal
          isOpen={editingAccount !== null}
          onClose={() => setEditingAccount(null)}
          onSave={async (account) => {
            await budgetTrackerService.saveAccount(account);
            setEditingAccount(null);
            setRefreshKey((k) => k + 1);
          }}
          isEditing={true}
          account={editingAccount || undefined}
          isSaving={false}
        />
        <CategoryEditModal
          isOpen={editingCategory !== null}
          onClose={() => setEditingCategory(null)}
          onSave={async (category) => {
            await budgetTrackerService.saveCategory(category);
            setEditingCategory(null);
            setRefreshKey((k) => k + 1);
          }}
          isEditing={true}
          category={editingCategory || undefined}
          isSaving={false}
        />
        <ItemEditModal
          isOpen={editingItem !== null}
          onClose={() => setEditingItem(null)}
          item={editingItem || undefined}
          accounts={accounts}
          categories={categories}
          onSaved={() => setRefreshKey((k) => k + 1)}
        />
        <ItemEventEditModal
          isOpen={editingItemEvent !== null}
          onClose={() => setEditingItemEvent(null)}
          itemEvent={editingItemEvent || undefined}
          accounts={accounts}
          categories={categories}
          onEditItem={(item) => {
            setEditingItemEvent(null);
            setEditingItem(item);
          }}
          onSaved={() => setRefreshKey((k) => k + 1)}
        />
        <HistoryViewModal
          isOpen={viewingHistoryEventId !== null}
          onClose={() => setViewingHistoryEventId(null)}
          historyItem={historyItems.find((h) => h.id === viewingHistoryEventId)}
          parentItem={(() => {
            const historyItem = historyItems.find(
              (h) => h.id === viewingHistoryEventId,
            );
            if (!historyItem) return undefined;
            return fullItems.find((i) => i.id === historyItem.itmId) as
              | Item
              | undefined;
          })()}
          accounts={accounts}
          categories={categories}
        />
      </>
    );
  },
);

// React.memo (R-M4): ChartsPage holds ~30 state slices; without memo
// every page state change re-rendered the mounted 2-3k-line chart
// component (draw effects were guarded, but the render pass was not).
export default React.memo(CategoryBreakdown3LevelChart);
