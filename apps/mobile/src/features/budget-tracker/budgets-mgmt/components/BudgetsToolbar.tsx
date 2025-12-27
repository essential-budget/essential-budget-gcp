import React, { useState, useEffect, useRef } from 'react';
import {
  IonToolbar,
  IonButtons,
  IonButton,
  IonIcon,
  IonModal,
  IonHeader,
  IonTitle,
  IonContent,
  useIonAlert,
} from '@ionic/react';
import { useAppToast } from '@/core/hooks/useAppToast';
import {
  cloudUploadOutline,
  cloudDownloadOutline,
  add,
  close,
  reorderFourSharp,
  openOutline,
} from 'ionicons/icons';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import { BudgetEditModal } from '@/features/budget-tracker/budgets-mgmt/components/BudgetEditModal';
import BudgetDeleteConfirmDialog from '@/features/budget-tracker/budgets-mgmt/components/BudgetDeleteConfirmDialog';
import LastOwnerWarningDialog from '@/features/budget-tracker/budgets-mgmt/components/LastOwnerWarningDialog';
import MultiOwnerDeleteErrorDialog from '@/features/budget-tracker/budgets-mgmt/components/MultiOwnerDeleteErrorDialog';
import {
  BackupModal,
  RestoreModal,
} from '@/features/budget-tracker/backup-restore/components';
import { SubscriptionView } from '@/core/features/subscription';
import type { BudgetCreationMethod } from './BudgetMethodSelector';
import { useBudgetPermission } from '@/features/budget-tracker/hooks';

interface BudgetsToolbarProps {
  budgets?: Budget[];
  selectedBudget?: Budget;
  autoOpenModal?: boolean;
  onModalOpened?: () => void;
  onMethodSelected?: (method: BudgetCreationMethod) => void;
  onShowMethodSelector?: () => void;
  onOpenGridSettings?: () => void;
  onOpen?: (budget: Budget) => void;
}

