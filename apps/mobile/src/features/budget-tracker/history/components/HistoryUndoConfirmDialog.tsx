import React, { useState, useEffect } from 'react';
import {
  IonText,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonButton,
} from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import { EBToggle } from '@/core/components/EBToggle';
import { arrowUndoOutline, folderOpen, walletOutline } from 'ionicons/icons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type { HistoryItem } from '@my-eb-app/shared/types/budget-tracker';

interface HistoryUndoConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (reverseBalance: boolean) => Promise<void>;
  historyItem: HistoryItem;
}

const HistoryUndoConfirmDialog: React.FC<HistoryUndoConfirmDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  historyItem,
}) => {
  // Archived transactions on the change record mean balance was moved at
  // insert time, not at resolve time — the resolve flow archived them
  // (in_history = true) without touching balance, and the undo restores
  // them as active so they retain their original impact. Suppress the
  // toggle in that case; the backend ignores `reverseBalance` for it
  // anyway (see history.repository.ts undoHistoryItem).
  const hasArchivedTxs = (historyItem.chg?.txs?.length ?? 0) > 0;
  const isDeleted = historyItem.sts === 'D';
  const showToggle = !isDeleted && !hasArchivedTxs;

  // The toggle defaults on for the no-tx mark-paid resolve (the only
  // case where the resolve actually moved balance). Deleted and
  // archived-tx records aren't reversible from the dialog and pass
  // false unconditionally.
  const [reverseBalance, setReverseBalance] = useState(showToggle);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setReverseBalance(showToggle);
      setIsProcessing(false);
      setError(null);
    }
  }, [isOpen, showToggle]);

  const handleUndo = async () => {
    setIsProcessing(true);
    setError(null);
    try {
      await onConfirm(showToggle ? reverseBalance : false);
    } catch (err) {
      // Some refusals are only detectable server-side (a bank transaction
      // matched elsewhere, a row locked by a concurrent write). Show the
      // reason instead of leaving the dialog looking like nothing happened.
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'This event could not be undone. Please try again.',
      );
      setIsProcessing(false);
    }
  };

  // One row per state describing what will happen to the account
  // balance. Mutually exclusive: deleted | archived-txs | toggle.
  const balanceRow: { strong: string; note: React.ReactNode } = isDeleted
    ? {
        strong: 'Account Balance',
        note: 'Your account balance will not be modified',
      }
    : hasArchivedTxs
      ? {
          strong: 'Account Balance',
          note: 'Your account balance will not be adjusted. The transactions on this event already moved the balance when they were added, and they will be restored as active when you undo, so the original balance change stays in place.',
        }
      : {
          strong: 'Reverse Balance Change',
          note: 'Adjust your account balance to reverse the transaction',
        };

  const toggleNote = reverseBalance
    ? 'On by default because resolving this event posted its planned amount to your account balance.'
    : 'Your account balance will not be adjusted. The original balance change from this event will remain.';

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={`${isDeleted ? 'Undo Deletion' : 'Undo Resolution'} of ${historyItem.nm}`}
      isLoading={isProcessing}
      useReadableFonts
    >
      <div className="ion-padding">
        {/* What will happen */}
        <div style={{ marginBottom: '20px' }}>
          <IonText color="dark">
            <h5 style={{ marginBottom: '12px' }}>This action will:</h5>
          </IonText>

          <IonList lines="none" style={{ background: 'transparent' }}>
            <IonItem
              style={{
                '--background': 'transparent',
                '--padding-start': '0',
              }}
            >
              <Icon
                ionIcon={folderOpen}
                color="var(--ion-color-medium)"
                slot="start"
              />
              <IonLabel>
                <strong>Restore to Planner</strong>
                <br />
                <IonNote>The event will be returned to your planner</IonNote>
              </IonLabel>
            </IonItem>

            <IonItem
              data-testid={
                hasArchivedTxs && !isDeleted
                  ? 'tracked-txs-balance-note'
                  : undefined
              }
              style={{
                '--background': 'transparent',
                '--padding-start': '0',
              }}
              lines="none"
            >
              <Icon
                ionIcon={walletOutline}
                color="var(--ion-color-medium)"
                slot="start"
              />
              <IonLabel>
                <strong>{balanceRow.strong}</strong>
                <br />
                <IonNote>{balanceRow.note}</IonNote>
              </IonLabel>
              {showToggle && (
                <EBToggle
                  slot="end"
                  checked={reverseBalance}
                  onIonChange={(e) => setReverseBalance(e.detail.checked)}
                  disabled={isProcessing}
                />
              )}
            </IonItem>

            {showToggle && (
              <div
                data-testid="reverse-balance-note"
                style={{
                  padding: '0 16px 8px 56px',
                  marginTop: '-4px',
                }}
              >
                <IonText color="medium">
                  <p
                    style={{
                      fontSize: '0.85em',
                      fontStyle: 'italic',
                      margin: 0,
                    }}
                  >
                    {toggleNote}
                  </p>
                </IonText>
              </div>
            )}
          </IonList>
        </div>

        {error && (
          <div data-testid="undo-error" style={{ marginBottom: '12px' }}>
            <IonText color="danger">
              <p style={{ fontSize: '0.9em', margin: 0 }}>{error}</p>
            </IonText>
          </div>
        )}

        {/* Undo Button */}
        <IonButton
          expand="block"
          fill="clear"
          color="danger"
          onClick={handleUndo}
          disabled={isProcessing}
        >
          <Icon
            ionIcon={arrowUndoOutline}
            slot="start"
            color="var(--ion-color-danger)"
          />
          Undo
        </IonButton>
      </div>
    </StandardModalLayout>
  );
};

export default HistoryUndoConfirmDialog;
