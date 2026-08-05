import React from 'react';
import { IonButton } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';

interface ResolveConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  /** Open the event editor so the user can record a transaction first. */
  onAddTransaction: () => void;
  /** Resolve the event without a recorded transaction. */
  onResolveAnyway: () => void | Promise<void>;
}

/**
 * Confirmation shown before resolving a flow event whose parent flow has
 * transaction tracking enabled but no transactions recorded yet.
 *
 * Shared by the planner toolbar and the charts page so the dialog copy and
 * buttons cannot drift apart (the two hand-copied versions once diverged into
 * "item" vs "flow" wording for the same dialog).
 */
const ResolveConfirmDialog: React.FC<ResolveConfirmDialogProps> = ({
  isOpen,
  onClose,
  onAddTransaction,
  onResolveAnyway,
}) => (
  <StandardModalLayout
    isOpen={isOpen}
    onClose={onClose}
    title="No Transactions Recorded"
    hideSave
  >
    <div style={{ padding: '16px' }}>
      <p style={{ marginBottom: '24px' }}>
        This flow is due over a date range, but no transactions have been
        recorded on this event. Would you like to add a transaction before
        resolving?
      </p>
      <div
        style={{
          display: 'flex',
          justifyContent: 'center',
          gap: '12px',
        }}
      >
        <IonButton onClick={onAddTransaction}>Add Transaction</IonButton>
        <IonButton color="medium" onClick={onResolveAnyway}>
          Resolve Anyway
        </IonButton>
      </div>
    </div>
  </StandardModalLayout>
);

export default ResolveConfirmDialog;
