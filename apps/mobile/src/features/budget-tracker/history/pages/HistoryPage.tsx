import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  useMemo,
} from 'react';
import { IonContent, IonList, IonItem, IonLabel } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { useVisibilityGate } from '@/core/hooks/useVisibilityGate';
import { checkmarkOutline, timeOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { GridApi, GridReadyEvent } from 'ag-grid-community';
import { useAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import HistoryItemsGrid, {
  getHistoryColumns,
} from '@/features/budget-tracker/history/components/HistoryGrid';
import HistoryToolbar, {
  HistoryToolbarRef,
} from '@/features/budget-tracker/history/components/HistoryToolbar';
import HistoryViewModal from '@/features/budget-tracker/history/components/HistoryViewModal';
import HistoryUndoConfirmDialog from '@/features/budget-tracker/history/components/HistoryUndoConfirmDialog';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import EmptyListMessage from '@/core/components/EmptyListMessage/EmptyListMessage';
import { DataGridColumn } from '@/core/components/DataGrid';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useDateFormatContext } from '@/core/contexts/DateFormatContext';
import { Preferences } from '@capacitor/preferences';
import {
  HistoryItem,
  FlowEventStatus,
  Flow,
  Account,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import { SearchUtils } from '@/core/utils/SearchUtils';

const HISTORY_PAGE_SIZE = 100;

const HistoryPage: React.FC = () => {
  const { currency, budgetTrackerService } = useApp();
  const { dateFormat } = useDateFormatContext();
  const { setConfig } = useAppHeaderConfig();
  const toolbarRef = useRef<HistoryToolbarRef>(null);

  // History items state (like PlannerPage's flowEvents)
  const [_historyItems, setHistoryItems] = useState<HistoryItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMoreItems, setHasMoreItems] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [filteredItems, setFilteredItems] = useState<HistoryItem[]>([]);
  const [arePreferencesLoaded, setArePreferencesLoaded] = useState(false);
  const [areColumnsLoaded, setAreColumnsLoaded] = useState(false);

  const [selectedHistoryItem, setSelectedHistoryItem] =
    useState<HistoryItem | null>(null);
  const [visibleColumns, setVisibleColumns] = useState<Set<string>>(new Set());
  const [isViewModalOpen, setIsViewModalOpen] = useState(false);
  const [selectedStatuses, setSelectedStatuses] = useState<
    Set<FlowEventStatus>
  >(new Set([FlowEventStatus.Resolved, FlowEventStatus.Deleted]));
  const [canUndo, setCanUndo] = useState(false);
  const [showUndoAlert, setShowUndoAlert] = useState(false);
  const [showFilterModal, setShowFilterModal] = useState(false);
  const [currentFlows, setCurrentFlows] = useState<Flow[]>([]);
  const [currentAccounts, setCurrentAccounts] = useState<Account[]>([]);
  const [currentCategories, setCurrentCategories] = useState<Category[]>([]);
  const gridApiRef = useRef<GridApi | null>(null);
  const searchQueryRef = useRef(searchQuery);
  const [openGridSettings, setOpenGridSettings] = useState<(() => void) | null>(
    null,
  );

  // Keep ref in sync with state
  useEffect(() => {
    searchQueryRef.current = searchQuery;
  }, [searchQuery]);

  // Load history items from API (initial load, refresh, or search)
  const loadHistoryItems = useCallback(
    async (query: string = '') => {
      try {
        const result = await budgetTrackerService.getHistoryItemsWithCursor(
          query.trim(),
          {
            lastDoc: null,
            limit: HISTORY_PAGE_SIZE,
            status: Array.from(selectedStatuses),
          },
        );
        setHistoryItems(result.items);
        setFilteredItems(result.items);
        setHasMoreItems(result.hasMoreRows);
        setIsLoading(false);
      } catch (error) {
        console.error('Error loading history items:', error);
        setIsLoading(false);
      }
    },
    [budgetTrackerService, selectedStatuses],
  );

  // Load more items (pagination) - works for both regular and search results
  const loadMoreItems = useCallback(async () => {
    if (isLoadingMore || !hasMoreItems) return;

    setIsLoadingMore(true);
    try {
      // Use offset-based pagination - pass the current count as offset
      const result = await budgetTrackerService.getHistoryItemsWithCursor(
        searchQuery.trim(),
        {
          lastDoc: filteredItems.length, // Use filtered items length as offset
          limit: HISTORY_PAGE_SIZE,
          status: Array.from(selectedStatuses),
        },
      );

      // Append new items to existing list
      const newItems = [...filteredItems, ...result.items];
      setHistoryItems(newItems);
      setFilteredItems(newItems);
      setHasMoreItems(result.hasMoreRows);
    } catch (error) {
      console.error('Error loading more history items:', error);
    } finally {
      setIsLoadingMore(false);
    }
  }, [
    budgetTrackerService,
    selectedStatuses,
    filteredItems,
    isLoadingMore,
    hasMoreItems,
    searchQuery,
  ]);

  // Initial load and reload when status filter changes
  // Note: loadHistoryItems changes identity when selectedStatuses changes
  // Uses ref for searchQuery to avoid re-running on search changes (debounced search handles that)
  useEffect(() => {
    if (!arePreferencesLoaded || !areColumnsLoaded) return;
    setIsLoading(true);
    setHasMoreItems(true);
    loadHistoryItems(searchQueryRef.current);
  }, [loadHistoryItems, arePreferencesLoaded, areColumnsLoaded]);

  // Debounced server-side search
  const debouncedSearch = useMemo(() => {
    return SearchUtils.debounce<[string], void>(async (query: string) => {
      setIsLoading(true);
      setHasMoreItems(true);
      await loadHistoryItems(query);
    }, 300);
  }, [loadHistoryItems]);

  // Load column preferences
  useEffect(() => {
    const loadPreferences = async () => {
      const baseColumns = getHistoryColumns(currency, dateFormat);
      if (baseColumns?.length === 0) return;

      try {
        const { value } = await Preferences.get({
          key: 'history-visible-columns',
        });
        const savedColumns = value ? JSON.parse(value) : null;
        if (savedColumns) {
          setVisibleColumns(new Set(savedColumns));
        } else {
          setVisibleColumns(new Set(baseColumns.map((col) => col.key)));
        }
      } catch (error) {
        console.error('Error loading history column preferences:', error);
        setVisibleColumns(new Set(baseColumns.map((col) => col.key)));
      } finally {
        setAreColumnsLoaded(true);
      }
    };
    loadPreferences();
  }, [currency, dateFormat]);

  // Load status filter preference
  useEffect(() => {
    const loadStatusPreference = async () => {
      try {
        const { value } = await Preferences.get({
          key: 'history-status-filters',
        });
        if (value) {
          const savedStatuses = JSON.parse(value);
          if (Array.isArray(savedStatuses) && savedStatuses.length > 0) {
            setSelectedStatuses(new Set(savedStatuses));
          }
        }
      } catch (error) {
        console.error('Error loading history status preference:', error);
      } finally {
        setArePreferencesLoaded(true);
      }
    };
    loadStatusPreference();
  }, []);

  // Subscribe to current items for popup data
  const gate = useVisibilityGate();

  useEffect(() => {
    // Snapshot streams buffer latest-wins while this tab is hidden (R-H2)
    const flowsSubscription = budgetTrackerService.flows$.subscribe({
      next: (flows) => gate('flows', () => setCurrentFlows(flows || [])),
      error: (error) => console.error('Error loading flows:', error),
    });

    const accountsSubscription = budgetTrackerService.accounts$.subscribe({
      next: (accounts) =>
        gate('accounts', () => setCurrentAccounts(accounts || [])),
      error: (error) => console.error('Error loading accounts:', error),
    });

    const categoriesSubscription = budgetTrackerService.categories$.subscribe({
      next: (categories) =>
        gate('categories', () => setCurrentCategories(categories || [])),
      error: (error) => console.error('Error loading categories:', error),
    });

    return () => {
      flowsSubscription.unsubscribe();
      accountsSubscription.unsubscribe();
      categoriesSubscription.unsubscribe();
    };
  }, [budgetTrackerService]);

  // Subscribe to history refresh trigger (for create/delete operations that still use it)
  useEffect(() => {
    const refreshSubscription =
      budgetTrackerService.historyRefreshTrigger$.subscribe({
        next: (trigger: number) => {
          if (trigger === 0) return;
          // While hidden, N refresh triggers collapse to ONE refetch on
          // re-enter (latest-wins on a full-reload thunk, R-H2).
          gate('historyRefresh', () => loadHistoryItems());
        },
        error: (error: Error) =>
          console.error('Error in history refresh trigger:', error),
      });

    return () => refreshSubscription.unsubscribe();
  }, [budgetTrackerService, loadHistoryItems]);

  // Subscribe to history items removed (SSE events for undo operations)
  // This handles incremental updates without full reload
  useEffect(() => {
    const removedSubscription =
      budgetTrackerService.historyItemsRemoved$.subscribe({
        next: (removedIds: string[]) =>
          // Delta stream: queue mode replays EVERY removal in order on
          // re-enter; latest-wins would drop intermediate deltas (R-H2).
          gate(
            'historyRemoved',
            () => {
              // Remove items from local state (may already be removed via optimistic update)
              setHistoryItems((prev) =>
                prev.filter((item) => !removedIds.includes(item.id)),
              );
              setFilteredItems((prev) =>
                prev.filter((item) => !removedIds.includes(item.id)),
              );
            },
            'queue',
          ),
        error: (error: Error) =>
          console.error('Error in history items removed:', error),
      });

    return () => removedSubscription.unsubscribe();
  }, [budgetTrackerService]);

  // Subscribe to history items added (SSE events for resolve/delete operations)
  // This handles incremental updates without API call
  useEffect(() => {
    const addedSubscription = budgetTrackerService.historyItemsAdded$.subscribe(
      {
        next: (newItems: HistoryItem[]) =>
          // Delta stream: queue mode replays EVERY batch in order on
          // re-enter (R-H2). The closed-over filters cannot change while
          // the page is hidden, and the dedup-by-id inside the functional
          // updates makes replay idempotent against optimistic state.
          gate(
            'historyAdded',
            () => {
              // Filter new items based on current status filter
              const statusFiltered = newItems.filter((item) =>
                selectedStatuses.has(item.sts as FlowEventStatus),
              );

              if (statusFiltered.length === 0) {
                return;
              }

              // Filter by search query if one is active (case-insensitive)
              const query = searchQueryRef.current.trim().toLowerCase();
              const searchFiltered = query
                ? statusFiltered.filter((item) =>
                    item.nm.toLowerCase().includes(query),
                  )
                : statusFiltered;

              if (searchFiltered.length === 0) {
                return;
              }

              // Add to local state (at the beginning since history is sorted by date desc)
              setHistoryItems((prev) => {
                // Avoid duplicates
                const existingIds = new Set(prev.map((i) => i.id));
                const uniqueNew = searchFiltered.filter(
                  (i) => !existingIds.has(i.id),
                );
                return [...uniqueNew, ...prev];
              });
              setFilteredItems((prev) => {
                const existingIds = new Set(prev.map((i) => i.id));
                const uniqueNew = searchFiltered.filter(
                  (i) => !existingIds.has(i.id),
                );
                return [...uniqueNew, ...prev];
              });
            },
            'queue',
          ),
        error: (error: Error) =>
          console.error('Error in history items added:', error),
      },
    );

    return () => addedSubscription.unsubscribe();
  }, [budgetTrackerService, selectedStatuses]);

  const handleViewItem = useCallback((item: HistoryItem) => {
    setSelectedHistoryItem(item);
    setIsViewModalOpen(true);
  }, []);

  const handleRowDoubleClick = useCallback(
    (historyItem: HistoryItem) => {
      // Use passed item directly (important for iOS where selection may not be updated yet)
      handleViewItem(historyItem);
    },
    [handleViewItem],
  );

  const handleRowSelect = useCallback((historyItem: HistoryItem | null) => {
    setSelectedHistoryItem(historyItem);
  }, []);

  const allColumns: DataGridColumn[] = useMemo(
    () => getHistoryColumns(currency, dateFormat),
    [currency, dateFormat],
  );

  const activeColumns = useMemo(() => {
    return allColumns.filter((col) => visibleColumns.has(col.key));
  }, [allColumns, visibleColumns]);

  const handleStatusToggle = useCallback(
    async (status: FlowEventStatus) => {
      const newStatuses = new Set(selectedStatuses);
      if (newStatuses.has(status)) {
        if (newStatuses.size <= 1) return;
        newStatuses.delete(status);
      } else {
        newStatuses.add(status);
      }

      setSelectedStatuses(newStatuses);

      try {
        await Preferences.set({
          key: 'history-status-filters',
          value: JSON.stringify(Array.from(newStatuses)),
        });
      } catch (error) {
        console.error('Error saving history status preference:', error);
      }
    },
    [selectedStatuses],
  );

  // Validate undo eligibility when history item is selected or items change
  // Subscribe directly to items$ to ensure we re-validate when SSE updates arrive,
  // regardless of React state update timing.
  useEffect(() => {
    if (!selectedHistoryItem) {
      setCanUndo(false);
      return;
    }

    // Subscribe to items$ so validation re-runs whenever items are updated via SSE
    const subscription = budgetTrackerService.flows$.subscribe({
      next: async () => {
        try {
          const validation =
            await budgetTrackerService.canUndoHistoryItem(selectedHistoryItem);
          setCanUndo(validation.canUndo);
        } catch (error) {
          console.error('[HistoryPage] Undo validation error:', error);
          setCanUndo(false);
        }
      },
      error: () => setCanUndo(false),
    });

    return () => subscription.unsubscribe();
  }, [selectedHistoryItem, budgetTrackerService]);

  // Optimistic undo - removes item from local state immediately
  // Note: Does NOT clear selectedHistoryItem - that's done when dialog closes
  // to allow the close animation to complete
  const handleUndoSuccess = useCallback((undoneItemId: string) => {
    // Optimistically remove the item from local state (smooth transition like PlannerGrid)
    setHistoryItems((prev) => prev.filter((item) => item.id !== undoneItemId));
    setFilteredItems((prev) => prev.filter((item) => item.id !== undoneItemId));
  }, []);

  const handleUndoItem = useCallback(() => {
    setShowUndoAlert(true);
  }, []);

  const handleUndoConfirm = useCallback(
    async (reverseBalance: boolean) => {
      if (!selectedHistoryItem) return;

      const undoneItemId = selectedHistoryItem.id;

      // Optimistic update - remove item immediately for smooth UX
      handleUndoSuccess(undoneItemId);

      try {
        await budgetTrackerService.undoHistoryItem(
          selectedHistoryItem,
          reverseBalance,
        );
        // Success - close dialog
        setShowUndoAlert(false);
      } catch (error) {
        // Revert optimistic update by reloading
        loadHistoryItems();
        throw error;
      }
    },
    [
      selectedHistoryItem,
      budgetTrackerService,
      handleUndoSuccess,
      loadHistoryItems,
    ],
  );

  const handleSearch = useCallback(
    (query: string) => {
      setSearchQuery(query);
      debouncedSearch(query);
    },
    [debouncedSearch],
  );

  const onGridReady = useCallback((params: GridReadyEvent) => {
    gridApiRef.current = params.api;
  }, []);

  // Configure the shared AppHeader
  useEffect(() => {
    setConfig({
      onSearch: handleSearch,
      searchQuery,
      filteredCount: searchQuery.trim() ? filteredItems.length : 0,
    });
  }, [handleSearch, searchQuery, filteredItems.length, setConfig]);

  // Clear config on unmount
  useEffect(() => {
    return () => setConfig({});
  }, [setConfig]);

  const hasData = filteredItems.length > 0;
  const isEmpty = !isLoading && filteredItems.length === 0;

  return (
    <>
      <IonContent>
        <div className="page-layout">
          <HistoryToolbar
            ref={toolbarRef}
            selectedHistoryItem={selectedHistoryItem || undefined}
            onViewItem={handleViewItem}
            onUndoItem={handleUndoItem}
            canUndo={canUndo}
            onOpenGridSettings={openGridSettings ?? undefined}
            onOpenFilterModal={() => setShowFilterModal(true)}
            rowCount={filteredItems.length}
            historyItems={filteredItems}
            allColumns={allColumns}
          />

          {/* Grid container - mounted only when data exists to ensure correct transition */}
          {hasData && (
            <div className="grid-container">
              <HistoryItemsGrid
                historyItems={filteredItems}
                selectedHistoryItem={selectedHistoryItem || undefined}
                onGridReady={onGridReady}
                columns={activeColumns}
                onRowSelect={handleRowSelect}
                onRowDoubleClick={handleRowDoubleClick}
                onLoadMore={loadMoreItems}
                hasMoreItems={hasMoreItems}
                onSettingsReady={(openFn) => setOpenGridSettings(() => openFn)}
              />
            </div>
          )}

          {/* Empty state message */}
          {isEmpty && (
            <EmptyListMessage
              icon={timeOutline}
              listName={
                searchQuery.trim()
                  ? 'Results'
                  : selectedStatuses.size === 2
                    ? 'History Events'
                    : selectedStatuses.has(FlowEventStatus.Resolved)
                      ? 'Resolved Events'
                      : 'Deleted Events'
              }
              description={
                searchQuery.trim()
                  ? `No ${
                      selectedStatuses.size === 2
                        ? 'history events'
                        : selectedStatuses.has(FlowEventStatus.Resolved)
                          ? 'resolved events'
                          : 'deleted events'
                    } match your search query.`
                  : selectedStatuses.size === 2
                    ? 'Resolve or delete scheduled events from the Planner to see them here.'
                    : selectedStatuses.has(FlowEventStatus.Resolved)
                      ? 'Resolve scheduled events from the Planner to see them here.'
                      : 'Delete scheduled events from the Planner to see them here.'
              }
              showToolbarTip={false}
              delay={0}
            />
          )}

          {/* Loading spinner overlay */}
          {isLoading && (
            <div
              style={{
                position: 'absolute',
                top: '60px',
                left: 0,
                right: 0,
                bottom: 0,
                zIndex: 10,
                backgroundColor: 'var(--ion-background-color)',
              }}
            >
              <DelayedSpinner delay={0} />
            </div>
          )}
        </div>
      </IonContent>

      {/* Status Filter Modal */}
      <StandardModalLayout
        isOpen={showFilterModal}
        onClose={() => setShowFilterModal(false)}
        title="Filter by Status"
      >
        <IonList inset={true}>
          <IonItem
            button
            lines="inset"
            detail={false}
            onClick={() => handleStatusToggle(FlowEventStatus.Resolved)}
          >
            <IonLabel>Resolved</IonLabel>
            {selectedStatuses.has(FlowEventStatus.Resolved) && (
              <Icon slot="end" ionIcon={checkmarkOutline} />
            )}
          </IonItem>
          <IonItem
            button
            lines="inset"
            detail={false}
            onClick={() => handleStatusToggle(FlowEventStatus.Deleted)}
          >
            <IonLabel>Deleted</IonLabel>
            {selectedStatuses.has(FlowEventStatus.Deleted) && (
              <Icon slot="end" ionIcon={checkmarkOutline} />
            )}
          </IonItem>
        </IonList>
      </StandardModalLayout>

      {/* History View Modal */}
      <HistoryViewModal
        isOpen={isViewModalOpen}
        onClose={() => setIsViewModalOpen(false)}
        historyItemId={selectedHistoryItem?.id}
        parentItem={
          selectedHistoryItem
            ? currentFlows.find(
                (item) => item.id === selectedHistoryItem.flowId,
              )
            : undefined
        }
        accounts={currentAccounts}
        categories={currentCategories}
        onUndoSuccess={() =>
          selectedHistoryItem && handleUndoSuccess(selectedHistoryItem.id)
        }
      />

      {/* Undo Confirmation Dialog */}
      {selectedHistoryItem && (
        <HistoryUndoConfirmDialog
          isOpen={showUndoAlert}
          onClose={() => {
            setShowUndoAlert(false);
            setSelectedHistoryItem(null);
          }}
          onConfirm={handleUndoConfirm}
          historyItem={selectedHistoryItem}
        />
      )}
    </>
  );
};

export default HistoryPage;
