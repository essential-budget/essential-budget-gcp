import React, { useState, useEffect } from 'react';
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
  pencil,
  trash,
  cloudUploadOutline,
  cloudDownloadOutline,
  sparkles,
  create,
} from 'ionicons/icons';
import { Bot } from 'lucide-react';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { Budget } from '@/features/budget-tracker/types';
import { BudgetEditModal } from '@/features/budget-tracker/budgets-mgmt/components/BudgetEditModal';
import BudgetDeleteConfirmDialog from '@/features/budget-tracker/budgets-mgmt/components/BudgetDeleteConfirmDialog';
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
  const [showCreateMenu, setShowCreateMenu] = useState<any>(null);

  // Auto-open modal for first-time users
  useEffect(() => {
    if (autoOpenModal && !isModalOpen) {
      setBudgetToEdit(undefined);
      setIsModalOpen(true);
      if (onModalOpened) {
        onModalOpened();
      }
    }
  }, [autoOpenModal, isModalOpen, onModalOpened]);

  const handleAdd = () => {
    // Close menu and open modal for creating a new budget (manual entry)
    setShowCreateMenu(null);
    setBudgetToEdit(undefined);

    // Notify the page to handle routing changes first
    if (onMethodSelected) {
      onMethodSelected('easy');
      // Delay modal opening slightly to allow route change to complete
      setTimeout(() => {
        setIsModalOpen(true);
      }, 50);
    } else {
      // If no method handler, just open modal directly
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
            title="Create Budget"
          >
            <IonIcon
              slot="icon-only"
              icon={sparkles}
              data-testid="add-budget"
            />
          </IonButton>
          <IonButton onClick={handleEdit}>
            <IonIcon data-testid="edit-budget" slot="icon-only" icon={pencil} />
          </IonButton>
          <IonButton onClick={handleDelete}>
            <IonIcon
              data-testid="delete-budget"
              slot="icon-only"
              icon={trash}
            />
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
          <IonItem button onClick={handleAdd} lines="none">
            <IonIcon
              icon={create}
              style={{
                fontSize: '20px',
                marginRight: '12px',
                color: 'var(--ion-color-medium)',
              }}
            />
            <IonLabel>
              <h3>Easy - Manual Entry</h3>
              <p>Create budget step by step</p>
            </IonLabel>
          </IonItem>
          <IonItem button onClick={handleEasierCreate} lines="none">
            <Bot
              size={20}
              style={{ marginRight: '12px', color: 'var(--ion-color-primary)' }}
            />
            <IonLabel>
              <h3>Easier - Your Own AI</h3>
              <p>Use Gemini or Claude</p>
            </IonLabel>
          </IonItem>
          <IonItem button onClick={handleEasiestCreate} lines="none">
            <Bot
              size={20}
              style={{ marginRight: '12px', color: 'var(--ion-color-success)' }}
            />
            <IonLabel>
              <h3>Easiest - Integrated AI</h3>
              <p>Premium: Built-in AI assistant</p>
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
    </>
  );
};

export default BudgetsToolbar;
