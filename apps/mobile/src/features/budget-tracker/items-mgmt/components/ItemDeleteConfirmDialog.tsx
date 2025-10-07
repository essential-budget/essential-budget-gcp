import React, { useState, useEffect } from 'react';
import {
  IonContent,
  IonText,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
} from '@ionic/react';
import {
  warning,
  calendarOutline,
  timeOutline,
  alertCircle,
  swapHorizontalOutline,
} from 'ionicons/icons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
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

          console.log(
            'ItemDeleteConfirmDialog: Analysis result',
            analysisResult,
          );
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
        title="Confirm Deletion"
        saveButtonText="Delete"
        saveButtonColor="danger"
        isSaving={false}
        cancelButtonText="Cancel"
      >
        <IonContent>
          <div className="ion-padding">
            <IonText color="medium">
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
      onSave={handleConfirm}
      title="Confirm Deletion"
      saveButtonText="Delete"
      saveButtonColor="danger"
      isSaving={false}
      cancelButtonText="Cancel"
    >
      <IonContent>
        <div className="ion-padding">
          {/* Warning Header with Icon */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '12px',
              marginBottom: '20px',
              padding: '16px',
              backgroundColor: 'rgba(235, 68, 90, 0.1)',
              borderRadius: '8px',
              border: '1px solid rgba(235, 68, 90, 0.2)',
            }}
          >
            <IonIcon
              icon={warning}
              color="danger"
              style={{ fontSize: '32px' }}
            />
            <div style={{ flex: 1 }}>
              <IonText color="danger">
                <h4 style={{ margin: 0, fontWeight: 600 }}>Delete Item</h4>
              </IonText>
              <IonText color="medium">
                <p style={{ margin: '4px 0 0 0', fontSize: '14px' }}>
                  You are about to delete item "{item.nm}"
                </p>
              </IonText>
            </div>
          </div>

          {/* What will be deleted */}
          <div style={{ marginBottom: '20px' }}>
            <IonText color="dark">
              <h5 style={{ marginBottom: '12px' }}>
                The following data will be permanently deleted:
              </h5>
            </IonText>

            <IonList lines="none" style={{ background: 'transparent' }}>
              <IonItem
                style={{
                  '--background': 'transparent',
                  '--padding-start': '0',
                }}
              >
                <IonIcon icon={calendarOutline} color="medium" slot="start" />
                <IonLabel>
                  <strong>Planner Events</strong>
                  <br />
                  <IonNote>
                    {analysis.scheduleCount} schedule
                    {analysis.scheduleCount !== 1 ? 's' : ''} and all future
                    events
                  </IonNote>
                </IonLabel>
              </IonItem>

              {analysis.hasEventChanges && (
                <IonItem
                  style={{
                    '--background': 'transparent',
                    '--padding-start': '0',
                  }}
                >
                  <IonIcon
                    icon={swapHorizontalOutline}
                    color="medium"
                    slot="start"
                  />
                  <IonLabel>
                    <strong>Event Changes</strong>
                    <br />
                    <IonNote>{formatChangedAttributes()}</IonNote>
                  </IonLabel>
                </IonItem>
              )}
            </IonList>
          </div>

          {/* What will be preserved (if applicable) */}
          {analysis.hasPaymentHistory && (
            <div style={{ marginBottom: '20px' }}>
              <IonText color="dark">
                <h5 style={{ marginBottom: '12px' }}>
                  The following data will be preserved:
                </h5>
              </IonText>

              <IonList lines="none" style={{ background: 'transparent' }}>
                <IonItem
                  style={{
                    '--background': 'transparent',
                    '--padding-start': '0',
                  }}
                >
                  <IonIcon icon={timeOutline} color="success" slot="start" />
                  <IonLabel>
                    <strong>Payment History</strong>
                    <br />
                    <IonNote>
                      {analysis.resolvedCount} resolved, {analysis.deletedCount}{' '}
                      deleted events
                    </IonNote>
                  </IonLabel>
                </IonItem>
              </IonList>
            </div>
          )}

          {/* Final Warning */}
          <div
            style={{
              padding: '12px',
              backgroundColor: 'rgba(255, 193, 7, 0.1)',
              borderRadius: '8px',
              display: 'flex',
              alignItems: 'flex-start',
              gap: '8px',
              border: '1px solid rgba(255, 193, 7, 0.2)',
            }}
          >
            <IonIcon
              icon={alertCircle}
              color="warning"
              style={{ fontSize: '20px', marginTop: '2px' }}
            />
            <div>
              <IonText color="dark">
                <strong>This action cannot be undone</strong>
              </IonText>
              <br />
              <IonText color="medium">
                <small>
                  Once deleted, this item and its schedules cannot be recovered.
                </small>
              </IonText>
            </div>
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default ItemDeleteConfirmDialog;
