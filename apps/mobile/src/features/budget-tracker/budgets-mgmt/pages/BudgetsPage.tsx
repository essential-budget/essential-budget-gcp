import React, { useCallback, useEffect } from 'react';
import { IonPage, IonContent } from '@ionic/react';
import BudgetsGrid from '@/features/budget-tracker/budgets-mgmt/components/BudgetsGrid';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { Budget } from '@/features/budget-tracker/types';
import BudgetsToolbar from '@/features/budget-tracker/budgets-mgmt/components/BudgetsToolbar';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import { useHistory, useLocation } from 'react-router';
import { ROUTES } from '@/core/features/app/Routes';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import { EntityWithId } from '@/core/types';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import { useSearch } from '@/core/hooks/useSearch';
import BudgetMethodSelector, { BudgetCreationMethod } from '../components/BudgetMethodSelector';
import { BudgetEditModal } from '../components/BudgetEditModal';
import { AIBudgetCreationView } from '../components/AIBudgetCreationView';
import { IntegratedAIBudgetCreation } from '../components/IntegratedAIBudgetCreation';
import { SubscriptionView } from '@/core/features/subscription/components/SubscriptionView';
import { subscriptionService } from '@/features/subscription/services/SubscriptionService';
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
  const location = useLocation();
  const [shouldOpenModal, setShouldOpenModal] = React.useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = React.useState(false);
  const [budgetToEdit, setBudgetToEdit] = React.useState<Budget | undefined>(undefined);

  // Check if user is premium
  const isPremium = subscriptionService.isPremium();
  
  // Get view from URL params, default to 'grid'
  const params = new URLSearchParams(location.search);
  const viewParam = params.get('view') as 'grid' | 'ai' | 'subscription' | 'integrated-ai' | null;
  const currentView = viewParam || 'grid';

  const setCurrentView = (view: 'grid' | 'ai' | 'subscription' | 'integrated-ai') => {
    const newParams = new URLSearchParams(location.search);
    if (view === 'grid') {
      newParams.delete('view');
    } else {
      newParams.set('view', view);
    }
    const search = newParams.toString();
    history.replace(`${location.pathname}${search ? `?${search}` : ''}`);
  };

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
        // Return to grid view (remove ?view param)
        // The toolbar handles opening the modal itself
        if (currentView !== 'grid') {
          // Remove the view param from URL to go back to grid
          history.replace(ROUTES.BUDGET_TRACKER_BUDGETS);
        }
        // Don't set shouldOpenModal here - the toolbar handles its own modal
        break;
      case 'easier':
        setCurrentView('ai');
        break;
      case 'easiest': {
        // Show integrated AI for premium users, subscription view for non-premium
        if (isPremium) {
          setCurrentView('integrated-ai');
        } else {
          setCurrentView('subscription');
        }
        break;
      }
      case 'premium-upgrade':
        setCurrentView('subscription');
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

  const handleAIComplete = () => {
    setCurrentView('grid');
    // Refresh budgets if needed
  };

  const handleAICancel = () => {
    setCurrentView('grid');
  };

  const handleSubscriptionClose = () => {
    setCurrentView('grid');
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

          {currentView === 'ai' ? (
            <AIBudgetCreationView
              onComplete={handleAIComplete}
              onCancel={handleAICancel}
            />
          ) : currentView === 'integrated-ai' ? (
            <IntegratedAIBudgetCreation
              onComplete={handleAIComplete}
              onCancel={handleAICancel}
            />
          ) : currentView === 'subscription' ? (
            <SubscriptionView
              onClose={handleSubscriptionClose}
            />
          ) : (
            budgetsToDisplay.length === 0 ? (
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
            )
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
