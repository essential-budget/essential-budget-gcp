import React from 'react';
import type { Account, Category } from '@my-eb-app/shared/types/budget-tracker';
import ItemEditModal from '@/features/budget-tracker/items-mgmt/components/ItemEditModal';
import ItemEventEditModal from '@/features/budget-tracker/planner/components/ItemEventEditModal';
import type { ItemEventEditingController } from '../hooks/useItemEventEditing';

interface ItemEventEditModalsProps {
  controller: ItemEventEditingController;
  accounts: Account[];
  categories: Category[];
  /**
   * Called after a successful save on EITHER inner modal. Used by the sunburst
   * to bump its refreshKey so the chart redraws. Forwarded to BOTH modals - if
   * it reached only one, a save on the other path would not redraw the chart.
   */
  onSaved?: () => void;
}

/**
 * The single rendering of the "Edit Item Event" + "Edit Item" dialog pair.
 *
 * The "Go to parent item" bridge lives HERE, internal to the component, so a
 * chart cannot render the dialogs without it: opening the event modal's "Go to
 * parent item" link always closes the event modal and opens the (hydrated)
 * parent item editor. This is the structural guarantee against the duplicated,
 * sometimes-missing wiring that caused the original bug.
 *
 * Pair with useItemEventEditing(); never render ItemEventEditModal or an edit
 * ItemEditModal directly in a chart.
 */
const ItemEventEditModals: React.FC<ItemEventEditModalsProps> = ({
  controller,
  accounts,
  categories,
  onSaved,
}) => {
  return (
    <>
      <ItemEditModal
        isOpen={controller.editingItem !== null}
        onClose={controller.closeItem}
        item={controller.editingItem || undefined}
        accounts={accounts}
        categories={categories}
        onSaved={onSaved}
      />
      <ItemEventEditModal
        isOpen={controller.editingItemEvent !== null}
        onClose={controller.closeItemEvent}
        itemEvent={controller.editingItemEvent || undefined}
        accounts={accounts}
        categories={categories}
        onEditItem={(item) => {
          controller.closeItemEvent();
          controller.editItem(item);
        }}
        onSaved={onSaved}
      />
    </>
  );
};

export default ItemEventEditModals;
