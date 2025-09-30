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
import {
  warning,
  arrowUndoOutline,
  alertCircle,
  folderOpen,
  walletOutline,
} from 'ionicons/icons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type { HistoryItem } from '@my-eb-app/shared/types/budget-tracker';

interface HistoryUndoConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  historyItem: HistoryItem;
  isUndoing?: boolean;
}

const HistoryUndoConfirmDialog: React.FC<HistoryUndoConfirmDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  historyItem,
  isUndoing = false,
}) => {
  const handleConfirm = () => {
    onConfirm();
  };

  const isDeleted = historyItem.sts === 'D';

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      onSave={handleConfirm}
      title="Confirm Undo"
      saveButtonText="Undo"
      saveButtonColor="primary"
      isSaving={isUndoing}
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
              backgroundColor: 'rgba(0, 122, 255, 0.1)',
              borderRadius: '8px',
              border: '1px solid rgba(0, 122, 255, 0.2)',
            }}
          >
            <IonIcon
              icon={arrowUndoOutline}
              color="primary"
              style={{ fontSize: '32px' }}
            />
            <div style={{ flex: 1 }}>
              <IonText color="primary">
                <h4 style={{ margin: 0, fontWeight: 600 }}>
                  {isDeleted ? 'Undo Deletion' : 'Undo Resolution'}
                </h4>
              </IonText>
              <IonText color="medium">
                <p style={{ margin: '4px 0 0 0', fontSize: '14px' }}>
                  {isDeleted
                    ? `Restore "${historyItem.nm}" to the planner`
                    : `Reverse resolution of "${historyItem.nm}"`}
                </p>
              </IonText>
            </div>
          </div>

          {/* What will happen */}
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
                <IonIcon icon={folderOpen} color="medium" slot="start" />
                <IonLabel>
                  <strong>Restore to Planner</strong>
                  <br />
                  <IonNote>
                    The item will be returned to your planner as an active event
                  </IonNote>
                </IonLabel>
              </IonItem>

              {!isDeleted && (
                <IonItem
                  style={{
                    '--background': 'transparent',
                    '--padding-start': '0',
                  }}
                >
                  <IonIcon icon={walletOutline} color="medium" slot="start" />
                  <IonLabel>
                    <strong>Reverse Balance Change</strong>
                    <br />
                    <IonNote>
                      Your account balance will be adjusted to reverse the
                      transaction
                    </IonNote>
                  </IonLabel>
                </IonItem>
              )}
            </IonList>
          </div>

          {/* Confirmation */}
          <div
            style={{
              padding: '12px',
              backgroundColor: 'rgba(52, 199, 89, 0.1)',
              borderRadius: '8px',
              display: 'flex',
              alignItems: 'flex-start',
              gap: '8px',
              border: '1px solid rgba(52, 199, 89, 0.2)',
            }}
          >
            <IonIcon
              icon={alertCircle}
              color="success"
              style={{ fontSize: '20px', marginTop: '2px' }}
            />
            <div>
              <IonText color="dark">
                <strong>Item will be restored</strong>
              </IonText>
              <br />
              <IonText color="medium">
                <small>
                  The item will appear in your planner and can be edited or
                  resolved again.
                </small>
              </IonText>
            </div>
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default HistoryUndoConfirmDialog;
