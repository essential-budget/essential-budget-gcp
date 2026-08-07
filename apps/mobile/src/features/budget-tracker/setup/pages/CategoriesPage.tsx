import React, {
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import {
  IonContent,
  IonSegment,
  IonSegmentButton,
  IonLabel,
} from '@ionic/react';
import { useParams } from 'react-router-dom';
import { ROUTES } from '@/core/features/app/Routes';
import { useNavigation } from '@/core/hooks/useNavigation';
import { useSetAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import CategoriesView from '@/features/budget-tracker/setup/components/CategoriesView';
import SetupBuildCard from '@/features/receipts/components/SetupBuildCard';

interface RouteParams {
  budgetId: string;
}

const CategoriesPage: React.FC = () => {
  const { navigate } = useNavigation();
  const { budgetId } = useParams<RouteParams>();
  const setConfig = useSetAppHeaderConfig();
  const [searchQuery, setSearchQuery] = useState('');
  const [filteredCount, setFilteredCount] = useState(0);
  const searchHandlerRef = useRef<(query: string) => void>((q) =>
    setSearchQuery(q),
  );

  // Stable search handler that delegates to the view's handler when ready
  const handleSearch = useCallback((query: string) => {
    searchHandlerRef.current(query);
  }, []);

  // Callback for view to communicate its search state
  const handleViewReady = useCallback(
    (
      viewHandleSearch: (query: string) => void,
      viewSearchQuery: string,
      viewFilteredCount: number,
    ) => {
      searchHandlerRef.current = viewHandleSearch;
      setSearchQuery(viewSearchQuery);
      setFilteredCount(viewFilteredCount);
    },
    [],
  );

  // Segment control for navigation - memoize to prevent infinite loop
  const segmentControl = useMemo(
    () => (
      <IonSegment
        value="categories"
        onIonChange={(e) => {
          const value = e.detail.value;
          if (value === 'accounts') {
            navigate(
              ROUTES.BUDGET_TRACKER_ACCOUNTS.replace(':budgetId', budgetId),
            );
          } else if (value === 'flows') {
            navigate(
              ROUTES.BUDGET_TRACKER_ITEMS.replace(':budgetId', budgetId),
            );
          }
        }}
      >
        <IonSegmentButton value="accounts">
          <IonLabel>Accounts</IonLabel>
        </IonSegmentButton>
        <IonSegmentButton value="categories">
          <IonLabel>Categories</IonLabel>
        </IonSegmentButton>
        <IonSegmentButton value="flows">
          <IonLabel>Flows</IonLabel>
        </IonSegmentButton>
      </IonSegment>
    ),
    [navigate, budgetId],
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

  return (
    <IonContent>
      {/* Receipts-first budgets carry Setup's permanent build/update card
          (D6); classic budgets render nothing here. */}
      <SetupBuildCard budgetId={budgetId} />
      <CategoriesView onReady={handleViewReady} />
    </IonContent>
  );
};

export default CategoriesPage;
