import type { ReconciliationMode } from '../hooks/useReconciliation';

/**
 * Decide whether the Reconciliation dialog has enough input to proceed.
 *
 * `canPullFromBank` means the bank is genuinely usable right now: the budget
 * has Plaid lineage, at least one account is still linked, AND the user has a
 * subscription (the bank pull is the premium part, not the matching).
 *
 * When it is false the dialog falls back to file upload, which covers three
 * cases that must all keep working: a budget that never had a bank, one whose
 * accounts have all been unlinked, and one whose owner has let their
 * subscription lapse.
 */
export function getInputReady(
  mode: ReconciliationMode,
  effectiveUseIntegratedAI: boolean,
  canPullFromBank: boolean,
  transactionText: string,
  fileNames: string[],
  accountNames: Record<string, string>,
): boolean {
  if (mode === 'compare-budget' && canPullFromBank && effectiveUseIntegratedAI)
    return true;
  if (canPullFromBank) return !!effectiveUseIntegratedAI;
  const allFilesNamed = fileNames.every((f) => accountNames[f]?.trim());
  return !!(transactionText.trim() && allFilesNamed);
}
