import React, { useState, useEffect } from 'react';
import { IonModal, IonContent, useIonAlert } from '@ionic/react';
import { useAppToast } from '@/core/hooks/useAppToast';
import { useApiRequest, type ApiCallOptions } from '@/core/hooks/useApiRequest';
import {
  cloudUploadOutline,
  cloudDownloadOutline,
  addOutline,
  closeOutline,
  settingsOutline,
  openOutline,
} from 'ionicons/icons';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import { ACCESS_TYPE } from '@my-eb-app/shared/schemas';
import { BudgetEditModal } from '@/features/budget-tracker/budgets-mgmt/components/BudgetEditModal';
import LastOwnerWarningDialog from '@/features/budget-tracker/budgets-mgmt/components/LastOwnerWarningDialog';
import MultiOwnerDeleteErrorDialog from '@/features/budget-tracker/budgets-mgmt/components/MultiOwnerDeleteErrorDialog';
import LeaveBudgetDialog from '@/features/budget-tracker/budgets-mgmt/components/LeaveBudgetDialog';
import {
  BackupModal,
  RestoreModal,
} from '@/features/budget-tracker/backup-restore/components';
import { SubscriptionView } from '@/core/features/subscription';
import { useBudgetPermission } from '@/features/budget-tracker/hooks';

interface BudgetsToolbarProps {
  selectedBudget?: Budget;
  onAddBudget?: () => void;
  onOpenGridSettings?: () => void;
  onOpen?: (budget: Budget) => void;
  /** Number of rows displayed in the grid (for disabling settings when empty) */
  rowCount?: number;
}

