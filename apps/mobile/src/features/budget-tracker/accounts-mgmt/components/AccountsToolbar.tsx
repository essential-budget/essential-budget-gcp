import { useState, useImperativeHandle, forwardRef } from 'react';
import {
  IonToolbar,
  IonButtons,
  IonButton,
  IonIcon,
  useIonAlert,
  useIonToast,
} from '@ionic/react';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { Account } from '@my-eb-app/shared/types/budget-tracker';
import AccountForm from '@/features/budget-tracker/accounts-mgmt/components/AccountEditModal';
import AccountDeleteConfirmDialog from '@/features/budget-tracker/accounts-mgmt/components/AccountDeleteConfirmDialog';
import { useBudgetPermission } from '@/features/budget-tracker/hooks';

interface AccountsToolbarProps {
  accounts?: Account[];
  selectedAccount?: Account;
}

export interface AccountsToolbarRef {
  handleEdit: () => void;
}

const AccountsToolbar = forwardRef<AccountsToolbarRef, AccountsToolbarProps>(
  ({ selectedAccount = undefined }, ref) => {
    const { budgetTrackerService } = useApp();
    const { canEdit } = useBudgetPermission();
    const [presentAlert] = useIonAlert();
    const [presentToast] = useIonToast();
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [isEditing, setIsEditing] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);

    const handleAdd = () => {
      setIsEditing(false);
      setIsModalOpen(true);
    };

    const handleEdit = async () => {
      if (!selectedAccount) {
        await presentAlert({
          message: 'Please select an account to edit',
          buttons: ['OK'],
        });
        return;
      }

      setIsEditing(true);
      setIsModalOpen(true);
    };

    useImperativeHandle(ref, () => ({
      handleEdit,
    }));

    const handleDelete = async () => {
      if (!selectedAccount) {
        await presentAlert({
          message: 'Please select an account to delete',
          buttons: ['OK'],
        });
        return;
      }

      setIsDeleteDialogOpen(true);
    };

    const handleDeleteConfirm = async (replacementAccountId?: string) => {
      if (!selectedAccount) return;

      try {
        await budgetTrackerService.deleteAccount(
          selectedAccount.id,
          replacementAccountId,
        );
        setIsDeleteDialogOpen(false);
      } catch (error) {
        console.error('Error deleting account:', error);
        await presentToast({
          message: `Error deleting account: ${error instanceof Error ? error.message : 'Unknown error'}`,
          color: 'danger',
          duration: 3000,
        });
      }
    };

    const handleSave = async (account: Account) => {
      try {
        setIsSaving(true);

        await budgetTrackerService.saveAccount(account, true);

        // await presentToast({
        //   message: `Account ${isEditing ? 'updated' : 'created'} successfully`,
        //   color: 'success',
        //   duration: 2000,
        // });

        setIsModalOpen(false);

        // Delay resetting isSaving to prevent duplicate validation error during optimistic update
        setTimeout(() => {
          setIsSaving(false);
        }, 1000);
      } catch (error) {
        console.error('Error saving account:', error);
        await presentToast({
          message: `Error ${isEditing ? 'updating' : 'creating'} account: ${error instanceof Error ? error.message : 'Unknown error'}`,
          color: 'danger',
          duration: 3000,
        });
        setIsSaving(false);
      }
    };

    return (
      <>
        <IonToolbar data-testid="accounts-toolbar" style={{ width: '100%' }}>
          <IonButtons slot="end">
            <IonButton onClick={handleAdd} disabled={!canEdit} shape="round" title="Add Account" aria-label="Add Account">
              <IonIcon className="lucide-icon" data-testid="add-account" slot="icon-only" src="/assets/icons/plus.svg" />
            </IonButton>
            <IonButton onClick={handleEdit} disabled={!canEdit || !selectedAccount} shape="round" title="Edit Account" aria-label="Edit Account">
              <IonIcon className="lucide-icon" data-testid="edit-account" slot="icon-only" src="/assets/icons/pencil.svg" />
            </IonButton>
            <IonButton onClick={handleDelete} disabled={!canEdit || !selectedAccount} shape="round" title="Delete Account" aria-label="Delete Account">
              <IonIcon className="lucide-icon" data-testid="delete-account" slot="icon-only" src="/assets/icons/trash.svg" />
            </IonButton>
          </IonButtons>
        </IonToolbar>

        <AccountForm
          isOpen={isModalOpen}
          onClose={() => setIsModalOpen(false)}
          onSave={handleSave}
          isEditing={isEditing}
          account={isEditing ? selectedAccount : undefined}
          isSaving={isSaving}
        />

        {selectedAccount && (
          <AccountDeleteConfirmDialog
            isOpen={isDeleteDialogOpen}
            onClose={() => setIsDeleteDialogOpen(false)}
            onConfirm={handleDeleteConfirm}
            account={selectedAccount}
          />
        )}
      </>
    );
  },
);

AccountsToolbar.displayName = 'AccountsToolbar';

export default AccountsToolbar;
