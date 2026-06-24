/**
 * Edit-an-item modal: name, quantity, an optional manual price (the cold-start
 * fallback so a basket can total before any receipt exists, cold-start doc
 * section 4), and a note. Async `onSave` throws on failure so
 * StandardModalLayout surfaces it. Only changed fields are sent; clearing the
 * manual price sends null to drop it.
 */

import React, { useEffect, useState } from 'react';
import { IonInput, IonItem, IonList, IonTextarea } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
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
}

function centsToDollars(cents: number | undefined): string {
  return cents === undefined ? '' : (cents / 100).toFixed(2);
}

const ItemEditModal: React.FC<ItemEditModalProps> = ({
  isOpen,
  onClose,
  item,
  onSave,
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
    const nextCents =
      trimmedPrice === '' ? null : Math.round(Number(trimmedPrice) * 100);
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
      title="Edit item"
      onSave={handleSave}
      saveDisabled={name.trim().length === 0}
    >
      <IonList inset={true}>
        <IonItem lines="none">
          <IonInput
            label="Name"
            labelPlacement="stacked"
            value={name}
            aria-label="Item name"
            onIonInput={(e) => setName(e.detail.value ?? '')}
          />
        </IonItem>
        <IonItem lines="none">
          <IonInput
            label="Quantity"
            labelPlacement="stacked"
            type="number"
            inputmode="decimal"
            min="0"
            value={qty}
            aria-label="Quantity"
            onIonInput={(e) => setQty(e.detail.value ?? '')}
          />
        </IonItem>
        <IonItem lines="none">
          <IonInput
            label="Set a price (optional)"
            labelPlacement="stacked"
            type="number"
            inputmode="decimal"
            min="0"
            placeholder="0.00"
            value={price}
            aria-label="Manual price"
            onIonInput={(e) => setPrice(e.detail.value ?? '')}
          />
        </IonItem>
        <IonItem lines="none">
          <IonTextarea
            label="Note"
            labelPlacement="stacked"
            autoGrow
            value={note}
            aria-label="Note"
            onIonInput={(e) => setNote(e.detail.value ?? '')}
          />
        </IonItem>
      </IonList>
    </StandardModalLayout>
  );
};

export default ItemEditModal;
