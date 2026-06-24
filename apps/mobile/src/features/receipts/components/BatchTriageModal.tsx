/**
 * Bulk-backfill triage screen (Plan 3 section 5, phase B-2).
 *
 * After a backfill upload, review effort is proportional to exceptions, not
 * volume: Saved is informational, while Needs review / Duplicates / Failed
 * are worklists with bulk actions. Batch receipts are suppressed from
 * per-entity SSE (excessive tier), so this screen owns its data: it polls
 * the authoritative batch-status endpoint while anything is still parsing
 * and refetches after every action, rather than awaiting SSE confirmation.
 *
 * The "Matched events / Link N receipts" group (Plan 3 B-3) runs the v1
 * suggestion engine per unlinked parsed receipt and links the accepted
 * matches in one atomic bulk-attach. It is fetched on demand once parsing
 * settles (suggestions are far heavier than the status counts), not on the
 * poll.
 */

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  IonButton,
  IonCheckbox,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonSpinner,
} from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import type { Receipt } from '@my-eb-app/shared/schemas/budget-tracker';
import {
  receiptApiService,
  type ReceiptBatchState,
  type ReceiptMatchCandidate,
} from '../services/ReceiptApiService';
import {
  defaultSelectedMatchIds,
  groupBatchReceipts,
} from '../utils/batchTriage';
import { formatCents } from './ItemizeReceiptDialog';
import ReceiptReviewModal from './ReceiptReviewModal';
import '../receipts.scss';

interface BatchTriageModalProps {
  isOpen: boolean;
  onClose: () => void;
  budgetId: string;
  batchId: string;
}

/** Authoritative status poll cadence while the batch is still parsing.
 * Batch progress SSE is lossy by design; this is the backstop. */
const TRIAGE_POLL_MS = 2500;

function receiptLabel(r: Receipt): string {
  const merchant = r.mer ?? 'Unknown merchant';
  const total = r.tot !== undefined ? ` · ${formatCents(r.tot)}` : '';
  return `${merchant}${total}`;
}

