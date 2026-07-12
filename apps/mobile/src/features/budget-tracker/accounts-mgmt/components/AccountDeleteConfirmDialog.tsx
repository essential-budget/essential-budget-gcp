import React, { useState, useEffect } from 'react';
import { IonContent, IonText, IonButton, IonSpinner } from '@ionic/react';
import { firstValueFrom, timeout } from 'rxjs';
import { Icon } from '@/core/components/Icon';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { useApp } from '@/core/features/app/contexts/AppContext';
import type { Account } from '@my-eb-app/shared/types/budget-tracker';

interface AccountDeleteConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (replacementAccountId?: string) => void;
  account: Account;
}

interface DeleteAnalysisResult {
  affectedFlowsCount: number;
  isAnalyzing: boolean;
}

const AccountDeleteConfirmDialog: React.FC<AccountDeleteConfirmDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  account,
}) => {
  const { budgetTrackerService } = useApp();
  const [analysis, setAnalysis] = useState<DeleteAnalysisResult>({
    affectedFlowsCount: 0,
    isAnalyzing: true,
  });
  const [isDeleting, setIsDeleting] = useState(false);

  // Analyze impact when dialog opens
  useEffect(() => {
    if (!isOpen || !account) return;

    const analyzeImpact = async () => {
      setAnalysis((prev) => ({ ...prev, isAnalyzing: true }));

      try {
        // Get current values from observables with a 2-second timeout
        const flows = await firstValueFrom(
          budgetTrackerService.flows$.pipe(timeout(2000)),
        ).catch(() => []);

        // Calculate affected flows
        const affectedFlows = (flows || []).filter(
          (flow) => flow.act === account.id,
        );

        setAnalysis({
          affectedFlowsCount: affectedFlows.length,
          isAnalyzing: false,
        });
      } catch (error) {
        console.error('Error analyzing account deletion impact:', error);
        setAnalysis({
          affectedFlowsCount: 0,
          isAnalyzing: false,
        });
      }
    };

    analyzeImpact();
  }, [isOpen, account, budgetTrackerService]);

  // Reset deleting state when dialog closes
  useEffect(() => {
    if (!isOpen) {
      setIsDeleting(false);
    }
  }, [isOpen]);

  const handleConfirm = () => {
    setIsDeleting(true);
    onConfirm();
  };

  if (analysis.isAnalyzing) {
    return (
      <StandardModalLayout
        isOpen={isOpen}
        onClose={onClose}
        title="Delete Account"
        useReadableFonts
      >
        <IonContent>
          <div
            className="ion-padding"
            style={{ textAlign: 'center', paddingTop: '2rem' }}
          >
            <IonSpinner name="crescent" />
            <IonText>
              <p style={{ marginTop: '1rem' }}>Analyzing impact...</p>
            </IonText>
          </div>
        </IonContent>
      </StandardModalLayout>
    );
  }

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={isDeleting ? () => {} : onClose}
      title="Delete Account"
      useReadableFonts
    >
      <IonContent>
        <div className="ion-padding">
          <IonText color="danger">
            <p style={{ marginBottom: '1rem' }}>
              <strong>You are about to delete &quot;{account.nm}&quot;.</strong>
            </p>
          </IonText>

          <IonText>
            <p style={{ marginBottom: '1rem' }}>
              Deleting this account will permanently remove:
            </p>
            <ul style={{ marginBottom: '1rem' }}>
              <li>
                {analysis.affectedFlowsCount} budget flow
                {analysis.affectedFlowsCount !== 1 ? 's' : ''} and schedules
              </li>
              <li>Scheduled events for those flows</li>
              <li>Transaction history for those flows</li>
            </ul>
            <p>
              <strong>This action cannot be undone.</strong>
            </p>
          </IonText>

          <div className="modal-action-buttons">
            <IonButton
              fill="clear"
              color="danger"
              onClick={handleConfirm}
              disabled={isDeleting}
            >
              {isDeleting ? (
                <IonSpinner slot="start" name="crescent" />
              ) : (
                <Icon
                  slot="start"
                  icon="Trash"
                  color="var(--ion-color-danger)"
                />
              )}
              {isDeleting ? 'Deleting...' : 'Delete Account'}
            </IonButton>
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default AccountDeleteConfirmDialog;
