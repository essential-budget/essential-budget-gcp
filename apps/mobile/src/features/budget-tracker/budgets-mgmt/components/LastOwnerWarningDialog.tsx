import React from 'react';
import { IonContent, IonText, IonButton } from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';

interface LastOwnerWarningDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  budget: Budget;
  accountCount: number;
  categoryCount: number;
  itemCount: number;
}

/**
 * Warning dialog shown when the last owner of a budget is being removed
 * Per ownership rules: Last owner removal triggers budget deletion
 * Shows counts of data that will be deleted to help user make informed decision
 */
const LastOwnerWarningDialog: React.FC<LastOwnerWarningDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  budget,
  accountCount,
  categoryCount,
  itemCount,
}) => {
  const handleConfirm = () => {
    onConfirm();
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Delete Budget"
    >
      <IonContent>
        <div className="ion-padding">
          <IonText color="danger">
            <p style={{ marginBottom: '1rem' }}>
              <strong>You are the last owner of "{budget.nm}".</strong>
            </p>
          </IonText>

          <IonText>
            <p style={{ marginBottom: '1rem' }}>
              Removing yourself will permanently delete:
            </p>
            <ul style={{ marginBottom: '1rem' }}>
              <li>
                {accountCount} {accountCount === 1 ? 'account' : 'accounts'}
              </li>
              <li>
                {categoryCount}{' '}
                {categoryCount === 1 ? 'category' : 'categories'}
              </li>
              <li>
                {itemCount} {itemCount === 1 ? 'item' : 'items'}
              </li>
              <li>All shared access records</li>
            </ul>
            <p>
              <strong>This action cannot be undone.</strong>
            </p>
            <p style={{ marginTop: '1rem' }}>
              <strong>Tip:</strong> You can create a backup before proceeding
              using the Backup icon in the toolbar.
            </p>
          </IonText>

          <div className="modal-action-buttons">
            <IonButton
              fill="clear"
              color="danger"
              onClick={handleConfirm}
            >
              <Icon slot="start" icon="Trash" color="var(--ion-color-danger)" />
              Delete Budget
            </IonButton>
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default LastOwnerWarningDialog;
