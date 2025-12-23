import { useState, useImperativeHandle, forwardRef } from 'react';
import {
  IonToolbar,
  IonButtons,
  IonButton,
  IonIcon,
  useIonAlert,
} from '@ionic/react';
import { reorderFourSharp } from 'ionicons/icons';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { Account } from '@my-eb-app/shared/types/budget-tracker';
import AccountForm from '@/features/budget-tracker/accounts-mgmt/components/AccountEditModal';
import AccountDeleteConfirmDialog from '@/features/budget-tracker/accounts-mgmt/components/AccountDeleteConfirmDialog';
import { useBudgetPermission } from '@/features/budget-tracker/hooks';

interface AccountsToolbarProps {
  accounts?: Account[];
  selectedAccount?: Account;
  onOpenGridSettings?: () => void;
}

export interface AccountsToolbarRef {
  handleEdit: () => void;
}

const AccountsToolbar = forwardRef<AccountsToolbarRef, AccountsToolbarProps>(
  ({ selectedAccount = undefined, onOpenGridSettings }, ref) => {
    const { budgetTrackerService } = useApp();
    const { canEdit } = useBudgetPermission();
    const [presentAlert] = useIonAlert();
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [isEditing, setIsEditing] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);

    const handleAdd = () => {
      setIsSaving(false);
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

      setIsSaving(false);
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
        setIsDeleteDialogOpen(false);

        // Defer deletion to allow dialog to close
        setTimeout(() => {
          budgetTrackerService.deleteAccount(
            selectedAccount.id,
            replacementAccountId,
          ).catch(error => {
            console.error('Background delete account failed:', error);
          });
        }, 50);
      } catch (error) {
        console.error('Error preparing delete account:', error);
      }
    };

    const handleSave = async (account: Account) => {
      try {
        setIsSaving(true);

        // Close modal immediately
        setIsModalOpen(false);

        // Defer save to allow modal to close
        setTimeout(() => {
          budgetTrackerService.saveAccount(account, true)
            .catch(error => {
              console.error('Background save account failed:', error);
            })
            .finally(() => {
              setIsSaving(false);
            });
        }, 50);
      } catch (error) {
        console.error('Error preparing save account:', error);
        setIsSaving(false);
      }
    };

    return (
      <>
        <IonToolbar data-testid="accounts-toolbar" style={{ width: '100%' }}>
          <IonButtons slot="start">
            <IonButton onClick={onOpenGridSettings} title="Grid Settings" aria-label="Grid Settings">
              <IonIcon
                slot="icon-only"
                icon={reorderFourSharp}
                style={{ transform: 'rotate(90deg)' }}
              />
            </IonButton>
          </IonButtons>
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
