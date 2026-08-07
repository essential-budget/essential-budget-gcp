/**
 * SetupBuildCard - Setup's permanent quiet card for receipts-first budgets
 * (receipt-first workflow, D6).
 *
 * Rendered at the top of every Setup segment page (Accounts, Categories,
 * Flows: the three faces of the one Setup surface), receipts-first budgets
 * with edit permission only. Classic budgets and read-only members never see
 * it and never fetch.
 *
 * D6 prompt discipline, exactly once per milestone and never on a timer:
 * - **First entry auto-open.** Entering Setup while the proposal is 'ready'
 *   (structure empty AND the unlock met, decided server side) opens the
 *   Build review directly, ONCE per budget per device (the persisted
 *   auto-open marker). Cancel lands in normal manual Setup; after that the
 *   quiet card is the only prompt, forever.
 * - **The permanent card.** "Build from receipts" before the budget is
 *   built (with unlock progress while collecting), "Update from your
 *   receipts" once built. It never disappears (unlike the D7 journey card,
 *   which hides on an empty diff): Setup is where budget structure lives,
 *   so the card is the fixed home of the receipts entry point.
 * - **The change badge.** Shown only when new receipts have arrived since
 *   the last build/review (the last-reviewed marker, recorded whenever the
 *   Build review opens, from any surface) AND the diff is non-empty.
 *
 * Shares everything with the Receipts journey card: the proposal hook, the
 * copy helpers, the Build review (opened on a snapshot, rendered outside
 * the card body), and the journey card family's stylesheet.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { IonButton } from '@ionic/react';
import type {
  ApplyReceiptBudgetProposalResult,
  ReceiptBudgetProposal,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { useAppToast } from '@/core/hooks/useAppToast';
import ScalableBadge from '@/core/components/ScalableBadge/ScalableBadge';
import { useSelectedBudget } from '@/features/budget-tracker/hooks/useSelectedBudget';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';
import { useReceiptBudgetProposal } from '../hooks/useReceiptBudgetProposal';
import {
  applyResultToastMessage,
  collectingGuidanceLine,
  collectingProgressLine,
  updateIsEmpty,
  updateSummaryLine,
} from '../utils/proposalCopy';
import {
  hasAutoOpenedBuildReview,
  hasNewReceiptsSinceReview,
  recordBuildReviewAutoOpened,
} from '../utils/buildReviewMarkers';
import BuildReviewModal from './BuildReviewModal';
import './ReceiptJourneyCard.scss';
import './SetupBuildCard.scss';

interface SetupBuildCardProps {
  budgetId: string;
}

const SetupBuildCard: React.FC<SetupBuildCardProps> = ({ budgetId }) => {
  const budget = useSelectedBudget();
  const { isReadOnly } = useBudgetPermission();
  const { present } = useAppToast();

  // Same gate as the journey card: the hydrated selected budget must match
  // the route budget (a stale previous selection never leaks its mode), be
  // receipts-first, and the member must be able to edit.
  const enabled =
    !!budget &&
    budget.id === budgetId &&
    budget.receiptsFirst === true &&
    !isReadOnly;
  const { proposal, reload } = useReceiptBudgetProposal(budgetId, enabled);

  // The open review works on a snapshot so a background reload can never
  // close the modal or wipe edits mid-review.
  const [reviewProposal, setReviewProposal] =
    useState<ReceiptBudgetProposal | null>(null);

  // D6 first-entry auto-open: 'ready' means the structure is empty AND the
  // unlock is met (decided server side). Fires at most once per budget per
  // device; canceling leaves the user in normal manual Setup, and only the
  // quiet card remains from then on.
  useEffect(() => {
    if (!enabled || proposal?.state !== 'ready') return;
    if (hasAutoOpenedBuildReview(budgetId)) return;
    recordBuildReviewAutoOpened(budgetId);
    setReviewProposal(proposal);
  }, [enabled, proposal, budgetId]);

  const closeReview = useCallback(() => setReviewProposal(null), []);

  const handleApplied = useCallback(
    (result: ApplyReceiptBudgetProposalResult) => {
      present({
        message: applyResultToastMessage(
          reviewProposal?.state === 'ready',
          result,
        ),
        duration: 6000,
      });
      reload();
    },
    [present, reload, reviewProposal],
  );

  if (!enabled || !proposal) return null;

  // Rendered OUTSIDE the card body so a state change can never unmount an
  // open review.
  const reviewModal = reviewProposal ? (
    <BuildReviewModal
      isOpen
      onClose={closeReview}
      budgetId={budgetId}
      proposal={reviewProposal}
      onApplied={handleApplied}
    />
  ) : null;

  let card: React.ReactNode = null;
  if (proposal.state === 'collecting') {
    card = (
      <section
        className="receipt-journey-card setup-build-card"
        data-testid="setup-build-card"
      >
        <p className="receipt-journey-card__eyebrow">Budget from receipts</p>
        <h2 className="receipt-journey-card__title">Build from receipts</h2>
        <p className="receipt-journey-card__body">
          Keep scanning receipts on the Receipts tab. When you have enough, the
          app proposes a budget you can build from here.
        </p>
        <p
          className="receipt-journey-card__progress"
          data-testid="setup-build-progress"
        >
          {collectingProgressLine(proposal.progress)}{' '}
          {collectingGuidanceLine(proposal.progress)}
        </p>
      </section>
    );
  } else if (proposal.state === 'ready') {
    card = (
      <section
        className="receipt-journey-card setup-build-card"
        data-testid="setup-build-card"
      >
        <p className="receipt-journey-card__eyebrow">Budget from receipts</p>
        <h2 className="receipt-journey-card__title">Build from receipts</h2>
        <p className="receipt-journey-card__body">
          Build your budget from your {proposal.progress.receipts} receipt
          {proposal.progress.receipts === 1 ? '' : 's'}. You review and confirm
          everything before anything is created.
        </p>
        <IonButton
          size="small"
          onClick={() => setReviewProposal(proposal)}
          data-testid="setup-build"
        >
          Build My Budget
        </IonButton>
      </section>
    );
  } else {
    // 'built': the permanent update state. The badge appears only when new
    // receipts have arrived since the last build/review AND the diff has
    // something to show; the card itself never disappears.
    const hasUpdates = !updateIsEmpty(proposal.update);
    const showBadge =
      hasUpdates &&
      hasNewReceiptsSinceReview(budgetId, proposal.progress.receipts);
    card = (
      <section
        className="receipt-journey-card setup-build-card"
        data-testid="setup-build-card"
      >
        <p className="receipt-journey-card__eyebrow">Budget from receipts</p>
        <div className="setup-build-card__title-row">
          <h2 className="receipt-journey-card__title">
            Update from your receipts
          </h2>
          {showBadge && (
            <ScalableBadge className="setup-build-card__badge" color="primary">
              New receipts
            </ScalableBadge>
          )}
        </div>
        {hasUpdates && proposal.update ? (
          <>
            <p className="receipt-journey-card__body">
              {updateSummaryLine(proposal.update)}
            </p>
            <IonButton
              size="small"
              onClick={() => setReviewProposal(proposal)}
              data-testid="setup-review"
            >
              Review Updates
            </IonButton>
          </>
        ) : (
          <p className="receipt-journey-card__body">
            Your budget matches your receipts. Keep scanning; new suggestions
            appear here when your receipts change.
          </p>
        )}
      </section>
    );
  }

  return (
    <>
      {card}
      {reviewModal}
    </>
  );
};

export default SetupBuildCard;
