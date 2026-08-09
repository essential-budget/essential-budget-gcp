/**
 * ReceiptSyncPanel - the Receipts page's sync-flow surfaces (v2 Sync engine,
 * slice S7). Renders whatever the shared sync controller
 * (`useReceiptBudgetSync`) says is active; the toolbar's sync button drives
 * the same controller, so the two can never disagree:
 *
 * - CONFIRM: a model-calling sync is about to spend credits (D7) - the cost
 *   is disclosed BEFORE anything is spent, with a plain way out.
 * - RUNNING: a progress strip (the batch-upload strip's pattern) fed by
 *   `receipt-sync` SSE phases; visible to every budget member. The
 *   controller polls the status GET behind it, so a missed terminal event
 *   resolves to the server truth instead of spinning forever.
 * - FAILED: the retryable failure strip (E1); the out-of-credits block
 *   pairs with the "Add 500 AI Credits" purchase surface (D8).
 * - REVIEW: the Build review dialog on a snapshot of the ready proposal.
 */

import React, { useState } from 'react';
import { IonButton, IonNote, IonProgressBar } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { AddAiCreditsModal } from '@/features/credits';
import { ADD_AI_CREDITS_LABEL } from '@my-eb-app/shared';
import type { ReceiptSyncController } from '../hooks/useReceiptBudgetSync';
import BuildReviewModal from './BuildReviewModal';
import './ReceiptSyncPanel.scss';

/** The running strip's phase copy (plain language, no jargon). */
export function syncPhaseLabel(
  phase: 'evidence' | 'model' | 'finalize' | null,
): string {
  switch (phase) {
    case 'evidence':
      return 'Reading your receipts…';
    case 'model':
      return 'Organizing your spending into a budget…';
    case 'finalize':
      return 'Checking the result…';
    default:
      return 'Starting the sync…';
  }
}

interface ReceiptSyncPanelProps {
  budgetId: string;
  sync: ReceiptSyncController;
}

const ReceiptSyncPanel: React.FC<ReceiptSyncPanelProps> = ({
  budgetId,
  sync,
}) => {
  const [showAddCredits, setShowAddCredits] = useState(false);
  const { state } = sync;

  return (
    <>
      {state.kind === 'running' && (
        <div className="receipts-sync-progress" data-testid="sync-progress">
          <IonProgressBar type="indeterminate" />
          <IonNote color="medium">{syncPhaseLabel(state.phase)}</IonNote>
        </div>
      )}

      {state.kind === 'failed' && (
        <div className="receipts-sync-failed" data-testid="sync-failed">
          <IonNote color="medium">{state.error}</IonNote>
          <div className="receipts-sync-failed__actions">
            {state.blocked === 'credits' && (
              <IonButton
                size="small"
                onClick={() => setShowAddCredits(true)}
                data-testid="sync-add-credits"
              >
                {ADD_AI_CREDITS_LABEL}
              </IonButton>
            )}
            <IonButton
              size="small"
              fill="outline"
              onClick={sync.retry}
              data-testid="sync-retry"
            >
              Try Again
            </IonButton>
            <IonButton
              size="small"
              fill="clear"
              onClick={sync.dismiss}
              data-testid="sync-dismiss"
            >
              Dismiss
            </IonButton>
          </div>
        </div>
      )}

      {/* The pre-spend confirm (D7): the ONE place a sync can start an AI
          call, so the cost disclosure can never be skipped. */}
      <StandardModalLayout
        title="Sync with AI"
        isOpen={state.kind === 'confirm'}
        onClose={sync.dismiss}
        className="receipts-sync-confirm"
        useReadableFonts
      >
        <div className="ion-padding receipts-sync-confirm__body">
          <p>
            Your new receipts have stores or products your budget has no rule
            for yet. Syncing sends them to an artificial intelligence model that
            suggests where each belongs. You review every suggestion before
            anything changes.
          </p>
          <p data-testid="sync-confirm-cost">
            This uses up to {state.kind === 'confirm' ? state.estCredits : 0} AI
            credits. Syncing again with nothing new is free.
          </p>
          <div className="modal-action-buttons">
            <IonButton
              onClick={sync.confirmStart}
              data-testid="sync-confirm-start"
            >
              Start Sync
            </IonButton>
          </div>
        </div>
      </StandardModalLayout>

      {state.kind === 'review' && (
        <BuildReviewModal
          isOpen
          onClose={sync.closeReview}
          budgetId={budgetId}
          proposal={state.proposal}
          onApplied={sync.handleApplied}
        />
      )}

      <AddAiCreditsModal
        isOpen={showAddCredits}
        onClose={() => setShowAddCredits(false)}
        message="You're out of AI credits for syncing."
      />
    </>
  );
};

export default ReceiptSyncPanel;
