import React, { useState, useEffect } from 'react';
import { IonText, IonButton } from '@ionic/react';
import ConfirmDeleteDialog from '@/core/components/ConfirmDeleteDialog';
import { useApp } from '@/core/features/app/contexts/AppContext';
import type {
  Flow,
  FlowEventChange,
} from '@my-eb-app/shared/types/budget-tracker';

interface FlowDeleteConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  flow: Flow;
  /** Shopping products mapped to this Flow (M10). >0 shows the reassign offer;
   * null = unknown (count not loaded), which simply hides the offer. */
  mappedProductCount?: number | null;
  /** Open the "reassign these products to another Flow" picker (M10). */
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

const FlowDeleteConfirmDialog: React.FC<FlowDeleteConfirmDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  flow,
  mappedProductCount,
  onReassign,
}) => {
  const { budgetTrackerService } = useApp();
  const [analysis, setAnalysis] = useState<DeleteAnalysisResult | null>(null);

  // Analyze current flow state when dialog opens
  useEffect(() => {
    if (isOpen && flow) {
      // Aggregate resolved/deleted positions from all schedules
      const resolvedCount = flow.sch?.flatMap((s) => s.res || []).length || 0;
      const deletedCount = flow.sch?.flatMap((s) => s.del || []).length || 0;
      const totalEvents = resolvedCount + deletedCount;
      const hasPaymentHistory = totalEvents > 0;
      const scheduleCount = flow.sch?.length || 0;

      // Check for event changes
      const eventChangesCount = budgetTrackerService.getChangesCountForFlow(
        flow.id,
      );
      const hasEventChanges = eventChangesCount > 0;

      // Subscribe to flow changes observable to get detailed attribute analysis
      const subscription = budgetTrackerService.flowEventChanges$.subscribe(
        (allChanges) => {
          const eventChanges = (allChanges || []).filter(
            (change) => change.itemId === flow.id,
          );
          const changedAttributes: { [key: string]: number } = {};

          // Aggregate changed attributes
          eventChanges.forEach((change: FlowEventChange) => {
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
  }, [isOpen, flow, budgetTrackerService]);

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
        title="Delete Flow"
        confirmLabel="Delete Flow"
        showConfirmButton={false}
      >
        <IonText>
          <p>Analyzing flow...</p>
        </IonText>
      </ConfirmDeleteDialog>
    );
  }

  return (
    <ConfirmDeleteDialog
      isOpen={isOpen}
      onClose={onClose}
      onConfirm={onConfirm}
      title="Delete Flow"
      confirmLabel="Delete Flow"
      buttonFill="clear"
      showTrashIcon
    >
      {/* Warning */}
      <IonText>
        <p style={{ marginBottom: '1rem' }}>
          Are you sure you want to permanently delete "{flow.nm}"?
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
            this flow and will be unmapped. To keep{' '}
            {mappedProductCount === 1 ? 'it' : 'them'}, reassign to another flow
            first.
          </p>
          {onReassign && (
            <IonButton fill="outline" size="small" onClick={onReassign}>
              Reassign to another flow
            </IonButton>
          )}
        </IonText>
      )}
    </ConfirmDeleteDialog>
  );
};

export default FlowDeleteConfirmDialog;
