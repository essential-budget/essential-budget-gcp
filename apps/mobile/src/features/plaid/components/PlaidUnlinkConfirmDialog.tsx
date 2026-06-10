import React, { useEffect, useState } from 'react';
import { IonContent, IonText, IonButton, IonSpinner } from '@ionic/react';
import { unlinkOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import StandardModalLayout from '@/core/components/StandardModalLayout';

interface PlaidUnlinkConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  accountName: string;
  /** Whether an unlink request is in flight. Disables the confirm button + close. */
  isUnlinking: boolean;
}

const PlaidUnlinkConfirmDialog: React.FC<PlaidUnlinkConfirmDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  accountName,
  isUnlinking,
}) => {
  const [hasConfirmed, setHasConfirmed] = useState(false);

  useEffect(() => {
    if (!isOpen) setHasConfirmed(false);
  }, [isOpen]);

  const handleConfirm = () => {
    setHasConfirmed(true);
    onConfirm();
  };

  const inFlight = isUnlinking || hasConfirmed;

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={inFlight ? () => {} : onClose}
      title="Unlink Bank Connection"
      useReadableFonts
    >
      <IonContent>
        <div className="ion-padding">
          <IonText color="danger">
            <p style={{ marginBottom: '1rem' }}>
              <strong>
                You are about to unlink &quot;{accountName}&quot; from your
                bank.
              </strong>
            </p>
          </IonText>

          <IonText>
            <p style={{ marginBottom: '1rem' }}>After unlinking:</p>
            <ul style={{ marginBottom: '1rem' }}>
              <li>New transactions will stop syncing from your bank.</li>
              <li>
                Match Transactions will not be able to pull from your bank for
                this budget if no other accounts remain linked.
              </li>
              <li>
                Re-linking requires connecting through Plaid again from a new
                budget setup.
              </li>
            </ul>
            <p>Existing transactions and history are not affected.</p>
          </IonText>

          <div className="modal-action-buttons">
            <IonButton
              fill="clear"
              color="danger"
              onClick={handleConfirm}
              disabled={inFlight}
            >
              {inFlight ? (
                <IonSpinner slot="start" name="crescent" />
              ) : (
                <Icon
                  slot="start"
                  ionIcon={unlinkOutline}
                  color="var(--ion-color-danger)"
                />
              )}
              {inFlight ? 'Unlinking...' : 'Unlink Account'}
            </IonButton>
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default PlaidUnlinkConfirmDialog;
