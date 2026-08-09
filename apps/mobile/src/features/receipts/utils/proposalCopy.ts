/**
 * Shared Sync proposal copy helpers (v2 Sync engine, slice S7).
 *
 * The Receipts page's sync states and the Build review dialog describe the
 * SAME proposal payload, so the sentences they share live in one place. All
 * cadence-aware lines read off one period-noun vocabulary so a weekly flow
 * never says "months".
 */

import { NumberUtils } from '@/core/utils/NumberUtils';
import type {
  ApplyReceiptSyncProposalResult,
  BuildCadence,
  ReceiptSyncProposal,
  SyncFlowBasis,
  SyncFlowHistoryPreview,
} from '@my-eb-app/shared/schemas/budget-tracker';

// --- cadence vocabulary ------------------------------------------------------

/** "each week" / "each month" / "every 3 months" / "each year". */
export function cadenceEveryLabel(cadence: BuildCadence): string {
  switch (cadence) {
    case 'weekly':
      return 'each week';
    case 'monthly':
      return 'each month';
    case 'quarterly':
      return 'every 3 months';
    case 'yearly':
      return 'each year';
  }
}

/** The period noun for cadence-aware sentences ("week", "month", ...). */
export function cadencePeriodNoun(cadence: BuildCadence): string {
  switch (cadence) {
    case 'weekly':
      return 'week';
    case 'monthly':
      return 'month';
    case 'quarterly':
      return 'quarter';
    case 'yearly':
      return 'year';
  }
}

const plural = (n: number, noun: string): string =>
  `${n} ${noun}${n === 1 ? '' : 's'}`;

// --- per-row disclosures -----------------------------------------------------

/**
 * The per-row basis disclosure: every amount says what fed it, and an early
 * estimate says so (the honesty pattern the deterministic engine used). E6:
 * 'variable' averages the covered trailing periods; 'fixed' takes the most
 * recent full period; no full period = the observed spend, never scaled.
 */
export function describeSyncBasis(
  cadence: BuildCadence,
  amountBasis: 'fixed' | 'variable',
  basis: SyncFlowBasis,
): string {
  const receipts = plural(basis.receipts, 'receipt');
  const noun = cadencePeriodNoun(cadence);
  if (basis.coveredPeriods === 0) {
    return `Early estimate from ${receipts}: what you actually spent, since your receipts do not cover a full ${noun} yet.`;
  }
  if (amountBasis === 'fixed') {
    return `From ${receipts}. The amount is the most recent full ${noun}.`;
  }
  return `From ${receipts}. The amount is the average of the last ${plural(
    basis.coveredPeriods,
    `full ${noun}`,
  )}.`;
}

/**
 * The backdate/History preview line (E5/E7): computed server side with the
 * apply's own grid, so this sentence can never promise different history
 * than the apply writes. Empty when nothing will be backfilled.
 */
export function describeHistoryPreview(
  cadence: BuildCadence,
  history: SyncFlowHistoryPreview,
): string | null {
  if (history.resolvedPeriods === 0) return null;
  const noun = cadencePeriodNoun(cadence);
  return `${plural(history.resolvedPeriods, `past ${noun}`)} of receipts will be added to History.`;
}

/** The obsolete row's disclosure (E9): cadence-aware quiet time. */
export function describeQuietPeriods(
  cadence: BuildCadence,
  quietPeriods: number,
  lastReceiptDate: string,
): string {
  return `No receipts in its last ${plural(
    quietPeriods,
    cadencePeriodNoun(cadence),
  )} (last one ${lastReceiptDate}).`;
}

// --- proposal-level helpers --------------------------------------------------

/**
 * Nothing to review at all: no new flows/rules/categories AND an empty
 * update diff - the budget already matches the receipts, so the sync flow
 * says so instead of opening an empty dialog.
 */
export function syncProposalIsEmpty(proposal: ReceiptSyncProposal): boolean {
  return (
    proposal.newCategories.length === 0 &&
    proposal.flows.length === 0 &&
    proposal.rules.length === 0 &&
    proposal.update.amountRevisions.length === 0 &&
    proposal.update.obsoleteFlows.length === 0
  );
}

// --- after-apply toast -------------------------------------------------------

/**
 * The after-apply toast, shared by every surface that hosts the Build
 * review, so the outcome reads identically no matter where the user applied
 * from. Names what actually happened (created / updated / removed / History)
 * and surfaces skips honestly, never dropping them.
 */
export function syncApplyToastMessage(
  result: ApplyReceiptSyncProposalResult,
): string {
  const parts: string[] = [];
  const created = result.createdFlows + result.adoptedFlows;
  if (created > 0) parts.push(`${plural(created, 'budget line')} added`);
  if (result.revisedFlows > 0) {
    parts.push(`${plural(result.revisedFlows, 'amount')} updated`);
  }
  if (result.removedFlows > 0) {
    parts.push(`${plural(result.removedFlows, 'planned amount')} removed`);
  }
  if (result.backfill.resolvedPeriods > 0) {
    parts.push(
      `${plural(result.backfill.resolvedPeriods, 'past period')} added to History`,
    );
  }
  const skippedNote =
    result.skipped.length > 0
      ? ` ${plural(result.skipped.length, 'suggestion')} needed no change.`
      : '';
  if (parts.length === 0) {
    return `Your budget was updated from your receipts.${skippedNote}`;
  }
  const summary = parts.join(', ');
  return created > 0
    ? `Your budget was built from your receipts: ${summary}. See it on the Setup and Planner tabs.${skippedNote}`
    : `Your budget was updated from your receipts: ${summary}.${skippedNote}`;
}

// --- amounts -----------------------------------------------------------------

/**
 * Parse a currency text field to integer cents, or null when empty/invalid.
 * All validation flows through the shared NumberUtils (no hand-rolled money
 * math).
 */
export function amountCentsFromText(
  text: string,
  currency: string,
): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    if (NumberUtils.validateCurrency(trimmed, currency)) return null;
    return NumberUtils.currencyToMinorUnits(trimmed, currency);
  } catch {
    // An unknown currency code (a malformed payload) must read as "not a
    // valid amount", never crash the validity computation.
    return null;
  }
}
