import React, { useState } from 'react';
import {
  IonToolbar,
  IonButtons,
  IonButton,
  IonIcon,
  useIonAlert,
} from '@ionic/react';
import { add } from 'ionicons/icons';
import { Pencil, Trash } from 'lucide-react';
import { useApp } from '@/core/features/app/contexts/AppContext';
import {
  Item,
  Account,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import ItemEditModal from '@/features/budget-tracker/items-mgmt/components/ItemEditModal';
import ItemDeleteConfirmDialog from '@/features/budget-tracker/items-mgmt/components/ItemDeleteConfirmDialog';
import { useBudgetPermission } from '@/features/budget-tracker/hooks';

interface ItemsToolbarProps {
  selectedItem?: Item;
  accounts?: Account[];
  categories?: Category[];
  items?: Item[];
}

const ItemsToolbar: React.FC<ItemsToolbarProps> = ({
  selectedItem = undefined,
  accounts = [],
  categories = [],
  items = [],
}) => {
  const { budgetTrackerService } = useApp();
  const { canEdit } = useBudgetPermission();
  const [presentAlert] = useIonAlert();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [showDeleteConfirmDialog, setShowDeleteConfirmDialog] = useState(false);

  const handleAdd = () => {
    console.log(
      JSON.stringify({
        event: 'ItemsToolbar:openItemEditModal:add',
        itemsCount: items.length,
        timestamp: new Date().toISOString(),
      }),
    );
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
    console.log(
      JSON.stringify({
        event: 'ItemsToolbar:openItemEditModal:edit',
        itemsCount: items.length,
        itemId: selectedItem.id,
        itemName: selectedItem.nm,
        timestamp: new Date().toISOString(),
      }),
    );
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

    setShowDeleteConfirmDialog(true);
  };

  const handleDeleteConfirmDialogClose = () => {
    setShowDeleteConfirmDialog(false);
  };

  const handleDeleteConfirm = async () => {
    if (selectedItem) {
      try {
        await budgetTrackerService.deleteItem(selectedItem.id);
        setShowDeleteConfirmDialog(false);
      } catch (error) {
        console.error('Error deleting item:', error);
        // Keep dialog open on error
      }
    }
  };

  return (
    <>
      <IonToolbar data-testid="items-toolbar">
        <IonButtons slot="end">
          <IonButton onClick={handleAdd} disabled={!canEdit}>
            <IonIcon data-testid="add-item" slot="icon-only" icon={add} />
          </IonButton>
          <IonButton onClick={handleEdit} disabled={!canEdit}>
            <Pencil data-testid="edit-item" size={20} />
          </IonButton>
          <IonButton onClick={handleDelete} disabled={!canEdit}>
            <Trash data-testid="delete-item" size={20} />
          </IonButton>
        </IonButtons>
      </IonToolbar>

      <ItemEditModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        item={selectedItem}
        accounts={accounts}
        categories={categories}
        items={items}
      />

      {/* Item Delete Confirmation Dialog */}
      {showDeleteConfirmDialog && selectedItem && (
        <ItemDeleteConfirmDialog
          isOpen={showDeleteConfirmDialog}
          onClose={handleDeleteConfirmDialogClose}
          onConfirm={handleDeleteConfirm}
          item={selectedItem}
        />
      )}
    </>
  );
};

export default ItemsToolbar;
