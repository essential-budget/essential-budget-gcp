// src/pages/PlannerPage.tsx
console.log('!!! PLANNER PAGE LOADED - BUILD CHECK !!!');

import React, {
  useState,
  useMemo,
  useEffect,
  useCallback,
  useRef,
} from 'react';
import {
  IonContent,
  IonPopover,
  IonList,
  IonItem,
  IonLabel,
  IonIcon,
} from '@ionic/react';
import { checkmark } from 'ionicons/icons';
import PlannerGrid, {
  getColumns,
} from '@/features/budget-tracker/planner/components/PlannerGrid';
import PlannerCalendar, {
  PlannerCalendarRef,
} from '@/features/budget-tracker/planner/components/PlannerCalendar';
import PlannerToolbar, {
  PlannerToolbarRef,
} from '@/features/budget-tracker/planner/components/PlannerToolbar';
import '@/features/budget-tracker/planner/styles/PlannerCalendar.scss';
import '@/features/budget-tracker/planner/styles/PlannerPage.scss';
import { DataGridColumn } from '@/core/components/DataGrid';
import { StorageUtils } from '@/core/utils/StorageUtils';
import { columnStateService } from '@/core/services/ColumnStateService';
import {
  GridItemEvent,
  ItemEvent,
  ItemEventHeader,
  PlannerHeaderType,
  Item,
  Account,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import { useApp } from '@/core/features/app/contexts/AppContext';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import { OrderedEntityWithId } from '@/core/types';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import { SearchUtils } from '@/core/utils/SearchUtils';
import { useAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import ItemEditModal from '@/features/budget-tracker/items-mgmt/components/ItemEditModal';
import AccountForm from '@/features/budget-tracker/accounts-mgmt/components/AccountEditModal';
import AITransactionAnalysisDialog from '@/features/ai/transaction-analysis/components/AITransactionAnalysisDialog';
import {
  AILoadingModal,
  type LoadingStage,
} from '@/features/ai/transaction-analysis/components/AILoadingModal';
import { useTransactionResolver } from '../hooks/useTransactionResolver';
import { DateUtils } from '@my-eb-app/shared';
import { ApiUserRepository } from '@/core/features/user-account/repositories/ApiUserRepository';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';

// Type guard to check if an item is a header
const isItemEventHeader = (event: GridItemEvent): event is ItemEventHeader => {
  return 'header' in event && event.header === true;
};

/**
 * Orders columns based on saved column order
 * @param columnOrder Array of column IDs in saved order
 * @param sourceColumns Array of columns to order
 * @returns Ordered array of columns
 */
function buildOrderedColumns(
  columnOrder: string[],
  sourceColumns: DataGridColumn[],
): DataGridColumn[] {
  if (columnOrder.length === 0) {
    return sourceColumns;
  }

  const columnMap = new Map(sourceColumns.map((col) => [col.key, col]));
  const orderedColumns: DataGridColumn[] = [];

  // Build columns in saved order
  columnOrder.forEach((colId) => {
    const column = columnMap.get(colId);
    if (column) {
      orderedColumns.push(column);
    }
  });

  // Add any new columns not in saved state
  sourceColumns.forEach((col) => {
    if (!orderedColumns.some((orderedCol) => orderedCol.key === col.key)) {
      orderedColumns.push(col);
    }
  });

  return orderedColumns;
}

/**
 * Finds the nearest non-header ItemEvent from a given index
 * @param events Array of GridItemEvents to search
 * @param startIndex Starting index position
 * @param direction 'up' to search backwards, 'down' to search forwards
 * @returns The nearest ItemEvent or null if none found
 */
export function findNearestItemEvent(
  eventId: string,
  events: GridItemEvent[],
  startIndex: number,
  direction: 'up' | 'down' = 'up',
): ItemEvent | null {
  // Ensure valid start index
  if (startIndex < 0 || startIndex >= events.length) {
    return null;
  }

  // Determine search parameters based on direction
  const increment = direction === 'up' ? -1 : 1;
  const endIndex = direction === 'up' ? -1 : events.length;
  const compareFunc =
    direction === 'up'
      ? (i: number) => i > endIndex
      : (i: number) => i < endIndex;

  // Search for nearest non-header event
  for (let i = startIndex; compareFunc(i); i += increment) {
    const event = events[i];
    if (event && !isItemEventHeader(event) && event.id !== eventId) {
      return event as ItemEvent;
    }
  }

  return null;
}

const PlannerPage: React.FC = () => {
  const { currency, canAccessPremiumFeatures, settings, refreshSettings } =
    useApp();
  const { canEdit } = useBudgetPermission();
  const { setConfig } = useAppHeaderConfig();

  const headerOptions = [
    { type: PlannerHeaderType.None, label: 'No Headers' },
    { type: PlannerHeaderType.PayPeriod, label: 'Pay Period Headers' },
    { type: PlannerHeaderType.Week, label: 'Week Headers' },
    { type: PlannerHeaderType.Month, label: 'Month Headers' },
    { type: PlannerHeaderType.Quarterly, label: 'Quarterly Headers' },
    { type: PlannerHeaderType.Yearly, label: 'Yearly Headers' },
  ];
  const { budgetTrackerService } = useApp();
  const toolbarRef = useRef<PlannerToolbarRef>(null);
  const calendarRef = useRef<PlannerCalendarRef>(null);
  const [selectedItemEvent, setSelectedItemEvent] = useState<ItemEvent | null>(
    null,
  );
  const [itemEvents, setItemEvents] = useState<GridItemEvent[]>([]);
  const [visibleColumns, setVisibleColumns] = useState<Set<string>>(new Set());
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [filteredEvents, setFilteredEvents] = useState<GridItemEvent[]>([]);
  const [filteredCount, setFilteredCount] = useState(0);
  const [viewMode, setViewMode] = useState<'grid' | 'calendar'>('grid');
  const [selectedBudgetId, setSelectedBudgetId] = useState<
    string | undefined
  >();
  const [currentCalendarView, setCurrentCalendarView] =
    useState<string>('dayGridMonth');
  const [calendarTitle, setCalendarTitle] = useState<string>('');
  const [maxEventsPerDay, setMaxEventsPerDay] = useState<number | null>(5);
  const [isAIDialogOpen, setIsAIDialogOpen] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiLoadingStage, setAiLoadingStage] =
    useState<LoadingStage>('analyzing');
  const [aiLoadingMessage, setAiLoadingMessage] = useState('');
  const [shouldScrollToSelection, setShouldScrollToSelection] = useState(false);

  // Use ref to track current viewMode for subscriptions
  const viewModeRef = useRef(viewMode);
  useEffect(() => {
    viewModeRef.current = viewMode;
  }, [viewMode]);

  // Extract totals signature to use as stable dependency
  // Only changes when accounts are added/removed, not when headers change
  const totalsSignature = useMemo(() => {
    const firstEvent = itemEvents.find((event) => !isItemEventHeader(event)) as
      | ItemEvent
      | undefined;
    return firstEvent?.totals?.map((t) => t.nm).join(',') || '';
  }, [itemEvents]);

  const [menuColumns, setMenuColumns] = useState<DataGridColumn[]>([]);

  // Important: Only call setSelectedHeaderType in subscription
  // to stay in sync with the BudgetTrackerService state
  const [selectedHeaderType, setSelectedHeaderType] = useState<
    PlannerHeaderType | undefined
  >();

  const [isMobile, setIsMobile] = useState(
    typeof window !== 'undefined' && window.innerWidth < 768,
  );

  // State for ItemEditModal
  const [isItemEditModalOpen, setIsItemEditModalOpen] = useState(false);
  const [selectedItem, setSelectedItem] = useState<Item | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [items, setItems] = useState<Item[]>([]);

  // State for AccountEditModal (opened via double-click on account header)
  const [isAccountEditModalOpen, setIsAccountEditModalOpen] = useState(false);
  const [selectedAccountForEdit, setSelectedAccountForEdit] =
    useState<Account | null>(null);
  const [isAccountSaving, setIsAccountSaving] = useState(false);

  // Only recalculate columns when totals structure, currency, or account balances change
  // NOT when itemEvents changes (which happens when headers are added/removed)
  const accountBalancesSignature = useMemo(
    () => accounts.map((a) => `${a.id}:${a.bal}`).join(','),
    [accounts],
  );

  // Handle double-click on account balance header to open edit modal
  const handleAccountDoubleClick = useCallback(
    (accountId: string) => {
      if (!canEdit) return;
      const account = accounts.find((a) => a.id === accountId);
      if (account) {
        setSelectedAccountForEdit(account);
        setIsAccountEditModalOpen(true);
      }
    },
    [accounts, canEdit],
  );

  // Handle saving account from the edit modal
  const handleAccountSave = useCallback(
    async (account: Account) => {
      try {
        setIsAccountSaving(true);
        setIsAccountEditModalOpen(false);

        // Defer save to allow modal to close
        setTimeout(() => {
          budgetTrackerService
            .saveAccount(account, true)
            .catch((error) => {
              console.error('Background save account failed:', error);
            })
            .finally(() => {
              setIsAccountSaving(false);
            });
        }, 50);
      } catch (error) {
        console.error('Error preparing save account:', error);
        setIsAccountSaving(false);
      }
    },
    [budgetTrackerService],
  );

  const allColumns: DataGridColumn[] = useMemo(
    () => getColumns(itemEvents, currency, accounts, handleAccountDoubleClick),
    [totalsSignature, currency, accountBalancesSignature, handleAccountDoubleClick],
  );

  // Transaction resolver for AI import
  const { resolveItems } = useTransactionResolver();

  // Create a search function with formatted category type for searching "Income", "Expense", "Transfer"
  const searchEvents = useMemo(() => {
    // Map item events to include formatted category type for search
    const eventsWithFormattedType = (
      itemEvents.filter((event) => !isItemEventHeader(event)) as ItemEvent[]
    ).map((event) => ({
      ...event,
      typFormatted:
        event.item.category?.typ === 'I'
          ? 'Income'
          : event.item.category?.typ === 'T'
            ? 'Transfer'
            : 'Expense',
    }));

    return SearchUtils.createSearchIndex(eventsWithFormattedType, {
      fields: [
        { field: 'displayName' },
        { field: 'stsFormatted' },
        { field: 'item.category.nm' },
        { field: 'item.account.nm' },
        { field: 'typFormatted' },
      ],
    });
  }, [itemEvents]);

  // Create debounced search function ONCE using useMemo
  const debouncedSearch = useMemo(() => {
    return SearchUtils.debounce<[string], void>((query: string) => {
      if (!query.trim()) {
        // If search is empty, show all events
        setFilteredEvents(itemEvents);
        setFilteredCount(0);
        return;
      }

      // Search and get matching events
      const matchedEvents = searchEvents(query);

      // If we have headers, we need to include relevant headers
      if (selectedHeaderType !== PlannerHeaderType.None) {
        const headerMap = new Map<string, ItemEventHeader>();

        // Extract all headers
        itemEvents.forEach((event) => {
          if (isItemEventHeader(event)) {
            headerMap.set(event.id, event);
          }
        });

        // Find which headers should be visible based on their associated events
        const visibleHeaderIds = new Set<string>();

        // For each matched event, find its associated header
        itemEvents.forEach((event, index) => {
          if (isItemEventHeader(event)) {
            return; // Skip headers
          }

          // Find if this event is in our matched set
          const isMatched = matchedEvents.some(
            (matched) => matched.id === event.id,
          );

          if (isMatched) {
            // Find the header for this event by looking backwards
            for (let i = index - 1; i >= 0; i--) {
              const potentialHeader = itemEvents[i];
              if (isItemEventHeader(potentialHeader)) {
                visibleHeaderIds.add(potentialHeader.id);
                break;
              }
            }
          }
        });

        // Create a filtered list that includes headers and matched events
        const filteredWithHeaders = itemEvents.filter((event) => {
          if (isItemEventHeader(event)) {
            return visibleHeaderIds.has(event.id);
          }
          return matchedEvents.some((matched) => matched.id === event.id);
        });

        setFilteredEvents(filteredWithHeaders);
        const nonHeaderCount = filteredWithHeaders.filter(
          (event) => !isItemEventHeader(event),
        ).length;
        setFilteredCount(nonHeaderCount);
      } else {
        // If no headers, just use the matched events
        setFilteredEvents(matchedEvents);
        setFilteredCount(matchedEvents.length);
      }
    }, 300);
  }, [itemEvents, searchEvents, selectedHeaderType]);

  // Load maxEventsPerDay from settings
  useEffect(() => {
    if (settings?.maxEvtDay !== undefined) {
      setMaxEventsPerDay(settings.maxEvtDay);
    }
  }, [settings]);

  // Handle window resize for large screen detection
  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 768);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // First load preferences
  useEffect(() => {
    const loadPreferences = async () => {
      if (allColumns?.length === 0) {
        return;
      }

      try {
        const [savedColumns, savedViewMode] = await Promise.all([
          StorageUtils.getVisibleColumns(),
          StorageUtils.get('plannerViewMode'),
        ]);

        if (savedColumns) {
          setVisibleColumns(new Set(savedColumns));
        } else {
          // Use column field or a fallback id when field is undefined
          setVisibleColumns(new Set(allColumns.map((col) => col.key)));
        }

        if (savedViewMode === 'calendar' || savedViewMode === 'grid') {
          setViewMode(savedViewMode);
        }
      } catch (error) {
        console.error('Error loading preferences:', error);
        // use defaults if preferences can't be loaded
        setVisibleColumns(new Set(allColumns.map((col) => col.key)));
      }
    };

    loadPreferences();
  }, [allColumns]);

  /**
   * Synchronizes planner state with itemEvents$ observable stream.
   *
   * For financial accuracy, we must process all events without debouncing
   * or coalescing. Performance optimizations are handled by:
   *
   * 1. Using requestAnimationFrame to batch UI updates
   * 2. Aligning updates with browser render cycles
   * 3. Preventing layout thrashing with AG Grid
   */
  useEffect(() => {
    const subscriptions = [
      // Watch for updated header type
      budgetTrackerService.headerType$.subscribe((headerType) => {
        setSelectedHeaderType(headerType);
      }),

      budgetTrackerService.selectedItemEvent$.subscribe((itemEvent) =>
        setSelectedItemEvent(itemEvent),
      ),

      // Watch for accounts, categories, and items (needed for ItemEditModal)
      budgetTrackerService.accounts$.subscribe((accounts) => {
        setAccounts(accounts || []);
      }),

      budgetTrackerService.categories$.subscribe((categories) => {
        setCategories(categories || []);
      }),

      budgetTrackerService.items$.subscribe((items) => {
        setItems(items || []);
      }),

      // Watch for selected budget
      budgetTrackerService.selectedBudget$.subscribe((budget) => {
        setSelectedBudgetId(budget?.id);
      }),

      // Watch for recalculated events
      budgetTrackerService.itemEvents$.subscribe({
        next: (events) => {
          // console.log('!!! [REACTIVE] PlannerPage: itemEvents$ update, count:', events?.length);
          setItemEvents(events);
          // Update filtered events when all events change
          if (searchQuery.trim()) {
            // Trigger the debounced search to update filtered events
            debouncedSearch(searchQuery);
          } else {
            // If no search query, filtered events should match all events
            setFilteredEvents(events);
          }
          // Note that the tab will not be enabled if there are 0 events
          setIsLoading(false);
        },
        error: (error) => {
          console.error('Error loading item events:', error);
        },
      }),
    ];

    // Cleanup both subscriptions
    return () => subscriptions.forEach((sub) => sub.unsubscribe());
  }, [budgetTrackerService, debouncedSearch, searchQuery]);

  // Initialize filtered events with all events
  useEffect(() => {
    if (!searchQuery.trim()) {
      setFilteredEvents(itemEvents);
    }
  }, [itemEvents, searchQuery]);

  // State for active columns
  const [activeColumns, setActiveColumns] = useState<DataGridColumn[]>(() => {
    return allColumns.filter((col) => visibleColumns.has(col.key));
  });

  // Load column order asynchronously and update active columns
  useEffect(() => {
    const loadColumnOrder = async () => {
      const columnOrder = await columnStateService.getColumnOrder('planner');
      const visibleCols = allColumns.filter((col) =>
        visibleColumns.has(col.key),
      );
      const orderedColumns = buildOrderedColumns(columnOrder, visibleCols);
      setActiveColumns(orderedColumns);
    };

    loadColumnOrder();
  }, [allColumns, visibleColumns]);

  const toggleColumn = async (key: string) => {
    setVisibleColumns((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        if (next.size > 1) {
          next.delete(key);
        }
      } else {
        next.add(key);
      }
      StorageUtils.saveVisibleColumns(Array.from(next));
      return next;
    });
  };

  const selectHeaderType = async (headerType: PlannerHeaderType) => {
    await budgetTrackerService.setHeaderType(headerType);
  };

  // Simple handler that uses the memoized debounced function
  const handleSearch = useCallback(
    (query: string) => {
      setSearchQuery(query); // Update the query state immediately for UI feedback
      debouncedSearch(query); // Use the memoized debounced function
    },
    [debouncedSearch],
  );

  /**
   * Handles reordering of item events in the planner grid
   *
   * @param draggedData The data of the dragged item
   * @param toIndex The index where the item was dropped
   */
  const handleReorder = (draggedData: OrderedEntityWithId, toIndex: number) => {
    console.log('!!! GRID DRAG START !!!', { draggedDataId: draggedData.id, toIndex });

    // Don't allow reordering headers
    if ((draggedData as GridItemEvent).header) return;

    try {
      // Call the service method to handle the complex reordering logic
      console.log('!!! Calling budgetTrackerService.reorderItemEvent !!!');
      budgetTrackerService.reorderItemEvent(draggedData.id, toIndex);

      // The UI will update automatically through the itemEvents$ subscription
    } catch (error) {
      console.error('Error reordering item event:', error);
    }
  };

  const handleSelected = (itemEvent: ItemEvent | null) => {
    budgetTrackerService.selectItemEvent(itemEvent);
  };

  const handleEditItem = (item: Item) => {
    console.log(
      JSON.stringify({
        event: 'PlannerPage:openItemEditModal',
        itemsCount: items.length,
        itemId: item.id,
        itemName: item.nm,
        timestamp: DateUtils.toDateAtNoon(new Date()).toISOString(),
      }),
    );
    setSelectedItem(item);
    budgetTrackerService.selectItem(item.id);
    setIsItemEditModalOpen(true);
  };

  const handleRowDoubleClick = () => {
    toolbarRef.current?.handleEdit();
  };

  const handleViewModeChange = async (mode: 'grid' | 'calendar') => {
    setViewMode(mode);
    await StorageUtils.set('plannerViewMode', mode);

    // If switching to grid view and there's a selected item, signal the grid to scroll to it
    if (mode === 'grid' && selectedItemEvent) {
      setShouldScrollToSelection(true);
    }

    // If switching to calendar view and there's a selected item, navigate to its date
    if (mode === 'calendar' && selectedItemEvent && calendarRef.current) {
      // Convert the payOn timestamp to a Date
      let eventDate: Date;
      const payOn = selectedItemEvent.payOn;

      if (payOn && typeof payOn === 'object') {
        if ('toDate' in payOn && typeof (payOn as any).toDate === 'function') {
          // Firebase Timestamp object
          eventDate = payOn as any;
        } else if ('seconds' in payOn) {
          // Plain object with seconds/nanoseconds (serialized Timestamp)
          // Convert timestamp to date at noon UTC
          const timestampDate = new Date((payOn as any).seconds * 1000);
          eventDate = DateUtils.toDateAtNoon(timestampDate);
        } else if ((payOn as any) instanceof Date) {
          eventDate = payOn as any;
        } else {
          eventDate = DateUtils.toDateAtNoon(new Date());
        }
      } else {
        eventDate = DateUtils.toDateAtNoon(new Date());
      }

      // Small delay to ensure calendar is rendered before navigating
      setTimeout(() => {
        calendarRef.current?.gotoDate(eventDate);
      }, 100);
    }
  };

  // Transaction Import Handlers (Premium feature)
  const handleImportTransactions = () => {
    if (canAccessPremiumFeatures) {
      setIsAIDialogOpen(true);
    }
  };

  const handleAILoadingChange = (
    isLoading: boolean,
    stage?: LoadingStage,
    message?: string,
  ) => {
    setAiLoading(isLoading);
    if (stage) setAiLoadingStage(stage);
    if (message) setAiLoadingMessage(message);
  };

  const handleConfirmMatches = async (resolutions: any[]) => {
    // Pass ItemEvent data directly without transformation
    const filteredItemEvents = itemEvents.filter(
      (event): event is ItemEvent => !isItemEventHeader(event),
    );

    const result = await resolveItems(
      resolutions,
      filteredItemEvents,
    );

    // Keep dialog open so user can import more transactions if needed
    // User can close it manually when done

    return result; // Return result so dialog knows which items succeeded/failed
  };

  const handleMaxEventsPerDayChange = async (value: number | null) => {
    setMaxEventsPerDay(value);
    try {
      const userRepository = new ApiUserRepository();
      if (budgetTrackerService.getCurrentUserId()) {
        await userRepository.updateSettings({ maxEvtDay: value });
        // Refresh settings to keep AppContext in sync
        await refreshSettings();
      }
    } catch (error) {
      console.error('Failed to save maxEventsPerDay setting:', error);
    }
  };

  // Reset scroll flag after it's been used
  useEffect(() => {
    if (shouldScrollToSelection && viewMode === 'grid') {
      // Reset after next render to prevent scrolling on subsequent selections
      const timer = setTimeout(() => {
        setShouldScrollToSelection(false);
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [shouldScrollToSelection, viewMode]);

  // Configure the shared AppHeader whenever search state changes
  useEffect(() => {
    setConfig({
      onSearch: handleSearch,
      searchQuery,
      filteredCount,
    });
  }, [handleSearch, searchQuery, filteredCount, setConfig]);

  // Clear config on unmount
  useEffect(() => {
    return () => {
      setConfig({});
    };
  }, [setConfig]);

  // Memoize filtered planner events to prevent unnecessary re-renders
  // MUST be before any early returns to follow React hooks rules

  const filteredPlannerEvents = useMemo(
    () =>
      itemEvents.filter(
        (event): event is ItemEvent => !isItemEventHeader(event),
      ),
    [itemEvents],
  );

  if (isLoading) {
    return <DelayedSpinner delay={500} />;
  }

  const eventsToDisplay = searchQuery.trim() ? filteredEvents : itemEvents;

  return (
    <>
      <IonContent>
        <div className="page-layout">
          {eventsToDisplay?.length === 0 ? (
            searchQuery.trim() ? (
              <EmptyListMessage
                listName="Results"
                description="No events match your search query."
                showToolbarTip={false}
              />
            ) : (
              // This should never actually happen, since the planner
              // tab should be disabled if there are no items.
              <EmptyListMessage
                listName="Item Events"
                description="These are dynamically generated from your item schedules."
                showToolbarTip={false}
              />
            )
          ) : (
            <>
              <PlannerToolbar
                ref={toolbarRef}
                selectedItemEvent={selectedItemEvent ?? undefined}
                onEditItem={handleEditItem}
                itemEvents={eventsToDisplay}
                accounts={accounts}
                activeColumns={activeColumns}
                viewMode={viewMode}
                onViewModeChange={handleViewModeChange}
                onCalendarPrev={() => calendarRef.current?.prev()}
                onCalendarNext={() => calendarRef.current?.next()}
                onCalendarToday={() => calendarRef.current?.today()}
                onCalendarViewChange={(view) => {
                  calendarRef.current?.changeView(view);
                  setCurrentCalendarView(view);
                }}
                currentCalendarView={currentCalendarView}
                calendarTitle={calendarTitle}
                maxEventsPerDay={maxEventsPerDay}
                onMaxEventsPerDayChange={handleMaxEventsPerDayChange}
                onImportTransactions={
                  canAccessPremiumFeatures
                    ? handleImportTransactions
                    : undefined
                }
              />
              <div className="grid-container">
                {viewMode === 'grid' ? (
                  <>
                    {console.log('!!! PlannerGrid props:', { canEdit, filteredCount, disableDragging: !canEdit || filteredCount > 0, hasOnReorder: !!(canEdit ? handleReorder : undefined) })}
                    <PlannerGrid
                      events={eventsToDisplay}
                      categories={categories}
                      selectedItemEvent={selectedItemEvent ?? undefined}
                      columns={activeColumns}
                      onReorder={canEdit ? handleReorder : undefined}
                      onSelect={handleSelected}
                      onRowDoubleClick={handleRowDoubleClick}
                      disableDragging={!canEdit || filteredCount > 0}
                      scrollToSelection={shouldScrollToSelection}
                    />
                    {/* Grid-specific popovers - render only when in grid mode */}
                    <IonPopover
                      trigger="header-select"
                      dismissOnSelect={true}
                      side="bottom"
                      alignment="end"
                      size="auto"
                    >
                      <IonContent>
                        <IonList>
                          {headerOptions.map((option) => (
                            <IonItem
                              key={option.type}
                              button
                              detail={false}
                              onClick={() => selectHeaderType(option.type)}
                            >
                              <IonLabel>{option.label}</IonLabel>
                              {selectedHeaderType === option.type && (
                                <IonIcon slot="end" icon={checkmark} />
                              )}
                            </IonItem>
                          ))}
                        </IonList>
                      </IonContent>
                    </IonPopover>
                    <IonPopover
                      trigger="column-select"
                      dismissOnSelect={false}
                      side="bottom"
                      alignment="end"
                      size="auto"
                      onWillPresent={async () => {
                        // Update column order when popover opens
                        const columnOrder =
                          await columnStateService.getColumnOrder('planner');
                        const orderedColumns = buildOrderedColumns(
                          columnOrder,
                          allColumns,
                        );
                        setMenuColumns(orderedColumns);
                      }}
                    >
                      <IonContent>
                        <IonList>
                          {(menuColumns.length > 0
                            ? menuColumns
                            : allColumns
                          ).map((column) => (
                            <IonItem
                              key={column.key}
                              button
                              detail={false}
                              onClick={() => toggleColumn(column.key)}
                            >
                              <IonLabel>{column.headerName || ''}</IonLabel>
                              {visibleColumns.has(column.key) && (
                                <IonIcon slot="end" icon={checkmark} />
                              )}
                            </IonItem>
                          ))}
                        </IonList>
                      </IonContent>
                    </IonPopover>
                  </>
                ) : viewMode === 'calendar' ? (
                  <PlannerCalendar
                    ref={calendarRef}
                    events={eventsToDisplay}
                    categories={categories}
                    selectedItemEvent={selectedItemEvent ?? undefined}
                    onSelect={handleSelected}
                    onDoubleClick={handleRowDoubleClick}
                    maxEventsPerDay={maxEventsPerDay}
                    onReorder={
                      canEdit
                        ? async (eventId, targetDate, insertAfterEventId) => {
                            console.log(
                              'Calendar drop: eventId:',
                              eventId,
                              'targetDate:',
                              targetDate.toLocaleDateString(),
                              'insertAfterEventId:',
                              insertAfterEventId,
                            );

                            // Find the dragged event
                            const draggedEvent = eventsToDisplay.find(
                              (e) =>
                                !isItemEventHeader(e) &&
                                (e as ItemEvent).id === eventId,
                            ) as ItemEvent | undefined;

                            if (!draggedEvent) {
                              console.error(
                                'Could not find dragged event:',
                                eventId,
                              );
                              return;
                            }

                            // Check if dragging within same date
                            const draggedEventDate = DateUtils.toDateAtNoon(
                              draggedEvent.payOn,
                            );
                            const isDraggingWithinSameDate =
                              draggedEventDate.getTime() ===
                              targetDate.getTime();

                            // Find all events on the target date (INCLUDING dragged if same date), sorted by sort order
                            const allEventsOnTargetDate = eventsToDisplay
                              .filter((event) => {
                                if (isItemEventHeader(event)) return false;
                                const itemEvent = event as ItemEvent;
                                const eventDate = DateUtils.toDateAtNoon(
                                  itemEvent.payOn,
                                );
                                return (
                                  eventDate.getTime() === targetDate.getTime()
                                );
                              })
                              .map((e) => e as ItemEvent)
                              .sort((a, b) => a.sort - b.sort);

                            console.log(
                              `All events on target date (${allEventsOnTargetDate.length} total):`,
                            );
                            allEventsOnTargetDate.forEach((e, idx) => {
                              const isDragged = e.id === eventId;
                              console.log(
                                `  [${idx}] ${e.displayName} - sort: ${e.sort}${isDragged ? ' <- DRAGGED' : ''}`,
                              );
                            });

                            // Remove dragged event from list for calculation
                            const eventsExcludingDragged =
                              allEventsOnTargetDate.filter(
                                (e) => e.id !== eventId,
                              );

                            // Calculate sort value based on insertAfterEventId
                            let newSort: number;
                            let sortCalcDetails: any;

                            if (eventsExcludingDragged.length === 0) {
                              // No other events on this date - use 1.0 as default
                              newSort = 1.0;
                              sortCalcDetails = { case: 'only event on date' };
                            } else if (insertAfterEventId === null) {
                              // Insert at start (before all events)
                              newSort = eventsExcludingDragged[0].sort - 1.0;
                              sortCalcDetails = {
                                case: 'before first',
                                firstSort: eventsExcludingDragged[0].sort,
                              };
                            } else {
                              // Find the event to insert after in the full sorted list
                              const insertAfterIndex =
                                eventsExcludingDragged.findIndex(
                                  (e) => e.id === insertAfterEventId,
                                );

                              console.log(
                                '!!! INDEX CHECK:',
                                JSON.stringify({
                                  insertAfterIndex,
                                  arrayLength: eventsExcludingDragged.length,
                                  lastIndex: eventsExcludingDragged.length - 1,
                                  isLastIndex:
                                    insertAfterIndex ===
                                    eventsExcludingDragged.length - 1,
                                  insertAfterEventId,
                                }),
                              );

                              if (insertAfterIndex === -1) {
                                // Event not found - insert at end as fallback
                                const lastEvent =
                                  eventsExcludingDragged[
                                    eventsExcludingDragged.length - 1
                                  ];
                                newSort = lastEvent.sort + 1.0;
                                sortCalcDetails = {
                                  case: 'after last (fallback)',
                                  lastSort: lastEvent.sort,
                                };
                              } else if (
                                insertAfterIndex ===
                                eventsExcludingDragged.length - 1
                              ) {
                                // Inserting after the last event
                                const lastEvent =
                                  eventsExcludingDragged[insertAfterIndex];
                                newSort = lastEvent.sort + 1.0;
                                sortCalcDetails = {
                                  case: 'after last',
                                  lastSort: lastEvent.sort,
                                  afterEventName: lastEvent.displayName,
                                };
                              } else {
                                // Insert between two events - use midpoint
                                const prevEvent =
                                  eventsExcludingDragged[insertAfterIndex];
                                const nextEvent =
                                  eventsExcludingDragged[insertAfterIndex + 1];

                                // Defensive check: if nextEvent is undefined, treat as "after last"
                                if (!nextEvent) {
                                  newSort = prevEvent.sort + 1.0;
                                  sortCalcDetails = {
                                    case: 'after last (defensive)',
                                    lastSort: prevEvent.sort,
                                    afterEventName: prevEvent.displayName,
                                  };
                                } else {
                                  newSort =
                                    (prevEvent.sort + nextEvent.sort) / 2;
                                  sortCalcDetails = {
                                    case: 'between',
                                    prevSort: prevEvent.sort,
                                    nextSort: nextEvent.sort,
                                    prevName: prevEvent.displayName,
                                    nextName: nextEvent.displayName,
                                  };
                                }
                              }
                            }

                            // Check if sort value would actually change
                            if (
                              isDraggingWithinSameDate &&
                              Math.abs(newSort - draggedEvent.sort) < 0.0001
                            ) {
                              console.log(
                                'Sort value unchanged - skipping update:',
                                {
                                  eventName: draggedEvent.displayName,
                                  currentSort: draggedEvent.sort,
                                  calculatedSort: newSort,
                                  difference: Math.abs(
                                    newSort - draggedEvent.sort,
                                  ),
                                  change: draggedEvent.change,
                                },
                              );
                              return;
                            }

                            console.log('Sort calculation:', {
                              targetDate: targetDate.toLocaleDateString(),
                              insertAfterEventId,
                              totalEventsOnDate: allEventsOnTargetDate.length,
                              newSort,
                              ...sortCalcDetails,
                            });

                            // Directly update the payOn date and sort value
                            // This is different from grid drag-drop which uses reorderItemEvent
                            // Calendar knows the exact date and sort, so we set them directly
                            console.log('=== DRAG DROP START ===');
                            console.log('[DRAG] draggedEvent FULL:', JSON.stringify({
                              id: draggedEvent.id,
                              schId: draggedEvent.schId,
                              itemId: draggedEvent.item.id,
                              pos: draggedEvent.pos,
                              displayName: draggedEvent.displayName,
                              payOn: draggedEvent.payOn,
                              dueOn: draggedEvent.dueOn,
                              sort: draggedEvent.sort,
                              change: draggedEvent.change ? {
                                id: draggedEvent.change.id,
                                schId: draggedEvent.change.schId,
                                itemId: draggedEvent.change.itemId,
                                pos: draggedEvent.change.pos,
                                payOn: draggedEvent.change.payOn,
                                sort: draggedEvent.change.sort,
                              } : null,
                            }, null, 2));
                            console.log('[DRAG] Target:', {
                              targetDate: targetDate.toISOString(),
                              newSort,
                            });

                            await budgetTrackerService.saveItemEventChange(
                              draggedEvent,
                              {
                                payOn: targetDate,
                                sort: newSort,
                              },
                            );

                            console.log('[DRAG] saveItemEventChange completed');
                            console.log('=== DRAG DROP END ===');
                          }
                        : undefined
                    }
                    currency={currency}
                    onTitleChange={setCalendarTitle}
                    hideTitle={!isMobile}
                  />
                ) : null}
              </div>
            </>
          )}
        </div>
      </IonContent>

      <ItemEditModal
        isOpen={isItemEditModalOpen}
        onClose={() => setIsItemEditModalOpen(false)}
        item={selectedItem ?? undefined}
        accounts={accounts}
        categories={categories}
        items={items}
      />

      <AccountForm
        isOpen={isAccountEditModalOpen}
        onClose={() => setIsAccountEditModalOpen(false)}
        onSave={handleAccountSave}
        isEditing={true}
        account={selectedAccountForEdit ?? undefined}
        isSaving={isAccountSaving}
        focusField="balance"
      />

      <AITransactionAnalysisDialog
        isOpen={isAIDialogOpen}
        onClose={() => setIsAIDialogOpen(false)}
        mode="planner"
        existingBudgetId={selectedBudgetId}
        budgetAccounts={accounts}
        plannerItems={filteredPlannerEvents}
        onConfirm={handleConfirmMatches}
        onLoadingChange={handleAILoadingChange}
      />

      {/* AI Loading Modal - managed by parent to persist after dialog closes */}
      <AILoadingModal
        isOpen={aiLoading}
        isProcessingAI={aiLoading}
        loadingStage={aiLoadingStage}
        loadingMessage={aiLoadingMessage}
      />
    </>
  );
};

export default PlannerPage;
