import React from 'react';
import { IonContent, IonText, IonButton, IonSpinner } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';
import { ACCESS_TYPE } from '@my-eb-app/shared/schemas';

interface LeaveBudgetDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  budget: Budget;
  isLeaving?: boolean;
}

/**
 * Confirmation dialog for leaving/removing a shared or public budget.
 * - Shared budgets: User leaves the budget (removes their access)
 * - Public budgets: User removes the budget from their list
 */
const LeaveBudgetDialog: React.FC<LeaveBudgetDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  budget,
  isLeaving = false,
}) => {
  const isPublic = budget.acc === ACCESS_TYPE.PUBLIC;
  const title = isPublic ? 'Remove Public Budget' : 'Leave Shared Budget';
  const actionLabel = isPublic ? 'Remove from My List' : 'Leave Budget';
  const actionLabelActive = isPublic ? 'Removing...' : 'Leaving...';

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={isLeaving ? () => {} : onClose}
      title={title}
      useReadableFonts
    >
      <IonContent>
        <div className="ion-padding">
          <IonText>
            <p style={{ marginBottom: '1rem' }}>
              <strong>&quot;{budget.nm}&quot;</strong>
            </p>
          </IonText>

          {isPublic ? (
            <IonText>
              <p style={{ marginBottom: '1rem' }}>
                This will remove the public budget from your list. You can add
                it again later using the public link.
              </p>
              <p>The budget and its data will remain accessible to others.</p>
            </IonText>
          ) : (
            <IonText>
              <p style={{ marginBottom: '1rem' }}>
                You will lose access to this shared budget. To regain access,
                the owner will need to invite you again.
              </p>
              <p>
                The budget and its data will remain intact for other
                collaborators.
              </p>
            </IonText>
          )}

          <div className="modal-action-buttons">
            <IonButton
              fill="clear"
              color="primary"
              onClick={onConfirm}
              disabled={isLeaving}
            >
              {isLeaving && <IonSpinner slot="start" name="crescent" />}
              {isLeaving ? actionLabelActive : actionLabel}
            </IonButton>
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default LeaveBudgetDialog;
