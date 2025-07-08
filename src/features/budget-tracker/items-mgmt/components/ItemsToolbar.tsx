import React, { useState } from 'react';
import {
  IonToolbar,
  IonButtons,
  IonButton,
  IonIcon,
  useIonAlert,
} from '@ionic/react';
import { add, pencil, trash } from 'ionicons/icons';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { Item, Account, Category } from '@/features/budget-tracker/types';
import ItemEditModal from '@/features/budget-tracker/items-mgmt/components/ItemEditModal';

interface ItemsToolbarProps {
  selectedItem?: Item;
  accounts?: Account[];
  categories?: Category[];
}

const ItemsToolbar: React.FC<ItemsToolbarProps> = ({
  selectedItem = undefined,
  accounts = [],
  categories = [],
}) => {
  const { budgetTrackerService } = useApp();
  const [presentAlert] = useIonAlert();
  const [isModalOpen, setIsModalOpen] = useState(false);

  const handleAdd = () => {
    budgetTrackerService.selectItem(null);
    setIsModalOpen(true);
  };

  const handleEdit = async () => {
    if (!selectedItem) {
      await presentAlert({
        message: 'Please select an item to edit',
        buttons: ['OK'],
      });
      return;
    }
    setIsModalOpen(true);
  };

  const handleDelete = async () => {
    if (!selectedItem) {
      await presentAlert({
        message: 'Please select an item to delete',
        buttons: ['OK'],
      });
      return;
    }

    await presentAlert({
      header: 'Confirm Delete',
      message: `Are you sure you want to delete "${selectedItem.nm}"?`,
      buttons: [
        {
          text: 'Cancel',
          role: 'cancel',
        },
        {
          text: 'Delete',
          role: 'destructive',
          handler: () => budgetTrackerService.deleteItem(selectedItem.id),
        },
      ],
    });
  };

  return (
    <>
      <IonToolbar data-testid="items-toolbar">
        <IonButtons slot="end">
          <IonButton onClick={handleAdd}>
            <IonIcon data-testid="add-item" slot="icon-only" icon={add} />
          </IonButton>
          <IonButton onClick={handleEdit}>
            <IonIcon data-testid="edit-item" slot="icon-only" icon={pencil} />
          </IonButton>
          <IonButton onClick={handleDelete}>
            <IonIcon data-testid="delete-item" slot="icon-only" icon={trash} />
          </IonButton>
        </IonButtons>
      </IonToolbar>

      <ItemEditModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        item={selectedItem}
        accounts={accounts}
        categories={categories}
      />
    </>
  );
};

export default ItemsToolbar;
