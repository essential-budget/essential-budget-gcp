import React, { useState, useEffect } from 'react';
import {
  IonText,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonButton,
} from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import { EBToggle } from '@/core/components/EBToggle';
import { arrowUndoOutline, folderOpen, walletOutline } from 'ionicons/icons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type { HistoryItem } from '@my-eb-app/shared/types/budget-tracker';

interface HistoryUndoConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (reverseBalance: boolean) => Promise<void>;
  historyItem: HistoryItem;
}

const HistoryUndoConfirmDialog: React.FC<HistoryUndoConfirmDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  historyItem,
}) => {
  const [reverseBalance, setReverseBalance] = useState(true);
  const [isProcessing, setIsProcessing] = useState(false);
  const isDeleted = historyItem.sts === 'D';

  // Reset state when modal opens
  useEffect(() => {
    if (isOpen) {
      setReverseBalance(true);
      setIsProcessing(false);
    }
  }, [isOpen]);

  const handleUndo = async () => {
    setIsProcessing(true);
    try {
      // For deleted events, never reverse balance (they never affected it)
      await onConfirm(isDeleted ? false : reverseBalance);
      // Parent will close us after success
    } catch {
      // Error handled by parent, just reset processing state
      setIsProcessing(false);
    }
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={`${isDeleted ? 'Undo Deletion' : 'Undo Resolution'} of ${historyItem.nm}`}
      isLoading={isProcessing}
      useReadableFonts
    >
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
                  disabled={isProcessing}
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

        {/* Undo Button */}
        <IonButton
          expand="block"
          fill="clear"
          color="danger"
          onClick={handleUndo}
          disabled={isProcessing}
        >
          <Icon ionIcon={arrowUndoOutline} slot="start" color="var(--ion-color-danger)" />
          Undo
        </IonButton>
      </div>
    </StandardModalLayout>
  );
};

export default HistoryUndoConfirmDialog;
