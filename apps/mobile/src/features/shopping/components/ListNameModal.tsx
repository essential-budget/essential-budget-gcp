/**
 * Name-a-list modal, reused for BOTH create and rename (so there is one modal,
 * not two). `initialName` pre-fills it for a rename; absent means create. Async
 * `onSubmit` throws on failure so StandardModalLayout shows the error and keeps
 * the modal open (CLAUDE.md modal pattern).
 */

import React, { useEffect, useState } from 'react';
import { IonInput, IonItem, IonList } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FieldLabel from '@/core/components/FieldLabel';

interface ListNameModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Pre-filled name for a rename; omit for create. */
  initialName?: string;
  title?: string;
  onSubmit: (name: string) => Promise<unknown>;
}

const ListNameModal: React.FC<ListNameModalProps> = ({
  isOpen,
  onClose,
  initialName,
  title,
  onSubmit,
}) => {
  const [name, setName] = useState(initialName ?? '');

  useEffect(() => {
    if (isOpen) setName(initialName ?? '');
  }, [isOpen, initialName]);

  const handleSave = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    await onSubmit(trimmed);
    onClose();
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={
        title ??
        (initialName === undefined ? 'New shopping list' : 'Rename list')
      }
      onSave={handleSave}
      saveDisabled={name.trim().length === 0}
    >
      <IonList inset={true}>
        <IonItem lines="none">
          <div style={{ width: '100%' }}>
            <FieldLabel
              label="List name"
              info="A name for this shopping list, such as Groceries or Costco run. You can rename it later."
            />
            <IonInput
              className="no-underline"
              value={name}
              placeholder="Groceries"
              autofocus
              aria-label="List name"
              onIonInput={(e) => setName(e.detail.value ?? '')}
            />
          </div>
        </IonItem>
      </IonList>
    </StandardModalLayout>
  );
};

export default ListNameModal;
