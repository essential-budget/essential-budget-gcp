import React, { useState, useCallback } from 'react';
import { IonContent, IonPage, IonSegment, IonSegmentButton, IonLabel, IonToolbar } from '@ionic/react';
import { useHistory, useParams } from 'react-router-dom';
import { ROUTES } from '@/core/features/app/Routes';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import CategoriesView from '@/features/budget-tracker/setup/components/CategoriesView';

interface RouteParams {
  budgetId: string;
}

const CategoriesPage: React.FC = () => {
  const history = useHistory();
  const { budgetId } = useParams<RouteParams>();
  const [handleSearch, setHandleSearch] = useState<((query: string) => void) | undefined>();
  const [searchQuery, setSearchQuery] = useState('');
  const [filteredCount, setFilteredCount] = useState(0);

  // Callback for view to communicate its search state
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

  // Segment control for navigation
  const segmentControl = (
    <IonToolbar>
      <IonSegment
        value="categories"
        onIonChange={(e) => {
          const value = e.detail.value;
          if (value === 'accounts') {
            history.push(ROUTES.BUDGET_TRACKER_ACCOUNTS.replace(':budgetId', budgetId));
          } else if (value === 'items') {
            history.push(ROUTES.BUDGET_TRACKER_ITEMS.replace(':budgetId', budgetId));
          }
        }}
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
        <CategoriesView onReady={handleViewReady} />
      </IonContent>
    </IonPage>
  );
};

export default CategoriesPage;
