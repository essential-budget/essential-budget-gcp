import React, { useCallback, useEffect } from 'react';
import { IonPage, IonContent } from '@ionic/react';
import BudgetsGrid from '@/features/budget-tracker/budgets-mgmt/components/BudgetsGrid';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { Budget } from '@/features/budget-tracker/types';
import BudgetsToolbar from '@/features/budget-tracker/budgets-mgmt/components/BudgetsToolbar';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import { useHistory } from 'react-router';
import { ROUTES } from '@/core/features/app/Routes';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import { EntityWithId } from '@/core/types';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import { useSearch } from '@/core/hooks/useSearch';

interface BudgetsPageProps {
  budgets?: Budget[] | null;
  selectedBudget?: Budget | null;
}

const BudgetsPage: React.FC<BudgetsPageProps> = ({
  budgets = null,
  selectedBudget = null,
}) => {
  const { budgetTrackerService } = useApp();
  const history = useHistory();

  // when budgets is no longer null, the data is loaded
  console.log('>>> budgets in BudgetsPage', budgets);

  // Use the simplified search hook
  const {
    searchQuery,
    handleSearch,
    itemsToDisplay: budgetsToDisplay,
    filteredCount,
  } = useSearch({
    items: budgets || [],
    searchFields: [{ field: 'nm' }],
  });

  // Redirect new users to AI onboarding if they have no budgets
  useEffect(() => {
    if (
      budgets &&
      budgets.length === 0 &&
      !localStorage.getItem('skipAIOnboarding') &&
      !searchQuery // Don't redirect if user is searching
    ) {
      history.push(ROUTES.BUDGET_TRACKER_ONBOARDING_AI);
    }
  }, [budgets, history, searchQuery]);

  const handleReorder = async (draggedData: EntityWithId, toIndex: number) => {
    const budget = draggedData as Budget;
    try {
      if (budget) {
        await budgetTrackerService.reorderBudgets(budget.id, toIndex);
      }
    } catch (error) {
      console.error('Error reordering budgets:', error);
    }
  };

  const handleSelected = useCallback(
    (budget: Budget | null) => {
      // Skip if already selected (prevents redundant calls)
      if (budget?.id === selectedBudget?.id) return;

      if (budget) {
        budgetTrackerService.selectBudget(budget.id);
      } else {
        budgetTrackerService.selectBudget('');
      }
    },
    [budgetTrackerService, selectedBudget],
  );

  const handleOpen = useCallback(
    (budget: Budget) => {
      // First select the budget, then navigate to accounts page
      budgetTrackerService.selectBudget(budget.id);
      history.push(ROUTES.BUDGET_TRACKER_ACCOUNTS);
    },
    [budgetTrackerService, history],
  );

  if (!budgets) {
    return (
      <IonPage>
        <AppHeader />
        <IonContent>
          <DelayedSpinner delay={500} />
        </IonContent>
      </IonPage>
    );
  }

  return (
    <IonPage>
      <AppHeader
        onSearch={handleSearch}
        searchQuery={searchQuery}
        filteredCount={filteredCount}
      />
      <IonContent>
        <div className="page-layout">
          <BudgetsToolbar selectedBudget={selectedBudget ?? undefined} />

          {budgetsToDisplay.length === 0 ? (
            <EmptyListMessage
              listName={searchQuery.trim() ? 'Results' : 'Budgets'}
              description={
                searchQuery.trim()
                  ? 'No budgets match your search query.'
                  : 'You may only need a single budget, but you may create more budgets for different scenarios or purposes.'
              }
            />
          ) : (
            <>
              <div className="grid-container">
                <BudgetsGrid
                  budgets={budgetsToDisplay}
                  selectedBudget={selectedBudget ?? undefined}
                  onReorder={handleReorder}
                  onSelect={handleSelected}
                  onOpen={handleOpen}
                />
              </div>
            </>
          )}
        </div>
      </IonContent>
    </IonPage>
  );
};

export default BudgetsPage;
