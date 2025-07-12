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
import { Account } from '@/features/budget-tracker/types';
import AccountForm from '@/features/budget-tracker/accounts-mgmt/components/AccountEditModal';

interface AccountsToolbarProps {
  accounts?: Account[];
  selectedAccount?: Account;
}

const AccountsToolbar: React.FC<AccountsToolbarProps> = ({
  selectedAccount = undefined,
}) => {
  const { budgetTrackerService } = useApp();
  const [presentAlert] = useIonAlert();
  const [presentToast] = useIonToast();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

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

  const handleDelete = async () => {
    if (!selectedAccount) {
      await presentAlert({
        message: 'Please select an account to delete',
        buttons: ['OK'],
      });
      return;
    }

    await presentAlert({
      header: 'Confirm Delete',
      message: `Are you sure you want to delete "${selectedAccount.nm}"?`,
      buttons: [
        {
          text: 'Cancel',
          role: 'cancel',
        },
        {
          text: 'Delete',
          role: 'destructive',
          handler: () => budgetTrackerService.deleteAccount(selectedAccount.id),
        },
      ],
    });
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
    } catch (error) {
      console.error('Error saving account:', error);
      await presentToast({
        message: `Error ${isEditing ? 'updating' : 'creating'} account: ${error instanceof Error ? error.message : 'Unknown error'}`,
        color: 'danger',
        duration: 3000,
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      <IonToolbar data-testid="accounts-toolbar" style={{ width: '100%' }}>
        <IonButtons slot="end">
          <IonButton onClick={handleAdd}>
            <IonIcon data-testid="add-account" slot="icon-only" icon={add} />
          </IonButton>
          <IonButton onClick={handleEdit}>
            <IonIcon
              data-testid="edit-account"
              slot="icon-only"
              icon={pencil}
            />
          </IonButton>
          <IonButton onClick={handleDelete}>
            <IonIcon
              data-testid="delete-account"
              slot="icon-only"
              icon={trash}
            />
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
    </>
  );
};

export default AccountsToolbar;
