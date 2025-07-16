import React, { useState } from 'react';
import {
  IonToolbar,
  IonButtons,
  IonButton,
  IonIcon,
  useIonAlert,
  useIonToast,
} from '@ionic/react';
import { add, pencil, trash } from 'ionicons/icons';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { Budget } from '@/features/budget-tracker/types';
import { BudgetEditModal } from '@/features/budget-tracker/budgets-mgmt/components/BudgetEditModal';
import BudgetDeleteConfirmDialog from '@/features/budget-tracker/budgets-mgmt/components/BudgetDeleteConfirmDialog';

interface BudgetsToolbarProps {
  budgets?: Budget[];
  selectedBudget?: Budget;
}

const BudgetsToolbar: React.FC<BudgetsToolbarProps> = ({
  selectedBudget = undefined,
}) => {
  const { budgetTrackerService } = useApp();
  const [presentAlert] = useIonAlert();
  const [presentToast] = useIonToast();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [budgetToEdit, setBudgetToEdit] = useState<Budget | undefined>(
    undefined,
  );
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);

  const handleAdd = () => {
    setBudgetToEdit(undefined);
    setIsModalOpen(true);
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
    </>
  );
};

export default BudgetsToolbar;
