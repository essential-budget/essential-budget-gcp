import React, { useState, useEffect } from 'react';
import { IonContent, IonText, IonButton } from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import { walletOutline } from 'ionicons/icons';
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

  // Tracked events with at least one transaction already moved
  // account.bal at insert time. Deletion archives the transactions
  // (sets in_history = true) but does NOT reverse their balance
  // impact — the user is the source of truth for balance accuracy
  // here. Surface a warning so the user knows to update their account
  // balance manually if it matters for this event.
  const hasInsertedTxs =
    !!itemEvent?.item?.trk && (itemEvent?.change?.txs?.length ?? 0) > 0;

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
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Delete Event"
      useReadableFonts
    >
      <IonContent>
        <div className="ion-padding">
          {/* Warning */}
          <IonText>
            <p style={{ marginBottom: '1rem' }}>
              Are you sure you want to permanently delete event "{itemEvent.nm}
              "?
            </p>
          </IonText>

          <IonText>
            <p>
              Event #{itemEvent.pos} will be permanently removed from the
              planner.
            </p>
          </IonText>

          {hasInsertedTxs && (
            <div
              data-testid="delete-with-txs-warning"
              style={{
                marginTop: '1rem',
                padding: '12px',
                border: '1px solid var(--ion-color-warning)',
                borderRadius: '8px',
                background:
                  'rgba(var(--ion-color-warning-rgb, 255, 196, 9), 0.08)',
                display: 'flex',
                gap: '12px',
                alignItems: 'flex-start',
              }}
            >
              <Icon
                ionIcon={walletOutline}
                color="var(--ion-color-warning)"
                style={{ flexShrink: 0, marginTop: '2px' }}
              />
              <IonText color="dark">
                <p style={{ margin: 0, fontSize: '0.9em' }}>
                  <strong>Account balance won't be adjusted.</strong> The
                  transactions on this event already moved your account balance
                  when they were added. Deleting the event archives the
                  transactions but leaves the balance change in place. If that's
                  not what you want, update your account balance manually after
                  deleting.
                </p>
              </IonText>
            </div>
          )}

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
