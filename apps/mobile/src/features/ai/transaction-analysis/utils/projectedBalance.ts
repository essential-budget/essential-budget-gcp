/**
 * Helpers for the Auto-Resolve Events review screen's "projected balance"
 * preview. Extracted from MatchReviewModal so the math can be unit-tested
 * separately from the React tree.
 */

export interface MatchAmount {
  transaction?: { amount?: number };
}

export interface ExistingTransaction {
  amount: number;
}

export interface TrackingGroupTotals {
  newAbsSum: number;
  newSignedSum: number;
  existingAbsSum: number;
  existingSignedSum: number;
  totalAbs: number;
  budgetAmount: number;
  willResolve: boolean;
  progressPercentage: number;
}

/**
 * Aggregate signed and absolute sums for a tracking-item match group:
 *   - new transactions = those the user just selected from the match list
 *   - existing transactions = those already attached to the item event's
 *     change record (i.e. previously confirmed against this period)
 *
 * `willResolve` is true when total absolute spend is at or above the budget,
 * regardless of sign. `progressPercentage` is the same comparison expressed
 * as a percent for the progress bar.
 */
export function calculateTrackingGroupTotals(
  selectedMatches: MatchAmount[],
  existingTransactions: ExistingTransaction[],
  eventBudgetAmount: number,
): TrackingGroupTotals {
  let newSignedSum = 0;
  let newAbsSum = 0;
  for (const match of selectedMatches) {
    const amt = match.transaction?.amount;
    if (typeof amt === 'number') {
      newSignedSum += amt;
      newAbsSum += Math.abs(amt);
    }
  }

  let existingSignedSum = 0;
  let existingAbsSum = 0;
  for (const tx of existingTransactions) {
    existingSignedSum += tx.amount;
    existingAbsSum += Math.abs(tx.amount);
  }

  const totalAbs = newAbsSum + existingAbsSum;
  const budgetAmount = Math.abs(eventBudgetAmount);
  const willResolve = totalAbs >= budgetAmount;
  const progressPercentage =
    budgetAmount !== 0 ? (totalAbs / budgetAmount) * 100 : 0;

  return {
    newAbsSum,
    newSignedSum,
    existingAbsSum,
    existingSignedSum,
    totalAbs,
    budgetAmount,
    willResolve,
    progressPercentage,
  };
}
