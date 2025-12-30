import React, { useCallback, useEffect, useState, useMemo } from 'react';
import {
  IonButton,
  IonList,
  IonItem,
  IonLabel,
  IonContent,
} from '@ionic/react';
import { ellipse, close } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { IconButton } from '@/core/components/IconButton';
import BudgetsGrid from '@/features/budget-tracker/budgets-mgmt/components/BudgetsGrid';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import BudgetsToolbar from '@/features/budget-tracker/budgets-mgmt/components/BudgetsToolbar';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import OfflineMessage from '@/core/components/OfflineMessage';
import { useOnlineStatus } from '@/core/hooks/useOnlineStatus';
import { useHistory } from 'react-router';
import { ROUTES } from '@/core/features/app/Routes';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import { EntityWithId } from '@/core/types';
import { useAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import { useSearch } from '@/core/hooks/useSearch';
import BudgetMethodSelector, {
  BudgetCreationMethod,
} from '../components/BudgetMethodSelector';
import { BudgetEditModal } from '../components/BudgetEditModal';
import AITransactionAnalysisDialog from '@/features/ai/transaction-analysis/components/AITransactionAnalysisDialog';
import { AILoadingModal } from '@/features/ai/transaction-analysis/components/AILoadingModal';
import { AIErrorModal } from '@/features/ai/transaction-analysis/components/AIErrorModal';
import { useAIBudgetCreation } from '../hooks/useAIBudgetCreation';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { useThemeList } from '@/features/theming/hooks/useThemeList';
import { IconSetApiService } from '@/services/api/entities/IconSetApiService';
import type { IconSetListItem } from '@my-eb-app/shared/schemas/budget-tracker';
import '../components/BudgetMethodSelector.scss';
import './BudgetsPage.scss';

const BudgetsPage: React.FC = () => {
  const {
    budgetTrackerService,
    budgetCreationSuccess,
    setBudgetCreationSuccess,
    budgets,
    selectedBudget,
  } = useApp();
  const history = useHistory();
  const isOnline = useOnlineStatus();
  const { setConfig } = useAppHeaderConfig();
  const [shouldOpenModal, setShouldOpenModal] = React.useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = React.useState(false);
  const [budgetToEdit, setBudgetToEdit] = React.useState<Budget | undefined>(
    undefined,
  );
  const [isCreateModalOpen, setIsCreateModalOpen] = React.useState(false);
  const [showMethodSelectorOnPage, setShowMethodSelectorOnPage] = React.useState(false);
  const [isAIDialogOpen, setIsAIDialogOpen] = React.useState(false);
  const [selectedAIMethod, setSelectedAIMethod] = React.useState<'byoai' | 'integrated-ai' | null>(null);

  // AI budget creation hook - persists when dialog closes
  const {
    aiLoading,
    aiLoadingStage,
    aiLoadingMessage,
    aiError,
    setAiError,
    createBudget,
  } = useAIBudgetCreation();

  // Grid settings
  const [openGridSettings, setOpenGridSettings] = useState<(() => void) | null>(null);

  // Load themes for grid display
  const { themes } = useThemeList({ segment: 'my' });

  // Load icon sets for grid display
  const [iconSets, setIconSets] = useState<IconSetListItem[]>([]);
  useEffect(() => {
    IconSetApiService.getInstance()
      .list()
      .then((response) => setIconSets(response.iconSets))
      .catch(() => setIconSets([]));
  }, []);

  // Create lookup maps for theme and icon set names
  const themeNames = useMemo(
    () => new Map(themes.map((t) => [t.id, t.nm])),
    [themes],
  );
  const iconSetNames = useMemo(
    () => new Map(iconSets.map((s) => [s.id, s.nm])),
    [iconSets],
  );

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

  // Configure the shared AppHeader
  useEffect(() => {
    setConfig({
      onSearch: handleSearch,
      searchQuery,
      filteredCount,
    });
  }, [handleSearch, searchQuery, filteredCount, setConfig]);

  // Clear config on unmount
  useEffect(() => {
    return () => {
      setConfig({});
    };
  }, [setConfig]);

  // Handle method selection
  const handleMethodSelection = (method: BudgetCreationMethod) => {
    // Hide the method selector on page
    setShowMethodSelectorOnPage(false);

    switch (method) {
      case 'manual':
        // Always open the create modal here, regardless of budget count
        // This avoids the toolbar having to manage its own modal
        setIsCreateModalOpen(true);
        break;
      case 'byoai':
        // Open AI dialog with BYOAI mode (free)
        setSelectedAIMethod('byoai');
        setIsAIDialogOpen(true);
        break;
      case 'integrated-ai':
        // Open AI dialog with integrated AI mode (premium)
        setSelectedAIMethod('integrated-ai');
        setIsAIDialogOpen(true);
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

  // Preview budget - sets selectedBudget and loads theme, but NOT child data
  // Full data loading happens when user navigates to the budget (via TabsContainer)
  const handleSelected = useCallback(
    (budget: Budget | null) => {
      budgetTrackerService.previewBudget(budget?.id ?? null);
    },
    [budgetTrackerService],
  );

  const handleOpen = useCallback(
    (budget: Budget) => {
      // Navigate to setup page - TabsContainer will load the budget data
      history.push(
        ROUTES.BUDGET_TRACKER_ACCOUNTS.replace(':budgetId', budget.id),
      );
    },
    [history],
  );

  const handleRowDoubleClick = useCallback((budget: Budget) => {
    setBudgetToEdit(budget);
    setIsEditModalOpen(true);
  }, []);

  // Auto-close edit modal if the budget being edited is removed (e.g., access revoked via SSE)
  useEffect(() => {
    if (isEditModalOpen && budgetToEdit && budgets) {
      const budgetStillExists = budgets.some((b) => b.id === budgetToEdit.id);
      if (!budgetStillExists) {
        setIsEditModalOpen(false);
        setBudgetToEdit(undefined);
      }
    }
  }, [isEditModalOpen, budgetToEdit, budgets]);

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

  if (!budgets) {
    // Show offline message if we're offline, otherwise show loading spinner
    if (!isOnline) {
      return <OfflineMessage onRetry={() => window.location.reload()} />;
    }
    return <DelayedSpinner delay={500} />;
  }

  return (
    <>
      <div
        className="page-layout"
        style={{ height: '100%', display: 'flex', flexDirection: 'column' }}
      >
        <BudgetsToolbar
          selectedBudget={selectedBudget ?? undefined}
          autoOpenModal={shouldOpenModal}
          onModalOpened={() => setShouldOpenModal(false)}
          onMethodSelected={handleMethodSelection}
          onShowMethodSelector={() => setShowMethodSelectorOnPage(true)}
          onOpenGridSettings={openGridSettings ?? undefined}
          onOpen={handleOpen}
          rowCount={budgetsToDisplay.length}
        />

        {showMethodSelectorOnPage ? (
          <div className="budget-creation-options" style={{ position: 'relative' }}>
            <IconButton
              ionIcon={close}
              onClick={() => setShowMethodSelectorOnPage(false)}
              ariaLabel="Cancel and return to budgets"
              title="Cancel"
              style={{
                position: 'absolute',
                top: '8px',
                right: '8px',
                zIndex: 10,
              }}
            />
            <div className="page-header ion-padding">
              <h1>Create a New Budget</h1>
              <p>Choose how you'd like to get started:</p>
            </div>
            <BudgetMethodSelector
              onMethodSelected={handleMethodSelection}
              showTimeEstimates={true}
            />
          </div>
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
            <div
              className="grid-container"
              style={{ flex: '1 1 auto', minHeight: 0 }}
            >
              <BudgetsGrid
                budgets={budgetsToDisplay}
                selectedBudget={selectedBudget ?? undefined}
                onReorder={handleReorder}
                onSelect={handleSelected}
                onRowDoubleClick={handleRowDoubleClick}
                themeNames={themeNames}
                iconSetNames={iconSetNames}
                onSettingsReady={(openFn) => setOpenGridSettings(() => openFn)}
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

      <AITransactionAnalysisDialog
        isOpen={isAIDialogOpen}
        onClose={() => {
          setIsAIDialogOpen(false);
          setSelectedAIMethod(null);
        }}
        mode="budget"
        onCreateBudget={createBudget}
        initialUseIntegratedAI={selectedAIMethod === 'integrated-ai' ? true : selectedAIMethod === 'byoai' ? false : undefined}
      />

      {/* AI Loading Modal - managed by parent to persist after dialog closes */}
      <AILoadingModal
        isOpen={aiLoading}
        isProcessingAI={aiLoading}
        loadingStage={aiLoadingStage}
        loadingMessage={aiLoadingMessage}
      />

      {/* AI Error Modal - managed by parent to persist after dialog closes */}
      <AIErrorModal
        error={aiError}
        onDismiss={() => setAiError(null)}
        onRetry={() => {
          setAiError(null);
          setIsAIDialogOpen(true);
        }}
        isPremium={true}
        mode="budget"
      />

      {/* Budget Creation Success Modal */}
      <StandardModalLayout
        isOpen={!!budgetCreationSuccess}
        onClose={() => setBudgetCreationSuccess(null)}
        title="Budget Created Successfully!"
      >
        <IonContent>
          <div className="ion-padding">
            <p style={{ fontSize: '16px', lineHeight: '1.5', marginTop: 0 }}>
              <strong>{budgetCreationSuccess?.budgetName}</strong> has been
              created with:
            </p>
            <IonList>
              <IonItem lines="none">
                <Icon
                  ionIcon={ellipse}
                  slot="start"
                  color="var(--ion-color-medium)"
                  size="8px"
                />
                <IonLabel>
                  <strong>{budgetCreationSuccess?.categoryCount}</strong>{' '}
                  Categories
                </IonLabel>
              </IonItem>
              <IonItem lines="none">
                <Icon
                  ionIcon={ellipse}
                  slot="start"
                  color="var(--ion-color-medium)"
                  size="8px"
                />
                <IonLabel>
                  <strong>{budgetCreationSuccess?.itemCount}</strong> Budget
                  Items
                </IonLabel>
              </IonItem>
              <IonItem lines="none">
                <Icon
                  ionIcon={ellipse}
                  slot="start"
                  color="var(--ion-color-medium)"
                  size="8px"
                />
                <IonLabel>
                  <strong>{budgetCreationSuccess?.accountCount}</strong>{' '}
                  Accounts
                </IonLabel>
              </IonItem>
            </IonList>
            <p
              style={{
                fontSize: '16px',
                lineHeight: '1.5',
                marginTop: '1rem',
                marginBottom: 0,
              }}
            >
              Please review and adjust account balances, categories, and budget
              amounts to match your needs.
            </p>
          </div>

          {/* Action Button */}
          <div className="action-buttons">
            <IonButton
              expand="block"
              className="responsive-button"
              onClick={() => {
                if (budgetCreationSuccess?.budgetId) {
                  history.push(
                    ROUTES.BUDGET_TRACKER_ACCOUNTS.replace(
                      ':budgetId',
                      budgetCreationSuccess.budgetId,
                    ),
                  );
                }
                setBudgetCreationSuccess(null);
              }}
            >
              Review Budget Setup
            </IonButton>
          </div>
        </IonContent>
      </StandardModalLayout>
    </>
  );
};

export default BudgetsPage;
