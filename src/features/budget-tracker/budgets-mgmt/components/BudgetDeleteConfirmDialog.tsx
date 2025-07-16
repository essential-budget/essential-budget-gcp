import React from 'react';
import { IonContent, IonText } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type { Budget } from '@/features/budget-tracker/types';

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
      onSave={handleConfirm}
      title="Delete Budget"
      saveButtonText="Yes"
      saveButtonColor="danger"
      isSaving={false}
    >
      <IonContent>
        <div className="ion-padding">
          {/* Warning Header */}
          <IonText color="danger">
            <h3>Are you sure you want to delete budget "{budget.nm}"?</h3>
          </IonText>

          {/* Impact Summary */}
          <div className="ion-margin-top">
            <IonText>
              <p>
                This will permanently delete your budget, and all data
                associated with it:
              </p>
              <ul style={{ margin: '8px 0', paddingLeft: '20px' }}>
                <li>accounts</li>
                <li>categories</li>
                <li>items (income and expenses)</li>
                <li>scheduled events</li>
                <li>history (resolved and deleted events)</li>
              </ul>
            </IonText>

            {/* Final confirmation message */}
            <div className="ion-margin-top">
              <IonText color="medium">
                <p>
                  <strong>This action cannot be undone.</strong> Are you sure
                  you want to continue?
                </p>
              </IonText>
            </div>
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default BudgetDeleteConfirmDialog;
