import React, {
  useCallback,
  useEffect,
  useState,
  useMemo,
  useRef,
} from 'react';
import {
  IonButton,
  IonList,
  IonItem,
  IonLabel,
  IonContent,
} from '@ionic/react';
import { ellipse } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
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
import { useSetAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import { useSearch } from '@/core/hooks/useSearch';
import { BudgetCreateDialog } from '../components/BudgetCreateDialog';
import { AIErrorModal } from '@/features/ai/transaction-analysis/components/AIErrorModal';
import { useAIBudgetCreation } from '../hooks/useAIBudgetCreation';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { useThemeList } from '@/features/theming/hooks/useThemeList';
import { IconSetApiService } from '@/services/api/entities/IconSetApiService';
import type { IconSetListItem } from '@my-eb-app/shared/schemas/budget-tracker';
import { WelcomeModal } from '@/core/features/onboarding';
import { ErrorBoundary } from '@/core/components/ErrorBoundary';
import { useAppToast } from '@/core/hooks/useAppToast';
import { useNavigation } from '@/core/hooks/useNavigation';

const BudgetsPage: React.FC = () => {
  const {
    budgetTrackerService,
    budgetCreationSuccess,
    setBudgetCreationSuccess,
    budgets,
    budgetCreationUsage,
    selectedBudget,
    settings,
    refreshSettings,
    isUserSynced,
    canAccessPremiumFeatures,
  } = useApp();
  const history = useHistory();
  const { navigate } = useNavigation();
  const { present: presentToast } = useAppToast();
  const isOnline = useOnlineStatus();
  const setConfig = useSetAppHeaderConfig();
  const [isCreateDialogOpen, setIsCreateDialogOpen] = React.useState(false);

  // AI budget creation hook
  const { aiLoading, aiLoadingMessage, aiError, setAiError, createBudget } =
    useAIBudgetCreation();

  // Grid settings
  const [openGridSettings, setOpenGridSettings] = useState<(() => void) | null>(
    null,
  );

  // Welcome modal for users with no budgets (receipt plan 2026-08-06, D4):
  // first-time users (!welcomeComplete) get the full welcome from the intro;
  // returning users with zero budgets land directly on the intent fork
  // (previously they got the Create Budget dialog auto-opened).
  const [showWelcomeModal, setShowWelcomeModal] = useState(false);
  const [welcomeInitialStep, setWelcomeInitialStep] = useState<
    'intro' | 'choice'
  >('intro');
  const welcomeCheckedRef = useRef(false);

  // Only check once on initial load to prevent re-triggering after close
  useEffect(() => {
    if (welcomeCheckedRef.current) return;
    if (isUserSynced && settings && budgets) {
      welcomeCheckedRef.current = true;
      if (budgets.length === 0) {
        setWelcomeInitialStep(settings.welcomeComplete ? 'choice' : 'intro');
        setShowWelcomeModal(true);
      }
    }
  }, [isUserSynced, settings, budgets]);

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
      contextName: 'Budgets',
    });
  }, [handleSearch, searchQuery, filteredCount, setConfig]);

  // Clear config on unmount
  useEffect(() => {
    return () => {
      setConfig({});
    };
  }, [setConfig]);

  // Handle opening the create dialog
  const budgetCreationLimitReached =
    budgetCreationUsage !== null &&
    budgetCreationUsage !== undefined &&
    budgetCreationUsage.used >= budgetCreationUsage.limit;

  const handleOpenCreateDialog = useCallback(() => {
    if (budgetCreationLimitReached && budgetCreationUsage) {
      const upgradeHint = canAccessPremiumFeatures
        ? ''
        : ' Upgrade to premium for up to 10 per month.';
      presentToast({
        message: `Monthly budget creation limit reached (${budgetCreationUsage.used}/${budgetCreationUsage.limit}). Limit resets next month.${upgradeHint}`,
        color: 'warning',
        duration: 4000,
      });
      return;
    }
    setIsCreateDialogOpen(true);
  }, [
    budgetCreationLimitReached,
    budgetCreationUsage,
    canAccessPremiumFeatures,
    presentToast,
  ]);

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

  /**
   * Determines the appropriate route when opening a budget based on setup completion.
   * - If setup complete (has accounts, categories, and items) → Planner
   * - If incomplete → First empty setup segment
   */
  const getOpenBudgetRoute = useCallback(
    async (budgetId: string): Promise<string> => {
      const [accounts, categories, items] = await Promise.all([
        budgetTrackerService.getAccounts(budgetId),
        budgetTrackerService.getCategories(budgetId),
        budgetTrackerService.getFlows(budgetId),
      ]);

      const hasAccounts = accounts.length > 0;
      const hasCategories = categories.length > 0;
      const hasItems = items.length > 0;

      // Setup complete - go to Planner
      if (hasAccounts && hasCategories && hasItems) {
        return ROUTES.BUDGET_TRACKER_PLANNER.replace(':budgetId', budgetId);
      }

      // Setup incomplete - go to first empty segment
      if (!hasAccounts) {
        return ROUTES.BUDGET_TRACKER_ACCOUNTS.replace(':budgetId', budgetId);
      }
      if (!hasCategories) {
        return ROUTES.BUDGET_TRACKER_CATEGORIES.replace(':budgetId', budgetId);
      }
      return ROUTES.BUDGET_TRACKER_ITEMS.replace(':budgetId', budgetId);
    },
    [budgetTrackerService],
  );

  const handleOpen = useCallback(
    async (budget: Budget) => {
      const route = await getOpenBudgetRoute(budget.id);
      history.push(route);
    },
    [history, getOpenBudgetRoute],
  );

  const handleRowDoubleClick = useCallback(
    (budget: Budget) => {
      handleOpen(budget);
    },
    [handleOpen],
  );

  const handleCreateDialogClose = () => {
    setIsCreateDialogOpen(false);
  };

  const handleCreateDialogSave = async (budget: Budget) => {
    try {
      await budgetTrackerService.saveBudget(budget, false);
      setIsCreateDialogOpen(false);
    } catch (error) {
      console.error('Error creating budget:', error);
    }
  };

  // Land on a budget's Receipts tab (receipt-first workflow, D5): used by the
  // create dialog's "From Receipts" source after it creates its container,
  // and by the already-collecting notice's link. The dialog closes itself;
  // clearing the open state here just keeps the page's flag in sync.
  const handleOpenReceiptsBudget = useCallback(
    (budgetId: string) => {
      setIsCreateDialogOpen(false);
      navigate(ROUTES.BUDGET_TRACKER_RECEIPTS.replace(':budgetId', budgetId));
    },
    [navigate],
  );

  // Handle welcome modal close and sample budget creation
  const handleWelcomeClose = useCallback(async () => {
    setShowWelcomeModal(false);
    try {
      await refreshSettings();
    } catch (error) {
      // Non-critical: settings will sync on next load
      console.error('Error refreshing settings after welcome close:', error);
    }
  }, [refreshSettings]);

  // Receipts-first container created from the Welcome fork (D4): land on the
  // new budget's Receipts tab. The creation path already selected the budget,
  // so the tab bar renders the receipts-first order on arrival.
  const handleReceiptsBudgetCreated = useCallback(
    async (budgetId: string) => {
      setShowWelcomeModal(false);
      try {
        await refreshSettings();
      } catch (error) {
        // Non-critical: settings will sync on next load
        console.error(
          'Error refreshing settings after receipts budget creation:',
          error,
        );
      }
      navigate(ROUTES.BUDGET_TRACKER_RECEIPTS.replace(':budgetId', budgetId));
    },
    [refreshSettings, navigate],
  );

  const handleSampleBudgetCreated = useCallback(
    async (budgetId: string) => {
      setShowWelcomeModal(false);
      try {
        await refreshSettings();
        // Refresh budget list to include the new sample budget, then select it
        await budgetTrackerService.loadBudgets();
      } catch (error) {
        // Non-critical: budgets will sync on next load
        console.error(
          'Error refreshing data after sample budget creation:',
          error,
        );
      }
      // Navigate to the planner to show the budget
      history.push(
        ROUTES.BUDGET_TRACKER_PLANNER.replace(':budgetId', budgetId),
      );
    },
    [refreshSettings, budgetTrackerService, history],
  );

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
          onAddBudget={handleOpenCreateDialog}
          onOpenGridSettings={openGridSettings ?? undefined}
          onOpen={handleOpen}
          rowCount={budgetsToDisplay.length}
        />

        {budgetsToDisplay.length === 0 ? (
          searchQuery.trim() ? (
            <EmptyListMessage
              listName="Results"
              description="No budgets match your search query."
            />
          ) : showWelcomeModal ? null : ( // Show nothing behind the welcome modal - modal handles onboarding
            // Post-onboarding empty state (user dismissed welcome modal without creating budget)
            <EmptyListMessage
              listName="Budgets"
              description="Create a budget to start tracking your finances."
            />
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

      <BudgetCreateDialog
        isOpen={isCreateDialogOpen || aiLoading}
        onClose={handleCreateDialogClose}
        onSave={handleCreateDialogSave}
        onCreateBudget={createBudget}
        aiLoading={aiLoading}
        aiLoadingMessage={aiLoadingMessage}
        onOpenReceiptsBudget={handleOpenReceiptsBudget}
      />

      {/* AI Error Modal - managed by parent to persist after dialog closes */}
      <AIErrorModal
        error={aiError}
        onDismiss={() => setAiError(null)}
        onRetry={() => {
          setAiError(null);
          setIsCreateDialogOpen(true);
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
                  {budgetCreationSuccess?.categoryCount === 1
                    ? 'Category'
                    : 'Categories'}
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
                  <strong>{budgetCreationSuccess?.flowCount}</strong> Budget
                  {budgetCreationSuccess?.flowCount === 1 ? ' Flow' : ' Flows'}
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
                  {budgetCreationSuccess?.accountCount === 1
                    ? 'Account'
                    : 'Accounts'}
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

      {/* Welcome Modal for First-Time Users - wrapped in ErrorBoundary for safety */}
      <ErrorBoundary
        onError={(error) => {
          console.error('[BudgetsPage] WelcomeModal error:', error);
          // Close the modal on error to prevent being stuck
          setShowWelcomeModal(false);
        }}
        fallback={() => null} // Don't show error UI for modal, just close it
      >
        <WelcomeModal
          isOpen={showWelcomeModal}
          initialStep={welcomeInitialStep}
          onClose={handleWelcomeClose}
          onBudgetCreated={handleSampleBudgetCreated}
          onReceiptsBudgetCreated={handleReceiptsBudgetCreated}
          onStartFromScratch={handleOpenCreateDialog}
        />
      </ErrorBoundary>
    </>
  );
};

export default BudgetsPage;
