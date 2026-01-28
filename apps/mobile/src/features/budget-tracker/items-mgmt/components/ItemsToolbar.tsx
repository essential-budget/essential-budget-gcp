import React, { useState, useMemo } from 'react';
import { useIonAlert } from '@ionic/react';
import { addOutline, settingsOutline } from 'ionicons/icons';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useAppToast } from '@/core/hooks/useAppToast';
import {
  Item,
  Account,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import { RESOURCE_LIMITS } from '@my-eb-app/shared';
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
  const { canEditContent } = useBudgetPermission();
  const { present: presentToast } = useAppToast();
  const [presentAlert] = useIonAlert();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [showDeleteConfirmDialog, setShowDeleteConfirmDialog] = useState(false);

  const handleAdd = () => {
    if (items.length >= RESOURCE_LIMITS.ITEMS_PER_BUDGET) {
      presentToast({
        message: `Item limit reached (${items.length}/${RESOURCE_LIMITS.ITEMS_PER_BUDGET} per budget).`,
        color: 'warning',
        duration: 4000,
      });
      return;
    }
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

    setShowDeleteConfirmDialog(true);
  };

  const handleDeleteConfirmDialogClose = () => {
    setShowDeleteConfirmDialog(false);
  };

  const handleDeleteConfirm = async () => {
    if (selectedItem) {
      try {
        const itemName = selectedItem.nm;
        await budgetTrackerService.deleteItem(selectedItem.id);
        setShowDeleteConfirmDialog(false);
        await presentToast({
          message: `Item "${itemName}" deleted`,
          color: 'success',
          duration: 2000,
        });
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
        label: 'Add Item',
        onClick: handleAdd,
        disabled: !canEditContent,
        testId: 'add-item',
      },
      {
        id: 'edit',
        icon: '/assets/icons/pencil.svg',
        label: 'Edit Item',
        onClick: handleEdit,
        disabled: !canEditContent || !selectedItem,
        testId: 'edit-item',
      },
      {
        id: 'delete',
        icon: 'Trash',
        isLucideIcon: true,
        label: 'Delete Item',
        onClick: handleDelete,
        disabled: !canEditContent || !selectedItem,
        testId: 'delete-item',
      },
    ],
    [canEditContent, selectedItem],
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
