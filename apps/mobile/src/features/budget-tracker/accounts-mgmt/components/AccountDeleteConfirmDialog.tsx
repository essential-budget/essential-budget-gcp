import React, { useState, useEffect } from 'react';
import {
  IonContent,
  IonText,
  IonButton,
  IonSpinner,
  IonItem,
  IonSelect,
  IonSelectOption,
} from '@ionic/react';
import { firstValueFrom, timeout } from 'rxjs';
import { Icon } from '@/core/components/Icon';
import FieldLabel from '@/core/components/FieldLabel';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { useApp } from '@/core/features/app/contexts/AppContext';
import type { Account } from '@my-eb-app/shared/types/budget-tracker';

/** Sentinel for "delete the flows too", which is not an account id. */
const DELETE_FLOWS = '__delete__';

interface AccountDeleteConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (replacementAccountId?: string) => void;
  account: Account;
}

interface DeleteAnalysisResult {
  affectedFlowsCount: number;
  /** Other accounts in this budget, any of which can adopt the flows. */
  replacementOptions: Account[];
  isAnalyzing: boolean;
  /** The flow list never arrived, so the impact count is unknown. Reporting 0
   * here would be a false reassurance immediately before an irreversible
   * delete: the backend still removes every flow on the account. */
  failed: boolean;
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
    replacementOptions: [],
    isAnalyzing: true,
    failed: false,
  });
  const [isDeleting, setIsDeleting] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  /**
   * Which account adopts the affected flows, or DELETE_FLOWS to remove them.
   * Seeded to the first other account once the analysis lands: moving the
   * flows is recoverable, deleting them is not, so the safe option is the one
   * that must not require a decision to reach.
   */
  const [replacementChoice, setReplacementChoice] = useState<string>('');

  // Analyze impact when dialog opens
  useEffect(() => {
    if (!isOpen || !account) return;

    const analyzeImpact = async () => {
      setAnalysis((prev) => ({ ...prev, isAnalyzing: true, failed: false }));

      try {
        // Get current values from observables with a 2-second timeout
        const flows = await firstValueFrom(
          budgetTrackerService.flows$.pipe(timeout(2000)),
        );

        // Calculate affected flows. The backend deletes flows that either
        // pay FROM this account or transfer TO it
        // (flow.repository deleteByAccountId: account_id = X OR
        // transfer_to_account_id = X), so counting only `act` under-reported
        // the damage on transfer flows pointing at this account.
        const affectedFlows = (flows || []).filter(
          (flow) => flow.act === account.id || flow.xfr === account.id,
        );

        // The accounts the flows could move to instead of being deleted.
        // Read SEPARATELY and fail soft: the flow count is safety-critical and
        // must fail closed (see the catch below), but the replacement list is
        // an affordance. Losing it should degrade the dialog to its previous
        // delete-only form, not block the user from deleting at all.
        let replacementOptions: Account[] = [];
        try {
          const allAccounts = await firstValueFrom(
            budgetTrackerService.accounts$.pipe(timeout(2000)),
          );
          replacementOptions = (allAccounts || []).filter(
            (candidate) => candidate.id !== account.id,
          );
        } catch (error) {
          console.error('Could not load replacement accounts:', error);
        }

        setAnalysis({
          affectedFlowsCount: affectedFlows.length,
          replacementOptions,
          isAnalyzing: false,
          failed: false,
        });
        setReplacementChoice(replacementOptions[0]?.id ?? DELETE_FLOWS);
      } catch (error) {
        // Timed out or errored. Surface it: falling back to 0 would tell the
        // user nothing is at stake right before an irreversible delete.
        console.error('Error analyzing account deletion impact:', error);
        setAnalysis({
          affectedFlowsCount: 0,
          replacementOptions: [],
          isAnalyzing: false,
          failed: true,
        });
      }
    };

    analyzeImpact();
  }, [isOpen, account, budgetTrackerService, retryCount]);

  // Reset deleting state when dialog closes
  useEffect(() => {
    if (!isOpen) {
      setIsDeleting(false);
    }
  }, [isOpen]);

  // Offered only when there is something to save and somewhere to put it.
  const canOfferReplacement =
    analysis.affectedFlowsCount > 0 && analysis.replacementOptions.length > 0;
  const movingFlows = canOfferReplacement && replacementChoice !== DELETE_FLOWS;

  const handleConfirm = () => {
    setIsDeleting(true);
    // The backend deletes every flow on the account when no replacement is
    // given, and re-points them when one is, so this argument is the whole
    // difference between losing the flows and keeping them.
    onConfirm(movingFlows ? replacementChoice : undefined);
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

  if (analysis.failed) {
    return (
      <StandardModalLayout
        isOpen={isOpen}
        onClose={onClose}
        title="Delete Account"
        useReadableFonts
      >
        <IonContent>
          <div className="ion-padding">
            <IonText>
              <p style={{ marginBottom: '1rem' }}>
                <strong>
                  We could not check what deleting &quot;{account.nm}&quot;
                  would remove.
                </strong>
              </p>
              <p style={{ marginBottom: '1rem' }}>
                Deleting this account also deletes every budget flow that uses
                it, so it is not safe to continue without that list. Check your
                connection and try again.
              </p>
            </IonText>

            <div className="modal-action-buttons">
              <IonButton
                fill="clear"
                onClick={() => setRetryCount((count) => count + 1)}
              >
                Try Again
              </IonButton>
            </div>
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

          {canOfferReplacement ? (
            <>
              <IonText>
                <p style={{ marginBottom: '1rem' }}>
                  {analysis.affectedFlowsCount} budget flow
                  {analysis.affectedFlowsCount !== 1 ? 's' : ''} use
                  {analysis.affectedFlowsCount === 1 ? 's' : ''} this account.
                  Choose what happens to them.
                </p>
              </IonText>

              <IonItem lines="none">
                <div style={{ width: '100%' }}>
                  <FieldLabel label="Those flows" />
                  <IonSelect
                    value={replacementChoice}
                    interface="alert"
                    interfaceOptions={{ header: 'Those flows' }}
                    aria-label="What happens to those flows"
                    disabled={isDeleting}
                    onIonChange={(e) =>
                      setReplacementChoice(e.detail.value as string)
                    }
                  >
                    {analysis.replacementOptions.map((option) => (
                      <IonSelectOption key={option.id} value={option.id}>
                        {`Move them to ${option.nm}`}
                      </IonSelectOption>
                    ))}
                    <IonSelectOption value={DELETE_FLOWS}>
                      Delete them too
                    </IonSelectOption>
                  </IonSelect>
                </div>
              </IonItem>

              <IonText>
                {movingFlows ? (
                  <p style={{ margin: '1rem 0' }}>
                    The flows, their schedules and their history are kept and
                    will use the account you picked.
                  </p>
                ) : (
                  <p style={{ margin: '1rem 0' }}>
                    Those flows, their scheduled events and their transaction
                    history are permanently removed.{' '}
                    <strong>This cannot be undone.</strong>
                  </p>
                )}
              </IonText>
            </>
          ) : (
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
          )}

          <div className="modal-action-buttons">
            <IonButton
              fill="clear"
              color={movingFlows ? 'primary' : 'danger'}
              onClick={handleConfirm}
              disabled={isDeleting}
            >
              {isDeleting ? (
                <IonSpinner slot="start" name="crescent" />
              ) : (
                <Icon
                  slot="start"
                  icon="Trash"
                  color={
                    movingFlows
                      ? 'var(--ion-color-primary)'
                      : 'var(--ion-color-danger)'
                  }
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
