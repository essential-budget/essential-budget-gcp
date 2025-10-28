import React, { useState, useEffect } from 'react';
import {
  IonContent,
  IonText,
  IonSelect,
  IonSelectOption,
  IonItem,
  IonLabel,
  IonButton,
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
        title="Delete Account"
      >
        <IonContent>
          <div className="ion-padding">
            <IonText>
              <p>
                Please wait while we analyze the impact of deleting this
                account...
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
      title="Delete Account"
    >
      <IonContent>
        <div className="ion-padding">
          {/* Warning */}
          <IonText color="danger">
            <p style={{ marginBottom: '1rem' }}>
              Are you sure you want to permanently delete "{account.nm}"?
            </p>
          </IonText>

          {/* Replacement Selection */}
          {!analysis.canDeleteWithoutReplacement && (
            <>
              <IonText>
                <p>
                  {analysis.affectedItemsCount} item
                  {analysis.affectedItemsCount !== 1 ? 's' : ''} currently{' '}
                  {analysis.affectedItemsCount === 1 ? 'uses' : 'use'} this
                  account. Choose a replacement account:
                </p>
              </IonText>

              <IonItem>
                <IonLabel>Replacement Account</IonLabel>
                <IonSelect
                  value={selectedReplacementId}
                  onIonChange={(e) => setSelectedReplacementId(e.detail.value)}
                  placeholder="Select account"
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
                  <p style={{ fontSize: '0.9rem', marginTop: '0.5rem' }}>
                    Please select a replacement account.
                  </p>
                </IonText>
              )}
            </>
          )}

          {/* Delete button */}
          <div style={{ marginTop: '2rem' }}>
            <IonButton
              expand="block"
              className="responsive-button"
              color="danger"
              onClick={handleConfirm}
              disabled={!canProceed}
            >
              Confirm Delete
            </IonButton>
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default AccountDeleteConfirmDialog;
