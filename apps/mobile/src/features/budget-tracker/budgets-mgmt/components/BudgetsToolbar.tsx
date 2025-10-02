import React, { useState, useEffect, useRef } from 'react';
import {
  IonToolbar,
  IonButtons,
  IonButton,
  IonIcon,
  useIonAlert,
  useIonToast,
  IonPopover,
  IonList,
  IonItem,
  IonLabel,
} from '@ionic/react';
import {
  cloudUploadOutline,
  cloudDownloadOutline,
  sparkles,
  add,
  peopleOutline,
} from 'ionicons/icons';
import { Bot, FileDown, Pencil, Trash } from 'lucide-react';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { Budget } from '@my-eb-app/shared/types/budget-tracker';
import { BudgetEditModal } from '@/features/budget-tracker/budgets-mgmt/components/BudgetEditModal';
import BudgetDeleteConfirmDialog from '@/features/budget-tracker/budgets-mgmt/components/BudgetDeleteConfirmDialog';
import { BudgetSharingModal } from '@/features/budget-tracker/budgets-mgmt/components/BudgetSharingModal';
import {
  BackupModal,
  RestoreModal,
} from '@/features/budget-tracker/backup-restore/components';
import type { BudgetCreationMethod } from './BudgetMethodSelector';

interface BudgetsToolbarProps {
  budgets?: Budget[];
  selectedBudget?: Budget;
  autoOpenModal?: boolean;
  onModalOpened?: () => void;
  onMethodSelected?: (method: BudgetCreationMethod) => void;
}

const BudgetsToolbar: React.FC<BudgetsToolbarProps> = ({
  selectedBudget = undefined,
  autoOpenModal = false,
  onModalOpened,
  onMethodSelected,
}) => {
  const { budgetTrackerService } = useApp();
  const [presentAlert] = useIonAlert();
  const [presentToast] = useIonToast();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [budgetToEdit, setBudgetToEdit] = useState<Budget | undefined>(
    undefined,
  );
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [showBackupModal, setShowBackupModal] = useState(false);
  const [showRestoreModal, setShowRestoreModal] = useState(false);
  const [showSharingModal, setShowSharingModal] = useState(false);
  const [showCreateMenu, setShowCreateMenu] = useState<any>(null);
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

  const handleAdd = () => {
    // Close menu and open modal for creating a new budget (manual entry)
    setShowCreateMenu(null);
    setBudgetToEdit(undefined);

    // Clear any pending timeout
    if (modalTimeoutRef.current) {
      clearTimeout(modalTimeoutRef.current);
      modalTimeoutRef.current = null;
    }

    // If there's a method handler, let the parent handle modal opening
    if (onMethodSelected) {
      onMethodSelected('easy');
      // Don't open our own modal - the parent will handle it
    } else {
      // If no method handler, open modal directly
      setIsModalOpen(true);
    }
  };

  const handleEasierCreate = () => {
    setShowCreateMenu(null);
    if (onMethodSelected) {
      onMethodSelected('easier');
    }
  };

  const handleEasiestCreate = () => {
    setShowCreateMenu(null);
    if (onMethodSelected) {
      onMethodSelected('easiest');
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

  const handleShare = async () => {
    if (!selectedBudget) {
      await presentAlert({
        message: 'Please select a budget to share',
        buttons: ['OK'],
      });
      return;
    }

    setShowSharingModal(true);
  };

  const handleDelete = async () => {
    if (!selectedBudget) {
      await presentAlert({
        message: 'Please select a budget to delete',
        buttons: ['OK'],
      });
      return;
    }

    setIsDeleteDialogOpen(true);
  };

  const handleDeleteConfirm = async () => {
    if (selectedBudget) {
      try {
        await budgetTrackerService.deleteBudget(selectedBudget.id);
        setIsDeleteDialogOpen(false);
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
          >
            <IonIcon slot="icon-only" icon={cloudDownloadOutline} />
          </IonButton>
          <IonButton
            onClick={() => setShowRestoreModal(true)}
            title="Restore from Backup"
          >
            <IonIcon slot="icon-only" icon={cloudUploadOutline} />
          </IonButton>
        </IonButtons>
        <IonButtons slot="end">
          <IonButton
            id="create-menu-trigger"
            onClick={(e) => setShowCreateMenu(e.nativeEvent)}
            title="Create a Budget with AI"
          >
            <IonIcon slot="icon-only" icon={sparkles} data-testid="ai-budget" />
          </IonButton>
          <IonButton onClick={handleAdd} title="Create Budget Manually">
            <IonIcon slot="icon-only" icon={add} data-testid="add-budget" />
          </IonButton>
          <IonButton onClick={handleEdit} title="Edit Budget">
            <Pencil data-testid="edit-budget" size={20} />
          </IonButton>
          <IonButton onClick={handleShare} disabled={!selectedBudget} title="Share Budget">
            <IonIcon slot="icon-only" icon={peopleOutline} data-testid="share-budget" />
          </IonButton>
          <IonButton onClick={handleDelete} title="Delete Budget">
            <Trash data-testid="delete-budget" size={20} />
          </IonButton>
        </IonButtons>
      </IonToolbar>

      <IonPopover
        isOpen={!!showCreateMenu}
        event={showCreateMenu}
        onDidDismiss={() => setShowCreateMenu(null)}
        showBackdrop={true}
        dismissOnSelect={true}
        keepContentsMounted={true}
        side="bottom"
        alignment="center"
      >
        <IonList style={{ minWidth: '280px' }}>
          <IonItem lines="full">
            <IonLabel>
              <h2 style={{ fontWeight: 600, color: 'var(--ion-color-medium)' }}>
                Create a Budget with AI
              </h2>
            </IonLabel>
          </IonItem>
          <IonItem button onClick={handleEasierCreate} lines="none">
            <Bot
              size={20}
              style={{ marginRight: '12px', color: 'var(--ion-color-primary)' }}
            />
            <IonLabel>
              <h3>Your Own AI</h3>
              <p>Generate AI prompt for budget creation</p>
            </IonLabel>
          </IonItem>
          <IonItem button onClick={handleEasiestCreate} lines="none">
            <Bot
              size={20}
              style={{ marginRight: '12px', color: 'var(--ion-color-success)' }}
            />
            <IonLabel>
              <h3>Integrated AI</h3>
              <p>Premium: Integrated AI budget creation</p>
            </IonLabel>
          </IonItem>
        </IonList>
      </IonPopover>

      <BudgetEditModal
        isOpen={isModalOpen}
        onClose={handleClose}
        onSave={handleSave}
        budget={budgetToEdit}
      />

      {selectedBudget && (
        <BudgetDeleteConfirmDialog
          isOpen={isDeleteDialogOpen}
          onClose={handleDeleteCancel}
          onConfirm={handleDeleteConfirm}
          budget={selectedBudget}
        />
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

      <BudgetSharingModal
        isOpen={showSharingModal}
        budget={selectedBudget || null}
        onClose={() => setShowSharingModal(false)}
      />
    </>
  );
};

export default BudgetsToolbar;
