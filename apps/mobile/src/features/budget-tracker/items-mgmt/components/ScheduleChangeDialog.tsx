import React, { useState, useEffect } from 'react';
import { IonContent, IonText, IonButton } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import CheckboxSelector from '@/core/components/CheckboxSelector';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { NumberUtils } from '@my-eb-app/shared';
import type {
  Item,
  ItemEventChange,
} from '@my-eb-app/shared/types/budget-tracker';
import type { ScheduleChangeAnalysis } from '@my-eb-app/shared';

interface ScheduleChangeDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onApply: (strategy: 'freshStart' | 'preserveSequence') => void;
  item: Item;
  /** Optional pre-computed analysis for specific schedule changes */
  scheduleAnalysis?: ScheduleChangeAnalysis;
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
  // New fields for schedule-specific analysis
  transactionCount: number;
  transactionTotal: number;
}

const ScheduleChangeDialog: React.FC<ScheduleChangeDialogProps> = ({
  isOpen,
  onClose,
  onApply,
  item,
  scheduleAnalysis,
}) => {
  const { budgetTrackerService, currency } = useApp();
  const [preserveSequence, setPreserveSequence] = useState(false);
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);

  // Analyze current item state when dialog opens
  useEffect(() => {
    if (isOpen) {
      // Aggregate resolved/deleted positions from all schedules
      const allResolvedPositions = item.sch?.flatMap(s => s.res || []) || [];
      const allDeletedPositions = item.sch?.flatMap(s => s.del || []) || [];
      const resolvedCount = allResolvedPositions.length;
      const deletedCount = allDeletedPositions.length;
      const totalAffected = resolvedCount + deletedCount;
      const hasPaymentHistory = totalAffected > 0;

      // Calculate next position (highest used position + 1 across all schedules)
      const allPositions = [...allResolvedPositions, ...allDeletedPositions];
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
          const eventChanges = (allChanges || []).filter(
            (change) => change.itemId === item.id,
          );
          const changedAttributes: { [key: string]: number } = {};

          // Aggregate changed attributes
          let transactionCount = 0;
          let transactionTotal = 0;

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

            // Count transactions
            if (change.txs && change.txs.length > 0) {
              transactionCount += change.txs.length;
              transactionTotal += change.txs.reduce((sum, tx) => sum + Math.abs(tx.amount), 0);
            }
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
            transactionCount,
            transactionTotal,
          });

          // Default checkbox to checked when dialog opens (if payment history exists)
          setPreserveSequence(hasPaymentHistory);
        },
      );

      return () => subscription.unsubscribe();
    }
  }, [isOpen, item, budgetTrackerService]);

  // Use schedule-specific analysis if provided
  const effectiveTransactionCount = scheduleAnalysis?.transactionCount ?? analysis?.transactionCount ?? 0;
  const effectiveTransactionTotal = scheduleAnalysis?.transactionTotal ?? analysis?.transactionTotal ?? 0;
  const effectiveEventChangesCount = scheduleAnalysis?.affectedChanges?.length ?? analysis?.eventChangesCount ?? 0;
  const hasCustomizations = effectiveEventChangesCount > 0 || effectiveTransactionCount > 0;

  const handleApply = () => {
    onApply(preserveSequence ? 'preserveSequence' : 'freshStart');
  };

  // Format currency amount
  const formatCurrencyAmount = (amountInCents: number): string => {
    return NumberUtils.formatCurrency(amountInCents, currency);
  };

  // Generate warning message based on what will be cleared
  const getWarningMessage = () => {
    if (!analysis) return '';

    if (scheduleAnalysis?.requiresClearing && hasCustomizations) {
      return 'This schedule change will clear your customizations';
    }

    return 'Please confirm your schedule updates';
  };

  // Helper function to format changed attributes
  const formatChangedAttributes = () => {
    if (
      !analysis ||
      !analysis.hasEventChanges ||
      Object.keys(analysis.changedAttributes).length === 0
    ) {
      return `${effectiveEventChangesCount} event customization${effectiveEventChangesCount !== 1 ? 's' : ''}`;
    }

    const attributeList = Object.entries(analysis.changedAttributes)
      .map(
        ([attribute, count]) =>
          `${count} ${attribute} change${count !== 1 ? 's' : ''}`,
      )
      .join(', ');

    return attributeList;
  };

  // Generate dynamic summary based on checkbox state
  const getSummary = () => {
    if (!analysis) return null;

    // Show customizations that will be cleared
    const customizationsSection = hasCustomizations && (
      <div className="ion-margin-top">
        <IonText color="danger">
          <strong>Customizations to be cleared:</strong>
        </IonText>
        <ul style={{ margin: '4px 0', paddingLeft: '20px' }}>
          <li>{formatChangedAttributes()}</li>
          {effectiveTransactionCount > 0 && (
            <li>
              {effectiveTransactionCount} transaction{effectiveTransactionCount !== 1 ? 's' : ''} totaling {formatCurrencyAmount(effectiveTransactionTotal)}
            </li>
          )}
        </ul>
      </div>
    );

    if (preserveSequence) {
      return (
        <div>
          <IonText color="primary">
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
          {customizationsSection}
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
            </ul>
          </div>
          {customizationsSection}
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
      title="Schedule Change"
    >
      <IonContent>
        <div className="ion-padding">
          {/* Schedule Change Summary Header */}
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

          {/* Ok Button */}
          <div style={{ marginTop: '2rem' }}>
            <IonButton
              expand="block"
              className="responsive-button"
              onClick={handleApply}
            >
              Ok
            </IonButton>
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default ScheduleChangeDialog;
