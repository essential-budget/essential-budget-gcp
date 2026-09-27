// src/pages/PlannerPage.tsx

import React, {
  useState,
  useMemo,
  useEffect,
  useCallback,
  useLayoutEffect,
  useRef,
} from 'react';
import { flushSync } from 'react-dom';
import { IonContent, IonList, IonItem, IonLabel } from '@ionic/react';
import { checkmarkOutline, calendarOutline } from 'ionicons/icons';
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
import { DataGridColumn, GridSettingsTab } from '@/core/components/DataGrid';
import { useVisibilityGate } from '@/core/hooks/useVisibilityGate';
import { Icon } from '@/core/components/Icon';
import { StorageUtils } from '@/core/utils/StorageUtils';
import {
  GridFlowEvent,
  FlowEvent,
  FlowEventHeader,
  PlannerHeaderType,
  Flow,
  Account,
  Category,
  Budget,
} from '@my-eb-app/shared/types/budget-tracker';
import { useApp } from '@/core/features/app/contexts/AppContext';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import { OrderedEntityWithId } from '@/core/types';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import { SearchUtils } from '@/core/utils/SearchUtils';
import { useSetAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import FlowEditModal from '@/features/budget-tracker/items-mgmt/components/FlowEditModal';
import AccountForm from '@/features/budget-tracker/accounts-mgmt/components/AccountEditModal';
import {
  ReconciliationDialog,
  useReconciliationLauncher,
} from '@/features/ai/transaction-analysis';
import { DateUtils } from '@my-eb-app/shared';
import { ApiUserRepository } from '@/core/features/user-account/repositories/ApiUserRepository';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';
import { useHistory, useLocation, useParams } from 'react-router-dom';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { ROUTES } from '@/core/features/app/Routes';

// Type guard to check if an item is a header
const isFlowEventHeader = (event: GridFlowEvent): event is FlowEventHeader => {
  return 'header' in event && event.header === true;
};

/**
 * Finds the nearest non-header FlowEvent from a given index
 * @param events Array of GridFlowEvents to search
 * @param startIndex Starting index position
 * @param direction 'up' to search backwards, 'down' to search forwards
 * @returns The nearest FlowEvent or null if none found
 */
export function findNearestFlowEvent(
  eventId: string,
  events: GridFlowEvent[],
  startIndex: number,
  direction: 'up' | 'down' = 'up',
): FlowEvent | null {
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
    if (event && !isFlowEventHeader(event) && event.id !== eventId) {
      return event as FlowEvent;
    }
  }

  return null;
}

interface RouteParams {
  budgetId: string;
  viewMode?: string;
}

const DEFAULT_VIEW_MODE = 'grid';

