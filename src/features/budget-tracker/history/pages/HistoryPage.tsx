import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { 
  IonContent, 
  IonPage, 
  IonPopover, 
  IonList, 
  IonItem, 
  IonLabel, 
  IonIcon 
} from '@ionic/react';
import { checkmark } from 'ionicons/icons';
import { GridApi, GridReadyEvent } from 'ag-grid-community';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import HistoryItemsGrid, { getHistoryColumns } from '@/features/budget-tracker/history/components/HistoryGrid';
import HistoryToolbar from '@/features/budget-tracker/history/components/HistoryToolbar';
import HistoryViewModal from '@/features/budget-tracker/history/components/HistoryViewModal';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import { useHistoryDataSource } from '@/features/budget-tracker/history/hooks/useHistoryDataSource';
import { DataGridColumn } from '@/core/components/DataGrid';
import { StorageUtils } from '@/core/utils/StorageUtils';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { Preferences } from '@capacitor/preferences';
import { HistoryItem } from '@/features/budget-tracker/types';

// Header type options for history
enum HistoryHeaderType {
  None = 'none',
  Week = 'week',
  Month = 'month',
}

const HistoryPage: React.FC = () => {
  const { currency } = useApp();
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [selectedHistoryItem, setSelectedHistoryItem] = useState<HistoryItem | null>(null);
  const [visibleColumns, setVisibleColumns] = useState<Set<string>>(new Set());
  const [selectedHeaderType, setSelectedHeaderType] = useState<HistoryHeaderType>(HistoryHeaderType.None);
  const [isViewModalOpen, setIsViewModalOpen] = useState(false);
  const gridApiRef = useRef<GridApi | null>(null);
  const shouldUpdateDatasourceRef = useRef(false);

  const datasource = useHistoryDataSource(searchQuery);

  const headerOptions = [
    { type: HistoryHeaderType.None, label: 'No Headers' },
    { type: HistoryHeaderType.Week, label: 'Week Headers' },
    { type: HistoryHeaderType.Month, label: 'Month Headers' },
  ];

  const allColumns: DataGridColumn[] = useMemo(
    () => getHistoryColumns(currency),
    [currency],
  );

  const activeColumns = useMemo(() => {
    return allColumns.filter((col) => visibleColumns.has(col.key));
  }, [allColumns, visibleColumns]);

  // Load column preferences
  useEffect(() => {
    const loadPreferences = async () => {
      if (allColumns?.length === 0) {
        return;
      }

      try {
        const { value } = await Preferences.get({ key: 'history-visible-columns' });
        const savedColumns = value ? JSON.parse(value) : null;
        
        if (savedColumns) {
          setVisibleColumns(new Set(savedColumns));
        } else {
          setVisibleColumns(new Set(allColumns.map((col) => col.key)));
        }
      } catch (error) {
        console.error('Error loading history column preferences:', error);
        setVisibleColumns(new Set(allColumns.map((col) => col.key)));
      }
    };

    loadPreferences();
  }, [allColumns]);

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

  const selectHeaderType = (headerType: HistoryHeaderType) => {
    setSelectedHeaderType(headerType);
    // TODO: Implement header grouping logic when needed
  };

  const handleViewItem = (item: HistoryItem) => {
    setSelectedHistoryItem(item);
    setIsViewModalOpen(true);
  };

  const handleUndoSuccess = useCallback(() => {
    // Refresh the grid datasource to remove the deleted history item
    if (gridApiRef.current) {
      gridApiRef.current.purgeInfiniteCache();
      gridApiRef.current.setGridOption('datasource', datasource);
    }
  }, [datasource]);

  useEffect(() => {
    if (shouldUpdateDatasourceRef.current && gridApiRef.current) {
      const gridApi = gridApiRef.current;
      gridApi.purgeInfiniteCache();
      gridApi.setGridOption('datasource', datasource);
      setIsSearching(false);
      shouldUpdateDatasourceRef.current = false;
    }
  }, [datasource]);

  const handleSearch = useCallback((query: string) => {
    setIsSearching(true);
    setSearchQuery(query);
    shouldUpdateDatasourceRef.current = true;
  }, []);

  const onGridReady = useCallback(
    (params: GridReadyEvent) => {
      gridApiRef.current = params.api;
      params.api.setGridOption('datasource', datasource);
    },
    [datasource],
  );

  const showSpinner = isSearching;

  return (
    <IonPage className="history-page">
      <AppHeader
        onSearch={handleSearch}
        searchQuery={searchQuery}
        filteredCount={0} // optional or remove if unused
      />
      <IonContent>
        <div className="page-layout">
          {showSpinner ? (
            <DelayedSpinner delay={200} />
          ) : (
            <>
              <HistoryToolbar
                selectedHistoryItem={selectedHistoryItem || undefined}
                onViewItem={handleViewItem}
              />
              <div className="grid-container">
                <HistoryItemsGrid
                  onGridReady={onGridReady}
                  useInfiniteScroll={true}
                  datasource={datasource}
                  columns={activeColumns}
                  onRowSelect={setSelectedHistoryItem}
                />
              </div>
            </>
          )}
        </div>
      </IonContent>
      
      {/* Header Type Popover */}
      <IonPopover
        trigger="history-header-select"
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
      
      {/* History View Modal */}
      <HistoryViewModal
        isOpen={isViewModalOpen}
        onClose={() => setIsViewModalOpen(false)}
        historyItem={selectedHistoryItem || undefined}
        onUndoSuccess={handleUndoSuccess}
      />
    </IonPage>
  );
};

export default HistoryPage;