const BudgetsToolbar: React.FC<BudgetsToolbarProps> = ({
  selectedBudget = undefined,
  onAddBudget,
  onOpenGridSettings,
  onOpen,
  rowCount = 0,
}) => {
  const { budgetTrackerService } = useApp();
  const { canEdit, canDelete, canLeave } = useBudgetPermission();
  const [presentAlert] = useIonAlert();
  const { guardOffline, presentApiError } = useAppToast();
  const { request, requestOrThrow } = useApiRequest();
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [budgetToEdit, setBudgetToEdit] = useState<Budget | undefined>(
    undefined,
  );
  const [budgetToDelete, setBudgetToDelete] = useState<Budget | undefined>(
    undefined,
  );
  const [isDeleting, setIsDeleting] = useState(false);
  const [showLastOwnerWarning, setShowLastOwnerWarning] = useState(false);
  const [showMultiOwnerError, setShowMultiOwnerError] = useState(false);
  const [showLeaveDialog, setShowLeaveDialog] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const [ownerCount, setOwnerCount] = useState(0);
  const [showBackupModal, setShowBackupModal] = useState(false);
  const [showRestoreModal, setShowRestoreModal] = useState(false);
  const [showSubscriptionPaywall, setShowSubscriptionPaywall] = useState(false);

  // Auto-close edit modal if the budget being edited is removed (e.g., access revoked via SSE)
  useEffect(() => {
    if (isEditModalOpen && budgetToEdit && !selectedBudget) {
      setIsEditModalOpen(false);
      setBudgetToEdit(undefined);
    }
  }, [isEditModalOpen, budgetToEdit, selectedBudget]);

  const handleAdd = () => {
    if (onAddBudget) {
      onAddBudget();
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
    setIsEditModalOpen(true);
  };

  const handleDelete = async () => {
    if (!selectedBudget) {
      await presentAlert({
        message: 'Please select a budget to delete',
        buttons: ['OK'],
      });
      return;
    }

    // Capture budget reference immediately to prevent race conditions
    setBudgetToDelete(selectedBudget);

    // For non-owners (shared/public budgets), show leave dialog instead
    if (canLeave && !canDelete) {
      setShowLeaveDialog(true);
      return;
    }

    if (guardOffline()) {
      setBudgetToDelete(undefined);
      return;
    }

    try {
      // Check owner count - single API call
      const count = await budgetTrackerService.getOwnerCount(selectedBudget.id);
      setOwnerCount(count);

      if (count > 1) {
        // Multiple owners - show error dialog
        setShowMultiOwnerError(true);
        return;
      }

      // Single owner (last owner) - show warning dialog immediately
      setShowLastOwnerWarning(true);
    } catch (error) {
      console.error('Error checking budget ownership:', error);
      setBudgetToDelete(undefined);
      presentApiError(error, 'check budget ownership');
    }
  };

  const handleDeleteConfirm = async () => {
    if (!budgetToDelete) return;

    setIsDeleting(true);
    const budgetName = budgetToDelete.nm;
    await request(
      (opts) => budgetTrackerService.deleteBudget(budgetToDelete.id, opts),
      {
        context: 'delete budget',
        optimistic: true,
        awaitSSEConfirmation: true,
        successMessage: `Budget "${budgetName}" deleted`,
        onSuccess: () => {
          setShowLastOwnerWarning(false);
          setBudgetToDelete(undefined);
        },
        onSettled: () => setIsDeleting(false),
      }
    );
  };

  const handleDeleteCancel = () => {
    setShowLastOwnerWarning(false);
    setBudgetToDelete(undefined);
  };

  const handleLeaveConfirm = async () => {
    if (!budgetToDelete) return;

    setIsLeaving(true);
    const budgetName = budgetToDelete.nm;
    const isPublic = budgetToDelete.acc === ACCESS_TYPE.PUBLIC;

    const apiCall = isPublic
      ? (opts: ApiCallOptions) => budgetTrackerService.removePublicBudget(budgetToDelete.id, opts)
      : (opts: ApiCallOptions) => budgetTrackerService.leaveBudget(budgetToDelete.id, opts);

    await request(
      apiCall,
      {
        context: 'leave budget',
        optimistic: true,
        awaitSSEConfirmation: true,
        successMessage: isPublic
          ? `Removed "${budgetName}" from your list`
          : `Left "${budgetName}"`,
        onSuccess: () => {
          setShowLeaveDialog(false);
          setBudgetToDelete(undefined);
        },
        onSettled: () => setIsLeaving(false),
      }
    );
  };

  const handleLeaveCancel = () => {
    setShowLeaveDialog(false);
    setBudgetToDelete(undefined);
  };

  const handleEditModalClose = () => {
    setIsEditModalOpen(false);
    setBudgetToEdit(undefined);
  };

  const handleEditModalSave = async (budget: Budget) => {
    await requestOrThrow(
      (opts) => budgetTrackerService.saveBudget(budget, true, opts),
      {
        context: 'save budget',
        showErrorToast: false,
        optimistic: true,
        awaitSSEConfirmation: true,
      }
    );
    setIsEditModalOpen(false);
    setBudgetToEdit(undefined);
  };

  // Build toolbar items for the start slot
  const leftToolbarItems: EBToolbarItem[] = [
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
    {
      id: 'grid-settings',
      icon: settingsOutline,
      label: 'Grid Settings',
      onClick: () => onOpenGridSettings?.(),
      testId: 'grid-settings',
      disabled: rowCount === 0,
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
      icon: addOutline,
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
      icon: 'Trash',
      label: canLeave && !canDelete ? 'Leave Budget' : 'Delete Budget',
      onClick: handleDelete,
      disabled: !selectedBudget || (!canDelete && !canLeave),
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
        isOpen={isEditModalOpen}
        onClose={handleEditModalClose}
        onSave={handleEditModalSave}
        budget={budgetToEdit}
      />

      {budgetToDelete && (
        <>
          <LastOwnerWarningDialog
            isOpen={showLastOwnerWarning}
            onClose={handleDeleteCancel}
            onConfirm={handleDeleteConfirm}
            budget={budgetToDelete}
            isDeleting={isDeleting}
          />

          <MultiOwnerDeleteErrorDialog
            isOpen={showMultiOwnerError}
            onClose={() => {
              setShowMultiOwnerError(false);
              setBudgetToDelete(undefined);
            }}
            ownerCount={ownerCount}
          />

          <LeaveBudgetDialog
            isOpen={showLeaveDialog}
            onClose={handleLeaveCancel}
            onConfirm={handleLeaveConfirm}
            budget={budgetToDelete}
            isLeaving={isLeaving}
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
              icon: closeOutline,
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
