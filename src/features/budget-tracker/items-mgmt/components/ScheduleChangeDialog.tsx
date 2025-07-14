import React, { useState, useEffect } from 'react';
import { IonContent, IonText } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import CheckboxSelector from '@/core/components/CheckboxSelector';
import { useApp } from '@/core/features/app/contexts/AppContext';
import type { Item, ItemEventChange } from '@/features/budget-tracker/types';

interface ScheduleChangeDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onApply: (strategy: 'freshStart' | 'preserveSequence') => void;
  item: Item;
}

interface AnalysisResult {
  resolvedCount: number;
  deletedCount: number;
  totalAffected: number;
  hasPaymentHistory: boolean;
  nextPosition: number;
  hasEventChanges: boolean;
  eventChangesCount: number;
  changedAttributes: {
    [key: string]: number;
  };
}

const ScheduleChangeDialog: React.FC<ScheduleChangeDialogProps> = ({
  isOpen,
  onClose,
  onApply,
  item,
}) => {
  const { budgetTrackerService } = useApp();
  const [preserveSequence, setPreserveSequence] = useState(false);
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);

  // Analyze current item state when dialog opens
  useEffect(() => {
    if (isOpen) {
      const resolvedCount = item.res?.length || 0;
      const deletedCount = item.del?.length || 0;
      const totalAffected = resolvedCount + deletedCount;
      const hasPaymentHistory = totalAffected > 0;

      // Calculate next position (highest used position + 1)
      const resolvedPositions = item.res || [];
      const deletedPositions = item.del || [];
      const allPositions = [...resolvedPositions, ...deletedPositions];
      const maxPosition =
        allPositions.length > 0 ? Math.max(...allPositions) : 0;
      const nextPosition = maxPosition + 1;

      // Check for event changes and analyze attributes
      const eventChangesCount = budgetTrackerService.getChangesCountForItem(
        item.id,
      );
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

          setAnalysis({
            resolvedCount,
            deletedCount,
            totalAffected,
            hasPaymentHistory,
            nextPosition,
            hasEventChanges,
            eventChangesCount,
            changedAttributes,
          });

          // Default checkbox to checked when dialog opens (if payment history exists)
          setPreserveSequence(hasPaymentHistory);
        },
      );

      return () => subscription.unsubscribe();
    }
  }, [isOpen, item, budgetTrackerService]);

  const handleApply = () => {
    onApply(preserveSequence ? 'preserveSequence' : 'freshStart');
  };

  // Generate simple warning message
  const getWarningMessage = () => {
    if (!analysis) return '';
    return 'Please confirm your schedule updates';
  };

  // Helper function to format changed attributes
  const formatChangedAttributes = () => {
    if (
      !analysis ||
      !analysis.hasEventChanges ||
      Object.keys(analysis.changedAttributes).length === 0
    ) {
      return `${analysis?.eventChangesCount || 0} custom event change${(analysis?.eventChangesCount || 0) > 1 ? 's' : ''}`;
    }

    const attributeList = Object.entries(analysis.changedAttributes)
      .map(
        ([attribute, count]) =>
          `${count} ${attribute} change${count > 1 ? 's' : ''}`,
      )
      .join(', ');

    return attributeList;
  };

  // Generate dynamic summary based on checkbox state
  const getSummary = () => {
    if (!analysis) return null;

    if (preserveSequence) {
      return (
        <div>
          <IonText>
            <h4>Payment numbers will continue from #{analysis.nextPosition}</h4>
          </IonText>
          <div className="ion-margin-top">
            <IonText color="success">
              <strong>Preserves:</strong>
            </IonText>
            <ul style={{ margin: '4px 0', paddingLeft: '20px' }}>
              <li>
                All payment history ({analysis.resolvedCount} resolved,{' '}
                {analysis.deletedCount} deleted)
              </li>
              <li>Payment sequence</li>
            </ul>
          </div>
          {analysis.hasEventChanges && (
            <div className="ion-margin-top">
              <IonText color="danger">
                <strong>Removes:</strong>
              </IonText>
              <ul style={{ margin: '4px 0', paddingLeft: '20px' }}>
                <li>{formatChangedAttributes()}</li>
              </ul>
            </div>
          )}
        </div>
      );
    } else {
      return (
        <div>
          <IonText color="primary">
            <h4>Payment numbers reset to #1</h4>
          </IonText>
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
          <div className="ion-margin-top">
            <IonText color="danger">
              <strong>Removes:</strong>
            </IonText>
            <ul style={{ margin: '4px 0', paddingLeft: '20px' }}>
              <li>Payment numbering (resets to #1)</li>
              {analysis.hasEventChanges && <li>{formatChangedAttributes()}</li>}
            </ul>
          </div>
          {analysis.hasPaymentHistory && (
            <div className="ion-margin-top">
              <IonText color="medium">
                <strong>Note:</strong> May create duplicate payment numbers in
                history
              </IonText>
            </div>
          )}
        </div>
      );
    }
  };

  if (!analysis) return null;

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      onSave={handleApply}
      title="Schedule Change"
      saveButtonText="Ok"
      isSaving={false}
    >
      <IonContent>
        <div className="ion-padding">
          {/* Schedule Change Summary Header */}
          {/* <div
            className="ion-margin-bottom ion-padding"
            style={{
              borderRadius: '8px',
              border: '2px solid var(--ion-color-warning)',
            }}
          >
            <IonText color="dark">
              <p style={{ margin: 0, fontWeight: 'bold' }}>
                {getWarningMessage()}
              </p>
            </IonText>
          </div> */}

          <h3>{getWarningMessage()}</h3>

          {/* Preserve Sequence Checkbox - only show if has payment history */}
          {analysis.hasPaymentHistory && (
            <div className="ion-margin-bottom">
              <CheckboxSelector
                label="Preserve payment sequence"
                checked={preserveSequence}
                onToggle={setPreserveSequence}
              />
            </div>
          )}

          {/* Dynamic Summary */}
          <div className="ion-margin-top">
            <div className="ion-margin-top">{getSummary()}</div>
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default ScheduleChangeDialog;
