/**
 * Shared proposal copy helpers (receipt-first workflow, D6/D7).
 *
 * The Receipts journey card and Setup's build card describe the SAME
 * proposal payload, so their copy comes from one place: progress lines, the
 * first-unmet-dial guidance (D8 order), the update-diff summary, and the
 * after-apply toast. Numbers always come from the shared `RECEIPT_BUILD_*`
 * dials so the copy states the live thresholds.
 */

import {
  RECEIPT_BUILD_DEPT_MIN_RECEIPTS,
  RECEIPT_BUILD_MIN_DEPARTMENTS,
  RECEIPT_BUILD_MIN_RECEIPTS,
  RECEIPT_BUILD_MIN_SPAN_DAYS,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type {
  ApplyReceiptBudgetProposalResult,
  BuildProgress,
  ProposalUpdate,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { describeSpan } from './spanCopy';

/** "8 receipts across 12 days." - the observed progress. */
export function collectingProgressLine(progress: BuildProgress): string {
  if (progress.receipts === 0) return 'No receipts yet.';
  const receipts = `${progress.receipts} receipt${
    progress.receipts === 1 ? '' : 's'
  }`;
  return `${receipts} across ${describeSpan(progress.spanDays)}.`;
}

/**
 * The "keep scanning" goal: the FIRST unmet D8 dial, in unlock order (span,
 * then count, then departments).
 */
export function collectingGuidanceLine(progress: BuildProgress): string {
  const lead = progress.receipts === 0 ? 'Start scanning:' : 'Keep scanning:';
  let goal: string;
  if (progress.spanDays < RECEIPT_BUILD_MIN_SPAN_DAYS) {
    goal = `your receipts cover ${describeSpan(RECEIPT_BUILD_MIN_SPAN_DAYS)}`;
  } else if (progress.receipts < RECEIPT_BUILD_MIN_RECEIPTS) {
    goal = `you have ${RECEIPT_BUILD_MIN_RECEIPTS} receipts`;
  } else {
    goal =
      `${RECEIPT_BUILD_MIN_DEPARTMENTS} departments, like Produce or ` +
      `Household, each have ${RECEIPT_BUILD_DEPT_MIN_RECEIPTS} or more receipts`;
  }
  return `${lead} your budget proposal unlocks once ${goal}.`;
}

/** "Your receipts suggest 2 new categories and 1 amount update ..." */
export function updateSummaryLine(update: ProposalUpdate): string {
  const parts: string[] = [];
  const categories = update.newCategories.length;
  const revisions = update.amountRevisions.length;
  if (categories > 0) {
    parts.push(`${categories} new categor${categories === 1 ? 'y' : 'ies'}`);
  }
  if (revisions > 0) {
    parts.push(`${revisions} amount update${revisions === 1 ? '' : 's'}`);
  }
  return `Your receipts suggest ${parts.join(' and ')} for your budget.`;
}

/** The built-state diff is empty: nothing changed (D7 hides, D6 goes quiet). */
export function updateIsEmpty(update: ProposalUpdate | null): boolean {
  return (
    !update ||
    (update.newCategories.length === 0 && update.amountRevisions.length === 0)
  );
}

/**
 * The after-apply toast, shared by every surface that hosts the Build
 * review, so the outcome reads identically no matter where the user applied
 * from. Skips are surfaced honestly, never dropped.
 */
export function applyResultToastMessage(
  wasInitialBuild: boolean,
  result: ApplyReceiptBudgetProposalResult,
): string {
  const skippedNote =
    result.skipped.length > 0
      ? ` ${result.skipped.length} suggestion${
          result.skipped.length === 1 ? '' : 's'
        } needed no change.`
      : '';
  return wasInitialBuild
    ? `Your budget was built from your receipts. See it on the Setup and Planner tabs.${skippedNote}`
    : `Your budget was updated from your receipts.${skippedNote}`;
}
