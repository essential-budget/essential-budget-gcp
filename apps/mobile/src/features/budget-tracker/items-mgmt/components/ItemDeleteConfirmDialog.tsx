import React, { useState, useEffect } from 'react';
import { IonText, IonButton } from '@ionic/react';
import ConfirmDeleteDialog from '@/core/components/ConfirmDeleteDialog';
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
  /** Shopping products mapped to this Item (M10). >0 shows the reassign offer;
   * null = unknown (count not loaded), which simply hides the offer. */
  mappedProductCount?: number | null;
  /** Open the "reassign these products to another Item" picker (M10). */
  onReassign?: () => void;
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
  mappedProductCount,
  onReassign,
}) => {
  const { budgetTrackerService } = useApp();
  const [analysis, setAnalysis] = useState<DeleteAnalysisResult | null>(null);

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
      <ConfirmDeleteDialog
        isOpen={isOpen}
        onClose={onClose}
        onConfirm={onConfirm}
        title="Delete Item"
        confirmLabel="Delete Item"
        showConfirmButton={false}
      >
        <IonText>
          <p>Analyzing item...</p>
        </IonText>
      </ConfirmDeleteDialog>
    );
  }

  return (
    <ConfirmDeleteDialog
      isOpen={isOpen}
      onClose={onClose}
      onConfirm={onConfirm}
      title="Delete Item"
      confirmLabel="Delete Item"
      buttonFill="clear"
      showTrashIcon
    >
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
            {analysis.resolvedCount} resolved, {analysis.deletedCount} deleted
            events) will be preserved.
          </p>
        )}
      </IonText>

      {/* Mapped shopping products (M10): warn + offer reassign before unmap. */}
      {!!mappedProductCount && mappedProductCount > 0 && (
        <IonText>
          <p style={{ marginTop: '1rem' }}>
            <strong>{mappedProductCount}</strong> shopping{' '}
            {mappedProductCount === 1 ? 'product is' : 'products are'} mapped to
            this item and will be unmapped. To keep{' '}
            {mappedProductCount === 1 ? 'it' : 'them'}, reassign to another item
            first.
          </p>
          {onReassign && (
            <IonButton fill="outline" size="small" onClick={onReassign}>
              Reassign to another item
            </IonButton>
          )}
        </IonText>
      )}
    </ConfirmDeleteDialog>
  );
};

export default ItemDeleteConfirmDialog;
