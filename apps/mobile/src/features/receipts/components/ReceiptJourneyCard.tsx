/**
 * ReceiptJourneyCard - the D7 journey card at the top of the Receipts page
 * (receipt-first workflow). Receipts-first budgets only; classic budgets and
 * read-only members never see it (a member without edit permission can
 * neither scan nor build, so the card would only be a dead end).
 *
 * One card, three states, all driven by the deterministic proposal payload
 * (`useReceiptBudgetProposal`):
 * - collecting: explains the process and shows progress toward the D8
 *   unlock, with the FIRST unmet dial as the "keep scanning" goal.
 * - ready: the build call to action; opens the Build review (D10).
 * - built: the quiet update state ("your receipts suggest N updates");
 *   hidden entirely when the update diff is empty (nothing changed).
 *
 * The Build review opens on a SNAPSHOT of the payload (`reviewProposal`), so
 * a background refresh mid-review can never wipe the open modal or the
 * user's edits; the apply route re-verifies everything server side. After an
 * apply the card refreshes itself and, having flipped to 'built' with an
 * empty diff, quietly disappears until receipts change again.
 *
 * Refresh triggers mirror the scan-quota line: one load per budget, then
 * reload only when the number of receipts still parsing transitions, plus a
 * reload after every apply.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { IonButton } from '@ionic/react';
import type {
  ApplyReceiptBudgetProposalResult,
  ReceiptBudgetProposal,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { useAppToast } from '@/core/hooks/useAppToast';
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
import BuildReviewModal from './BuildReviewModal';
import './ReceiptJourneyCard.scss';

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

interface ReceiptJourneyCardProps {
  budgetId: string;
  /**
   * Receipts currently parsing in the visible list. Transitions reload the
   * proposal (a settled parse changes progress and amounts), the same rule
   * the scan-quota line uses.
   */
  pendingParseCount: number;
}

const ReceiptJourneyCard: React.FC<ReceiptJourneyCardProps> = ({
  budgetId,
  pendingParseCount,
}) => {
  const budget = useSelectedBudget();
  const { isReadOnly } = useBudgetPermission();
  const { present } = useAppToast();

  // The stale-different-budget guard (budget.id check) mirrors the tab bar:
  // a previously selected budget must never leak its mode across a switch.
  const enabled =
    !!budget &&
    budget.id === budgetId &&
    budget.receiptsFirst === true &&
    !isReadOnly;
  const { proposal, reload } = useReceiptBudgetProposal(budgetId, enabled);

  // The open review works on a snapshot so a background reload (SSE storm,
  // parse settling) can never close the modal or wipe edits mid-review.
  const [reviewProposal, setReviewProposal] =
    useState<ReceiptBudgetProposal | null>(null);

  // Reload when parses enter or settle (P reserves, C/F settle) - identical
  // to the quota-refresh rule on this page.
  const lastPendingCount = useRef<number | null>(null);
  useEffect(() => {
    const previous = lastPendingCount.current;
    lastPendingCount.current = pendingParseCount;
    if (previous === null || previous === pendingParseCount) return;
    if (previous > 0 || pendingParseCount > 0) reload();
  }, [pendingParseCount, reload]);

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

  if (!enabled) return null;

  // Rendered OUTSIDE the card body so a state change that hides the card can
  // never unmount an open review.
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
  if (proposal?.state === 'collecting') {
    card = (
      <section className="receipt-journey-card" data-testid="journey-card">
        <p className="receipt-journey-card__eyebrow">Budget from receipts</p>
        <h2 className="receipt-journey-card__title">Collecting receipts</h2>
        <p className="receipt-journey-card__body">
          Scan receipts as you go. When you have enough, the app builds a budget
          proposal from them.
        </p>
        <p
          className="receipt-journey-card__progress"
          data-testid="journey-progress"
        >
          {collectingProgressLine(proposal.progress)}{' '}
          {collectingGuidanceLine(proposal.progress)}
        </p>
      </section>
    );
  } else if (proposal?.state === 'ready') {
    card = (
      <section className="receipt-journey-card" data-testid="journey-card">
        <p className="receipt-journey-card__eyebrow">Budget from receipts</p>
        <h2 className="receipt-journey-card__title">You&apos;re ready</h2>
        <p className="receipt-journey-card__body">
          Build your budget from your {proposal.progress.receipts} receipt
          {proposal.progress.receipts === 1 ? '' : 's'}. You review and confirm
          everything before anything is created.
        </p>
        <IonButton
          size="small"
          onClick={() => setReviewProposal(proposal)}
          data-testid="journey-build"
        >
          Build My Budget
        </IonButton>
      </section>
    );
  } else if (
    proposal?.state === 'built' &&
    proposal.update &&
    !updateIsEmpty(proposal.update)
  ) {
    card = (
      <section className="receipt-journey-card" data-testid="journey-card">
        <p className="receipt-journey-card__eyebrow">Budget from receipts</p>
        <h2 className="receipt-journey-card__title">
          Budget updates available
        </h2>
        <p className="receipt-journey-card__body">
          {updateSummaryLine(proposal.update)}
        </p>
        <IonButton
          size="small"
          onClick={() => setReviewProposal(proposal)}
          data-testid="journey-review"
        >
          Review Updates
        </IonButton>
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

export default ReceiptJourneyCard;
