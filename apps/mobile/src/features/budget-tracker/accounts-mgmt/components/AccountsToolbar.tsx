import { useState, useImperativeHandle, forwardRef, useMemo } from 'react';
import { useIonAlert } from '@ionic/react';
import { add, reorderFourSharp } from 'ionicons/icons';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { Account } from '@my-eb-app/shared/types/budget-tracker';
import AccountForm from '@/features/budget-tracker/accounts-mgmt/components/AccountEditModal';
import AccountDeleteConfirmDialog from '@/features/budget-tracker/accounts-mgmt/components/AccountDeleteConfirmDialog';
import { useBudgetPermission } from '@/features/budget-tracker/hooks';

interface AccountsToolbarProps {
  accounts?: Account[];
  selectedAccount?: Account;
  onOpenGridSettings?: () => void;
  /** Number of rows displayed in the grid (for disabling settings when empty) */
  rowCount?: number;
}

export interface AccountsToolbarRef {
  handleEdit: () => void;
}

const AccountsToolbar = forwardRef<AccountsToolbarRef, AccountsToolbarProps>(
  ({ selectedAccount = undefined, onOpenGridSettings, rowCount = 0 }, ref) => {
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

    const leftItems = useMemo((): EBToolbarItem[] => [
      {
        id: 'grid-settings',
        icon: reorderFourSharp,
        label: 'Grid Settings',
        onClick: () => onOpenGridSettings?.(),
        iconStyle: { transform: 'rotate(90deg)' },
        disabled: rowCount === 0,
      },
    ], [onOpenGridSettings, rowCount]);

    const rightItems = useMemo((): EBToolbarItem[] => [
      {
        id: 'add',
        icon: add,
        label: 'Add Account',
        onClick: handleAdd,
        disabled: !canEdit,
        testId: 'add-account',
      },
      {
        id: 'edit',
        icon: '/assets/icons/pencil.svg',
        label: 'Edit Account',
        onClick: handleEdit,
        disabled: !canEdit || !selectedAccount,
        testId: 'edit-account',
      },
      {
        id: 'delete',
        icon: '/assets/icons/trash.svg',
        label: 'Delete Account',
        onClick: handleDelete,
        disabled: !canEdit || !selectedAccount,
        testId: 'delete-account',
      },
    ], [canEdit, selectedAccount]);

    return (
      <>
        <EBToolbar
          leftItems={leftItems}
          rightItems={rightItems}
          testId="accounts-toolbar"
        />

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
