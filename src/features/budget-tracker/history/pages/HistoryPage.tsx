import React, { useCallback, useEffect, useRef, useState } from 'react';
import { IonContent, IonPage } from '@ionic/react';
import { GridApi, GridReadyEvent } from 'ag-grid-community';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import HistoryItemsGrid from '@/features/budget-tracker/history/components/HistoryGrid';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import { useHistoryDataSource } from '@/features/budget-tracker/history/hooks/useHistoryDataSource';

const HistoryPage: React.FC = () => {
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const gridApiRef = useRef<GridApi | null>(null);
  const shouldUpdateDatasourceRef = useRef(false);

  const datasource = useHistoryDataSource(searchQuery);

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
            <div className="grid-container">
              <HistoryItemsGrid
                onGridReady={onGridReady}
                useInfiniteScroll={true}
                datasource={datasource}
              />
            </div>
          )}
        </div>
      </IonContent>
    </IonPage>
  );
};

export default HistoryPage;
