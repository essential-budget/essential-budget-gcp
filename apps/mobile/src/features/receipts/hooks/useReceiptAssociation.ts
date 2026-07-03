/**
 * Receipt -> event itemized association state hook (association plan, slice 5b).
 *
 * Loads the server-computed split PREVIEW for one receipt (how its product lines
 * group into budget Items + open events, with tax/fees allocated and unmapped
 * products flagged) and exposes the CONFIRM commit. The proposal is a derived
 * read off the receipt's lines + the remembered mapping rules, so after the user
 * maps a product (a separate `useProductMappings` mutation) the caller calls
 * `reload` to refetch the recomputed split.
 *
 * Confirm is the money-moving mutation: it flows through `useApiRequest` with
 * `awaitSSEConfirmation` and passes `(opts)` so the correlationId reaches the
 * backend, posts the per-event transactions, and on success refetches the
 * proposal (the involved Items now read `trk: true`). The balance before/after
 * toast is a later slice (7b); here the standard success toast confirms.
 */

import { useCallback, useEffect, useState } from 'react';
import type {
  ProposedAssociation,
  AssociationEventChoice,
  ConfirmAssociationResponse,
  SetProductMapping,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { receiptApiService } from '../services/ReceiptApiService';

export interface UseReceiptAssociation {
  proposal: ProposedAssociation | null;
  /** True only during the FIRST load (a refetch keeps the prior cards visible). */
  loading: boolean;
  error: string | null;
  /**
   * Refetch the split. With `draft` mapping picks, the preview is computed as
   * if they were saved (nothing persists) so edit-mode picks show instantly.
   */
  reload: (draft?: SetProductMapping[]) => Promise<void>;
  /** Commit the split; resolves true on success, false on failure. */
  confirm: (events?: AssociationEventChoice[]) => Promise<boolean>;
}

export function useReceiptAssociation(
  budgetId: string,
  receiptId: string,
): UseReceiptAssociation {
  const { request } = useApiRequest();
  const [proposal, setProposal] = useState<ProposedAssociation | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(
    async (draft?: SetProductMapping[]) => {
      setError(null);
      try {
        const p = await receiptApiService.getProposedAssociation(
          budgetId,
          receiptId,
          draft,
        );
        setProposal(p);
      } catch {
        setError('Could not load the itemized split');
      } finally {
        // Clears the first-load spinner; later refetches leave the cards in place.
        setLoading(false);
      }
    },
    [budgetId, receiptId],
  );

  // Reset to a clean loading state when the receipt id advances on a reused
  // instance, then fetch, so a prior receipt's split never lingers.
  useEffect(() => {
    setProposal(null);
    setLoading(true);
    void reload();
  }, [reload]);

  const confirm = useCallback(
    async (events?: AssociationEventChoice[]): Promise<boolean> => {
      const result = await request<ConfirmAssociationResponse>(
        (opts) =>
          receiptApiService.confirmAssociation(
            budgetId,
            receiptId,
            events,
            opts,
          ),
        {
          context: 'confirm receipt split',
          // The toast mirrors what actually posted: one event reads as a plain add,
          // many as a split (the receipt detail showed "1 events" before this).
          successMessage: (res) =>
            res.posted > 1
              ? `Receipt split across ${res.posted} events`
              : 'Receipt added to your budget',
          awaitSSEConfirmation: true,
        },
      );
      // Refetch the recomputed split (Items now read trk:true and the proposal
      // reads associated:true) BEFORE resolving, so the caller's in-flight state
      // covers the refetch and the button never flashes back to enabled mid-reload.
      if (result.ok) await reload();
      return result.ok;
    },
    [budgetId, receiptId, request, reload],
  );

  return { proposal, loading, error, reload, confirm };
}