const BudgetsToolbar: React.FC<BudgetsToolbarProps> = ({
  selectedBudget = undefined,
  autoOpenModal = false,
  onModalOpened,
  onMethodSelected,
  onShowMethodSelector,
  onOpenGridSettings,
  onOpen,
}) => {
  const { budgetTrackerService } = useApp();
  const { canEdit, canDelete } = useBudgetPermission();
  const [presentAlert] = useIonAlert();
  const { present: presentToast } = useAppToast();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [budgetToEdit, setBudgetToEdit] = useState<Budget | undefined>(
    undefined,
  );
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [showLastOwnerWarning, setShowLastOwnerWarning] = useState(false);
  const [showMultiOwnerError, setShowMultiOwnerError] = useState(false);
  const [ownerCount, setOwnerCount] = useState(0);
  const [budgetStats, setBudgetStats] = useState({
    accountCount: 0,
    categoryCount: 0,
    itemCount: 0,
  });
  const [showBackupModal, setShowBackupModal] = useState(false);
  const [showRestoreModal, setShowRestoreModal] = useState(false);
  const [showSubscriptionPaywall, setShowSubscriptionPaywall] = useState(false);
  const modalTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Auto-open modal for first-time users
  useEffect(() => {
    if (autoOpenModal) {
      setBudgetToEdit(undefined);
      setIsModalOpen(true);
      if (onModalOpened) {
        onModalOpened();
      }
    }
  }, [autoOpenModal, onModalOpened]); // Only trigger when autoOpenModal changes

  // Clean up timeout on unmount
  useEffect(() => {
    return () => {
      if (modalTimeoutRef.current) {
        clearTimeout(modalTimeoutRef.current);
      }
    };
  }, []);

  // Auto-close edit modal if the budget being edited is removed (e.g., access revoked via SSE)
  useEffect(() => {
    if (isModalOpen && budgetToEdit && !selectedBudget) {
      setIsModalOpen(false);
      setBudgetToEdit(undefined);
    }
  }, [isModalOpen, budgetToEdit, selectedBudget]);

  const handleAdd = () => {
    setBudgetToEdit(undefined);

    // Clear any pending timeout
    if (modalTimeoutRef.current) {
      clearTimeout(modalTimeoutRef.current);
      modalTimeoutRef.current = null;
    }

    // Show the method selector modal to let user choose how to create the budget
    if (onShowMethodSelector) {
      onShowMethodSelector();
    } else if (onMethodSelected) {
      // Fallback: If no method selector handler, default to manual creation
      onMethodSelected('manual');
    } else {
      // If no handlers, open modal directly
      setIsModalOpen(true);
    }
  };

  const handleEdit = async () => {
    if (!selectedBudget) {
      await presentAlert({
        message: 'Please select a budget to edit',
        buttons: ['OK'],
      });
      return;
    }

    setBudgetToEdit(selectedBudget);
    setIsModalOpen(true);
  };

  const handleDelete = async () => {
    if (!selectedBudget) {
      await presentAlert({
        message: 'Please select a budget to delete',
        buttons: ['OK'],
      });
      return;
    }

    try {
      // Check owner count before proceeding
      const count = await budgetTrackerService.getOwnerCount(selectedBudget.id);
      setOwnerCount(count);

      if (count > 1) {
        // Multiple owners - show error dialog
        setShowMultiOwnerError(true);
        return;
      }

      // Single owner (last owner) - get budget stats and show warning
      const [accounts, categories, items] = await Promise.all([
        budgetTrackerService.getAccounts(selectedBudget.id),
        budgetTrackerService.getCategories(selectedBudget.id),
        budgetTrackerService.getItems(selectedBudget.id),
      ]);

      setBudgetStats({
        accountCount: accounts?.length || 0,
        categoryCount: categories?.length || 0,
        itemCount: items?.length || 0,
      });

      setShowLastOwnerWarning(true);
    } catch (error) {
      console.error('Error checking budget ownership:', error);
      await presentToast({
        message: 'Failed to check budget ownership',
        color: 'danger',
        duration: 3000,
      });
    }
  };

  const handleDeleteConfirm = async () => {
    if (selectedBudget) {
      try {
        await budgetTrackerService.deleteBudget(selectedBudget.id);
        setShowLastOwnerWarning(false);
        setIsDeleteDialogOpen(false);
        await presentToast({
          message: 'Budget deleted successfully',
          color: 'success',
          duration: 2000,
        });
      } catch (error) {
        console.error('Error deleting budget:', error);
        await presentToast({
          message: `Error deleting budget: ${error instanceof Error ? error.message : 'Unknown error'}. This action cannot be undone once completed.`,
          color: 'danger',
          duration: 5000,
        });
      }
    }
  };

  const handleDeleteCancel = () => {
    setShowLastOwnerWarning(false);
    setIsDeleteDialogOpen(false);
  };

  const handleClose = () => {
    // Clear any pending timeout when closing
    if (modalTimeoutRef.current) {
      clearTimeout(modalTimeoutRef.current);
      modalTimeoutRef.current = null;
    }
    setIsModalOpen(false);
  };

  const handleSave = async (budget: Budget) => {
    try {
      await budgetTrackerService.saveBudget(budget, true);

      // await presentToast({
      //   message: `Budget ${budgetToEdit ? 'updated' : 'created'} successfully`,
      //   color: 'success',
      //   duration: 2000,
      // });

      setIsModalOpen(false);
    } catch (error) {
      console.error('Error saving budget:', error);
      await presentToast({
        message: `Error ${budgetToEdit ? 'updating' : 'creating'} budget: ${error instanceof Error ? error.message : 'Unknown error'}`,
        color: 'danger',
        duration: 3000,
      });
    }
  };

  return (
    <>
      <IonToolbar data-testid="budgets-toolbar">
        <IonButtons slot="start">
          <IonButton
            onClick={() => {
              if (selectedBudget) {
                setShowBackupModal(true);
              } else {
                presentAlert({
                  message: 'Please select a budget to backup',
                  buttons: ['OK'],
                });
              }
            }}
            disabled={!selectedBudget}
            title="Create Backup"
            aria-label="Create Backup"
          >
            <IonIcon slot="icon-only" icon={cloudDownloadOutline} />
          </IonButton>
          <IonButton
            onClick={() => setShowRestoreModal(true)}
            title="Restore from Backup"
            aria-label="Restore from Backup"
          >
            <IonIcon slot="icon-only" icon={cloudUploadOutline} />
          </IonButton>
          <IonButton
            onClick={onOpenGridSettings}
            title="Grid Settings"
            aria-label="Grid Settings"
          >
            <IonIcon
              slot="icon-only"
              icon={reorderFourSharp}
              style={{ transform: 'rotate(90deg)' }}
            />
          </IonButton>
        </IonButtons>
        <IonButtons slot="end">
          <IonButton
            onClick={() => selectedBudget && onOpen?.(selectedBudget)}
            disabled={!selectedBudget}
            title="Open Budget"
            aria-label="Open Budget"
          >
            <IonIcon slot="icon-only" icon={openOutline} />
          </IonButton>
          <IonButton
            onClick={handleAdd}
            title="Create Budget"
            aria-label="Create Budget"
            shape="round"
          >
            <IonIcon slot="icon-only" icon={add} data-testid="add-budget" />
          </IonButton>
          <IonButton
            onClick={handleEdit}
            disabled={!selectedBudget || !canEdit}
            title="Edit Budget"
            aria-label="Edit Budget"
            shape="round"
          >
            <IonIcon
              className="lucide-icon"
              slot="icon-only"
              src="/assets/icons/pencil.svg"
              data-testid="edit-budget"
            />
          </IonButton>
          <IonButton
            onClick={handleDelete}
            disabled={!selectedBudget || !canDelete}
            title="Delete Budget"
            aria-label="Delete Budget"
            shape="round"
          >
            <IonIcon
              className="lucide-icon"
              slot="icon-only"
              src="/assets/icons/trash.svg"
              data-testid="delete-budget"
            />
          </IonButton>
        </IonButtons>
      </IonToolbar>

      <BudgetEditModal
        isOpen={isModalOpen}
        onClose={handleClose}
        onSave={handleSave}
        budget={budgetToEdit}
      />

      {selectedBudget && (
        <>
          <BudgetDeleteConfirmDialog
            isOpen={isDeleteDialogOpen}
            onClose={handleDeleteCancel}
            onConfirm={handleDeleteConfirm}
            budget={selectedBudget}
          />

          <LastOwnerWarningDialog
            isOpen={showLastOwnerWarning}
            onClose={handleDeleteCancel}
            onConfirm={handleDeleteConfirm}
            budget={selectedBudget}
            accountCount={budgetStats.accountCount}
            categoryCount={budgetStats.categoryCount}
            itemCount={budgetStats.itemCount}
          />

          <MultiOwnerDeleteErrorDialog
            isOpen={showMultiOwnerError}
            onClose={() => setShowMultiOwnerError(false)}
            ownerCount={ownerCount}
          />
        </>
      )}

      <BackupModal
        isOpen={showBackupModal}
        onDismiss={() => setShowBackupModal(false)}
        budgetId={selectedBudget?.id}
      />

      <RestoreModal
        isOpen={showRestoreModal}
        onDismiss={() => setShowRestoreModal(false)}
      />

      <IonModal
        isOpen={showSubscriptionPaywall}
        onDidDismiss={() => setShowSubscriptionPaywall(false)}
      >
        <IonHeader>
          <IonToolbar>
            <IonTitle>Premium Feature</IonTitle>
            <IonButtons slot="end">
              <IonButton onClick={() => setShowSubscriptionPaywall(false)}>
                <IonIcon icon={close} />
              </IonButton>
            </IonButtons>
          </IonToolbar>
        </IonHeader>
        <IonContent>
          <SubscriptionView onClose={() => setShowSubscriptionPaywall(false)} />
        </IonContent>
      </IonModal>
    </>
  );
};

export default BudgetsToolbar;
