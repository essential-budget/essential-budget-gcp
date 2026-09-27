import React from 'react';
import { IonContent, IonText, IonButton, IonSpinner } from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type { Budget } from '@my-eb-app/shared/types/budget-tracker';
import {
  BUDGET_DELETION_KEEPS,
  BUDGET_DELETION_REMOVES,
} from '@my-eb-app/shared';

interface LastOwnerWarningDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  budget: Budget;
  isDeleting?: boolean;
}

/**
 * Warning dialog shown when the last owner of a budget is being removed
 * Per ownership rules: Last owner removal triggers budget deletion.
 *
 * The removed/kept lists come from `BUDGET_DELETION_REMOVES` / `_KEEPS`,
 * which an integration test binds to what the delete actually removes (R002).
 */
const LastOwnerWarningDialog: React.FC<LastOwnerWarningDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  budget,
  isDeleting = false,
}) => {
  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={isDeleting ? () => {} : onClose}
      title="Delete Budget"
      useReadableFonts
    >
      <IonContent>
        <div className="ion-padding">
          <IonText color="danger">
            <p style={{ marginBottom: '1rem' }}>
              <strong>
                You are the last owner of &quot;{budget.nm}&quot;.
              </strong>
            </p>
          </IonText>

          <IonText>
            <p style={{ marginBottom: '1rem' }}>
              Deleting this budget will permanently remove all associated data
              including:
            </p>
            <ul style={{ marginBottom: '1rem' }}>
              {BUDGET_DELETION_REMOVES.map((group) => (
                <li key={group.key}>{group.label}</li>
              ))}
            </ul>
            {/* Bank connections belong to the user, not the budget: say so
                only where the budget has linked accounts to lose. */}
            {budget.plaid &&
              BUDGET_DELETION_KEEPS.map((group) => (
                <p key={group.key} style={{ marginBottom: '1rem' }}>
                  {group.label}
                </p>
              ))}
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
              onClick={onConfirm}
              disabled={isDeleting}
            >
              {isDeleting ? (
                <IonSpinner slot="start" name="crescent" />
              ) : (
                <Icon
                  slot="start"
                  icon="Trash"
                  color="var(--ion-color-danger)"
                />
              )}
              {isDeleting ? 'Deleting...' : 'Delete Budget'}
            </IonButton>
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default LastOwnerWarningDialog;
