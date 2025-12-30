import React, { useState, useEffect, useRef } from 'react';
import { IonModal, IonContent, useIonAlert } from '@ionic/react';
import { useAppToast } from '@/core/hooks/useAppToast';
import {
  cloudUploadOutline,
  cloudDownloadOutline,
  add,
  close,
  reorderFourSharp,
  openOutline,
} from 'ionicons/icons';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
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
  /** Number of rows displayed in the grid (for disabling settings when empty) */
  rowCount?: number;
}

const BudgetsToolbar: React.FC<BudgetsToolbarProps> = ({
  selectedBudget = undefined,
  autoOpenModal = false,
  onModalOpened,
  onMethodSelected,
  onShowMethodSelector,
  onOpenGridSettings,
  onOpen,
  rowCount = 0,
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

  // Build toolbar items for the start slot
  const leftToolbarItems: EBToolbarItem[] = [
    {
      id: 'grid-settings',
      icon: reorderFourSharp,
      label: 'Grid Settings',
      onClick: () => onOpenGridSettings?.(),
      testId: 'grid-settings',
      iconStyle: { transform: 'rotate(90deg)' },
      disabled: rowCount === 0,
    },
    {
      id: 'backup',
      icon: cloudDownloadOutline,
      label: 'Create Backup',
      onClick: () => {
        if (selectedBudget) {
          setShowBackupModal(true);
        } else {
          presentAlert({
            message: 'Please select a budget to backup',
            buttons: ['OK'],
          });
        }
      },
      disabled: !selectedBudget,
      testId: 'backup-budget',
    },
    {
      id: 'restore',
      icon: cloudUploadOutline,
      label: 'Restore',
      onClick: () => setShowRestoreModal(true),
      testId: 'restore-budget',
    },
  ];

  // Build toolbar items for the end slot with overflow support
  const rightToolbarItems: EBToolbarItem[] = [
    {
      id: 'open',
      icon: openOutline,
      label: 'Open Budget',
      onClick: () => selectedBudget && onOpen?.(selectedBudget),
      disabled: !selectedBudget,
      testId: 'open-budget',
    },
    {
      id: 'add',
      icon: add,
      label: 'Create Budget',
      onClick: handleAdd,
      testId: 'add-budget',
    },
    {
      id: 'edit',
      icon: '/assets/icons/pencil.svg',
      label: 'Edit Budget',
      onClick: handleEdit,
      disabled: !selectedBudget || !canEdit,
      testId: 'edit-budget',
      isLucideIcon: true,
    },
    {
      id: 'delete',
      icon: '/assets/icons/trash.svg',
      label: 'Delete Budget',
      onClick: handleDelete,
      disabled: !selectedBudget || !canDelete,
      testId: 'delete-budget',
      isLucideIcon: true,
    },
  ];

  return (
    <>
      <EBToolbar
        leftItems={leftToolbarItems}
        rightItems={rightToolbarItems}
        testId="budgets-toolbar"
      />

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
        <EBToolbar
          title="Premium Feature"
          rightItems={[
            {
              id: 'close',
              icon: close,
              label: 'Close',
              onClick: () => setShowSubscriptionPaywall(false),
            },
          ]}
        />
        <IonContent>
          <SubscriptionView onClose={() => setShowSubscriptionPaywall(false)} />
        </IonContent>
      </IonModal>
    </>
  );
};

export default BudgetsToolbar;
