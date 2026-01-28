/**
 * FlagBudgetDialog - Dialog to report a budget for policy violations
 *
 * Features:
 * - Select reason for flagging
 * - Optional comment (required for "other" reason)
 * - Auto-blocks the budget owner upon successful flag
 */

import React, { useState, useCallback } from 'react';
import {
  IonButton,
  IonList,
  IonRadioGroup,
  IonItem,
  IonLabel,
  IonRadio,
  IonTextarea,
  IonNote,
  IonSpinner,
} from '@ionic/react';
import { useAppToast } from '@/core/hooks/useAppToast';
import { flagOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { notificationApi } from '@/services/api/entities/NotificationApiService';
import type { FlagReason } from '@my-eb-app/shared/schemas';
import { FlagReasonLabels } from '@my-eb-app/shared/schemas';
import './FlagBudgetDialog.scss';

interface FlagBudgetDialogProps {
  isOpen: boolean;
  onDismiss: () => void;
  budgetId: string;
  budgetName: string;
  onFlagged?: () => void;
}

const FLAG_REASONS: FlagReason[] = [
  'spam',
  'harassment',
  'illegal_activity',
  'impersonation',
  'malicious_content',
  'other',
];

export const FlagBudgetDialog: React.FC<FlagBudgetDialogProps> = ({
  isOpen,
  onDismiss,
  budgetId,
  budgetName,
  onFlagged,
}) => {
  const { present: presentToast } = useAppToast();
  const [selectedReason, setSelectedReason] = useState<FlagReason | null>(null);
  const [comment, setComment] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset state when dialog closes
  const handleDismiss = useCallback(() => {
    setSelectedReason(null);
    setComment('');
    setError(null);
    onDismiss();
  }, [onDismiss]);

  // Validate form
  const isValid = selectedReason !== null && (selectedReason !== 'other' || comment.trim().length > 0);

  // Submit flag
  const handleSubmit = useCallback(async () => {
    if (!selectedReason) return;

    setIsSubmitting(true);
    setError(null);

    try {
      await notificationApi.flagBudget(
        budgetId,
        selectedReason,
        comment.trim() || undefined
      );

      presentToast({
        message: 'Budget reported. The owner has been blocked from sending you invites.',
        duration: 4000,
        color: 'success',
      });

      onFlagged?.();
      handleDismiss();
    } catch (err) {
      console.error('[FlagBudgetDialog] Failed to flag budget:', err);
      setError(err instanceof Error ? err.message : 'Failed to report budget');
    } finally {
      setIsSubmitting(false);
    }
  }, [budgetId, selectedReason, comment, presentToast, onFlagged, handleDismiss]);

  const titleContent = (
    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
      <Icon ionIcon={flagOutline} className="title-icon" />
      <span>Report Budget</span>
    </div>
  );

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={handleDismiss}
      title={titleContent}
      className="flag-budget-dialog"
      breakpoints={[0, 0.85]}
      initialBreakpoint={0.85}
      useReadableFonts
    >
      <div className="flag-budget-content ion-padding">
          <p className="flag-budget-intro">
            Report &quot;{budgetName}&quot; for violating our community guidelines.
            This will also block the owner from sending you future invites.
          </p>

          <IonList>
            <IonRadioGroup
              value={selectedReason}
              onIonChange={(e) => setSelectedReason(e.detail.value)}
            >
              {FLAG_REASONS.map((reason) => (
                <IonItem key={reason} lines="full">
                  <IonLabel>{FlagReasonLabels[reason]}</IonLabel>
                  <IonRadio slot="start" value={reason} disabled={isSubmitting} />
                </IonItem>
              ))}
            </IonRadioGroup>
          </IonList>

          <div className="comment-section">
            <IonLabel position="stacked">
              Additional details {selectedReason === 'other' && <span className="required">*</span>}
            </IonLabel>
            <IonTextarea
              value={comment}
              onIonInput={(e) => setComment(e.detail.value || '')}
              placeholder={
                selectedReason === 'other'
                  ? 'Please describe the issue (required)'
                  : 'Provide additional context (optional)'
              }
              maxlength={1000}
              rows={4}
              disabled={isSubmitting}
            />
            <IonNote color="medium">
              {comment.length}/1000 characters
            </IonNote>
          </div>

          {error && (
            <IonNote color="danger" className="error-message">
              {error}
            </IonNote>
          )}

          <div className="dialog-footer">
            <IonButton
              fill="outline"
              color="medium"
              onClick={handleDismiss}
              disabled={isSubmitting}
            >
              Cancel
            </IonButton>
            <IonButton
              fill="solid"
              color="danger"
              onClick={handleSubmit}
              disabled={!isValid || isSubmitting}
            >
              {isSubmitting ? (
                <>
                  <IonSpinner name="dots" />
                  Reporting...
                </>
              ) : (
                'Report Budget'
              )}
            </IonButton>
          </div>
      </div>
    </StandardModalLayout>
  );
};

export default FlagBudgetDialog;
