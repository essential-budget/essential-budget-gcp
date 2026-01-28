import React, { useState, useEffect } from 'react';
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
  const [isDeleting, setIsDeleting] = useState(false);

  // Reset deleting state when dialog closes/opens
  useEffect(() => {
    if (!isOpen) {
      setIsDeleting(false);
    }
  }, [isOpen]);

  const handleConfirm = async () => {
    setIsDeleting(true);
    try {
      await onConfirm();
    } catch {
      // On error, allow user to retry
      setIsDeleting(false);
    }
    // On success, SSE event will close dialog and reset state
  };

  return (
    <StandardModalLayout isOpen={isOpen} onClose={onClose} title="Delete Event" useReadableFonts>
      <IonContent>
        <div className="ion-padding">
          {/* Warning */}
          <IonText>
            <p style={{ marginBottom: '1rem' }}>
              Are you sure you want to permanently delete event "{itemEvent.nm}"?
            </p>
          </IonText>

          <IonText>
            <p>Event #{itemEvent.pos} will be permanently removed from the planner.</p>
          </IonText>

          {/* Delete button */}
          <div className="modal-action-buttons">
            <IonButton
              className="responsive-button"
              color="danger"
              onClick={handleConfirm}
              disabled={isDeleting}
            >
              {isDeleting ? 'Deleting...' : 'Confirm Delete'}
            </IonButton>
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default ItemEventDeleteConfirmDialog;
