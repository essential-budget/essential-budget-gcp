import React, { useCallback, useState } from 'react';
import {
  IonPage,
  IonContent,
  IonModal,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonButtons,
  IonButton,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonIcon,
  IonText,
  IonList,
  IonItem,
  IonLabel,
} from '@ionic/react';
import { alertCircle, checkmarkCircle } from 'ionicons/icons';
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
import BudgetMethodSelector, {
  BudgetCreationMethod,
} from '../components/BudgetMethodSelector';
import { BudgetEditModal } from '../components/BudgetEditModal';
import { AIBudgetCreationView } from '../components/AIBudgetCreationView';
import { SubscriptionView } from '@/core/features/subscription/components/SubscriptionView';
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
  const {
    budgetTrackerService,
    budgetCreationSuccess,
    setBudgetCreationSuccess,
    isPremium,
  } = useApp();
  const history = useHistory();
  const location = useLocation();
  const [shouldOpenModal, setShouldOpenModal] = React.useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = React.useState(false);
  const [budgetToEdit, setBudgetToEdit] = React.useState<Budget | undefined>(
    undefined,
  );
  const [isCreateModalOpen, setIsCreateModalOpen] = React.useState(false);

  // Get view from URL params, default to 'grid'
  const params = new URLSearchParams(location.search);
  const viewParam = params.get('view') as
    | 'grid'
    | 'ai'
    | 'subscription'
    | 'integrated-ai'
    | null;
  const currentView = viewParam || 'grid';

  const setCurrentView = (
    view: 'grid' | 'ai' | 'subscription' | 'integrated-ai',
  ) => {
    const newParams = new URLSearchParams(location.search);
    if (view === 'grid') {
      newParams.delete('view');
    } else {
      newParams.set('view', view);
    }
    const search = newParams.toString();
    history.replace(`${location.pathname}${search ? `?${search}` : ''}`);
  };

  // Check if non-premium user is trying to access integrated-ai view
  React.useEffect(() => {
    console.log('[BudgetsPage] Premium check:', {
      currentView,
      isPremium,
      shouldRedirect: currentView === 'integrated-ai' && !isPremium,
    });

    if (currentView === 'integrated-ai' && !isPremium) {
      console.log('[BudgetsPage] Redirecting non-premium user to subscription view');
      // Redirect to subscription page if non-premium user tries to access integrated AI
      setCurrentView('subscription');
    }
  }, [currentView, isPremium]);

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
    console.log('[BudgetsPage] Method selected:', {
      method,
      isPremium,
      willRedirect: method === 'easiest' && !isPremium,
    });

    switch (method) {
      case 'easy':
        // Always open the create modal here, regardless of budget count
        // This avoids the toolbar having to manage its own modal
        setIsCreateModalOpen(true);
        // If not in grid view, return to it
        if (currentView !== 'grid') {
          history.replace(ROUTES.BUDGET_TRACKER_BUDGETS);
        }
        break;
      case 'easier':
        setCurrentView('ai');
        break;
      case 'easiest':
        // Check if user is premium before allowing access to integrated AI
        if (!isPremium) {
          console.log('[BudgetsPage] User not premium, showing subscription view');
          setCurrentView('subscription');
        } else {
          console.log('[BudgetsPage] User is premium, showing integrated-ai view');
          setCurrentView('integrated-ai');
        }
        break;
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

  const handleRowDoubleClick = useCallback((budget: Budget) => {
    setBudgetToEdit(budget);
    setIsEditModalOpen(true);
  }, []);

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

  const handleCreateModalClose = () => {
    setIsCreateModalOpen(false);
  };

  const handleCreateModalSave = async (budget: Budget) => {
    try {
      await budgetTrackerService.saveBudget(budget, false);
      setIsCreateModalOpen(false);
    } catch (error) {
      console.error('Error creating budget:', error);
    }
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
        onSearch={currentView === 'grid' ? handleSearch : undefined}
        searchQuery={currentView === 'grid' ? searchQuery : undefined}
        filteredCount={currentView === 'grid' ? filteredCount : undefined}
      />
      <IonContent scrollY={true}>
        <div className="page-layout">
          {currentView === 'grid' && (
            <BudgetsToolbar
              selectedBudget={selectedBudget ?? undefined}
              autoOpenModal={shouldOpenModal}
              onModalOpened={() => setShouldOpenModal(false)}
              onMethodSelected={handleMethodSelection}
            />
          )}

          {currentView === 'ai' || currentView === 'integrated-ai' ? (
            <AIBudgetCreationView
              onCancel={handleAICancel}
              aiType={currentView === 'ai' ? 'CopyPrompt' : 'Integrated'}
            />
          ) : currentView === 'subscription' ? (
            <SubscriptionView onClose={handleSubscriptionClose} />
          ) : budgetsToDisplay.length === 0 ? (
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

        {isCreateModalOpen && (
          <BudgetEditModal
            isOpen={isCreateModalOpen}
            onClose={handleCreateModalClose}
            onSave={handleCreateModalSave}
            budget={undefined}
          />
        )}
      </IonContent>

      {/* Budget Creation Success Modal */}
      <IonModal
        isOpen={!!budgetCreationSuccess}
        onDidDismiss={() => setBudgetCreationSuccess(null)}
        className="budget-success-modal"
      >
        <IonHeader>
          <IonToolbar>
            <IonTitle>Budget Created Successfully!</IonTitle>
            <IonButtons slot="end">
              <IonButton
                onClick={() => {
                  setBudgetCreationSuccess(null);
                }}
              >
                Close
              </IonButton>
            </IonButtons>
          </IonToolbar>
        </IonHeader>
        <IonContent className="ion-padding" scrollY={true}>
          {/* Success Message */}
          <IonCard>
            <IonCardHeader>
              <IonCardTitle style={{ textAlign: 'center' }}>Your Budget is Ready!</IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <p>
                <strong>{budgetCreationSuccess?.budgetName}</strong> has been
                created with:
              </p>
              <IonList>
                <IonItem lines="none">
                  <IonIcon icon={checkmarkCircle} slot="start" style={{ color: 'var(--ion-color-success)' }} />
                  <IonLabel>
                    <strong>{budgetCreationSuccess?.categoryCount}</strong>{' '}
                    Categories
                  </IonLabel>
                </IonItem>
                <IonItem lines="none">
                  <IonIcon icon={checkmarkCircle} slot="start" style={{ color: 'var(--ion-color-success)' }} />
                  <IonLabel>
                    <strong>{budgetCreationSuccess?.itemCount}</strong> Budget
                    Items
                  </IonLabel>
                </IonItem>
                <IonItem lines="none">
                  <IonIcon icon={checkmarkCircle} slot="start" style={{ color: 'var(--ion-color-success)' }} />
                  <IonLabel>
                    <strong>{budgetCreationSuccess?.accountCount}</strong>{' '}
                    Accounts
                  </IonLabel>
                </IonItem>
              </IonList>
            </IonCardContent>
          </IonCard>

          {/* Important Review Notice */}
          <IonCard
            style={{
              borderLeft: '4px solid var(--ion-color-warning)',
              '--background': 'var(--ion-card-background)',
              marginTop: '1.5rem',
            }}
          >
            <IonCardHeader>
              <IonCardTitle>
                <IonIcon
                  icon={alertCircle}
                  style={{
                    marginRight: '0.5rem',
                    color: 'var(--ion-color-warning)',
                  }}
                />
                Important: Review Required
              </IonCardTitle>
            </IonCardHeader>
            <IonCardContent>
              <p style={{ marginBottom: '1rem' }}>
                <strong>AI generation is not 100% accurate</strong> and doesn't
                know your personal preferences for organizing finances. Please
                review and adjust:
              </p>
              <ol style={{ paddingLeft: '1.5rem', margin: 0 }}>
                <li style={{ marginBottom: '0.8rem' }}>
                  <strong>Update account balances</strong> to reflect current amounts
                </li>
                <li style={{ marginBottom: '0.8rem' }}>
                  <strong>Review all categories</strong> and rename as needed
                </li>
                <li style={{ marginBottom: '0.8rem' }}>
                  <strong>Verify budget amounts</strong> match your expectations
                </li>
                <li style={{ marginBottom: '0.8rem' }}>
                  <strong>Remove any items</strong> that don't apply to your situation
                </li>
              </ol>
            </IonCardContent>
          </IonCard>

          {/* Action Buttons */}
          <div
            style={{
              marginTop: '2rem',
              marginBottom: '2rem',
              display: 'flex',
              justifyContent: 'center',
              padding: '0 1rem',
            }}
          >
            <IonButton
              color="success"
              onClick={() => {
                setBudgetCreationSuccess(null);
                history.push(
                  `/tracker/budget/${budgetCreationSuccess?.budgetId}/accounts`,
                );
              }}
              style={{
                marginTop: '0.5rem',
                maxWidth: '400px',
                width: '100%',
              }}
            >
              Update Account Balances
            </IonButton>
          </div>
        </IonContent>
      </IonModal>
    </IonPage>
  );
};

export default BudgetsPage;
