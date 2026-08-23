import React from 'react';
import { IonButton, IonContent } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';

/** The question, shared with the native-confirm fallback so the two never drift. */
export const DISCARD_CHANGES_MESSAGE =
  'You have unsaved changes. Are you sure you want to discard them?';

interface ConfirmDiscardDialogProps {
  isOpen: boolean;
  /** The person keeps editing (Close in the header, or a backdrop dismiss). */
  onCancel: () => void;
  /** The person throws the unsaved changes away. */
  onConfirm: () => void;
}

/**
 * The app's one "discard unsaved changes?" dialog (presentation pass, slice
 * 6.2; audit P2-12). Ten editors used to hand-roll a stock ion-alert for
 * this; they now ask through `useConfirmDiscard()`, which mounts this once
 * at the app root. Built on StandardModalLayout like every other dialog, and
 * the confirm button mirrors the title (house rule), the way
 * ConfirmDeleteDialog's "Delete Item" mirrors "Delete Item?".
 */
const ConfirmDiscardDialog: React.FC<ConfirmDiscardDialogProps> = ({
  isOpen,
  onCancel,
  onConfirm,
}) => (
  <StandardModalLayout
    isOpen={isOpen}
    onClose={onCancel}
    title="Discard changes?"
    useReadableFonts
  >
    <IonContent>
      <div className="ion-padding" data-testid="confirm-discard-dialog">
        <p>{DISCARD_CHANGES_MESSAGE}</p>
        <div className="modal-action-buttons">
          <IonButton color="danger" onClick={onConfirm}>
            Discard changes
          </IonButton>
        </div>
      </div>
    </IonContent>
  </StandardModalLayout>
);

export default ConfirmDiscardDialog;
