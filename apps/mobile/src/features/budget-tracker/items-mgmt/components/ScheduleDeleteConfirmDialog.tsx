import React, { useEffect, useState } from 'react';
import { IonContent, IonText, IonButton } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { NumberUtils } from '@my-eb-app/shared';
import type { ScheduleChangeAnalysis } from '@my-eb-app/shared';

interface ScheduleDeleteConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  analysis: ScheduleChangeAnalysis;
  scheduleIndex: number;
  /** Resolved plus deleted events on the schedule. Their History rows survive
   * the delete, but the delete trigger nulls `history.schedule_id`, so undo is
   * refused on them from then on. */
  historyEventCount?: number;
  /** When provided, the dialog also reports how many receipts the
   * deletion will unlink (receipt plan 1, section 6). */
  budgetId?: string;
  scheduleId?: string;
}

/**
 * Dialog to warn users before deleting a schedule that has customizations.
 * Shows the number of affected events and transactions that will be deleted.
 */
const ScheduleDeleteConfirmDialog: React.FC<
  ScheduleDeleteConfirmDialogProps
> = ({
  isOpen,
  onClose,
  onConfirm,
  analysis,
  scheduleIndex,
  historyEventCount = 0,
  budgetId,
  scheduleId,
}) => {
  const { currency } = useApp();
  const [receiptCount, setReceiptCount] = useState(0);

  useEffect(() => {
    if (!isOpen || !budgetId || !scheduleId) return;
    let cancelled = false;
    void import('@/features/receipts/services/ReceiptApiService').then(
      ({ receiptApiService }) =>
        receiptApiService
          .countForSchedules(budgetId, [scheduleId])
          .then((count) => {
            if (!cancelled) setReceiptCount(count);
          })
          .catch(() => undefined),
    );
    return () => {
      cancelled = true;
    };
  }, [isOpen, budgetId, scheduleId]);

  const formatCurrencyAmount = (amountInCents: number): string => {
    return NumberUtils.formatCurrency(amountInCents, currency);
  };

  const eventCount = analysis.affectedChanges.length;
  const hasTransactions = analysis.transactionCount > 0;

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Delete Schedule"
      useReadableFonts
    >
      <IonContent>
        <div className="ion-padding">
          <IonText>
            <p style={{ marginBottom: '1rem' }}>
              Are you sure you want to delete Schedule #{scheduleIndex + 1}?
            </p>
          </IonText>

          {/* Only list what there actually is: a schedule can reach this
              dialog on its History alone, and "0 event customizations" reads
              like a warning about nothing. */}
          {(eventCount > 0 || hasTransactions) && (
            <IonText color="danger">
              <p>
                <strong>This will permanently delete:</strong>
              </p>
              <ul style={{ margin: '8px 0', paddingLeft: '20px' }}>
                {eventCount > 0 && (
                  <li>
                    {eventCount} event customization
                    {eventCount !== 1 ? 's' : ''}
                  </li>
                )}
                {hasTransactions && (
                  <li>
                    {analysis.transactionCount} transaction
                    {analysis.transactionCount !== 1 ? 's' : ''} totaling{' '}
                    {formatCurrencyAmount(analysis.transactionTotal)}
                  </li>
                )}
              </ul>
            </IonText>
          )}
          {historyEventCount > 0 && (
            <IonText data-testid="history-undo-warning">
              <p>
                {historyEventCount} resolved or deleted event
                {historyEventCount !== 1 ? 's' : ''} stay
                {historyEventCount === 1 ? 's' : ''} on your History, but can no
                longer be undone once this schedule is gone.
              </p>
            </IonText>
          )}
          {receiptCount > 0 && (
            <IonText data-testid="receipts-unlink-count">
              <p>
                {receiptCount} receipt{receiptCount !== 1 ? 's' : ''} will be
                unlinked (the receipt{receiptCount !== 1 ? 's' : ''} stay
                {receiptCount === 1 ? 's' : ''} in your Receipts list).
              </p>
            </IonText>
          )}

          <div className="modal-action-buttons" style={{ marginTop: '1.5rem' }}>
            <IonButton
              className="responsive-button"
              fill="outline"
              onClick={onClose}
            >
              Cancel
            </IonButton>
            <IonButton
              className="responsive-button"
              color="danger"
              onClick={onConfirm}
            >
              Delete Schedule
            </IonButton>
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default ScheduleDeleteConfirmDialog;
