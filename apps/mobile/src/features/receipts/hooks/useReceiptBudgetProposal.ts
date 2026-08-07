/**
 * useReceiptBudgetProposal - the deterministic budget-proposal payload for a
 * receipts-first budget (receipt-first workflow, D7-D10).
 *
 * Loads GET /api/budgets/:budgetId/receipts/budget-proposal once per budget
 * while `enabled`, and exposes `reload` for consumers that know receipts
 * changed (a parse settled, an apply landed). Shared by the Receipts journey
 * card (slice 7) and Setup's build card (slice 8) so both surfaces read the
 * one payload the same way.
 *
 * A failed load resolves to null (the consumers are progressive surfaces
 * that quietly hide, mirroring the scan-quota line); the next reload retries.
 * A monotonic request token drops stale responses so an old reply can never
 * clobber a newer one after a reload or a budget switch.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReceiptBudgetProposal } from '@my-eb-app/shared/schemas/budget-tracker';
import { receiptApiService } from '../services/ReceiptApiService';

export interface UseReceiptBudgetProposalReturn {
  /** The latest payload, or null while loading / after a failed load. */
  proposal: ReceiptBudgetProposal | null;
  /** Re-fetch (e.g. after a parse settles or an apply lands). */
  reload: () => void;
}

export function useReceiptBudgetProposal(
  budgetId: string,
  enabled: boolean,
): UseReceiptBudgetProposalReturn {
  const [proposal, setProposal] = useState<ReceiptBudgetProposal | null>(null);
  const requestSeq = useRef(0);

  const reload = useCallback(() => {
    if (!enabled) return;
    const seq = ++requestSeq.current;
    void receiptApiService
      .getBudgetProposal(budgetId)
      .then((payload) => {
        if (seq === requestSeq.current) setProposal(payload);
      })
      .catch(() => {
        if (seq === requestSeq.current) setProposal(null);
      });
  }, [budgetId, enabled]);

  // Load on mount and whenever the budget or the enabled gate changes; clear
  // immediately on change so a previous budget's payload never lingers.
  useEffect(() => {
    setProposal(null);
    reload();
    return () => {
      // Invalidate in-flight responses on unmount / dependency change.
      requestSeq.current += 1;
    };
  }, [reload]);

  return { proposal, reload };
}
