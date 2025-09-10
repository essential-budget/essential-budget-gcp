import React, { useState } from 'react';
import {
  IonToolbar,
  IonButtons,
  IonButton,
  IonIcon,
  useIonAlert,
  useIonToast,
  IonActionSheet,
} from '@ionic/react';
import { add, pencil, trash, downloadOutline, cloudUploadOutline, sparkles, create } from 'ionicons/icons';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { Budget } from '@/features/budget-tracker/types';
import { BudgetEditModal } from '@/features/budget-tracker/budgets-mgmt/components/BudgetEditModal';
import BudgetDeleteConfirmDialog from '@/features/budget-tracker/budgets-mgmt/components/BudgetDeleteConfirmDialog';
import { BackupModal, RestoreModal } from '@/features/budget-tracker/backup-restore/components';
import { useHistory } from 'react-router-dom';
import { ROUTES } from '@/core/features/app/Routes';

interface BudgetsToolbarProps {
  budgets?: Budget[];
  selectedBudget?: Budget;
}

const BudgetsToolbar: React.FC<BudgetsToolbarProps> = ({
  selectedBudget = undefined,
}) => {
  const { budgetTrackerService } = useApp();
  const history = useHistory();
  const [presentAlert] = useIonAlert();
  const [presentToast] = useIonToast();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [budgetToEdit, setBudgetToEdit] = useState<Budget | undefined>(
    undefined,
  );
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [showBackupModal, setShowBackupModal] = useState(false);
  const [showRestoreModal, setShowRestoreModal] = useState(false);
  const [showCreateOptions, setShowCreateOptions] = useState(false);

  const handleAdd = () => {
    setShowCreateOptions(true);
  };

  const handleManualCreate = () => {
    setBudgetToEdit(undefined);
    setIsModalOpen(true);
    setShowCreateOptions(false);
  };

  const handleAICreate = () => {
    history.push(ROUTES.BUDGET_TRACKER_CREATE_WITH_AI);
    setShowCreateOptions(false);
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
          message: `Error deleting budget: ${error instanceof Error ? error.message : 'Unknown error'}`,
          color: 'danger',
          duration: 3000,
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
            <IonIcon slot="icon-only" icon={downloadOutline} />
          </IonButton>
          <IonButton 
            onClick={() => setShowRestoreModal(true)}
            title="Restore from Backup"
          >
            <IonIcon slot="icon-only" icon={cloudUploadOutline} />
          </IonButton>
        </IonButtons>
        <IonButtons slot="end">
          <IonButton onClick={handleAdd}>
            <IonIcon data-testid="add-budget" slot="icon-only" icon={add} />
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

      <IonActionSheet
        isOpen={showCreateOptions}
        onDidDismiss={() => setShowCreateOptions(false)}
        header="Create Budget"
        buttons={[
          {
            text: 'Create with AI (From Transactions)',
            icon: sparkles,
            handler: handleAICreate,
          },
          {
            text: 'Create Manually',
            icon: create,
            handler: handleManualCreate,
          },
          {
            text: 'Cancel',
            role: 'cancel',
          },
        ]}
      />
    </>
  );
};

export default BudgetsToolbar;
