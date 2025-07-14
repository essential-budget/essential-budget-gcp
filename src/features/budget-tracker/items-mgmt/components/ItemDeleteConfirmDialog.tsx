import React, { useState, useEffect } from 'react';
import { IonContent, IonText } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { useApp } from '@/core/features/app/contexts/AppContext';
import type { Item, ItemEventChange } from '@/features/budget-tracker/types';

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

  // Analyze current item state when dialog opens
  useEffect(() => {
    if (isOpen && item) {
      console.log('ItemDeleteConfirmDialog: Analyzing item', item);

      const resolvedCount = item.res?.length || 0;
      const deletedCount = item.del?.length || 0;
      const totalEvents = resolvedCount + deletedCount;
      const hasPaymentHistory = totalEvents > 0;
      const scheduleCount = item.sch?.length || 0;

      // Check for event changes
      const eventChangesCount = budgetTrackerService.getChangesCountForItem(item.id);
      const hasEventChanges = eventChangesCount > 0;

      // Subscribe to item changes observable to get detailed attribute analysis
      const subscription = budgetTrackerService.itemChanges$.subscribe(
        (allChanges) => {
          const eventChanges = allChanges.filter(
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

          console.log('ItemDeleteConfirmDialog: Analysis result', analysisResult);
          setAnalysis(analysisResult);
        },
      );

      return () => subscription.unsubscribe();
    }
  }, [isOpen, item, budgetTrackerService]);

  const handleConfirm = () => {
    onConfirm();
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
        onSave={handleConfirm}
        title="Delete Item"
        saveButtonText="Delete"
        saveButtonColor="danger"
        isSaving={false}
      >
        <IonContent>
          <div className="ion-padding">
            <IonText color="danger">
              <h3>Analyzing item...</h3>
            </IonText>
            <IonText>
              <p>
                Please wait while we analyze the impact of deleting this item.
              </p>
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
      onSave={handleConfirm}
      title="Delete Item"
      saveButtonText="Delete"
      saveButtonColor="danger"
      isSaving={false}
    >
      <IonContent>
        <div className="ion-padding">
          {/* Warning Header */}
          <IonText color="danger">
            <h3>Are you sure you want to delete "{item.nm}"?</h3>
          </IonText>

          {/* Impact Summary */}
          <div className="ion-margin-top">
            <IonText>
              <p>
                Deleting this item will remove {analysis.scheduleCount} schedule
                {analysis.scheduleCount !== 1 ? 's' : ''} and all related events
                from your planner.
              </p>
            </IonText>

            {/* What will be preserved */}
            {analysis.hasPaymentHistory ? (
              <div className="ion-margin-top">
                <IonText color="success">
                  <strong>Preserves:</strong>
                </IonText>
                <ul style={{ margin: '4px 0', paddingLeft: '20px' }}>
                  <li>
                    All payment history ({analysis.resolvedCount} resolved,{' '}
                    {analysis.deletedCount} deleted)
                  </li>
                </ul>
              </div>
            ) : (
              <div className="ion-margin-top">
                <IonText color="medium">
                  <p>
                    This item has no payment history, so nothing will be
                    preserved.
                  </p>
                </IonText>
              </div>
            )}

            {/* What will be removed */}
            <div className="ion-margin-top">
              <IonText color="danger">
                <strong>Removes:</strong>
              </IonText>
              <ul style={{ margin: '4px 0', paddingLeft: '20px' }}>
                <li>
                  All events in the planner from this item's{' '}
                  {analysis.scheduleCount} schedule
                  {analysis.scheduleCount !== 1 ? 's' : ''}
                </li>
                {analysis.hasEventChanges && (
                  <li>{formatChangedAttributes()}</li>
                )}
              </ul>
            </div>

            {/* Final confirmation message */}
            <div className="ion-margin-top">
              <IonText color="medium">
                <p>
                  <strong>This action cannot be undone.</strong> Are you sure
                  you want to continue?
                </p>
              </IonText>
            </div>
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default ItemDeleteConfirmDialog;
