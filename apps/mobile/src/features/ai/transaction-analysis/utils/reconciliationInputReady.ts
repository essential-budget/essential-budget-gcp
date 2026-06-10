import type { ReconciliationMode } from '../hooks/useReconciliation';

/**
 * Decide whether the Reconciliation dialog has enough input to proceed.
 *
 * `isLinkedPlaidBudget` represents the *live* Plaid state — both lineage (`budgets.plaid` is true)
 * AND at least one currently linked Plaid account. After every Plaid account is unlinked,
 * `isLinkedPlaidBudget` flips to false even though `budgets.plaid` stays true forever (it's monotonic).
 * That's intentional: the file-upload flow then takes over so the dialog still works.
 */
export function getInputReady(
  mode: ReconciliationMode,
  effectiveUseIntegratedAI: boolean,
  isLinkedPlaidBudget: boolean,
  transactionText: string,
  fileNames: string[],
  accountNames: Record<string, string>,
): boolean {
  if (
    mode === 'compare-budget' &&
    isLinkedPlaidBudget &&
    effectiveUseIntegratedAI
  )
    return true;
  if (isLinkedPlaidBudget) return !!effectiveUseIntegratedAI;
  const allFilesNamed = fileNames.every((f) => accountNames[f]?.trim());
  return !!(transactionText.trim() && allFilesNamed);
}
