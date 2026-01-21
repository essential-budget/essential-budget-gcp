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

/** Selection type for Sunburst nodes */
export type SunburstSelectionType = 'account' | 'category' | 'subcategory' | 'item' | 'event';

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
    const setDimensions = useState({ width: 500, height: 500 })[1];

    // Settings state
    const [isSettingsOpen, setIsSettingsOpen] = useState(false);
    const [showIndividualEvents, setShowIndividualEvents] = useState(true);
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
      });
    }, [showIndividualEvents, isSettingsLoaded]);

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
      );
    }, [mergedEvents, selectedPeriod, periodOffset, categories]);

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
          return (
            event.sts !== ItemEventStatus.Deleted &&
            category?.typ === 'E' &&
            eventDate >= startDate &&
            eventDate < endDate
          );
        },
      );

      filteredEvents.forEach((event) => {
        const category =
          event.item?.category ||
          categories.find((c) => c.id === event.item?.cat);
        if (!category) return;

        const amountInMinorUnits = Math.abs(event.amt);
        const accountId = event.item?.account?.id || event.item?.act || 'unknown';
        const accountName = event.item?.account?.nm || accounts.find(a => a.id === accountId)?.nm || 'Unknown Account';
        const currentItem = event.item?.id ? fullItems.find((i) => i.id === event.item?.id) : null;
        const itemName = currentItem?.nm || event.item?.nm || event.displayName || 'Unknown Item';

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
          // Deduplicate events
          const eventKey = `${event.item?.id}_${event.pos}`;
          const isDuplicate = itemData.events.some(
            (e) => `${e.item?.id}_${e.pos}` === eventKey,
          );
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
          // Deduplicate events
          const eventKey = `${event.item?.id}_${event.pos}`;
          const isDuplicate = itemData.events.some(
            (e) => `${e.item?.id}_${e.pos}` === eventKey,
          );
          if (!isDuplicate) {
            itemData.events.push(event);
          }
        }
      });

      const totalExpensesInMinorUnits = Array.from(accountsMap.values())
        .reduce((sum, acc) => sum + acc.value, 0);

      // Build hierarchical tree structure: Account → Category → Subcategory → Item → Event
      let accountColorIndex = 0;
      const accountEntries = Array.from(accountsMap.entries())
        .sort((a, b) => b[1].value - a[1].value)
        .map(([accountId, accountData]) => {
          const account = accounts.find((a) => a.id === accountId);
          const accountColor = colors[accountColorIndex % colors.length];
          accountColorIndex++;

          // Build category children for this account
          let categoryColorIndex = 0;
          const categoryChildren = Array.from(accountData.categories.entries())
            .sort((a, b) => b[1].value - a[1].value)
            .map(([catId, categoryData]) => {
              const cat = categories.find((c) => c.id === catId);
              const categoryColor = adjustColor(accountColor, colorDir * 8 + categoryColorIndex * 3);
              categoryColorIndex++;

              const categoryChildren: any[] = [];

              // Add subcategories
              Array.from(categoryData.subcategories.entries())
                .sort((a, b) => b[1].value - a[1].value)
                .forEach(([subcatId, subcatData]) => {
                  const subcat = categories.find((c) => c.id === subcatId);
                  const subcatColor = adjustColor(categoryColor, colorDir * 10);

                  // Build item children for subcategory
                  const subcatItemChildren = Array.from(subcatData.items.entries())
                    .sort((a, b) => b[1].value - a[1].value)
                    .map(([itemKey, itemData]) => {
                      const itemEntity = itemData.events[0]?.item ||
                        fullItems.find((i) => i.id === itemData.itemId);
                      const itemColor = adjustColor(subcatColor, colorDir * 12);

                      const itemNode: any = {
                        id: `item-${itemKey}`,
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
                            const freshItem = fullItems.find((i) => i.id === event.item?.id);
                            const updatedEvent = freshItem ? { ...event, item: freshItem } : event;
                            return {
                              id: `event-${event.id}`,
                              name: formatEventDate(event.payOn),
                              value: Math.abs(event.amt),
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
                    id: `cat-${subcatId}`,
                    name: subcat?.nm || 'Unknown',
                    color: subcatColor,
                    entityType: 'subcategory' as const,
                    entity: subcat,
                    children: subcatItemChildren.length > 0 ? subcatItemChildren : undefined,
                  });
                });

              // Add category-level items (no subcategory)
              Array.from(categoryData.items.entries())
                .sort((a, b) => b[1].value - a[1].value)
                .forEach(([itemKey, itemData]) => {
                  const itemEntity = itemData.events[0]?.item ||
                    fullItems.find((i) => i.id === itemData.itemId);
                  const itemColor = adjustColor(categoryColor, colorDir * 15);

                  const itemNode: any = {
                    id: `item-${itemKey}`,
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
                        const freshItem = fullItems.find((i) => i.id === event.item?.id);
                        const updatedEvent = freshItem ? { ...event, item: freshItem } : event;
                        return {
                          id: `event-${event.id}`,
                          name: formatEventDate(event.payOn),
                          value: Math.abs(event.amt),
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
                id: `cat-${catId}`,
                name: cat?.nm || 'Unknown',
                color: categoryColor,
                entityType: 'category' as const,
                entity: cat,
                children: categoryChildren.length > 0 ? categoryChildren : undefined,
              };
            });

          return {
            id: `account-${accountId}`,
            name: accountData.accountName,
            color: accountColor,
            entityType: 'account' as const,
            entity: account,
            children: categoryChildren.length > 0 ? categoryChildren : undefined,
          };
        });

      const sunburstRoot = {
        id: 'root',
        name: 'Expenses',
        color: 'transparent',
        children: accountEntries,
      };

      const avgCategoryInMinorUnits =
        accountEntries.length > 0
          ? totalExpensesInMinorUnits / accountEntries.length
          : 0;
      const topCategory =
        accountEntries.length > 0 ? accountEntries[0] : null;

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
      fullItems,
      refreshKey,
    ]);

    const formatCurrency = (valueInMinorUnits: number) => {
      return NumberUtils.formatCurrency(valueInMinorUnits, currency);
    };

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

    // Render settings modal
    const renderSettingsModal = () => {
      const nestedItemStyle = { paddingLeft: '24px' };

      return (
        <StandardModalLayout
          isOpen={isSettingsOpen}
          onClose={() => setIsSettingsOpen(false)}
          title="Chart Settings - Category Breakdown"
          hideSave
          className="sunburst-settings-modal"
        >
          <IonList>
            <IonListHeader style={{ fontSize: '1.125rem', fontWeight: 500 }}>
              Events
            </IonListHeader>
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
            <IonItem lines="none" />

            <IonItem
              button
              onClick={() => {
                setShowIndividualEvents(true);
              }}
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
              onSegmentClick={handleSegmentClick}
              onSegmentDoubleClick={handleSegmentDoubleClick}
              selectedNodeId={selectedNode?.nodeId || null}
              onLegendItemClick={handleLegendItemClick}
              onLegendItemDoubleClick={handleLegendItemDoubleClick}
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
            return fullItems.find(
              (i) => i.id === historyItem.itmId,
            ) as Item | undefined;
          })()}
          accounts={accounts}
          categories={categories}
        />
      </>
    );
  },
);

export default CategoryBreakdown3LevelChart;
