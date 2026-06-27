/**
 * Edit-a-product modal: name, quantity, an optional manual price (the cold-start
 * fallback so a basket can total before any receipt exists, cold-start doc
 * section 4), a note, and the budget-item mapping (a dropdown - products that
 * carry a canonical key can map to a budget Item, which feeds the budget
 * forecast). Async `onSave` throws on failure so StandardModalLayout surfaces it.
 * Only changed fields are sent; clearing the manual price sends null to drop it.
 * The budget-item mapping is a separate persisted rule, applied immediately on
 * selection (not part of the save patch).
 */

import React, { useEffect, useState } from 'react';
import {
  IonInput,
  IonItem,
  IonList,
  IonSelect,
  IonSelectOption,
  IonTextarea,
} from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FieldLabel from '@/core/components/FieldLabel';
import { NumberUtils } from '@/core/utils/NumberUtils';
import type {
  EnrichedShoppingListItem,
  UpdateShoppingListItem,
} from '@my-eb-app/shared/schemas/budget-tracker';

interface ItemEditModalProps {
  isOpen: boolean;
  onClose: () => void;
  item: EnrichedShoppingListItem | null;
  onSave: (
    item: EnrichedShoppingListItem,
    patch: UpdateShoppingListItem,
  ) => Promise<unknown>;
  /** Budget Items offered in the mapping dropdown. Only meaningful for a product
   * that carries a canonical key; omit to hide the field. */
  budgetItems?: { id: string; nm: string }[];
  /** The budget Item this product currently maps to, or null. */
  mappedItemId?: string | null;
  /** Map this product to a budget Item (persisted rule), or null to clear.
   * Applied immediately on change, like the app's other tap-to-act mappings. */
  onSetBudgetItem?: (itemId: string | null) => void;
}

function centsToDollars(cents: number | undefined): string {
  return cents === undefined
    ? ''
    : NumberUtils.currencyToMajorUnits(cents, 'USD').toFixed(
        NumberUtils.getDecimalPlaces('USD'),
      );
}

const ItemEditModal: React.FC<ItemEditModalProps> = ({
  isOpen,
  onClose,
  item,
  onSave,
  budgetItems,
  mappedItemId = null,
  onSetBudgetItem,
}) => {
  const [name, setName] = useState('');
  const [qty, setQty] = useState('1');
  const [price, setPrice] = useState('');
  const [note, setNote] = useState('');

  useEffect(() => {
    if (isOpen && item) {
      setName(item.nm);
      setQty(String(item.qty ?? 1));
      setPrice(centsToDollars(item.manPrice));
      setNote(item.note ?? '');
    }
  }, [isOpen, item]);

  const handleSave = async () => {
    if (!item) return;
    const patch: UpdateShoppingListItem = {};

    const nm = name.trim();
    if (nm && nm !== item.nm) patch.nm = nm;

    const qtyNum = Number(qty);
    if (Number.isFinite(qtyNum) && qtyNum > 0 && qtyNum !== item.qty) {
      patch.qty = qtyNum;
    }

    const trimmedPrice = price.trim();
    // Empty clears the price (null); an invalid entry yields NaN so the guard
    // below leaves manPrice untouched. The dollars->cents math goes through
    // NumberUtils, never an ad-hoc `* 100`.
    let nextCents: number | null = null;
    if (trimmedPrice !== '') {
      nextCents = NumberUtils.validateCurrency(trimmedPrice, 'USD')
        ? NaN
        : Math.abs(NumberUtils.currencyToMinorUnits(trimmedPrice, 'USD'));
    }
    const curCents = item.manPrice ?? null;
    if (
      (nextCents === null || (Number.isFinite(nextCents) && nextCents >= 0)) &&
      nextCents !== curCents
    ) {
      patch.manPrice = nextCents;
    }

    const nextNote = note.trim();
    if (nextNote !== (item.note ?? '')) {
      patch.note = nextNote === '' ? null : nextNote;
    }

    if (Object.keys(patch).length > 0) await onSave(item, patch);
    onClose();
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Edit Product"
      onSave={handleSave}
      saveDisabled={name.trim().length === 0}
    >
      <IonList inset={true}>
        <IonItem lines="none">
          <div style={{ width: '100%' }}>
            <FieldLabel
              label="Name"
              info="The product name. We use it to match prices from your scanned receipts and to autocomplete as you type."
            />
            <IonInput
              className="no-underline"
              value={name}
              aria-label="Item name"
              onIonInput={(e) => setName(e.detail.value ?? '')}
            />
          </div>
        </IonItem>
        <IonItem lines="none">
          <div style={{ width: '100%' }}>
            <FieldLabel
              label="Quantity"
              info="How many you plan to buy. The list total multiplies the price by this number."
            />
            <IonInput
              className="no-underline"
              type="number"
              inputmode="decimal"
              min="0"
              value={qty}
              aria-label="Quantity"
              onIonInput={(e) => setQty(e.detail.value ?? '')}
            />
          </div>
        </IonItem>
        <IonItem lines="none">
          <div style={{ width: '100%' }}>
            <FieldLabel
              label="Set a price (optional)"
              info="Enter a price by hand so the list can total before you have a scanned receipt. Once a receipt has a price for this item, that one takes over."
            />
            <IonInput
              className="no-underline"
              type="number"
              inputmode="decimal"
              min="0"
              placeholder="0.00"
              value={price}
              aria-label="Manual price"
              onIonInput={(e) => setPrice(e.detail.value ?? '')}
            />
          </div>
        </IonItem>
        <IonItem lines="none">
          <div style={{ width: '100%' }}>
            <FieldLabel
              label="Note"
              info="A note to yourself about this item, like a brand or size. It does not affect the total."
            />
            <IonTextarea
              className="no-underline"
              autoGrow
              value={note}
              aria-label="Note"
              onIonInput={(e) => setNote(e.detail.value ?? '')}
            />
          </div>
        </IonItem>
        {/* Budget-item mapping: only for products with a canonical key. Picking
            one persists the rule immediately (drives the budget forecast);
            "None" clears it. */}
        {item?.prod && budgetItems && budgetItems.length > 0 && (
          <IonItem lines="none">
            <div style={{ width: '100%' }}>
              <FieldLabel
                label="Budget item"
                info="Link this product to a budget item so its spending feeds your budget forecast. Only offered for recognized products."
              />
              <IonSelect
                className="no-underline"
                aria-label="Budget item"
                interface="popover"
                placeholder="None"
                value={mappedItemId ?? ''}
                onIonChange={(e) => {
                  const next = (e.detail.value as string) || null;
                  if (next !== (mappedItemId ?? null)) onSetBudgetItem?.(next);
                }}
              >
                <IonSelectOption value="">None</IonSelectOption>
                {budgetItems.map((b) => (
                  <IonSelectOption key={b.id} value={b.id}>
                    {b.nm}
                  </IonSelectOption>
                ))}
              </IonSelect>
            </div>
          </IonItem>
        )}
      </IonList>
    </StandardModalLayout>
  );
};

export default ItemEditModal;
