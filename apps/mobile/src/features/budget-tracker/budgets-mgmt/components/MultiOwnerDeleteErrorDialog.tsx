import React from 'react';
import { IonContent, IonText, IonButton } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';

interface MultiOwnerDeleteErrorDialogProps {
  isOpen: boolean;
  onClose: () => void;
  budget: Budget;
  ownerCount: number;
}

/**
 * Error dialog shown when user tries to delete a budget with multiple owners
 * Per ownership rules: Cannot delete budget directly when multiple owners exist
 * User must remove their own access instead, which only removes them
 */
const MultiOwnerDeleteErrorDialog: React.FC<MultiOwnerDeleteErrorDialogProps> = ({
  isOpen,
  onClose,
  budget,
  ownerCount,
}) => {
  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Cannot Delete Budget"
    >
      <IonContent>
        <div className="ion-padding">
          <IonText color="danger">
            <p style={{ marginBottom: '1rem' }}>
              <strong>This budget has {ownerCount} owners.</strong>
            </p>
          </IonText>

          <IonText>
            <p style={{ marginBottom: '1rem' }}>
              You can only remove your own access.
            </p>
            <p>
              <strong>To delete this budget:</strong>
            </p>
            <ol style={{ marginBottom: '1rem' }}>
              <li>Other owners must remove themselves first</li>
              <li>When you are the last owner, you can then delete the budget</li>
            </ol>
          </IonText>

          <div style={{ marginTop: '2rem' }}>
            <IonButton
              expand="block"
              className="responsive-button"
              onClick={onClose}
            >
              OK
            </IonButton>
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default MultiOwnerDeleteErrorDialog;
