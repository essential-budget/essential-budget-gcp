import React, { useState, useCallback, useMemo } from 'react';
import { IonContent, IonPage, IonSegment, IonSegmentButton, IonLabel, IonToolbar } from '@ionic/react';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import AccountsView from '@/features/budget-tracker/setup/components/AccountsView';
import CategoriesView from '@/features/budget-tracker/setup/components/CategoriesView';
import ItemsView from '@/features/budget-tracker/setup/components/ItemsView';

type SegmentValue = 'accounts' | 'categories' | 'items';

const SetupPage: React.FC = () => {
  const [selectedSegment, setSelectedSegment] = useState<SegmentValue>('accounts');
  const [handleSearch, setHandleSearch] = useState<((query: string) => void) | undefined>();
  const [searchQuery, setSearchQuery] = useState('');
  const [filteredCount, setFilteredCount] = useState(0);

  // Callback for views to communicate their search state
  const handleViewReady = useCallback(
    (
      viewHandleSearch: (query: string) => void,
      viewSearchQuery: string,
      viewFilteredCount: number,
    ) => {
      setHandleSearch(() => viewHandleSearch);
      setSearchQuery(viewSearchQuery);
      setFilteredCount(viewFilteredCount);
    },
    [],
  );

  // Segment control to be placed in AppHeader's additionalToolbar - memoize to prevent unnecessary re-renders
  const segmentControl = useMemo(
    () => (
      <IonToolbar>
        <IonSegment
          value={selectedSegment}
          onIonChange={(e) => setSelectedSegment(e.detail.value as SegmentValue)}
        >
          <IonSegmentButton value="accounts">
            <IonLabel>Accounts</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="categories">
            <IonLabel>Categories</IonLabel>
          </IonSegmentButton>
          <IonSegmentButton value="items">
            <IonLabel>Items</IonLabel>
          </IonSegmentButton>
        </IonSegment>
      </IonToolbar>
    ),
    [selectedSegment],
  );

  return (
    <IonPage>
      <AppHeader
        additionalToolbar={segmentControl}
        onSearch={handleSearch}
        searchQuery={searchQuery}
        filteredCount={filteredCount}
      />
      <IonContent>
        {selectedSegment === 'accounts' && <AccountsView onReady={handleViewReady} />}
        {selectedSegment === 'categories' && <CategoriesView onReady={handleViewReady} />}
        {selectedSegment === 'items' && <ItemsView onReady={handleViewReady} />}
      </IonContent>
    </IonPage>
  );
};

export default SetupPage;
