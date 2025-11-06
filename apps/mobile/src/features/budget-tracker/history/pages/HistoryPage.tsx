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
  useIonToast,
} from '@ionic/react';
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
import { useHistoryDataSource } from '@/features/budget-tracker/history/hooks/useHistoryDataSource';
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

const HistoryPage: React.FC = () => {
  const { currency, budgetTrackerService } = useApp();
  const { dateFormat } = useDateFormatContext();
  const { setConfig } = useAppHeaderConfig();
  const [present] = useIonToast();
  const toolbarRef = useRef<HistoryToolbarRef>(null);
  const { historyStatus, showModal, dismissModal, dismissForever } = useHistoryLimitWarning();
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [selectedHistoryItem, setSelectedHistoryItem] =
    useState<HistoryItem | null>(null);
  const [visibleColumns, setVisibleColumns] = useState<Set<string>>(new Set());
  const [isViewModalOpen, setIsViewModalOpen] = useState(false);
  const [selectedStatuses, setSelectedStatuses] = useState<
    Set<ItemEventStatus>
  >(new Set([ItemEventStatus.Resolved, ItemEventStatus.Deleted]));
  const [isLoadingStatusChange, setIsLoadingStatusChange] = useState(false);
  const [hasGridData, setHasGridData] = useState(false);
  const [isInitialLoad, setIsInitialLoad] = useState(true);
  const [isEmpty, setIsEmpty] = useState(false);
  const [canUndo, setCanUndo] = useState(false);
  const [showUndoAlert, setShowUndoAlert] = useState(false);
  const [isUndoing, setIsUndoing] = useState(false);
  const [currentItems, setCurrentItems] = useState<Item[]>([]);
  const [currentAccounts, setCurrentAccounts] = useState<Account[]>([]);
  const [currentCategories, setCurrentCategories] = useState<Category[]>([]);
  const gridApiRef = useRef<GridApi | null>(null);
  const shouldUpdateDatasourceRef = useRef(false);
  const loadingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleDataLoaded = useCallback((itemCount: number = 0) => {
    setIsLoadingStatusChange(false);
    setIsSearching(false);
    setHasGridData(itemCount > 0);
    setIsEmpty(itemCount === 0);
    setIsInitialLoad(false);
    // Clear the safety timeout since data has loaded
    if (loadingTimeoutRef.current) {
      clearTimeout(loadingTimeoutRef.current);
      loadingTimeoutRef.current = null;
    }
  }, []);

  const datasource = useHistoryDataSource(
    searchQuery,
    Array.from(selectedStatuses),
    handleDataLoaded,
  );

  // Load column preferences
  useEffect(() => {
    const loadPreferences = async () => {
      // Get base columns for preference loading
      const baseColumns = getHistoryColumns(currency, dateFormat);

      if (baseColumns?.length === 0) {
        return;
      }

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
      }
    };

    loadPreferences();
  }, [currency]);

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
      }
    };

    loadStatusPreference();
  }, []);

  // Subscribe to current items for popup data
  useEffect(() => {
    const itemsSubscription = budgetTrackerService.items$.subscribe({
      next: (items) => {
        setCurrentItems(items || []);
      },
      error: (error) => console.error('Error loading items:', error),
    });

    const accountsSubscription = budgetTrackerService.accounts$.subscribe({
      next: (accounts) => {
        setCurrentAccounts(accounts || []);
      },
      error: (error) => console.error('Error loading accounts:', error),
    });

    const categoriesSubscription = budgetTrackerService.categories$.subscribe({
      next: (categories) => {
        setCurrentCategories(categories || []);
      },
      error: (error) => console.error('Error loading categories:', error),
    });

    return () => {
      itemsSubscription.unsubscribe();
      accountsSubscription.unsubscribe();
      categoriesSubscription.unsubscribe();
    };
  }, [budgetTrackerService]);

  // Subscribe to history refresh trigger (SSE events)
  useEffect(() => {
    const refreshSubscription = budgetTrackerService.historyRefreshTrigger$.subscribe({
      next: (trigger: number) => {
        // Skip the initial value (0)
        if (trigger === 0) return;

        // Refresh the AG-Grid datasource to refetch from API with current filters
        if (gridApiRef.current && !gridApiRef.current.isDestroyed()) {
          console.log('[HISTORY] SSE event triggered grid refresh');
          gridApiRef.current.purgeInfiniteCache();
        }
      },
      error: (error: Error) => console.error('Error in history refresh trigger:', error),
    });

    return () => {
      refreshSubscription.unsubscribe();
    };
  }, [budgetTrackerService]);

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
    [currency, dateFormat],
  );

  const activeColumns = useMemo(() => {
    return allColumns.filter((col) => visibleColumns.has(col.key));
  }, [allColumns, visibleColumns]);

  const handleStatusToggle = useCallback(
    async (status: ItemEventStatus) => {
      const newStatuses = new Set(selectedStatuses);

      if (newStatuses.has(status)) {
        // Don't allow unchecking if it's the only status selected
        if (newStatuses.size <= 1) {
          // If trying to uncheck the last status, don't change anything
          return;
        }
        newStatuses.delete(status);
      } else {
        newStatuses.add(status);
      }

      setIsLoadingStatusChange(true);
      setHasGridData(false); // Reset grid data state
      setIsEmpty(false); // Reset empty state
      setSelectedStatuses(newStatuses);

      // Clear any existing timeout
      if (loadingTimeoutRef.current) {
        clearTimeout(loadingTimeoutRef.current);
      }

      // Safety timeout to clear loading state if callback doesn't fire
      loadingTimeoutRef.current = setTimeout(() => {
        setIsLoadingStatusChange(false);
      }, 2000); // 2 second safety timeout

      // Save preference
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

  // Validate undo eligibility when history item is selected
  useEffect(() => {
    const validateUndo = async () => {
      if (!selectedHistoryItem) {
        setCanUndo(false);
        return;
      }

      try {
        const validation =
          await budgetTrackerService.canUndoHistoryItem(selectedHistoryItem);
        setCanUndo(validation.canUndo);
      } catch (error) {
        setCanUndo(false);
      }
    };

    validateUndo();
  }, [selectedHistoryItem, budgetTrackerService]);

  const handleUndoSuccess = useCallback(() => {
    // Temporarily hide grid and show spinner while refreshing
    setHasGridData(false);
    setIsEmpty(false);
    setIsLoadingStatusChange(true);

    // Refresh the grid datasource to remove the deleted history item
    if (gridApiRef.current && !gridApiRef.current.isDestroyed()) {
      gridApiRef.current.purgeInfiniteCache();
      gridApiRef.current.setGridOption('datasource', datasource);
    }

    // Safety timeout in case grid doesn't update quickly
    if (loadingTimeoutRef.current) {
      clearTimeout(loadingTimeoutRef.current);
    }
    loadingTimeoutRef.current = setTimeout(() => {
      setIsLoadingStatusChange(false);
      setHasGridData(true);
    }, 1000);
  }, [datasource]);

  const handleUndoItem = useCallback(() => {
    setShowUndoAlert(true);
  }, []);

  const handleUndoConfirm = useCallback(async (reverseBalance: boolean) => {
    if (!selectedHistoryItem) return;

    setIsUndoing(true);
    try {
      await budgetTrackerService.undoHistoryItem(selectedHistoryItem, reverseBalance);
      handleUndoSuccess();
    } catch (error) {
      console.error('Undo failed:', error);

      // Display error message to user
      const errorMessage = error instanceof Error
        ? error.message
        : 'Failed to undo history item. Please try again.';

      present({
        message: errorMessage,
        duration: 5000,
        color: 'danger',
        position: 'top',
      });
    } finally {
      setIsUndoing(false);
      setShowUndoAlert(false);
    }
  }, [selectedHistoryItem, budgetTrackerService, handleUndoSuccess, present]);

  // Handle all datasource updates (search and status changes)
  const prevDatasourceRef = useRef(datasource);
  const prevStatusesRef = useRef(selectedStatuses);

  useEffect(() => {
    if (gridApiRef.current && !gridApiRef.current.isDestroyed()) {
      const statusesChanged =
        prevStatusesRef.current.size !== selectedStatuses.size ||
        Array.from(prevStatusesRef.current).some(
          (status) => !selectedStatuses.has(status),
        );

      const shouldUpdate =
        shouldUpdateDatasourceRef.current || // Search triggered update
        statusesChanged; // Status changed

      if (shouldUpdate) {
        const gridApi = gridApiRef.current;
        gridApi.purgeInfiniteCache();
        gridApi.setGridOption('datasource', datasource);

        if (shouldUpdateDatasourceRef.current) {
          shouldUpdateDatasourceRef.current = false;
        }

        prevStatusesRef.current = new Set(selectedStatuses);
        prevDatasourceRef.current = datasource;
      }
    }
  }, [datasource, selectedStatuses]);

  const handleSearch = useCallback((query: string) => {
    setIsSearching(true);
    setHasGridData(false); // Reset grid data state
    setIsEmpty(false); // Reset empty state
    setSearchQuery(query);
    shouldUpdateDatasourceRef.current = true;
  }, []);

  const onGridReady = useCallback(
    (params: GridReadyEvent) => {
      gridApiRef.current = params.api;

      // Listen to row data updated event to detect when grid has data
      params.api.addEventListener('rowDataUpdated', () => {
        if (!params.api.isDestroyed()) {
          const rowCount = params.api.getDisplayedRowCount();
          if (rowCount > 0) {
            setHasGridData(true);
            setIsEmpty(false);
            setIsSearching(false);
            setIsLoadingStatusChange(false);
            // Clear any pending timeout
            if (loadingTimeoutRef.current) {
              clearTimeout(loadingTimeoutRef.current);
              loadingTimeoutRef.current = null;
            }
          } else {
            setHasGridData(false);
            setIsEmpty(true);
          }
        }
      });

      params.api.setGridOption('datasource', datasource);

      // Force grid to immediately start loading data
      setTimeout(() => {
        if (!params.api.isDestroyed()) {
          params.api.purgeInfiniteCache();
        }
      }, 0);
    },
    [datasource],
  );

  // Configure the shared AppHeader
  useEffect(() => {
    setConfig({
      onSearch: handleSearch,
      searchQuery,
      filteredCount: 0,
    });
  }, [handleSearch, searchQuery, setConfig]);

  // Clear config on unmount
  useEffect(() => {
    return () => {
      setConfig({});
    };
  }, [setConfig]);

  const showSpinner =
    (isSearching || isLoadingStatusChange) && (!hasGridData || isInitialLoad);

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
          {/* Grid container - always mounted for performance */}
          <div
            className="grid-container"
            style={{ display: hasGridData ? 'block' : 'none' }}
          >
            <HistoryItemsGrid
              onGridReady={onGridReady}
              useInfiniteScroll={true}
              datasource={datasource}
              columns={activeColumns}
              onRowSelect={handleRowSelect}
              onRowDoubleClick={handleRowDoubleClick}
            />
          </div>

          {/* Empty state message */}
          {isEmpty && !showSpinner && (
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
          {showSpinner && (
            <div
              style={{
                position: 'absolute',
                top: '60px', // Leave space for toolbar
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
        onUndoSuccess={handleUndoSuccess}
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
