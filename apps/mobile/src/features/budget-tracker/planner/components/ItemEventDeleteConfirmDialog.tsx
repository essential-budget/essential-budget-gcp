import React from 'react';
import { IonContent, IonText, IonButton } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type { ItemEvent } from '@my-eb-app/shared/types/budget-tracker';

interface ItemEventDeleteConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  itemEvent: ItemEvent;
}

const ItemEventDeleteConfirmDialog: React.FC<
  ItemEventDeleteConfirmDialogProps
> = ({ isOpen, onClose, onConfirm, itemEvent }) => {
  const handleConfirm = () => {
    onConfirm();
  };

  return (
    <StandardModalLayout isOpen={isOpen} onClose={onClose} title="Delete Event">
      <IonContent>
        <div className="ion-padding">
          {/* Warning */}
          <IonText color="danger">
            <p style={{ marginBottom: '1rem' }}>
              Are you sure you want to permanently delete event "{itemEvent.nm}"?
            </p>
          </IonText>

          <IonText>
            <p>Event #{itemEvent.pos} will be permanently removed from the planner.</p>
          </IonText>

          {/* Delete button */}
          <div style={{ marginTop: '2rem' }}>
            <IonButton
              expand="block"
              className="responsive-button"
              color="danger"
              onClick={handleConfirm}
            >
              Confirm Delete
            </IonButton>
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default ItemEventDeleteConfirmDialog;
