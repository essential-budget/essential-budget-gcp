import React, { useState, useCallback, useEffect, useMemo } from 'react';
import { IonContent, IonSegment, IonSegmentButton, IonLabel, IonToolbar } from '@ionic/react';
import { useHistory, useParams } from 'react-router-dom';
import { ROUTES } from '@/core/features/app/Routes';
import { useAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import CategoriesView from '@/features/budget-tracker/setup/components/CategoriesView';

interface RouteParams {
  budgetId: string;
}

const CategoriesPage: React.FC = () => {
  const history = useHistory();
  const { budgetId } = useParams<RouteParams>();
  const { setConfig } = useAppHeaderConfig();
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

  // Segment control for navigation - memoize to prevent infinite loop
  const segmentControl = useMemo(
    () => (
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
    ),
    [history, budgetId],
  );

  // Configure the shared AppHeader whenever this page's state changes
  useEffect(() => {
    setConfig({
      onSearch: handleSearch,
      searchQuery,
      filteredCount,
      additionalToolbar: segmentControl,
    });
  }, [handleSearch, searchQuery, filteredCount, segmentControl, setConfig]);

  // Clear config on unmount
  useEffect(() => {
    return () => {
      setConfig({});
    };
  }, [setConfig]);

  return (
    <IonContent>
      <CategoriesView onReady={handleViewReady} />
    </IonContent>
  );
};

export default CategoriesPage;
