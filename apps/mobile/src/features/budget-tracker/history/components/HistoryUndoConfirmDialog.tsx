import React, { useState, useEffect } from 'react';
import {
  IonContent,
  IonText,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonButton,
  IonSpinner,
} from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import { EBToggle } from '@/core/components/EBToggle';
import {
  arrowUndoOutline,
  folderOpen,
  walletOutline,
} from 'ionicons/icons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type { HistoryItem } from '@my-eb-app/shared/types/budget-tracker';

interface HistoryUndoConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (reverseBalance: boolean) => void;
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
  const [reverseBalance, setReverseBalance] = useState(true);
  const isDeleted = historyItem.sts === 'D';

  // Reset toggle when modal opens
  useEffect(() => {
    if (isOpen) {
      setReverseBalance(true);
    }
  }, [isOpen]);

  const handleConfirm = () => {
    // For deleted events, never reverse balance (they never affected it)
    // For resolved events, use the toggle value
    onConfirm(isDeleted ? false : reverseBalance);
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={`${isDeleted ? 'Undo Deletion' : 'Undo Resolution'} of ${historyItem.nm}`}
    >
      <IonContent>
        <div className="ion-padding">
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
                <Icon ionIcon={folderOpen} color="var(--ion-color-medium)" slot="start" />
                <IonLabel>
                  <strong>Restore to Planner</strong>
                  <br />
                  <IonNote>The event will be returned to your planner</IonNote>
                </IonLabel>
              </IonItem>

              {!isDeleted && (
                <IonItem
                  style={{
                    '--background': 'transparent',
                    '--padding-start': '0',
                  }}
                  lines="none"
                >
                  <Icon ionIcon={walletOutline} color="var(--ion-color-medium)" slot="start" />
                  <IonLabel>
                    <strong>Reverse Balance Change</strong>
                    <br />
                    <IonNote>
                      Adjust your account balance to reverse the transaction
                    </IonNote>
                  </IonLabel>
                  <EBToggle
                    slot="end"
                    checked={reverseBalance}
                    onIonChange={(e) => setReverseBalance(e.detail.checked)}
                    disabled={isUndoing}
                  />
                </IonItem>
              )}

              {isDeleted && (
                <IonItem
                  style={{
                    '--background': 'transparent',
                    '--padding-start': '0',
                  }}
                  lines="none"
                >
                  <Icon ionIcon={walletOutline} color="var(--ion-color-medium)" slot="start" />
                  <IonLabel>
                    <strong>Account Balance</strong>
                    <br />
                    <IonNote>
                      Your account balance will not be modified
                    </IonNote>
                  </IonLabel>
                </IonItem>
              )}
            </IonList>
          </div>

          {/* Undo Button at Bottom */}
          <IonButton
            expand="block"
            color="primary"
            onClick={handleConfirm}
            disabled={isUndoing}
          >
            {isUndoing ? (
              <>
                <IonSpinner name="crescent" slot="start" />
                Undoing...
              </>
            ) : (
              <>
                <Icon ionIcon={arrowUndoOutline} slot="start" />
                Undo
              </>
            )}
          </IonButton>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default HistoryUndoConfirmDialog;
