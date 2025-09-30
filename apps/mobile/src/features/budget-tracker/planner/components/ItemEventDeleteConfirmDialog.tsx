import React from 'react';
import {
  IonContent,
  IonText,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
} from '@ionic/react';
import { warning, calendarOutline, alertCircle } from 'ionicons/icons';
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
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      onSave={handleConfirm}
      title="Confirm Deletion"
      saveButtonText="Delete"
      saveButtonColor="danger"
      isSaving={false}
      cancelButtonText="Cancel"
    >
      <IonContent>
        <div className="ion-padding">
          {/* Warning Header with Icon */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '12px',
              marginBottom: '20px',
              padding: '16px',
              backgroundColor: 'rgba(235, 68, 90, 0.1)',
              borderRadius: '8px',
              border: '1px solid rgba(235, 68, 90, 0.2)',
            }}
          >
            <IonIcon
              icon={warning}
              color="danger"
              style={{ fontSize: '32px' }}
            />
            <div style={{ flex: 1 }}>
              <IonText color="danger">
                <h4 style={{ margin: 0, fontWeight: 600 }}>Delete Event</h4>
              </IonText>
              <IonText color="medium">
                <p style={{ margin: '4px 0 0 0', fontSize: '14px' }}>
                  You are about to delete event "{itemEvent.nm}"
                </p>
              </IonText>
            </div>
          </div>

          {/* What will be deleted */}
          <div style={{ marginBottom: '20px' }}>
            <IonText color="dark">
              <h5 style={{ marginBottom: '12px' }}>This action will:</h5>
            </IonText>

            <IonList lines="none" style={{ background: 'transparent' }}>
              <IonItem
                style={{
                  '--background': 'transparent',
                  '--padding-start': '0',
                }}
              >
                <IonIcon icon={calendarOutline} color="medium" slot="start" />
                <IonLabel>
                  <strong>Remove Event</strong>
                  <br />
                  <IonNote>
                    Event #{itemEvent.pos} will be permanently deleted from the
                    planner
                  </IonNote>
                </IonLabel>
              </IonItem>
            </IonList>
          </div>

          {/* Final Warning */}
          <div
            style={{
              padding: '12px',
              backgroundColor: 'rgba(255, 193, 7, 0.1)',
              borderRadius: '8px',
              display: 'flex',
              alignItems: 'flex-start',
              gap: '8px',
              border: '1px solid rgba(255, 193, 7, 0.2)',
            }}
          >
            <IonIcon
              icon={alertCircle}
              color="warning"
              style={{ fontSize: '20px', marginTop: '2px' }}
            />
            <div>
              <IonText color="dark">
                <strong>This action cannot be undone</strong>
              </IonText>
              <br />
              <IonText color="medium">
                <small>Once deleted, this event cannot be recovered.</small>
              </IonText>
            </div>
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default ItemEventDeleteConfirmDialog;