const BatchTriageModal: React.FC<BatchTriageModalProps> = ({
  isOpen,
  onClose,
  budgetId,
  batchId,
}) => {
  const { request } = useApiRequest();
  const [status, setStatus] = useState<ReceiptBatchState | null>(null);
  // Snapshot of needs-review ids captured when "Review" is tapped, stepped
  // through one modal at a time.
  const [reviewQueue, setReviewQueue] = useState<string[]>([]);
  const [reviewIdx, setReviewIdx] = useState(0);

  const refetch = useCallback(async () => {
    try {
      setStatus(await receiptApiService.getBatchStatus(budgetId, batchId));
    } catch {
      // Transient: the next poll or action retries.
    }
  }, [budgetId, batchId]);

  // Initial load + refetch on every batch update for this batch.
  useEffect(() => {
    if (isOpen) void refetch();
  }, [isOpen, refetch]);
  useEffect(() => {
    if (!isOpen) return;
    const sub = receiptApiService.batchUpdates$.subscribe((u) => {
      if (u.batchId === batchId) void refetch();
    });
    return () => sub.unsubscribe();
  }, [isOpen, batchId, refetch]);

  // Poll while anything is still parsing (lossy-SSE backstop).
  useEffect(() => {
    if (!isOpen || !status || status.counts.pending === 0) return;
    const timer = setTimeout(() => void refetch(), TRIAGE_POLL_MS);
    return () => clearTimeout(timer);
  }, [isOpen, status, refetch]);

  const groups = useMemo(
    () => groupBatchReceipts(status?.receipts ?? []),
    [status],
  );

  // "Matched events" bulk-accept list (Plan 3 B-3). Computed on demand (the
  // suggestion engine is far heavier than the count SQL the status poll uses),
  // so we fetch it once parsing settles, not on every poll.
  const [candidates, setCandidates] = useState<ReceiptMatchCandidate[] | null>(
    null,
  );
  const [selectedMatchIds, setSelectedMatchIds] = useState<Set<string>>(
    new Set(),
  );
  const loadingMatchedRef = useRef(false);

  const loadMatched = useCallback(async () => {
    if (loadingMatchedRef.current) return;
    loadingMatchedRef.current = true;
    try {
      const list = await receiptApiService.getBatchMatchedEvents(
        budgetId,
        batchId,
      );
      setCandidates(list);
      setSelectedMatchIds(defaultSelectedMatchIds(list));
    } catch {
      setCandidates([]); // transient: reopen to retry
    } finally {
      loadingMatchedRef.current = false;
    }
  }, [budgetId, batchId]);

  // Load once parsing settles; re-arm while anything is still parsing so a
  // kept/retried row that finishes later refreshes the candidate list.
  useEffect(() => {
    if (!isOpen || !status) return;
    if (status.counts.pending > 0) {
      setCandidates(null);
      return;
    }
    if (candidates === null) void loadMatched();
  }, [isOpen, status, candidates, loadMatched]);

  const toggleMatch = useCallback((receiptId: string) => {
    setSelectedMatchIds((prev) => {
      const next = new Set(prev);
      if (next.has(receiptId)) next.delete(receiptId);
      else next.add(receiptId);
      return next;
    });
  }, []);

  const selectedMatchCount = useMemo(
    () =>
      (candidates ?? []).filter((c) => selectedMatchIds.has(c.receiptId))
        .length,
    [candidates, selectedMatchIds],
  );

  // Saved = filed automatically AND not awaiting a link decision: matched
  // receipts move to their own group rather than double-counting as "saved".
  const matchedIds = useMemo(
    () => new Set((candidates ?? []).map((c) => c.receiptId)),
    [candidates],
  );
  const savedCount = groups.saved.filter((r) => !matchedIds.has(r.id)).length;

  const linkMatched = useCallback(() => {
    if (!candidates) return;
    const targets = candidates
      .filter((c) => selectedMatchIds.has(c.receiptId))
      .map((c) => ({
        receiptId: c.receiptId,
        schId: c.suggestion.schId,
        pos: c.suggestion.pos,
        ...(c.suggestion.histId && { histId: c.suggestion.histId }),
        ...(c.suggestion.txHash && { txHash: c.suggestion.txHash }),
        stage: c.suggestion.stage,
      }));
    if (targets.length === 0) return;
    void request(
      (opts) => receiptApiService.bulkAttach(budgetId, batchId, targets, opts),
      {
        context: 'link receipts',
        successMessage: `Linked ${targets.length} receipt${targets.length === 1 ? '' : 's'}`,
        onSuccess: () => {
          // Refetch status (linked rows leave the candidate set) and reload
          // the bulk-accept list so the linked rows drop out.
          void refetch();
          void loadMatched();
        },
      },
    );
  }, [
    budgetId,
    batchId,
    candidates,
    selectedMatchIds,
    request,
    refetch,
    loadMatched,
  ]);

  const discardDuplicates = useCallback(() => {
    void request(
      (opts) =>
        receiptApiService.discardBatchDuplicates(budgetId, batchId, opts),
      {
        context: 'discard duplicates',
        successMessage: 'Duplicates discarded',
        onSuccess: () => void refetch(),
      },
    );
  }, [budgetId, batchId, request, refetch]);

  const retryFailed = useCallback(() => {
    void request(
      (opts) => receiptApiService.retryBatchFailed(budgetId, batchId, opts),
      {
        context: 'retry failed scans',
        successMessage: 'Retrying failed scans',
        onSuccess: () => void refetch(),
      },
    );
  }, [budgetId, batchId, request, refetch]);

  const keep = useCallback(
    (receiptId: string) => {
      void request(
        (opts) => receiptApiService.keepHeld(budgetId, receiptId, opts),
        {
          context: 'keep receipt',
          successMessage: 'Kept; reading it now',
          onSuccess: () => void refetch(),
        },
      );
    },
    [budgetId, request, refetch],
  );

  const discardOne = useCallback(
    (receiptId: string) => {
      void request(
        (opts) => receiptApiService.delete(budgetId, receiptId, opts),
        {
          context: 'discard receipt',
          successMessage: 'Discarded',
          onSuccess: () => void refetch(),
        },
      );
    },
    [budgetId, request, refetch],
  );

  const startReview = useCallback(() => {
    setReviewQueue(groups.needsReview.map((r) => r.id));
    setReviewIdx(0);
  }, [groups.needsReview]);

  const advanceReview = useCallback(() => {
    setReviewIdx((idx) => {
      const next = idx + 1;
      if (next >= reviewQueue.length) {
        setReviewQueue([]);
        void refetch();
        return 0;
      }
      return next;
    });
  }, [reviewQueue.length, refetch]);

  const reviewingId =
    reviewQueue.length > 0 && reviewIdx < reviewQueue.length
      ? reviewQueue[reviewIdx]
      : null;

  const counts = status?.counts;

  return (
    <>
      <StandardModalLayout
        isOpen={isOpen && !reviewingId}
        onClose={onClose}
        title="Backfill"
        hideSave
      >
        {!status ? (
          <div className="receipt-review-loading">
            <IonSpinner />
          </div>
        ) : (
          <IonList data-testid="batch-triage-groups">
            {counts && counts.pending > 0 && (
              <IonItem lines="full" data-testid="triage-pending">
                <IonSpinner slot="start" />
                <IonLabel>
                  <IonNote color="medium">
                    Reading {counts.pending} more…
                  </IonNote>
                </IonLabel>
              </IonItem>
            )}

            <IonItem lines="full" data-testid="triage-saved">
              <IonLabel>
                <h2>Saved</h2>
                <p>Parsed and filed automatically.</p>
              </IonLabel>
              <IonNote slot="end">{savedCount}</IonNote>
            </IonItem>

            <IonItem lines="full" data-testid="triage-needs-review">
              <IonLabel>
                <h2>Needs review</h2>
                <p>Low-confidence fields or totals that don&apos;t add up.</p>
              </IonLabel>
              <IonNote slot="end">{groups.needsReview.length}</IonNote>
              {groups.needsReview.length > 0 && (
                <IonButton
                  slot="end"
                  fill="outline"
                  size="small"
                  onClick={startReview}
                  data-testid="triage-review-button"
                >
                  Review
                </IonButton>
              )}
            </IonItem>

            <IonItem lines="full" data-testid="triage-duplicates">
              <IonLabel>
                <h2>Possible duplicates</h2>
                <p>Two real purchases can look alike. You decide.</p>
              </IonLabel>
              <IonNote slot="end">{groups.duplicates.length}</IonNote>
              {groups.duplicates.length > 0 && (
                <IonButton
                  slot="end"
                  fill="outline"
                  size="small"
                  color="danger"
                  onClick={discardDuplicates}
                  data-testid="triage-discard-duplicates"
                >
                  Discard all
                </IonButton>
              )}
            </IonItem>
            {groups.duplicates.map((r) => (
              <IonItem
                key={r.id}
                lines="inset"
                className="triage-duplicate-row"
              >
                <IonLabel className="ion-text-wrap">{receiptLabel(r)}</IonLabel>
                <IonButton
                  slot="end"
                  fill="clear"
                  size="small"
                  onClick={() => keep(r.id)}
                  data-testid="triage-keep"
                >
                  Keep
                </IonButton>
                <IonButton
                  slot="end"
                  fill="clear"
                  size="small"
                  color="danger"
                  onClick={() => discardOne(r.id)}
                  data-testid="triage-discard-one"
                >
                  Discard
                </IonButton>
              </IonItem>
            ))}

            <IonItem lines="full" data-testid="triage-failed">
              <IonLabel>
                <h2>Failed</h2>
                <p>Kept; retry without re-uploading.</p>
              </IonLabel>
              <IonNote slot="end">{groups.failed.length}</IonNote>
              {groups.failed.length > 0 && (
                <IonButton
                  slot="end"
                  fill="outline"
                  size="small"
                  onClick={retryFailed}
                  data-testid="triage-retry-failed"
                >
                  Retry all
                </IonButton>
              )}
            </IonItem>

            {candidates && candidates.length > 0 && (
              <>
                <IonItem lines="full" data-testid="triage-matched">
                  <IonLabel>
                    <h2>Matched events</h2>
                    <p>Receipts we can link to an event. You confirm.</p>
                  </IonLabel>
                  <IonNote slot="end">{candidates.length}</IonNote>
                  <IonButton
                    slot="end"
                    fill="outline"
                    size="small"
                    disabled={selectedMatchCount === 0}
                    onClick={linkMatched}
                    data-testid="triage-link-matched"
                  >
                    Link {selectedMatchCount}
                  </IonButton>
                </IonItem>
                {candidates.map((c) => (
                  <IonItem
                    key={c.receiptId}
                    lines="inset"
                    className="triage-match-row"
                  >
                    <IonCheckbox
                      slot="start"
                      checked={selectedMatchIds.has(c.receiptId)}
                      onIonChange={() => toggleMatch(c.receiptId)}
                      data-testid="triage-match-checkbox"
                      aria-label={`Link ${c.merchant ?? 'receipt'} to ${c.suggestion.itemName}`}
                    />
                    <IonLabel className="ion-text-wrap">
                      {c.merchant ?? 'Unknown merchant'}
                      {c.total !== null ? ` · ${formatCents(c.total)}` : ''}
                      <p>
                        → {c.suggestion.itemName}
                        {c.suggestion.confidence === 'medium' && ' (review)'}
                      </p>
                    </IonLabel>
                  </IonItem>
                ))}
              </>
            )}
          </IonList>
        )}
      </StandardModalLayout>

      {reviewingId && (
        <ReceiptReviewModal
          // Remount per receipt so no prior receipt's fields/version can be
          // saved against the next one while its detail is still loading.
          key={reviewingId}
          isOpen={!!reviewingId}
          onClose={advanceReview}
          budgetId={budgetId}
          receiptId={reviewingId}
        />
      )}
    </>
  );
};

export default BatchTriageModal;
