import React from 'react';
import { IonContent, IonText, IonButton } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';

interface BudgetDeleteConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  budget: Budget;
}

const BudgetDeleteConfirmDialog: React.FC<BudgetDeleteConfirmDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  budget,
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
          {/* Warning */}
          <IonText color="danger">
            <p style={{ marginBottom: '1rem' }}>
              Are you sure you want to permanently delete "{budget.nm}"?
            </p>
          </IonText>

          <IonText>
            <p>
              This will delete all accounts, categories, items, schedules, and
              history associated with this budget.
            </p>
            <p style={{ marginTop: '1rem' }}>
              <strong>Tip:</strong> You can create a backup before deleting
              using the Backup icon in the toolbar.
            </p>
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

export default BudgetDeleteConfirmDialog;
