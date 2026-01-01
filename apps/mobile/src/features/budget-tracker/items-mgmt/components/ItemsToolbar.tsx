import React, { useState, useMemo } from 'react';
import { useIonAlert } from '@ionic/react';
import { addOutline, reorderFourOutline } from 'ionicons/icons';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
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
  /** Number of rows displayed in the grid (for disabling settings when empty) */
  rowCount?: number;
}

const ItemsToolbar: React.FC<ItemsToolbarProps> = ({
  selectedItem = undefined,
  accounts = [],
  categories = [],
  items = [],
  onOpenGridSettings,
  rowCount = 0,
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

  const leftItems = useMemo(
    (): EBToolbarItem[] => [
      {
        id: 'grid-settings',
        icon: reorderFourOutline,
        label: 'Grid Settings',
        onClick: () => onOpenGridSettings?.(),
        iconStyle: { transform: 'rotate(90deg)' },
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
        label: 'Add Item',
        onClick: handleAdd,
        disabled: !canEdit,
        testId: 'add-item',
      },
      {
        id: 'edit',
        icon: '/assets/icons/pencil.svg',
        label: 'Edit Item',
        onClick: handleEdit,
        disabled: !canEdit || !selectedItem,
        testId: 'edit-item',
      },
      {
        id: 'delete',
        icon: 'Trash',
        isLucideIcon: true,
        label: 'Delete Item',
        onClick: handleDelete,
        disabled: !canEdit || !selectedItem,
        testId: 'delete-item',
      },
    ],
    [canEdit, selectedItem],
  );

  return (
    <>
      <EBToolbar
        leftItems={leftItems}
        rightItems={rightItems}
        testId="items-toolbar"
      />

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
