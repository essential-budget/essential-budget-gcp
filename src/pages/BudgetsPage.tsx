import React, { useCallback } from 'react';
import { IonPage, IonContent } from '@ionic/react';
import BudgetsGrid from '@/components/DataGrids/BudgetsGrid';
import { useApp } from '@/contexts/AppContext';
import { Budget } from '@/types/BudgetsModel';
import BudgetsToolbar from '@/components/Toolbars/BudgetsToolbar';
import DelayedSpinner from '@/components/DelayedSpinner';
import { useHistory } from 'react-router';
import { ROUTES } from '@/types/Routes';
import EmptyListMessage from '@/components/EmptyListMessage';
import { EntityWithId } from '@/components/DataGrids/base/types';
import AppHeader from '@/components/AppHeader';
import { useSearch } from '@/hooks/useSearch';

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
