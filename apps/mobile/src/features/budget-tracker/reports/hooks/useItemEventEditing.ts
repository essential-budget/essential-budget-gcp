import { useCallback, useState } from 'react';
import type { Item, ItemEvent } from '@my-eb-app/shared/types/budget-tracker';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';

/**
 * The single editing controller every chart (and ChartsPage) uses to open the
 * "Edit Item Event" and "Edit Item" dialogs.
 *
 * Before this hook, the modal pair + the "Go to parent item" bridge + the
 * selectItemEvent call + the fullItems hydration were hand-copied into four
 * chart components and the host page. Two of those copies dropped the bridge,
 * so "Go to parent item" was a silent no-op on Account Balances and Unresolved
 * Transactions. Centralizing the wiring here (rendered through
 * ItemEventEditModals) makes that bug structurally impossible: the bridge is
 * internal to the unit, so no caller can forget it.
 */
export interface ItemEventEditingController {
  /** The event currently open in ItemEventEditModal, or null. */
  editingItemEvent: ItemEvent | null;
  /** The item currently open in ItemEditModal, or null. */
  editingItem: Item | null;
  /**
   * Open the raw event in ItemEventEditModal. Selects the event in the service
   * first (resolve/pay act on the selected event), then opens it UNCHANGED - no
   * item hydration and no schId guard. The event modal treats `event.item` as
   * the pristine original when diffing save overrides, so it must not be swapped
   * for a fullItems reference. This is byte-for-byte what every chart did before.
   */
  editItemEvent: (event: ItemEvent) => void;
  /**
   * Open the parent item in ItemEditModal. Hydrates from `fullItems` by id
   * (falling back to the raw item) so the editor opens schedule-bearing - this is
   * the "Go to parent item" fix. No-ops on a falsy item so the bridge can never
   * open an empty add-mode editor.
   */
  editItem: (item: Item) => void;
  closeItemEvent: () => void;
  closeItem: () => void;
}

/**
 * Owns the item-event / item edit dialog state for a chart or ChartsPage.
 * Pair it with <ItemEventEditModals controller={...} /> - rendering that
 * component is the only supported way to open these dialogs from a chart.
 */
export function useItemEventEditing(opts: {
  budgetTrackerService: IBudgetTrackerService;
  fullItems: Item[];
}): ItemEventEditingController {
  const { budgetTrackerService, fullItems } = opts;
  const [editingItemEvent, setEditingItemEvent] = useState<ItemEvent | null>(
    null,
  );
  const [editingItem, setEditingItem] = useState<Item | null>(null);

  const editItemEvent = useCallback(
    (event: ItemEvent) => {
      // Select first: resolve/pay operate on the service's selected event.
      budgetTrackerService.selectItemEvent(event);
      setEditingItemEvent(event);
    },
    [budgetTrackerService],
  );

  const editItem = useCallback(
    (item: Item) => {
      if (!item) {
        return;
      }
      // Hydrate from the full items list (which carries schedules) so the parent
      // editor opens populated; fall back to the raw item if it is not found.
      const hydrated = fullItems.find((i) => i.id === item.id) ?? item;
      setEditingItem(hydrated);
    },
    [fullItems],
  );

  const closeItemEvent = useCallback(() => setEditingItemEvent(null), []);
  const closeItem = useCallback(() => setEditingItem(null), []);

  return {
    editingItemEvent,
    editingItem,
    editItemEvent,
    editItem,
    closeItemEvent,
    closeItem,
  };
}
