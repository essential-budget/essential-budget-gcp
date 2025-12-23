import React, { useState } from 'react';
import {
  IonToolbar,
  IonButtons,
  IonButton,
  IonIcon,
  useIonAlert,
} from '@ionic/react';
import { reorderFourSharp } from 'ionicons/icons';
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
  onOpenGridSettings?: () => void;
}

const ItemsToolbar: React.FC<ItemsToolbarProps> = ({
  selectedItem = undefined,
  accounts = [],
  categories = [],
  items = [],
  onOpenGridSettings,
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
          <IonButton onClick={handleAdd} disabled={!canEdit} shape="round" title="Add Item" aria-label="Add Item">
            <IonIcon className="lucide-icon" data-testid="add-item" slot="icon-only" src="/assets/icons/plus.svg" />
          </IonButton>
          <IonButton onClick={handleEdit} disabled={!canEdit || !selectedItem} shape="round" title="Edit Item" aria-label="Edit Item">
            <IonIcon className="lucide-icon" data-testid="edit-item" slot="icon-only" src="/assets/icons/pencil.svg" />
          </IonButton>
          <IonButton onClick={handleDelete} disabled={!canEdit || !selectedItem} shape="round" title="Delete Item" aria-label="Delete Item">
            <IonIcon className="lucide-icon" data-testid="delete-item" slot="icon-only" src="/assets/icons/trash.svg" />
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
