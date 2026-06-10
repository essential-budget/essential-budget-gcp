import React, { useState, useEffect } from 'react';
import { IonContent, IonText, IonButton } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { Icon } from '@/core/components/Icon';
import { useApp } from '@/core/features/app/contexts/AppContext';
import type {
  Item,
  ItemEventChange,
} from '@my-eb-app/shared/types/budget-tracker';

interface ItemDeleteConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  item: Item;
}

interface DeleteAnalysisResult {
  hasPaymentHistory: boolean;
  resolvedCount: number;
  deletedCount: number;
  totalEvents: number;
  hasEventChanges: boolean;
  eventChangesCount: number;
  scheduleCount: number;
  changedAttributes: {
    [key: string]: number;
  };
}

const ItemDeleteConfirmDialog: React.FC<ItemDeleteConfirmDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  item,
}) => {
  const { budgetTrackerService } = useApp();
  const [analysis, setAnalysis] = useState<DeleteAnalysisResult | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Reset deleting state when dialog closes/opens
  useEffect(() => {
    if (!isOpen) {
      setIsDeleting(false);
    }
  }, [isOpen]);

  // Analyze current item state when dialog opens
  useEffect(() => {
    if (isOpen && item) {
      // Aggregate resolved/deleted positions from all schedules
      const resolvedCount = item.sch?.flatMap((s) => s.res || []).length || 0;
      const deletedCount = item.sch?.flatMap((s) => s.del || []).length || 0;
      const totalEvents = resolvedCount + deletedCount;
      const hasPaymentHistory = totalEvents > 0;
      const scheduleCount = item.sch?.length || 0;

      // Check for event changes
      const eventChangesCount = budgetTrackerService.getChangesCountForItem(
        item.id,
      );
      const hasEventChanges = eventChangesCount > 0;

      // Subscribe to item changes observable to get detailed attribute analysis
      const subscription = budgetTrackerService.itemChanges$.subscribe(
        (allChanges) => {
          const eventChanges = (allChanges || []).filter(
            (change) => change.itemId === item.id,
          );
          const changedAttributes: { [key: string]: number } = {};

          // Aggregate changed attributes
          eventChanges.forEach((change: ItemEventChange) => {
            if (change.nm !== undefined)
              changedAttributes['name'] = (changedAttributes['name'] || 0) + 1;
            if (change.des !== undefined)
              changedAttributes['description'] =
                (changedAttributes['description'] || 0) + 1;
            if (change.amt !== undefined)
              changedAttributes['amount'] =
                (changedAttributes['amount'] || 0) + 1;
            if (change.payOn !== undefined)
              changedAttributes['payment date'] =
                (changedAttributes['payment date'] || 0) + 1;
            if (change.sts !== undefined)
              changedAttributes['status'] =
                (changedAttributes['status'] || 0) + 1;
            if (change.cat !== undefined)
              changedAttributes['category'] =
                (changedAttributes['category'] || 0) + 1;
            if (change.act !== undefined)
              changedAttributes['account'] =
                (changedAttributes['account'] || 0) + 1;
          });

          const analysisResult = {
            hasPaymentHistory,
            resolvedCount,
            deletedCount,
            totalEvents,
            hasEventChanges,
            eventChangesCount,
            scheduleCount,
            changedAttributes,
          };

          setAnalysis(analysisResult);
        },
      );

      return () => subscription.unsubscribe();
    }
  }, [isOpen, item, budgetTrackerService]);

  const handleConfirm = async () => {
    setIsDeleting(true);
    // The parent component (ItemEditModal, ItemsToolbar) handles the actual delete with SSE confirmation
    // This dialog just wraps the call with loading state
    try {
      await onConfirm();
    } catch {
      // On error, allow user to retry
      setIsDeleting(false);
    }
    // On success, parent closes dialog via SSE event
  };

  // Helper function to format changed attributes
  const formatChangedAttributes = () => {
    if (
      !analysis ||
      !analysis.hasEventChanges ||
      Object.keys(analysis.changedAttributes).length === 0
    ) {
      return `${analysis?.eventChangesCount || 0} custom event change${(analysis?.eventChangesCount || 0) !== 1 ? 's' : ''}`;
    }

    const attributeList = Object.entries(analysis.changedAttributes)
      .map(
        ([attribute, count]) =>
          `${count} ${attribute} change${count !== 1 ? 's' : ''}`,
      )
      .join(', ');

    return attributeList;
  };

  if (!analysis) {
    return (
      <StandardModalLayout
        isOpen={isOpen}
        onClose={onClose}
        title="Delete Item"
        useReadableFonts
      >
        <IonContent>
          <div className="ion-padding">
            <IonText>
              <p>Analyzing item...</p>
            </IonText>
          </div>
        </IonContent>
      </StandardModalLayout>
    );
  }

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Delete Item"
      useReadableFonts
    >
      <IonContent>
        <div className="ion-padding">
          {/* Warning */}
          <IonText>
            <p style={{ marginBottom: '1rem' }}>
              Are you sure you want to permanently delete "{item.nm}"?
            </p>
          </IonText>

          <IonText>
            <p>
              This will delete {analysis.scheduleCount} schedule
              {analysis.scheduleCount !== 1 ? 's' : ''} and all future planner
              events
              {analysis.hasEventChanges &&
                `, along with ${formatChangedAttributes()}`}
              .
            </p>
            {analysis.hasPaymentHistory && (
              <p style={{ marginTop: '1rem' }}>
                <strong>Note:</strong> Your payment history (
                {analysis.resolvedCount} resolved, {analysis.deletedCount}{' '}
                deleted events) will be preserved.
              </p>
            )}
          </IonText>

          {/* Delete button */}
          <div className="modal-action-buttons">
            <IonButton
              fill="clear"
              color="danger"
              onClick={handleConfirm}
              disabled={isDeleting}
            >
              <Icon slot="start" icon="Trash" color="var(--ion-color-danger)" />
              {isDeleting ? 'Deleting...' : 'Delete Item'}
            </IonButton>
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default ItemDeleteConfirmDialog;
