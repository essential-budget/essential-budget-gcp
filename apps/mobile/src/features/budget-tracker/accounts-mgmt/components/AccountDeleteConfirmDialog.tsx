import React, { useState, useEffect } from 'react';
import {
  IonContent,
  IonText,
  IonSelect,
  IonSelectOption,
  IonItem,
  IonLabel,
} from '@ionic/react';
import { firstValueFrom, timeout } from 'rxjs';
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
  affectedItemsCount: number;
  canDeleteWithoutReplacement: boolean;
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
    affectedItemsCount: 0,
    canDeleteWithoutReplacement: true,
    isAnalyzing: true,
  });
  const [availableAccounts, setAvailableAccounts] = useState<Account[]>([]);
  const [selectedReplacementId, setSelectedReplacementId] =
    useState<string>('');

  // Analyze impact when dialog opens
  useEffect(() => {
    if (!isOpen || !account) return;

    console.log('AccountDeleteConfirmDialog: Analyzing account', account);

    const analyzeImpact = async () => {
      setAnalysis((prev) => ({ ...prev, isAnalyzing: true }));

      try {
        // Get current values from observables with a 2-second timeout
        const [items, accounts] = await Promise.all([
          firstValueFrom(budgetTrackerService.items$.pipe(timeout(2000))).catch(
            () => [],
          ),
          firstValueFrom(
            budgetTrackerService.accounts$.pipe(timeout(2000)),
          ).catch(() => []),
        ]);

        // Calculate affected items
        const affectedItems = (items || []).filter(
          (item) => item.act === account.id,
        );
        const affectedItemsCount = affectedItems.length;
        const canDeleteWithoutReplacement = affectedItemsCount === 0;

        // Get replacement accounts
        const replacementOptions = (accounts || []).filter(
          (acc) => acc.id !== account.id,
        );
        setAvailableAccounts(replacementOptions);

        // Auto-select first available account if needed
        if (replacementOptions.length > 0 && !canDeleteWithoutReplacement) {
          setSelectedReplacementId(replacementOptions[0].id);
        }

        setAnalysis({
          affectedItemsCount,
          canDeleteWithoutReplacement,
          isAnalyzing: false,
        });
      } catch (error) {
        console.error('Error analyzing account deletion impact:', error);
        setAnalysis({
          affectedItemsCount: 0,
          canDeleteWithoutReplacement: true,
          isAnalyzing: false,
        });
      }
    };

    analyzeImpact();
  }, [isOpen, account, budgetTrackerService]);

  const handleConfirm = () => {
    if (!analysis.canDeleteWithoutReplacement && !selectedReplacementId) {
      return; // Should not happen due to UI validation
    }

    onConfirm(
      analysis.canDeleteWithoutReplacement ? undefined : selectedReplacementId,
    );
  };

  const canProceed =
    analysis.canDeleteWithoutReplacement || !!selectedReplacementId;

  if (analysis.isAnalyzing) {
    return (
      <StandardModalLayout
        isOpen={isOpen}
        onClose={onClose}
        onSave={handleConfirm}
        title="Delete Account"
        saveButtonText="Delete"
        saveButtonColor="danger"
        isSaving={false}
        isValid={false}
      >
        <IonContent>
          <div className="ion-padding">
            <IonText color="danger">
              <h3>Analyzing account...</h3>
            </IonText>
            <IonText>
              <p>
                Please wait while we analyze the impact of deleting this
                account.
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
      title="Delete Account"
      saveButtonText="Delete"
      saveButtonColor="danger"
      isSaving={false}
      isValid={canProceed}
    >
      <IonContent>
        <div className="ion-padding">
          {/* Warning Header */}
          <IonText color="danger">
            <h3>Are you sure you want to delete "{account.nm}"?</h3>
          </IonText>

          {/* Impact when items exist */}
          {analysis.affectedItemsCount > 0 && (
            <div className="ion-margin-top">
              <IonText color="warning">
                <strong>This will affect:</strong>
              </IonText>
              <ul style={{ margin: '4px 0', paddingLeft: '20px' }}>
                <li>
                  {analysis.affectedItemsCount} item
                  {analysis.affectedItemsCount !== 1 ? 's' : ''} currently using
                  this account
                </li>
                <li>Your planner calculations</li>
              </ul>
            </div>
          )}

          {/* Replacement Selection */}
          {!analysis.canDeleteWithoutReplacement && (
            <div className="ion-margin-top">
              <IonText color="danger">
                <strong>Choose a replacement account:</strong>
              </IonText>
              <IonText>
                <p>
                  Since {analysis.affectedItemsCount} item
                  {analysis.affectedItemsCount !== 1 ? 's' : ''}{' '}
                  {analysis.affectedItemsCount === 1 ? 'uses' : 'use'} this
                  account, please choose where to move{' '}
                  {analysis.affectedItemsCount === 1 ? 'it' : 'them'}.
                </p>
              </IonText>

              <IonItem>
                <IonLabel>Replacement Account</IonLabel>
                <IonSelect
                  value={selectedReplacementId}
                  onIonChange={(e) => setSelectedReplacementId(e.detail.value)}
                  placeholder="Select replacement account"
                >
                  {availableAccounts.map((acc) => (
                    <IonSelectOption key={acc.id} value={acc.id}>
                      {acc.nm}
                    </IonSelectOption>
                  ))}
                </IonSelect>
              </IonItem>

              {!selectedReplacementId && (
                <IonText color="danger">
                  <p>
                    <small>Please select an account to continue.</small>
                  </p>
                </IonText>
              )}
            </div>
          )}

          {/* Final warning */}
          <div className="ion-margin-top">
            <IonText color="medium">
              <p>
                <strong>This action cannot be undone.</strong>
                {!analysis.canDeleteWithoutReplacement &&
                  ` ${analysis.affectedItemsCount === 1 ? 'The' : 'All'} ${analysis.affectedItemsCount} item${analysis.affectedItemsCount !== 1 ? 's' : ''} will be moved to the selected account.`}
              </p>
            </IonText>
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default AccountDeleteConfirmDialog;
