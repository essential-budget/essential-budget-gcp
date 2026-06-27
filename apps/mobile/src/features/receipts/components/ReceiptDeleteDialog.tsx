/**
 * Receipt delete confirmation (receipt-delete UX).
 *
 * A plain receipt deletes with one confirm. A receipt that has been added to the
 * budget (posted transactions) offers a choice, because those transactions move
 * the bank balance: delete them too (restores the balance) or keep them as
 * standalone records (balance unchanged). Real bank-linked transactions are never
 * deleted by this path - the backend only detaches them - so the choice is purely
 * about the receipt's own budget postings.
 */

import React, { useEffect, useState } from 'react';
import { IonContent, IonText, IonButton, IonNote } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import '../receipts.scss';

interface ReceiptDeleteDialogProps {
  isOpen: boolean;
  onClose: () => void;
  /** The receipt has posted budget transactions (offer keep-or-delete). */
  posted: boolean;
  /**
   * Perform the delete. `keepTransactions` is true to keep the posted budget
   * transactions, false to reverse them and restore the balance. Throws on
   * failure (the caller toasts it); on success the host navigates away.
   */
  onConfirm: (keepTransactions: boolean) => Promise<void>;
}

const ReceiptDeleteDialog: React.FC<ReceiptDeleteDialogProps> = ({
  isOpen,
  onClose,
  posted,
  onConfirm,
}) => {
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    if (!isOpen) setIsDeleting(false);
  }, [isOpen]);

  const run = async (keepTransactions: boolean) => {
    setIsDeleting(true);
    try {
      await onConfirm(keepTransactions);
      // Success: the host closes the page. Keep the spinner until then.
    } catch {
      // Failure is toasted by the caller; re-enable so the user can retry.
      setIsDeleting(false);
    }
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Delete Receipt"
      useReadableFonts
    >
      <IonContent>
        <div className="ion-padding">
          {posted ? (
            <>
              <IonText>
                <p style={{ marginTop: 0 }}>
                  This receipt added transactions to your budget. What should
                  happen to them?
                </p>
              </IonText>
              <div className="receipt-delete-options">
                <IonButton
                  expand="block"
                  color="danger"
                  disabled={isDeleting}
                  data-testid="delete-with-transactions"
                  onClick={() => void run(false)}
                >
                  {isDeleting
                    ? 'Deleting...'
                    : 'Delete receipt and transactions'}
                </IonButton>
                <IonNote className="receipt-delete-hint">
                  Removes them and restores your balance.
                </IonNote>
                <IonButton
                  expand="block"
                  fill="outline"
                  disabled={isDeleting}
                  data-testid="delete-keep-transactions"
                  onClick={() => void run(true)}
                >
                  Delete receipt only
                </IonButton>
                <IonNote className="receipt-delete-hint">
                  Keeps the transactions; your balance will not change.
                </IonNote>
              </div>
              <IonButton
                expand="block"
                fill="clear"
                disabled={isDeleting}
                onClick={onClose}
              >
                Cancel
              </IonButton>
            </>
          ) : (
            <>
              <IonText>
                <p style={{ marginTop: 0 }}>
                  Delete this receipt? This cannot be undone.
                </p>
              </IonText>
              <div className="modal-action-buttons">
                <IonButton
                  fill="outline"
                  disabled={isDeleting}
                  onClick={onClose}
                >
                  Cancel
                </IonButton>
                <IonButton
                  color="danger"
                  disabled={isDeleting}
                  data-testid="delete-receipt-confirm"
                  onClick={() => void run(false)}
                >
                  {isDeleting ? 'Deleting...' : 'Delete Receipt'}
                </IonButton>
              </div>
            </>
          )}
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default ReceiptDeleteDialog;