const PlannerPage: React.FC = () => {
  const { currency, settings, refreshSettings } = useApp();
  const { canEditContent } = useBudgetPermission();
  const setConfig = useSetAppHeaderConfig();
  const history = useHistory();
  const location = useLocation();
  const { budgetId, viewMode: viewModeParam } = useParams<RouteParams>();

  // URL is the source of truth for view mode (like ChartsPage pattern)
  const viewMode: 'grid' | 'calendar' =
    viewModeParam === 'calendar'
      ? 'calendar'
      : viewModeParam === 'grid'
        ? 'grid'
        : StorageUtils.getPlannerViewModeSync() || DEFAULT_VIEW_MODE;

  const { budgetTrackerService } = useApp();
  const { request, requestOrThrow } = useApiRequest();
  const toolbarRef = useRef<PlannerToolbarRef>(null);
  const calendarRef = useRef<PlannerCalendarRef>(null);
  const [selectedFlowEvent, setSelectedFlowEvent] = useState<FlowEvent | null>(
    null,
  );
  const [flowEvents, setFlowEvents] = useState<GridFlowEvent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [filteredEvents, setFilteredEvents] = useState<GridFlowEvent[]>([]);
  const [filteredCount, setFilteredCount] = useState(0);
  const [selectedBudget, setSelectedBudget] = useState<Budget | null>(null);
  const selectedBudgetId = selectedBudget?.id;
  const [currentCalendarView, setCurrentCalendarView] =
    useState<string>('dayGridMonth');
  const [calendarTitle, setCalendarTitle] = useState<string>('');
  const [maxEventsPerDay, setMaxEventsPerDay] = useState<number | null>(5);

  // Memoize filtered planner events (no headers) — used by both the grid and the
  // reconciliation launcher. Defined here (not later) because the launcher needs it.
  const filteredPlannerEvents = useMemo(
    () =>
      flowEvents.filter(
        (event): event is FlowEvent => !isFlowEventHeader(event),
      ),
    [flowEvents],
  );

  const reconciliation = useReconciliationLauncher({
    plannerFlowEvents: filteredPlannerEvents,
    initialDefaultMode: 'auto-resolve',
  });

  const [shouldScrollToSelection, setShouldScrollToSelection] = useState(false);
  const [openGridSettings, setOpenGridSettings] = useState<(() => void) | null>(
    null,
  );

  // Use ref to track previous viewMode for detecting changes
  const prevViewModeRef = useRef(viewMode);

  // Handle selection preservation when switching view modes
  useEffect(() => {
    const prevViewMode = prevViewModeRef.current;
    prevViewModeRef.current = viewMode;

    // Only act if viewMode actually changed
    if (prevViewMode === viewMode) return;
    if (!selectedFlowEvent) return;

    if (viewMode === 'grid') {
      // Switching to grid view - signal grid to scroll to selected item
      setShouldScrollToSelection(true);
    } else if (viewMode === 'calendar' && calendarRef.current) {
      // Switching to calendar view - navigate to selected item's date
      let eventDate: Date;
      const payOn = selectedFlowEvent.payOn;

      if (payOn && typeof payOn === 'object') {
        if ('toDate' in payOn && typeof (payOn as any).toDate === 'function') {
          eventDate = payOn as any;
        } else if ('seconds' in payOn) {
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

      // Small delay to ensure calendar is rendered
      setTimeout(() => {
        calendarRef.current?.gotoDate(eventDate);
      }, 100);
    }
  }, [viewMode, selectedFlowEvent]);

  // Deep-link selection: when the planner is opened with ?itemId=&dueDate= (for
  // example from a "Bills Due Soon" notification tapping a specific bill), select
  // that flow's occurrence once events have loaded. Occurrence ids are
  // itemId-scheduleId-position, so resolve the match by itemId + due date rather
  // than reconstructing the id. Keyed on the query string so a later, different
  // deep-link re-selects even if this page instance stays mounted; a target is
  // only marked handled once it actually matches (events load asynchronously).
  const appliedDeepLinkRef = useRef<string | null>(null);
  useEffect(() => {
    if (appliedDeepLinkRef.current === location.search) return;

    const params = new URLSearchParams(location.search);
    const targetItemId = params.get('itemId');
    const targetDueDate = params.get('dueDate');
    if (!targetItemId || !targetDueDate) {
      appliedDeepLinkRef.current = location.search; // no target on this route
      return;
    }

    const targetTime = DateUtils.toDateAtNoon(targetDueDate).getTime();
    const match = filteredPlannerEvents.find(
      (event) =>
        event.item?.id === targetItemId &&
        DateUtils.toDateAtNoon(event.dueOn).getTime() === targetTime,
    );
    if (!match) return; // events may still be loading — retry on the next update

    appliedDeepLinkRef.current = location.search;
    budgetTrackerService.selectFlowEvent(match);
    setShouldScrollToSelection(true);
    if (viewMode === 'calendar') {
      // Let the calendar mount before navigating (mirrors the view-switch effect).
      const eventDate = DateUtils.toDateAtNoon(match.dueOn);
      setTimeout(() => calendarRef.current?.gotoDate(eventDate), 100);
    }
  }, [location.search, filteredPlannerEvents, viewMode, budgetTrackerService]);

  // Extract totals signature to use as stable dependency
  // Only changes when accounts are added/removed, not when headers change
  const totalsSignature = useMemo(() => {
    const firstEvent = flowEvents.find((event) => !isFlowEventHeader(event)) as
      | FlowEvent
      | undefined;
    return firstEvent?.totals?.map((t) => t.nm).join(',') || '';
  }, [flowEvents]);

  // Important: Only call setSelectedHeaderType in subscription
  // to stay in sync with the BudgetTrackerService state
  const [selectedHeaderType, setSelectedHeaderType] = useState<
    PlannerHeaderType | undefined
  >();

  const [isMobile, setIsMobile] = useState(
    typeof window !== 'undefined' && window.innerWidth < 768,
  );

  // State for FlowEditModal
  const [isFlowEditModalOpen, setIsFlowEditModalOpen] = useState(false);
  const [selectedFlow, setSelectedFlow] = useState<Flow | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [flows, setFlows] = useState<Flow[]>([]);

  // State for AccountEditModal (opened via double-click on account header)
  const [isAccountEditModalOpen, setIsAccountEditModalOpen] = useState(false);
  const [selectedAccountForEdit, setSelectedAccountForEdit] =
    useState<Account | null>(null);
  const [isAccountSaving, setIsAccountSaving] = useState(false);

  // Only recalculate columns when totals structure, currency, or account balances change
  // NOT when flowEvents changes (which happens when headers are added/removed)
  const accountBalancesSignature = useMemo(
    () => accounts.map((a) => `${a.id}:${a.bal}`).join(','),
    [accounts],
  );

  // Read at click time, not captured: DataGrid keeps the FIRST
  // headerComponentParams until the column structure changes, and a new
  // account version with the same balance does not change it. A handler that
  // closed over `accounts` therefore opened the editor with a stale version
  // and the save was rejected as a conflict (R005).
  // Synced in a layout effect, not during render: a render React discards
  // (concurrent rendering, StrictMode) must not leave its values in the refs.
  // Layout effects run before the browser paints, so no click can land
  // between a commit and the sync.
  const accountsRef = useRef(accounts);
  const canEditContentRef = useRef(canEditContent);
  useLayoutEffect(() => {
    accountsRef.current = accounts;
    canEditContentRef.current = canEditContent;
  }, [accounts, canEditContent]);

  // Handle double-click on account balance header to open edit modal.
  // Stable identity: it reads everything it needs from the refs above.
  const handleAccountDoubleClick = useCallback((accountId: string) => {
    if (!canEditContentRef.current) return;
    const account = accountsRef.current.find((a) => a.id === accountId);
    if (account) {
      setSelectedAccountForEdit(account);
      setIsAccountEditModalOpen(true);
    }
  }, []);

  // Handle saving account from the edit modal. Throws so the modal stays open
  // on failure: a version conflict reaches the modal's conflict dialog with
  // the user's edits kept, and other errors reach StandardModalLayout's toast.
  const handleAccountSave = useCallback(
    async (account: Account) => {
      setIsAccountSaving(true);
      await requestOrThrow(
        (opts) => budgetTrackerService.saveAccount(account, true, opts),
        {
          context: 'save account',
          showErrorToast: false,
          awaitSSEConfirmation: true,
          onSettled: () => setIsAccountSaving(false),
        },
      );
      setIsAccountEditModalOpen(false);
    },
    [budgetTrackerService, requestOrThrow],
  );

  const allColumns: DataGridColumn[] = useMemo(
    () => getColumns(flowEvents, currency, accounts, handleAccountDoubleClick),
    [
      totalsSignature,
      currency,
      accountBalancesSignature,
      handleAccountDoubleClick,
    ],
  );

  // Create a search function with formatted category type for searching "Income", "Expense", "Transfer".
  // Lazy (R-H4): the index used to rebuild eagerly on EVERY flowEvents
  // emission (hundreds of events x 5 indexed fields per mutation/SSE event,
  // even with search closed). The memo now returns a factory that builds the
  // index on first use per emission; with no active search nothing is built.
  const searchEvents = useMemo(() => {
    let index: ((query: string) => FlowEvent[]) | null = null;

    return (query: string) => {
      if (!index) {
        const eventsWithFormattedType = (
          flowEvents.filter((event) => !isFlowEventHeader(event)) as FlowEvent[]
        ).map((event) => ({
          ...event,
          typFormatted:
            event.item.category?.typ === 'I'
              ? 'Income'
              : event.item.category?.typ === 'T'
                ? 'Transfer'
                : 'Expense',
        }));

        index = SearchUtils.createSearchIndex(eventsWithFormattedType, {
          fields: [
            { field: 'displayName' },
            { field: 'stsFormatted' },
            { field: 'item.category.nm' },
            { field: 'item.account.nm' },
            { field: 'typFormatted' },
          ],
        });
      }
      return index(query);
    };
  }, [flowEvents]);

  // Create debounced search function ONCE using useMemo
  const debouncedSearch = useMemo(() => {
    return SearchUtils.debounce<[string], void>((query: string) => {
      if (!query.trim()) {
        // If search is empty, show all events
        setFilteredEvents(flowEvents);
        setFilteredCount(0);
        return;
      }

      // Search and get matching events
      const matchedEvents = searchEvents(query);

      // If we have headers, we need to include relevant headers
      if (selectedHeaderType !== PlannerHeaderType.None) {
        const headerMap = new Map<string, FlowEventHeader>();

        // Extract all headers
        flowEvents.forEach((event) => {
          if (isFlowEventHeader(event)) {
            headerMap.set(event.id, event);
          }
        });

        // Find which headers should be visible based on their associated events
        const visibleHeaderIds = new Set<string>();

        // For each matched event, find its associated header
        flowEvents.forEach((event, index) => {
          if (isFlowEventHeader(event)) {
            return; // Skip headers
          }

          // Find if this event is in our matched set
          const isMatched = matchedEvents.some(
            (matched) => matched.id === event.id,
          );

          if (isMatched) {
            // Find the header for this event by looking backwards
            for (let i = index - 1; i >= 0; i--) {
              const potentialHeader = flowEvents[i];
              if (isFlowEventHeader(potentialHeader)) {
                visibleHeaderIds.add(potentialHeader.id);
                break;
              }
            }
          }
        });

        // Create a filtered list that includes headers and matched events
        const filteredWithHeaders = flowEvents.filter((event) => {
          if (isFlowEventHeader(event)) {
            return visibleHeaderIds.has(event.id);
          }
          return matchedEvents.some((matched) => matched.id === event.id);
        });

        setFilteredEvents(filteredWithHeaders);
        const nonHeaderCount = filteredWithHeaders.filter(
          (event) => !isFlowEventHeader(event),
        ).length;
        setFilteredCount(nonHeaderCount);
      } else {
        // If no headers, just use the matched events
        setFilteredEvents(matchedEvents);
        setFilteredCount(matchedEvents.length);
      }
    }, 300);
  }, [flowEvents, searchEvents, selectedHeaderType]);

  // Load maxEventsPerDay from settings
  useEffect(() => {
    if (settings?.maxEvtDay !== undefined) {
      setMaxEventsPerDay(settings.maxEvtDay);
    }
  }, [settings]);

  // Handle window resize for large screen detection
  useEffect(() => {
    const handleResize = () => {
      const mobile = window.innerWidth < 768;
      setIsMobile((prev) => (prev === mobile ? prev : mobile));
    };
    // Debounce resize handler
    let rafId: number;
    const debouncedResize = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(handleResize);
    };
    window.addEventListener('resize', debouncedResize);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', debouncedResize);
    };
  }, []);

  const gate = useVisibilityGate();

  /**
   * Synchronizes planner state with flowEvents$ observable stream.
   *
   * For financial accuracy, we must process all events without debouncing
   * or coalescing. Performance optimizations are handled by:
   *
   * 1. Using requestAnimationFrame to batch UI updates
   * 2. Aligning updates with browser render cycles
   * 3. Preventing layout thrashing with AG Grid
   */
  useEffect(() => {
    // All snapshot streams route through the visibility gate (R-H2): while
    // this tab is hidden (Ionic keeps it mounted), emissions buffer
    // latest-wins and apply once on re-enter instead of re-rendering a
    // hidden page on every SSE event. Subscriptions stay live; only the
    // React work is deferred.
    const subscriptions = [
      // Watch for updated header type
      budgetTrackerService.headerType$.subscribe((headerType) => {
        gate('headerType', () => setSelectedHeaderType(headerType));
      }),

      budgetTrackerService.selectedFlowEvent$.subscribe((flowEvent) =>
        gate('selectedFlowEvent', () => setSelectedFlowEvent(flowEvent)),
      ),

      // Watch for accounts, categories, and items (needed for FlowEditModal)
      budgetTrackerService.accounts$.subscribe((accounts) => {
        gate('accounts', () => setAccounts(accounts || []));
      }),

      budgetTrackerService.categories$.subscribe((categories) => {
        gate('categories', () => setCategories(categories || []));
      }),

      budgetTrackerService.flows$.subscribe((flows) => {
        gate('flows', () => setFlows(flows || []));
      }),

      // Watch for selected budget
      budgetTrackerService.selectedBudget$.subscribe((budget) => {
        gate('selectedBudget', () => setSelectedBudget(budget));
      }),

      // Watch for planner events (resolved filtered out + headers added by service)
      budgetTrackerService.plannerEvents$.subscribe({
        next: (events) =>
          gate('plannerEvents', () => {
            setFlowEvents(events);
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
          }),
        error: (error) => {
          console.error('Error loading planner events:', error);
        },
      }),
    ];

    // Cleanup both subscriptions
    return () => subscriptions.forEach((sub) => sub.unsubscribe());
  }, [budgetTrackerService, debouncedSearch, searchQuery]);

  // Initialize filtered events with all events
  useEffect(() => {
    if (!searchQuery.trim()) {
      setFilteredEvents(flowEvents);
    }
  }, [flowEvents, searchQuery]);

  const selectHeaderType = async (headerType: PlannerHeaderType) => {
    await budgetTrackerService.setHeaderType(headerType);
  };

  // Row Headers options for Grid Settings dialog
  const HEADER_OPTIONS = [
    { type: PlannerHeaderType.None, label: 'No Headers' },
    { type: PlannerHeaderType.PayPeriod, label: 'Pay Period Headers' },
    { type: PlannerHeaderType.Week, label: 'Week Headers' },
    { type: PlannerHeaderType.Month, label: 'Month Headers' },
    { type: PlannerHeaderType.Quarterly, label: 'Quarterly Headers' },
    { type: PlannerHeaderType.Yearly, label: 'Yearly Headers' },
  ];

  // Build the Row Headers tab content for Grid Settings dialog
  const settingsAdditionalTabs = useMemo((): GridSettingsTab[] => {
    return [
      {
        id: 'row-headers',
        label: 'Row Headers',
        content: (
          <IonList inset={true}>
            {HEADER_OPTIONS.map((option) => (
              <IonItem
                key={option.type}
                button
                onClick={() => selectHeaderType(option.type)}
                detail={false}
              >
                <IonLabel>{option.label}</IonLabel>
                {selectedHeaderType === option.type && (
                  <Icon
                    ionIcon={checkmarkOutline}
                    slot="end"
                    color="var(--ion-color-primary)"
                  />
                )}
              </IonItem>
            ))}
          </IonList>
        ),
      },
    ];
  }, [selectedHeaderType]);

  // Simple handler that uses the memoized debounced function
  const handleSearch = useCallback(
    (query: string) => {
      setSearchQuery(query); // Update the query state immediately for UI feedback
      debouncedSearch(query); // Use the memoized debounced function
    },
    [debouncedSearch],
  );

  /**
   * Handles reordering of flow events in the planner grid
   *
   * @param draggedData The data of the dragged item
   * @param toIndex The index where the item was dropped
   */
  const handleReorder = (draggedData: OrderedEntityWithId, toIndex: number) => {
    // Don't allow reordering headers
    if ((draggedData as GridFlowEvent).header) return;

    // Call the service method to handle the complex reordering logic
    // Wrapped in request() for offline check — service handles optimistic updates internally
    request(
      () => budgetTrackerService.reorderFlowEvent(draggedData.id, toIndex),
      { context: 'reorder planner event' },
    );
  };

  const handleSelected = (flowEvent: FlowEvent | null) => {
    budgetTrackerService.selectFlowEvent(flowEvent);
  };

  const handleEditFlow = (item: Flow) => {
    setSelectedFlow(item);
    budgetTrackerService.selectFlow(item.id);
    setIsFlowEditModalOpen(true);
  };

  const handleRowDoubleClick = (flowEvent: FlowEvent) => {
    toolbarRef.current?.handleEdit(flowEvent);
  };

  const handleViewModeChange = async (mode: 'grid' | 'calendar') => {
    await StorageUtils.set('plannerViewMode', mode);

    // Navigate to the appropriate route - the useEffect will handle selection preservation
    const route = ROUTES.BUDGET_TRACKER_PLANNER_VIEW.replace(
      ':budgetId',
      budgetId,
    ).replace(':viewMode', mode);
    history.replace(route);
  };

  // Matching is deterministic (no AI provider), so it needs no subscription:
  // edit access is the whole entitlement.
  const canReconcile = canEditContent;
  const handleReconcile = () => {
    if (canReconcile) reconciliation.open('auto-resolve');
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

  // Events to display: resolved events are already filtered out by the service.
  // When searching, filter out orphan headers (headers with no matching events).
  const eventsToDisplay = useMemo(() => {
    const baseEvents = searchQuery.trim() ? filteredEvents : flowEvents;

    // If not searching, use events directly (service already filters resolved)
    if (!searchQuery.trim()) {
      return baseEvents;
    }

    // When searching, filter out orphan headers (headers followed by another header or end of list)
    return baseEvents.filter((event, index, arr) => {
      if (!isFlowEventHeader(event)) {
        return true; // Keep all non-header events
      }
      // For headers, check if the next item exists and is not a header
      const nextItem = arr[index + 1];
      return nextItem !== undefined && !isFlowEventHeader(nextItem);
    });
  }, [searchQuery, filteredEvents, flowEvents]);

  if (isLoading) {
    return <DelayedSpinner delay={500} />;
  }

  // In calendar view, show empty calendar instead of "No Results" message
  // The calendar provides useful context (dates, navigation) even with no events
  const showEmptyMessage = eventsToDisplay?.length === 0 && viewMode === 'grid';

  return (
    <>
      <IonContent>
        <div className="page-layout">
          <PlannerToolbar
            ref={toolbarRef}
            selectedFlowEvent={selectedFlowEvent ?? undefined}
            onEditFlow={handleEditFlow}
            flowEvents={eventsToDisplay}
            accounts={accounts}
            allColumns={allColumns}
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
              // Edit access is the only requirement. Matching is free, and a
              // budget whose bank data predates a lapsed subscription keeps
              // working through file upload.
              canReconcile ? handleReconcile : undefined
            }
            onOpenGridSettings={openGridSettings ?? undefined}
          />
          {showEmptyMessage ? (
            searchQuery.trim() ? (
              <EmptyListMessage
                listName="Results"
                description="No events match your search query."
                showToolbarTip={false}
                icon={calendarOutline}
              />
            ) : (
              // This should never actually happen, since the planner
              // tab should be disabled if there are no flows.
              <EmptyListMessage
                listName="Flow Events"
                description="These are dynamically generated from your flow schedules."
                showToolbarTip={false}
                icon={calendarOutline}
              />
            )
          ) : (
            <div className="grid-container">
              {viewMode === 'grid' ? (
                <>
                  <PlannerGrid
                    events={eventsToDisplay}
                    categories={categories}
                    selectedFlowEvent={selectedFlowEvent ?? undefined}
                    columns={allColumns}
                    onReorder={canEditContent ? handleReorder : undefined}
                    onSelect={handleSelected}
                    onRowDoubleClick={handleRowDoubleClick}
                    disableDragging={!canEditContent || filteredCount > 0}
                    scrollToSelection={shouldScrollToSelection}
                    onSettingsReady={(openFn) =>
                      setOpenGridSettings(() => openFn)
                    }
                    settingsAdditionalTabs={settingsAdditionalTabs}
                  />
                </>
              ) : viewMode === 'calendar' ? (
                <PlannerCalendar
                  ref={calendarRef}
                  events={eventsToDisplay}
                  categories={categories}
                  selectedFlowEvent={selectedFlowEvent ?? undefined}
                  onSelect={handleSelected}
                  onDoubleClick={handleRowDoubleClick}
                  maxEventsPerDay={maxEventsPerDay}
                  onReorder={
                    canEditContent
                      ? (eventId, targetDate, insertAfterEventId) => {
                          // 1. Apply optimistic update and force synchronous React render
                          // flushSync ensures React renders before this returns, so
                          // PlannerCalendar can call info.revert() with correct state
                          flushSync(() => {
                            budgetTrackerService.moveFlowEventOptimistic(
                              eventId,
                              targetDate,
                              insertAfterEventId,
                            );
                          });

                          // 2. Persist to backend with SSE confirmation tracking
                          // UI already updated via optimistic update above
                          // On error the optimistic move is rolled back; a
                          // genuinely dropped SSE stream is restored by the
                          // heartbeat monitor's reconnect + refetch.
                          request(
                            (opts) =>
                              budgetTrackerService.reorderFlowEventToDate(
                                eventId,
                                targetDate,
                                insertAfterEventId,
                                opts,
                              ),
                            {
                              context: 'reorder flow event',
                              awaitSSEConfirmation: true,
                            },
                          );
                        }
                      : undefined
                  }
                  currency={currency}
                  onTitleChange={setCalendarTitle}
                  hideTitle={!isMobile}
                />
              ) : null}
            </div>
          )}
        </div>
      </IonContent>

      <FlowEditModal
        isOpen={isFlowEditModalOpen}
        onClose={() => setIsFlowEditModalOpen(false)}
        flow={selectedFlow ?? undefined}
        accounts={accounts}
        categories={categories}
        flows={flows}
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

      {/*
        Lazy-mount ReconciliationDialog. It internally calls
        usePlaidAccounts() at the top level, which fires /api/plaid/accounts
        on mount — if we mount it eagerly, every Planner load pays that
        cost even when the user never opens reconciliation. Mounting on
        demand keeps Plaid fetches scoped to when the dialog is actually
        in use (user-triggered open, or AI loading that opens it).
      */}
      {reconciliation.isOpen && (
        <ReconciliationDialog
          isOpen={reconciliation.isOpen}
          onClose={reconciliation.close}
          availableModes={['auto-resolve', 'compare-budget']}
          defaultMode={reconciliation.defaultMode}
          budgetId={selectedBudgetId || ''}
          budgetAccounts={accounts}
          plannerFlowEvents={filteredPlannerEvents}
          // The budget's own Plaid-data flag, NOT usePlaidAccess's canUsePlaid
          // (which is premium AND plaid): the dialog combines it with live
          // linkage and the subscription itself to decide between the bank
          // pull and file upload.
          budgetHasPlaidData={selectedBudget?.plaid === true}
          accounts={accounts}
          categories={categories}
          flows={flows}
          currency={currency}
          onConfirm={reconciliation.onConfirm}
          onLoadingChange={reconciliation.onLoadingChange}
          aiLoading={reconciliation.aiLoading}
          aiLoadingMessage={reconciliation.aiLoadingMessage}
        />
      )}
    </>
  );
};

export default PlannerPage;
