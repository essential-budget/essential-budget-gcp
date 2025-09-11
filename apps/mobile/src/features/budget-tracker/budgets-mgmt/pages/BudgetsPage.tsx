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
import BudgetMethodSelector, { BudgetCreationMethod } from '../components/BudgetMethodSelector';
import { BudgetEditModal } from '../components/BudgetEditModal';
import '../components/BudgetMethodSelector.scss';
import './BudgetsPage.scss';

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
  const [shouldOpenModal, setShouldOpenModal] = React.useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = React.useState(false);
  const [budgetToEdit, setBudgetToEdit] = React.useState<Budget | undefined>(undefined);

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

  // Handle method selection
  const handleMethodSelection = (method: BudgetCreationMethod) => {
    switch (method) {
      case 'easy':
        // Open the modal for manual entry
        setShouldOpenModal(true);
        break;
      case 'easier':
        history.push(ROUTES.BUDGET_TRACKER_CREATE_WITH_AI);
        break;
      case 'easiest':
        // Check if user is premium before navigating
        const currentUser = budgetTrackerService.getUser();
        if (currentUser?.subscription?.status === 'premium') {
          history.push(ROUTES.BUDGET_TRACKER_CREATE_WITH_AI);
        } else {
          history.push(ROUTES.USER_SUBSCRIPTION);
        }
        break;
      case 'premium-upgrade':
        history.push(ROUTES.USER_SUBSCRIPTION);
        break;
    }
  };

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

  const handleRowDoubleClick = useCallback(
    (budget: Budget) => {
      setBudgetToEdit(budget);
      setIsEditModalOpen(true);
    },
    [],
  );

  const handleEditModalClose = () => {
    setIsEditModalOpen(false);
    setBudgetToEdit(undefined);
  };

  const handleEditModalSave = async (budget: Budget) => {
    try {
      await budgetTrackerService.saveBudget(budget, true);
      setIsEditModalOpen(false);
      setBudgetToEdit(undefined);
    } catch (error) {
      console.error('Error saving budget:', error);
    }
  };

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
      <IonContent scrollY={true}>
        <div className="page-layout">
          <BudgetsToolbar 
            selectedBudget={selectedBudget ?? undefined} 
            autoOpenModal={shouldOpenModal}
            onModalOpened={() => setShouldOpenModal(false)}
            onMethodSelected={handleMethodSelection}
          />

          {budgetsToDisplay.length === 0 ? (
            searchQuery.trim() ? (
              <EmptyListMessage
                listName="Results"
                description="No budgets match your search query."
              />
            ) : (
              <div className="budget-creation-options">
                <div className="page-header ion-padding">
                  <h1>Create Your First Budget</h1>
                  <p>Choose how you'd like to get started:</p>
                </div>
                <BudgetMethodSelector
                  onMethodSelected={handleMethodSelection}
                  showTimeEstimates={true}
                />
              </div>
            )
          ) : (
            <>
              <div className="grid-container">
                <BudgetsGrid
                  budgets={budgetsToDisplay}
                  selectedBudget={selectedBudget ?? undefined}
                  onReorder={handleReorder}
                  onSelect={handleSelected}
                  onOpen={handleOpen}
                  onRowDoubleClick={handleRowDoubleClick}
                />
              </div>
            </>
          )}
        </div>
        
        {isEditModalOpen && (
          <BudgetEditModal
            isOpen={isEditModalOpen}
            onClose={handleEditModalClose}
            onSave={handleEditModalSave}
            budget={budgetToEdit}
          />
        )}
      </IonContent>
    </IonPage>
  );
};

export default BudgetsPage;
