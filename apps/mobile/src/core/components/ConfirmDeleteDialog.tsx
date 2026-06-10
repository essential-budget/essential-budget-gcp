import React, { useState, useEffect } from 'react';
import { IonContent, IonButton } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { Icon } from '@/core/components/Icon';

interface ConfirmDeleteDialogProps {
  isOpen: boolean;
  onClose: () => void;
  /**
   * Performs the delete. The dialog shows its inline loading state while the
   * promise is in flight, resets it on rejection so the user can retry, and
   * deliberately keeps it on success: the parent closes the dialog when the
   * SSE confirmation arrives.
   */
  onConfirm: () => void | Promise<void>;
  title: string;
  /** Confirm button label while idle (the loading label is 'Deleting...'). */
  confirmLabel: string;
  /** Extra disable condition OR'd with the in-flight state. */
  confirmDisabled?: boolean;
  /** Hide the confirm button row (analysis pending, deletion blocked). */
  showConfirmButton?: boolean;
  buttonFill?: 'clear';
  buttonClassName?: string;
  showTrashIcon?: boolean;
  children: React.ReactNode;
}

/**
 * Shared skeleton for delete-confirmation dialogs: loading state, reset on
 * close, error-only reset on confirm, and the standard modal/button layout.
 * Dialog-specific analysis and warnings render as children above the button.
 */
const ConfirmDeleteDialog: React.FC<ConfirmDeleteDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  title,
  confirmLabel,
  confirmDisabled,
  showConfirmButton = true,
  buttonFill,
  buttonClassName,
  showTrashIcon,
  children,
}) => {
  const [isDeleting, setIsDeleting] = useState(false);

  // Reset deleting state when dialog closes/opens
  useEffect(() => {
    if (!isOpen) {
      setIsDeleting(false);
    }
  }, [isOpen]);

  const handleConfirm = async () => {
    setIsDeleting(true);
    try {
      await onConfirm();
    } catch {
      // On error, allow user to retry
      setIsDeleting(false);
    }
    // On success, parent closes dialog via SSE event
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      useReadableFonts
    >
      <IonContent>
        <div className="ion-padding">
          {children}

          {showConfirmButton && (
            <div className="modal-action-buttons">
              <IonButton
                fill={buttonFill}
                className={buttonClassName}
                color="danger"
                onClick={handleConfirm}
                disabled={confirmDisabled || isDeleting}
              >
                {showTrashIcon && (
                  <Icon
                    slot="start"
                    icon="Trash"
                    color="var(--ion-color-danger)"
                  />
                )}
                {isDeleting ? 'Deleting...' : confirmLabel}
              </IonButton>
            </div>
          )}
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default ConfirmDeleteDialog;
