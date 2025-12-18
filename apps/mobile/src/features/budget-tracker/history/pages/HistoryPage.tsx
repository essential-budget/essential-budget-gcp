import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  useMemo,
} from 'react';
import {
  IonContent,
  IonPopover,
  IonList,
  IonItem,
  IonLabel,
  IonIcon,
} from '@ionic/react';
import { useAppToast } from '@/core/hooks/useAppToast';
import { checkmark } from 'ionicons/icons';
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
import { HistoryLimitWarningModal } from '@/features/budget-tracker/history/components/HistoryLimitWarningModal';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import EmptyListMessage from '@/core/components/EmptyListMessage/EmptyListMessage';
import { useHistoryLimitWarning } from '@/features/budget-tracker/history/hooks/useHistoryLimitWarning';
import { DataGridColumn } from '@/core/components/DataGrid';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useDateFormatContext } from '@/core/contexts/DateFormatContext';
import { Preferences } from '@capacitor/preferences';
import {
  HistoryItem,
  ItemEventStatus,
  Item,
  Account,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import { SearchUtils } from '@/core/utils/SearchUtils';

const HISTORY_PAGE_SIZE = 100;

const HistoryPage: React.FC = () => {
  const { currency, budgetTrackerService } = useApp();
  const { dateFormat } = useDateFormatContext();
  const { setConfig } = useAppHeaderConfig();
  const { present } = useAppToast();
  const toolbarRef = useRef<HistoryToolbarRef>(null);
  const { historyStatus, showModal, dismissModal, dismissForever } = useHistoryLimitWarning();

  // History items state (like PlannerPage's itemEvents)
  const [_historyItems, setHistoryItems] = useState<HistoryItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMoreItems, setHasMoreItems] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [filteredItems, setFilteredItems] = useState<HistoryItem[]>([]);
  const [arePreferencesLoaded, setArePreferencesLoaded] = useState(false);
  const [areColumnsLoaded, setAreColumnsLoaded] = useState(false);

  const [selectedHistoryItem, setSelectedHistoryItem] = useState<HistoryItem | null>(null);
  const [visibleColumns, setVisibleColumns] = useState<Set<string>>(new Set());
  const [isViewModalOpen, setIsViewModalOpen] = useState(false);
  const [selectedStatuses, setSelectedStatuses] = useState<Set<ItemEventStatus>>(
    new Set([ItemEventStatus.Resolved, ItemEventStatus.Deleted])
  );
  const [canUndo, setCanUndo] = useState(false);
  const [showUndoAlert, setShowUndoAlert] = useState(false);
  const [isUndoing, setIsUndoing] = useState(false);
  const [currentItems, setCurrentItems] = useState<Item[]>([]);
  const [currentAccounts, setCurrentAccounts] = useState<Account[]>([]);
  const [currentCategories, setCurrentCategories] = useState<Category[]>([]);
  const gridApiRef = useRef<GridApi | null>(null);
  const searchQueryRef = useRef(searchQuery);

  // Keep ref in sync with state
  useEffect(() => {
    searchQueryRef.current = searchQuery;
  }, [searchQuery]);

  // Load history items from API (initial load, refresh, or search)
  const loadHistoryItems = useCallback(async (query: string = '') => {
    try {
      const result = await budgetTrackerService.getHistoryItemsWithCursor(
        query.trim(),
        {
          lastDoc: null,
          limit: HISTORY_PAGE_SIZE,
          status: Array.from(selectedStatuses),
        }
      );
      setHistoryItems(result.items);
      setFilteredItems(result.items);
      setHasMoreItems(result.hasMoreRows);
      setIsLoading(false);
    } catch (error) {
      console.error('Error loading history items:', error);
      setIsLoading(false);
    }
  }, [budgetTrackerService, selectedStatuses]);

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
        }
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
  }, [budgetTrackerService, selectedStatuses, filteredItems, isLoadingMore, hasMoreItems, searchQuery]);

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
        const { value } = await Preferences.get({ key: 'history-visible-columns' });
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
        const { value } = await Preferences.get({ key: 'history-status-filters' });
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
  useEffect(() => {
    const itemsSubscription = budgetTrackerService.items$.subscribe({
      next: (items) => setCurrentItems(items || []),
      error: (error) => console.error('Error loading items:', error),
    });

    const accountsSubscription = budgetTrackerService.accounts$.subscribe({
      next: (accounts) => setCurrentAccounts(accounts || []),
      error: (error) => console.error('Error loading accounts:', error),
    });

    const categoriesSubscription = budgetTrackerService.categories$.subscribe({
      next: (categories) => setCurrentCategories(categories || []),
      error: (error) => console.error('Error loading categories:', error),
    });

    return () => {
      itemsSubscription.unsubscribe();
      accountsSubscription.unsubscribe();
      categoriesSubscription.unsubscribe();
    };
  }, [budgetTrackerService]);

  // Subscribe to history refresh trigger (for create/delete operations that still use it)
  useEffect(() => {
    const refreshSubscription = budgetTrackerService.historyRefreshTrigger$.subscribe({
      next: (trigger: number) => {
        if (trigger === 0) return;
        console.log('[HISTORY] Refresh trigger received, reloading');
        loadHistoryItems();
      },
      error: (error: Error) => console.error('Error in history refresh trigger:', error),
    });

    return () => refreshSubscription.unsubscribe();
  }, [budgetTrackerService, loadHistoryItems]);

  // Subscribe to history items removed (SSE events for undo operations)
  // This handles incremental updates without full reload
  useEffect(() => {
    const removedSubscription = budgetTrackerService.historyItemsRemoved$.subscribe({
      next: (removedIds: string[]) => {
        console.log('[HISTORY] SSE: Items removed:', removedIds);
        // Remove items from local state (may already be removed via optimistic update)
        setHistoryItems((prev) => prev.filter((item) => !removedIds.includes(item.id)));
        setFilteredItems((prev) => prev.filter((item) => !removedIds.includes(item.id)));
      },
      error: (error: Error) => console.error('Error in history items removed:', error),
    });

    return () => removedSubscription.unsubscribe();
  }, [budgetTrackerService]);

  // Subscribe to history items added (SSE events for resolve/delete operations)
  // This handles incremental updates without API call
  useEffect(() => {
    const addedSubscription = budgetTrackerService.historyItemsAdded$.subscribe({
      next: (newItems: HistoryItem[]) => {
        console.log('[HISTORY] SSE: Items added:', newItems.length);

        // Filter new items based on current status filter
        const statusFiltered = newItems.filter((item) =>
          selectedStatuses.has(item.sts as ItemEventStatus)
        );

        if (statusFiltered.length === 0) {
          console.log('[HISTORY] SSE: No items match current status filter');
          return;
        }

        // Filter by search query if one is active (case-insensitive)
        const query = searchQueryRef.current.trim().toLowerCase();
        const searchFiltered = query
          ? statusFiltered.filter((item) =>
              item.nm.toLowerCase().includes(query)
            )
          : statusFiltered;

        if (searchFiltered.length === 0) {
          console.log('[HISTORY] SSE: No items match current search filter');
          return;
        }

        console.log('[HISTORY] SSE: Adding', searchFiltered.length, 'items to local state');

        // Add to local state (at the beginning since history is sorted by date desc)
        setHistoryItems((prev) => {
          // Avoid duplicates
          const existingIds = new Set(prev.map((i) => i.id));
          const uniqueNew = searchFiltered.filter((i) => !existingIds.has(i.id));
          return [...uniqueNew, ...prev];
        });
        setFilteredItems((prev) => {
          const existingIds = new Set(prev.map((i) => i.id));
          const uniqueNew = searchFiltered.filter((i) => !existingIds.has(i.id));
          return [...uniqueNew, ...prev];
        });
      },
      error: (error: Error) => console.error('Error in history items added:', error),
    });

    return () => addedSubscription.unsubscribe();
  }, [budgetTrackerService, selectedStatuses]);

  const toggleColumn = async (key: string) => {
    setVisibleColumns((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        if (next.size > 1) next.delete(key);
      } else {
        next.add(key);
      }
      Preferences.set({
        key: 'history-visible-columns',
        value: JSON.stringify(Array.from(next)),
      });
      return next;
    });
  };

  const handleViewItem = useCallback((item: HistoryItem) => {
    setSelectedHistoryItem(item);
    setIsViewModalOpen(true);
  }, []);

  const handleRowDoubleClick = useCallback(() => {
    toolbarRef.current?.handleView();
  }, []);

  const handleRowSelect = useCallback((historyItem: HistoryItem | null) => {
    setSelectedHistoryItem(historyItem);
  }, []);

  const allColumns: DataGridColumn[] = useMemo(
    () => getHistoryColumns(currency, dateFormat),
    [currency, dateFormat]
  );

  const activeColumns = useMemo(() => {
    return allColumns.filter((col) => visibleColumns.has(col.key));
  }, [allColumns, visibleColumns]);

  const handleStatusToggle = useCallback(
    async (status: ItemEventStatus) => {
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
    [selectedStatuses]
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
    const subscription = budgetTrackerService.items$.subscribe({
      next: async (items) => {
        try {
          const validation = await budgetTrackerService.canUndoHistoryItem(selectedHistoryItem);
          console.log('[HistoryPage] Undo validation result:', {
            canUndo: validation.canUndo,
            reason: validation.reason,
            historyItemId: selectedHistoryItem.id,
            historyItemItmId: selectedHistoryItem.itmId,
            itemsCount: items?.length ?? 0,
            itemExists: items?.some(i => i.id === selectedHistoryItem.itmId) ?? false,
          });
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
  const handleUndoSuccess = useCallback((undoneItemId: string) => {
    // Optimistically remove the item from local state (smooth transition like PlannerGrid)
    setHistoryItems((prev) => prev.filter((item) => item.id !== undoneItemId));
    setFilteredItems((prev) => prev.filter((item) => item.id !== undoneItemId));
    setSelectedHistoryItem(null);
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

      setIsUndoing(true);
      try {
        await budgetTrackerService.undoHistoryItem(selectedHistoryItem, reverseBalance);
        // Success - item already removed optimistically
        // SSE will notify other clients via historyItemsRemoved$
      } catch (error) {
        console.error('Undo failed:', error);
        // Revert optimistic update by reloading
        loadHistoryItems();

        const errorMessage =
          error instanceof Error
            ? error.message
            : 'Failed to undo history item. Please try again.';

        present({
          message: errorMessage,
          duration: 5000,
          color: 'danger',
        });
      } finally {
        setIsUndoing(false);
        setShowUndoAlert(false);
      }
    },
    [selectedHistoryItem, budgetTrackerService, handleUndoSuccess, loadHistoryItems, present]
  );

  const handleSearch = useCallback((query: string) => {
    setSearchQuery(query);
    debouncedSearch(query);
  }, [debouncedSearch]);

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
              />
            </div>
          )}

          {/* Empty state message */}
          {isEmpty && (
            <EmptyListMessage
              listName={
                searchQuery.trim()
                  ? 'Results'
                  : selectedStatuses.size === 2
                    ? 'History Events'
                    : selectedStatuses.has(ItemEventStatus.Resolved)
                      ? 'Resolved Events'
                      : 'Deleted Events'
              }
              description={
                searchQuery.trim()
                  ? `No ${
                      selectedStatuses.size === 2
                        ? 'history events'
                        : selectedStatuses.has(ItemEventStatus.Resolved)
                          ? 'resolved events'
                          : 'deleted events'
                    } match your search query.`
                  : selectedStatuses.size === 2
                    ? 'Resolve or delete scheduled events from the Planner to see them here.'
                    : selectedStatuses.has(ItemEventStatus.Resolved)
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

      {/* Column Selection Popover */}
      <IonPopover
        trigger="history-column-select"
        dismissOnSelect={false}
        side="bottom"
        alignment="end"
        size="auto"
      >
        <IonContent>
          <IonList>
            {allColumns.map((column) => (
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

      {/* Status Filter Popover */}
      <IonPopover
        trigger="history-status-filter"
        dismissOnSelect={false}
        side="bottom"
        alignment="start"
        size="auto"
      >
        <IonContent>
          <IonList>
            <IonItem
              button
              detail={false}
              onClick={() => handleStatusToggle(ItemEventStatus.Resolved)}
            >
              <IonLabel>Resolved</IonLabel>
              {selectedStatuses.has(ItemEventStatus.Resolved) && (
                <IonIcon slot="end" icon={checkmark} />
              )}
            </IonItem>
            <IonItem
              button
              detail={false}
              onClick={() => handleStatusToggle(ItemEventStatus.Deleted)}
            >
              <IonLabel>Deleted</IonLabel>
              {selectedStatuses.has(ItemEventStatus.Deleted) && (
                <IonIcon slot="end" icon={checkmark} />
              )}
            </IonItem>
          </IonList>
        </IonContent>
      </IonPopover>

      {/* History View Modal */}
      <HistoryViewModal
        isOpen={isViewModalOpen}
        onClose={() => setIsViewModalOpen(false)}
        historyItem={selectedHistoryItem || undefined}
        parentItem={
          selectedHistoryItem
            ? currentItems.find((item) => item.id === selectedHistoryItem.itmId)
            : undefined
        }
        accounts={currentAccounts}
        categories={currentCategories}
        onUndoSuccess={() => selectedHistoryItem && handleUndoSuccess(selectedHistoryItem.id)}
      />

      {/* Undo Confirmation Dialog */}
      {selectedHistoryItem && (
        <HistoryUndoConfirmDialog
          isOpen={showUndoAlert}
          onClose={() => setShowUndoAlert(false)}
          onConfirm={handleUndoConfirm}
          historyItem={selectedHistoryItem}
          isUndoing={isUndoing}
        />
      )}

      {/* History Limit Warning Modal */}
      {historyStatus && historyStatus.limit && (
        <HistoryLimitWarningModal
          isOpen={showModal}
          historyCount={historyStatus.count}
          historyLimit={historyStatus.limit}
          onDismiss={dismissModal}
          onDismissForever={dismissForever}
        />
      )}
    </>
  );
};

export default HistoryPage;
