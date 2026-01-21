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

        // Don't auto-select - let user choose to delete items or reassign them
        setSelectedReplacementId('');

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
    // User can proceed with or without a replacement account
    onConfirm(selectedReplacementId || undefined);
  };

  // Always allow proceeding (deletion is always possible)
  const canProceed = true;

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
          <IonText>
            <p style={{ marginBottom: '1rem' }}>
              Are you sure you want to permanently delete "{account.nm}"?
            </p>
          </IonText>

          {/* Replacement Selection - only show if there are items AND other accounts */}
          {!analysis.canDeleteWithoutReplacement && availableAccounts.length > 0 && (
            <>
              <IonText>
                <p>
                  {analysis.affectedItemsCount} item
                  {analysis.affectedItemsCount !== 1 ? 's' : ''} currently{' '}
                  {analysis.affectedItemsCount === 1 ? 'uses' : 'use'} this
                  account.
                </p>
              </IonText>

              <IonItem>
                <IonLabel>Replacement Account (Optional)</IonLabel>
                <IonSelect
                  value={selectedReplacementId}
                  onIonChange={(e) => setSelectedReplacementId(e.detail.value)}
                  placeholder="Select account"
                  interface="alert"
                  interfaceOptions={{ header: 'Replacement Account' }}
                >
                  {availableAccounts.map((acc) => (
                    <IonSelectOption key={acc.id} value={acc.id}>
                      {acc.nm}
                    </IonSelectOption>
                  ))}
                </IonSelect>
              </IonItem>

              <IonText color="medium">
                <p style={{ fontSize: '0.9rem', marginTop: '0.5rem' }}>
                  {selectedReplacementId
                    ? 'Items will be reassigned to the selected account.'
                    : 'If no replacement is selected, all items will be permanently deleted.'}
                </p>
              </IonText>
            </>
          )}

          {/* Warning when items will be deleted */}
          {!analysis.canDeleteWithoutReplacement && availableAccounts.length === 0 && (
            <IonText color="danger">
              <p style={{ fontSize: '0.9rem', fontWeight: 'bold' }}>
                Warning: {analysis.affectedItemsCount} item
                {analysis.affectedItemsCount !== 1 ? 's' : ''}, along with all
                scheduled events and transaction history, will be permanently
                deleted with this account.
              </p>
            </IonText>
          )}

          {/* Warning when user chooses not to select a replacement */}
          {!analysis.canDeleteWithoutReplacement && availableAccounts.length > 0 && !selectedReplacementId && (
            <IonText color="warning">
              <p style={{ fontSize: '0.9rem', fontWeight: 'bold' }}>
                Warning: {analysis.affectedItemsCount} item
                {analysis.affectedItemsCount !== 1 ? 's' : ''}, along with all
                scheduled events and transaction history, will be permanently
                deleted if you proceed without selecting a replacement.
              </p>
            </IonText>
          )}

          {/* Delete button */}
          <div className="modal-action-buttons">
            <IonButton
              fill="clear"
              color="danger"
              onClick={handleConfirm}
              disabled={!canProceed}
            >
              <Icon slot="start" icon="Trash" color="var(--ion-color-danger)" />
              Delete Account
            </IonButton>
          </div>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default AccountDeleteConfirmDialog;
