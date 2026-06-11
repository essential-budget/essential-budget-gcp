import React, { useState, useMemo } from 'react';
import { useIonAlert } from '@ionic/react';
import { addOutline, settingsOutline } from 'ionicons/icons';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useAppToast } from '@/core/hooks/useAppToast';
import { useApiRequest } from '@/core/hooks/useApiRequest';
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
  const { presentWarning } = useAppToast();
  const { requestOrThrow } = useApiRequest();
  const [presentAlert] = useIonAlert();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [showDeleteConfirmDialog, setShowDeleteConfirmDialog] = useState(false);
  // Snapshot of the item a modal is acting on. The live selectedItem prop can
  // become undefined while a modal is open (AG Grid drops its selection when
  // rowData re-emits, e.g. on an SSE update), which crashed the edit modal's
  // save (item!.id on undefined) and unmounted the delete dialog mid-confirm.
  const [actionItem, setActionItem] = useState<Item | undefined>(undefined);

  const handleAdd = () => {
    if (items.length >= RESOURCE_LIMITS.ITEMS_PER_BUDGET) {
      presentWarning(
        `Item limit reached (${items.length}/${RESOURCE_LIMITS.ITEMS_PER_BUDGET} per budget).`,
      );
      return;
    }
    budgetTrackerService.selectItem(null);
    setActionItem(undefined);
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
    setActionItem(selectedItem);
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

    setActionItem(selectedItem);
    setShowDeleteConfirmDialog(true);
  };

  const handleDeleteConfirmDialogClose = () => {
    setShowDeleteConfirmDialog(false);
  };

  const handleDeleteConfirm = async () => {
    if (!actionItem) return;

    const itemName = actionItem.nm;
    // requestOrThrow so ItemDeleteConfirmDialog's catch resets its "Deleting…"
    // spinner on failure (otherwise request() resolves normally on errors and
    // the button stays loading forever — issue #2b).
    await requestOrThrow(
      (opts) => budgetTrackerService.deleteItem(actionItem.id, opts),
      {
        context: 'delete item',
        optimistic: true,
        awaitSSEConfirmation: true,
        successMessage: `Item "${itemName}" deleted`,
        onSuccess: () => setShowDeleteConfirmDialog(false),
      },
    );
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
        item={actionItem}
        accounts={accounts}
        categories={categories}
        items={items}
      />

      {/* Item Delete Confirmation Dialog */}
      {showDeleteConfirmDialog && actionItem && (
        <ItemDeleteConfirmDialog
          isOpen={showDeleteConfirmDialog}
          onClose={handleDeleteConfirmDialogClose}
          onConfirm={handleDeleteConfirm}
          item={actionItem}
        />
      )}
    </>
  );
};

export default ItemsToolbar;
