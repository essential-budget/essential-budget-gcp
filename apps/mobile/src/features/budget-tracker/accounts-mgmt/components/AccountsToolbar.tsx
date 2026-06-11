import { useState, useImperativeHandle, forwardRef, useMemo } from 'react';
import { useIonAlert } from '@ionic/react';
import { addOutline, settingsOutline } from 'ionicons/icons';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { useAppToast } from '@/core/hooks/useAppToast';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { Account } from '@my-eb-app/shared/types/budget-tracker';
import { RESOURCE_LIMITS } from '@my-eb-app/shared';
import AccountForm from '@/features/budget-tracker/accounts-mgmt/components/AccountEditModal';
import AccountDeleteConfirmDialog from '@/features/budget-tracker/accounts-mgmt/components/AccountDeleteConfirmDialog';
import { useBudgetPermission } from '@/features/budget-tracker/hooks';
import { OnboardingAnalytics } from '@/services/onboarding-analytics.service';

interface AccountsToolbarProps {
  accounts?: Account[];
  selectedAccount?: Account;
  onOpenGridSettings?: () => void;
  /** Number of rows displayed in the grid (for disabling settings when empty) */
  rowCount?: number;
}

export interface AccountsToolbarRef {
  handleEdit: (account?: Account) => void;
}

const AccountsToolbar = forwardRef<AccountsToolbarRef, AccountsToolbarProps>(
  (
    {
      accounts = [],
      selectedAccount = undefined,
      onOpenGridSettings,
      rowCount = 0,
    },
    ref,
  ) => {
    const { budgetTrackerService } = useApp();
    const { canEditContent } = useBudgetPermission();
    const [presentAlert] = useIonAlert();
    const { presentWarning } = useAppToast();
    const { request, requestOrThrow } = useApiRequest();
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [isEditing, setIsEditing] = useState(false);
    const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
    // Snapshot of the account a modal is acting on. The live selectedAccount
    // prop can become undefined while a modal is open (AG Grid drops its
    // selection when rowData re-emits, e.g. on an SSE update), which would
    // unmount the delete dialog mid-confirm or blank the edit modal.
    const [actionAccount, setActionAccount] = useState<Account | undefined>(
      undefined,
    );

    const handleAdd = () => {
      if (accounts.length >= RESOURCE_LIMITS.ACCOUNTS_PER_BUDGET) {
        presentWarning(
          `Account limit reached (${accounts.length}/${RESOURCE_LIMITS.ACCOUNTS_PER_BUDGET} per budget).`,
        );
        return;
      }
      setIsEditing(false);
      setActionAccount(undefined);
      setIsModalOpen(true);
    };

    const handleEdit = async (account?: Account) => {
      // Use passed account (from iOS double-tap) or fall back to selectedAccount
      const accountToEdit = account || selectedAccount;
      if (!accountToEdit) {
        await presentAlert({
          message: 'Please select an account to edit',
          buttons: ['OK'],
        });
        return;
      }

      // Select the account so the modal shows the correct data
      if (account && account.id !== selectedAccount?.id) {
        budgetTrackerService.selectAccount(account.id);
      }
      setIsEditing(true);
      setActionAccount(accountToEdit);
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

      setActionAccount(selectedAccount);
      setIsDeleteDialogOpen(true);
    };

    const handleDeleteConfirm = async (replacementAccountId?: string) => {
      if (!actionAccount) return;

      await request(
        (opts) =>
          budgetTrackerService.deleteAccount(
            actionAccount.id,
            replacementAccountId,
            opts,
          ),
        {
          context: 'delete account',
          optimistic: true,
          awaitSSEConfirmation: true,
          onSuccess: () => setIsDeleteDialogOpen(false),
        },
      );
    };

    const handleSave = async (account: Account) => {
      const isCreating = !isEditing;
      await requestOrThrow(
        (opts) => budgetTrackerService.saveAccount(account, true, opts),
        {
          context: 'save account',
          showErrorToast: false,
          optimistic: true,
          awaitSSEConfirmation: true,
        },
      );
      setIsModalOpen(false);
      // Track account creation for onboarding analytics
      if (isCreating) {
        OnboardingAnalytics.trackOnboardingStep('account_added', {
          accountId: account.id,
        });
      }
    };

    const leftItems = useMemo(
      (): EBToolbarItem[] => [
        {
          id: 'grid-settings',
          icon: settingsOutline,
          label: 'Grid Settings',
          onClick: () => onOpenGridSettings?.(),
          disabled: rowCount === 0,
        },
      ],
      [onOpenGridSettings, rowCount],
    );

    const rightItems = useMemo(
      (): EBToolbarItem[] => [
        {
          id: 'add',
          icon: addOutline,
          label: 'Add Account',
          onClick: handleAdd,
          disabled: !canEditContent,
          testId: 'add-account',
        },
        {
          id: 'edit',
          icon: '/assets/icons/pencil.svg',
          label: 'Edit Account',
          onClick: () => handleEdit(),
          disabled: !canEditContent || !selectedAccount,
          testId: 'edit-account',
        },
        {
          id: 'delete',
          icon: 'Trash',
          isLucideIcon: true,
          label: 'Delete Account',
          onClick: handleDelete,
          disabled: !canEditContent || !selectedAccount,
          testId: 'delete-account',
        },
      ],
      [canEditContent, selectedAccount],
    );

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
          account={isEditing ? actionAccount : undefined}
          isSaving={false}
        />

        {actionAccount && (
          <AccountDeleteConfirmDialog
            isOpen={isDeleteDialogOpen}
            onClose={() => setIsDeleteDialogOpen(false)}
            onConfirm={handleDeleteConfirm}
            account={actionAccount}
          />
        )}
      </>
    );
  },
);

AccountsToolbar.displayName = 'AccountsToolbar';

export default AccountsToolbar;
