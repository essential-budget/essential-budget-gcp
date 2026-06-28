/**
 * Receipts tab (receipt plan 1, 7.4 - Phase 2 scope: capture + list +
 * review; filters/sort/suggestions land in Phase 3).
 *
 * Scanning is free up to a monthly cap (Plan 2 decision 10: free 5/month).
 * Premium has no count cap; premium scanning draws the shared monthly AI
 * budget (shown in the main menu meter), so premium sees no allowance line
 * here, only a disabled FAB when that budget is too low to scan. Read-only
 * members (shared budgets) can VIEW receipts but get neither line nor FAB.
 * When a free user reaches the cap, the FAB opens the upgrade paywall
 * (scan more + auto-sync your bank) instead of the capture sheet - the
 * primary conversion surface.
 *
 * Scan/upload FAB opens an action sheet (camera / photo library / file
 * picker - multi-select IS the batch flow); uploads run sequentially in
 * the background while parsed receipts land via SSE. A pinned chip above
 * the list opens the review flow when any receipts need review. The
 * remaining scan allowance is always visible in the toolbar row (warning
 * color at <=20%, danger at 0) and repeated in the capture sheet header
 * once low; it refreshes live as uploads land and parses settle.
 */

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useParams } from 'react-router';
import { useNavigation } from '@/core/hooks/useNavigation';
import { ROUTES } from '@/core/features/app/Routes';
import {
  IonActionSheet,
  IonChip,
  IonContent,
  IonInfiniteScroll,
  IonInfiniteScrollContent,
  IonLabel,
  IonList,
  IonNote,
  IonPage,
  IonProgressBar,
  IonToast,
} from '@ionic/react';
import type { IonInfiniteScrollCustomEvent } from '@ionic/core';
import {
  addOutline,
  cameraOutline,
  imagesOutline,
  documentOutline,
  barChartOutline,
  documentTextOutline,
  funnelOutline,
} from 'ionicons/icons';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { IconButton } from '@/core/components/IconButton';
import { useAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import EmptyListMessage from '@/core/components/EmptyListMessage/EmptyListMessage';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';
import { useReceipts } from '../hooks/useReceipts';
import {
  useReceiptCapture,
  type PreparedReceipt,
} from '../hooks/useReceiptCapture';
import {
  buildReceiptUploadArgs,
  shouldUseBatchUpload,
} from '../utils/uploadPlanning';
import {
  receiptApiService,
  type ReceiptQuota,
} from '../services/ReceiptApiService';
import { useReceiptBatchUpload } from '../hooks/useReceiptBatchUpload';
import {
  RECEIPT_BATCH_MIN_FILES,
  type BatchUploadResult,
} from '../services/receiptBatchUpload';
import ReceiptListItem from '../components/ReceiptListItem';
import FirstScanSharePrompt from '../components/FirstScanSharePrompt';
import { SubscribeToPremiumModal } from '@/core/features/subscription/components/SubscribeToPremiumModal';
import { useReceiptSharing } from '../insights/useReceiptSharing';
import {
  scanQuotaColor,
  scanQuotaLabel,
  isAtFreeScanCap,
} from '../utils/scanQuota';
import { receiptDetailPath } from '../utils/receiptRoutes';
import BatchTriageModal from '../components/BatchTriageModal';
import TaxReportModal from '../components/TaxReportModal';
import ReceiptsFilterModal from '../components/ReceiptsFilterModal';
import '../receipts.scss';

interface RouteParams {
  budgetId: string;
}

const QUOTA_HINT_THRESHOLD = 0.2;

/** The backend's scan-cap 429 message (apps/backend/src/routes/receipts.ts).
 * Matched so a free user who races past the monthly cap mid-upload still gets
 * the upgrade paywall rather than a bare error toast. */
const SCAN_CAP_MESSAGE = 'Monthly scan limit reached';

/** One-line summary toast after a bulk backfill upload finishes. */
function batchSummaryMessage(r: BatchUploadResult): string {
  const skipped = r.skippedDuplicateInSelection + r.skippedAlreadyUploaded;
  const parts = [
    `${r.uploaded} receipt${r.uploaded === 1 ? '' : 's'} uploaded`,
  ];
  if (skipped > 0) {
    parts.push(`${skipped} duplicate${skipped === 1 ? '' : 's'} skipped`);
  }
  if (r.failed > 0) parts.push(`${r.failed} failed`);
  return `${parts.join(', ')}; reading them now`;
}

const ReceiptsPage: React.FC = () => {
  const { budgetId } = useParams<RouteParams>();
  const { navigate } = useNavigation();
  const {
    receipts,
    reviewCount,
    isLoading,
    hasMore,
    loadMore,
    reload,
    query,
    setQuery,
    isFiltered,
  } = useReceipts(budgetId);

  // Infinite scroll: append the next page, then tell Ionic the request settled
  // so it can re-arm. complete() runs even if loadMore rejects (it does not).
  const handleInfinite = useCallback(
    (event: IonInfiniteScrollCustomEvent<void>) => {
      void loadMore().finally(() => event.target.complete());
    },
    [loadMore],
  );
  // 7.8: read-only members see receipts but no capture affordances
  const { isReadOnly } = useBudgetPermission();
  const { request } = useApiRequest();
  // Label the header chip "Receipts" (overrides the budget name) so the page
  // names itself, like the app's other sections.
  const { setConfig } = useAppHeaderConfig();
  useEffect(() => {
    setConfig({ contextName: 'Receipts' });
    return () => setConfig({});
  }, [setConfig]);
  const { captureFromCamera, pickFromLibrary, pickFiles, captureLongReceipt } =
    useReceiptCapture();
  const batchUpload = useReceiptBatchUpload(budgetId);
  const [partConfirm, setPartConfirm] = useState<{
    resolve: (more: boolean) => void;
  } | null>(null);

  const [showCaptureSheet, setShowCaptureSheet] = useState(false);
  const [showTaxReport, setShowTaxReport] = useState(false);
  const [showFilter, setShowFilter] = useState(false);
  // Scan-cap paywall (Plan 2 decision 10): the primary conversion surface. At
  // the cap we show the conversion message (a toast with an Upgrade action),
  // which opens the upgrade modal - less abrupt than auto-opening it.
  const [showPaywall, setShowPaywall] = useState(false);
  const [showScanCapToast, setShowScanCapToast] = useState(false);
  // First-scan sharing consent (Plan 2 decision 7): an active choice prompted
  // once, after a scan, while the user has not yet decided.
  const sharing = useReceiptSharing();
  const [showSharePrompt, setShowSharePrompt] = useState(false);
  const [triageBatchId, setTriageBatchId] = useState<string | null>(null);
  const [quota, setQuota] = useState<ReceiptQuota | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  // Auto-link toast (7.3): Undo is a shortcut, not a deadline - unlink
  // stays available from receipt detail indefinitely.
  const [autoLinkToast, setAutoLinkToast] = useState<{
    receiptId: string;
    itemLabel: string;
    ver: number;
  } | null>(null);
  // "new" marker: auto-filed receipts stay marked until actually seen
  const pendingUploads = useRef(new Set<string>());
  // Pending uploads that have appeared in the list at least once. A later
  // disappearance then reads as a discard (a failed scan we no longer save),
  // not as the brief window before the receipt.created event lands.
  const seenUploads = useRef(new Set<string>());
  const [newIds, setNewIds] = useState<Set<string>>(new Set());

  // Watch uploads complete: zero-touch toast for auto-linked receipts.
  // Parse completion and the auto-link land as SEPARATE SSE events
  // (pst 'C' first, attachment a moment later), so an unattached 'C'
  // gets a short grace window before we conclude no auto-link happened.
  const autoLinkGraceTimers = useRef(
    new Map<string, ReturnType<typeof setTimeout>>(),
  );
  useEffect(() => {
    if (pendingUploads.current.size === 0) return;
    for (const receipt of receipts) {
      if (!pendingUploads.current.has(receipt.id)) continue;
      seenUploads.current.add(receipt.id);
      if (receipt.pst === 'P') continue;

      if (receipt.pst === 'C' && receipt.schId && !receipt.review) {
        pendingUploads.current.delete(receipt.id);
        const graceTimer = autoLinkGraceTimers.current.get(receipt.id);
        if (graceTimer) {
          clearTimeout(graceTimer);
          autoLinkGraceTimers.current.delete(receipt.id);
        }
        setNewIds((current) => new Set(current).add(receipt.id));
        setAutoLinkToast({
          receiptId: receipt.id,
          itemLabel: receipt.mer ?? 'event',
          ver: receipt.ver,
        });
        continue;
      }

      if (receipt.pst === 'F' || receipt.review) {
        pendingUploads.current.delete(receipt.id);
        setNewIds((current) => new Set(current).add(receipt.id));
        continue;
      }

      // Parsed clean but unattached (yet): give the auto-link 4s to land
      if (!autoLinkGraceTimers.current.has(receipt.id)) {
        const receiptId = receipt.id;
        autoLinkGraceTimers.current.set(
          receiptId,
          setTimeout(() => {
            autoLinkGraceTimers.current.delete(receiptId);
            if (pendingUploads.current.delete(receiptId)) {
              setNewIds((current) => new Set(current).add(receiptId));
            }
          }, 4000),
        );
      }
    }

    // A pending upload we saw in the list that has now vanished was discarded: a
    // scan that failed to read, which we no longer save. Tell the user nothing
    // was saved and stop tracking it.
    const presentIds = new Set(receipts.map((r) => r.id));
    for (const id of Array.from(pendingUploads.current)) {
      if (!seenUploads.current.has(id) || presentIds.has(id)) continue;
      pendingUploads.current.delete(id);
      seenUploads.current.delete(id);
      const graceTimer = autoLinkGraceTimers.current.get(id);
      if (graceTimer) {
        clearTimeout(graceTimer);
        autoLinkGraceTimers.current.delete(id);
      }
      setToastMessage(
        "We couldn't read this receipt, so nothing was saved. Try a clearer photo.",
      );
    }
  }, [receipts]);

  const handleUndoAutoLink = useCallback(async () => {
    if (!autoLinkToast) return;
    const { receiptId } = autoLinkToast;
    setAutoLinkToast(null);
    await request(
      (opts) =>
        receiptApiService.detach(
          budgetId,
          receiptId,
          { wasAutoAttach: true },
          opts,
        ),
      {
        context: 'undo auto-link',
        successMessage: 'Link undone',
        awaitSSEConfirmation: true,
      },
    );
  }, [autoLinkToast, budgetId, request]);

  // Keep the visible allowance fresh: refetch when the list grows
  // (upload) or a parse settles (P -> C consumes, P -> F releases)
  const pendingCount = receipts.filter((r) => r.pst === 'P').length;
  useEffect(() => {
    void receiptApiService
      .getQuota(budgetId)
      .then(setQuota)
      .catch(() => setQuota(null));
  }, [budgetId, receipts.length, pendingCount]);

  // Upload error router: a free user's scan-cap 429 opens the upgrade paywall
  // (isPremium is session-stable, so a stale `quota` is fine here); any other
  // failure falls back to a plain toast. Pairs with showErrorToast: false.
  const handleScanError = useCallback(
    (error: { message: string }) => {
      if (error.message === SCAN_CAP_MESSAGE && quota && !quota.isPremium) {
        setShowScanCapToast(true);
      } else {
        setToastMessage(error.message);
      }
    },
    [quota],
  );

  // After a successful scan, ask an undecided user to make their one-time
  // active sharing choice (decision 7). Recording either choice stops it.
  const maybePromptShare = useCallback(() => {
    if (sharing.settings && !sharing.settings.decided) {
      setShowSharePrompt(true);
    }
  }, [sharing.settings]);

  const uploadAll = useCallback(
    async (prepared: PreparedReceipt[]) => {
      if (prepared.length === 0) return;
      let uploaded = 0;
      let duplicates = 0;
      for (const receipt of prepared) {
        const args = buildReceiptUploadArgs(receipt);
        if (!args) continue;
        await request(
          (opts) =>
            receiptApiService
              .upload(
                budgetId,
                args.imageBase64,
                args.mimeType,
                undefined,
                opts,
                args.additionalImagesBase64,
                args.extras,
              )
              .then((response) => {
                uploaded += 1;
                if (response.duplicateWarning) duplicates += 1;
                pendingUploads.current.add(response.receipt.id);
                return response;
              }),
          {
            context: 'upload receipt',
            // The receipt.created event is the confirmation signal
            awaitSSEConfirmation: true,
            // A free user can race past the cap mid multi-select: route the
            // scan-cap 429 to the paywall, everything else to a toast.
            showErrorToast: false,
            onError: handleScanError,
          },
        );
      }
      if (uploaded > 0) {
        // Toasts coalesce during rapid multi-scan (7.1 step 5)
        setToastMessage(
          uploaded === 1
            ? duplicates > 0
              ? 'Saved. Looks like you may have scanned this before; check the review list.'
              : 'Receipt saved; reading it now'
            : `${uploaded} receipts saved${duplicates > 0 ? `, ${duplicates} possible duplicate${duplicates === 1 ? '' : 's'}` : ''}`,
        );
        maybePromptShare();
      }
    },
    [budgetId, request, handleScanError, maybePromptShare],
  );

  // A large multi-select enters the bulk-backfill flow (Plan 3): client-side
  // dedup + precheck + throttled parallel upload, with no per-receipt SSE
  // storm. Smaller selections keep the immediate per-file upload.
  const handlePrepared = useCallback(
    async (prepared: PreparedReceipt[]) => {
      if (prepared.length === 0) return;
      // Bulk backfill is only for many independent single photos (a large
      // multi-select). PDFs and multi-segment receipts always upload one by one.
      if (shouldUseBatchUpload(prepared, RECEIPT_BATCH_MIN_FILES)) {
        const images = prepared.map((receipt) => receipt.images[0]);
        const result = await batchUpload.startBatch(images);
        if (result) {
          // The batch's receipts are suppressed from per-entity events; reload
          // page 0 so they appear (the complete event reloads other members the
          // same way), then open triage as the post-batch home.
          await reload();
          setToastMessage(batchSummaryMessage(result));
          setTriageBatchId(result.batchId);
        }
        return;
      }
      await uploadAll(prepared);
    },
    [batchUpload, reload, uploadAll],
  );

  const uploadLongReceipt = useCallback(async () => {
    const segments = await captureLongReceipt(
      () =>
        new Promise<boolean>((resolve) => {
          setPartConfirm({ resolve });
        }),
    );
    if (segments.length === 0) return;
    const [first, ...rest] = segments;
    const result = await request(
      (opts) =>
        receiptApiService
          .upload(
            budgetId,
            first.base64,
            first.mimeType,
            undefined,
            opts,
            rest.map((segment) => segment.base64),
          )
          .then((response) => {
            pendingUploads.current.add(response.receipt.id);
            return response;
          }),
      {
        context: 'upload long receipt',
        awaitSSEConfirmation: true,
        showErrorToast: false,
        onError: handleScanError,
      },
    );
    // Only confirm on success - a long receipt is one scan, so the cap 429
    // routes to the paywall via handleScanError instead of a false "saved".
    if (result.ok) {
      setToastMessage(
        segments.length === 1
          ? 'Receipt saved; reading it now'
          : `Receipt saved (${segments.length} photos merged); reading it now`,
      );
      maybePromptShare();
    }
  }, [
    budgetId,
    captureLongReceipt,
    request,
    handleScanError,
    maybePromptShare,
  ]);

  const captureActions = [
    {
      text: 'Take Photo',
      icon: cameraOutline,
      handler: () =>
        void captureFromCamera().then((images) =>
          handlePrepared(
            images.map((image) => ({
              images: [image],
              src: 'camera' as const,
            })),
          ),
        ),
    },
    {
      text: 'Choose from Library',
      icon: imagesOutline,
      handler: () => void pickFromLibrary().then(handlePrepared),
    },
    {
      text: 'Upload File or PDF',
      icon: documentOutline,
      handler: () => void pickFiles().then(handlePrepared),
    },
    {
      text: 'Long Receipt (several photos)',
      icon: cameraOutline,
      handler: () => void uploadLongReceipt(),
    },
    { text: 'Cancel', role: 'cancel' },
  ];

  const quotaLow =
    quota !== null && quota.limit !== null && quota.remaining !== null
      ? quota.remaining / quota.limit <= QUOTA_HINT_THRESHOLD
      : false;

  // Allowance line: free shows "X of N scans left"; premium shows nothing
  // (its budget lives in the main menu meter), except a brief notice when the
  // shared AI budget is too low to scan, which explains the disabled button.
  const quotaLabel: string | null = !quota
    ? null
    : quota.limit !== null
      ? scanQuotaLabel(quota)
      : quota.canScan
        ? null
        : 'Monthly AI budget reached';

  // Premium with no AI budget left to finish a scan: hard-disable the button.
  // Free at cap stays tappable so the tap opens the conversion paywall.
  const scanDisabled = quota?.isPremium === true && !quota.canScan;

  // A free user who has used their monthly scans sees the upgrade paywall
  // instead of the capture sheet (the conversion moment).
  const handleScanTap = useCallback(() => {
    if (isAtFreeScanCap(quota)) setShowScanCapToast(true);
    else setShowCaptureSheet(true);
  }, [quota]);

  // Opening a receipt navigates to its full-page detail (slice 5a). Every open
  // site on this page - the list row, the review chip, and the post-upload
  // auto-link toast's "View" (migrated in slice 5d-3) - routes through here, so
  // there is one navigation primitive and no receipt-review modal left.
  const openReceipt = useCallback(
    (receiptId: string) => {
      navigate(receiptDetailPath(budgetId, receiptId));
    },
    [navigate, budgetId],
  );

  // Secondary toolbar actions (Reports, Filter, Tax report), left-aligned via
  // EBToolbar's leftItems. They may collapse into the "More options" menu on
  // narrow screens; the primary Scan "+" never does - it is pinned right via
  // EBToolbar's fixed rightContent slot below so the core action of the tab is
  // always one tap away.
  const toolbarItems = useMemo<EBToolbarItem[]>(
    () => [
      {
        id: 'reports',
        // Same icon as the Reports tab (TabsContainer) so the entry reads as
        // "Reports" across the app. Opens the receipt insights view.
        icon: barChartOutline,
        label: 'Reports',
        testId: 'open-reports',
        onClick: () =>
          navigate(
            ROUTES.BUDGET_TRACKER_REPORTS_CHART.replace(
              ':budgetId',
              budgetId,
            ).replace(':chartName', 'insights'),
          ),
      },
      {
        id: 'filter',
        icon: funnelOutline,
        label: isFiltered ? 'Filters on' : 'Filter',
        testId: 'open-receipts-filter',
        onClick: () => setShowFilter(true),
      },
      {
        id: 'tax-report',
        icon: documentTextOutline,
        label: 'Tax report',
        testId: 'open-tax-report',
        onClick: () => setShowTaxReport(true),
      },
    ],
    [budgetId, navigate, isFiltered],
  );

  return (
    <IonPage>
      <IonContent className="eb-content-narrow">
        {/* Allowance line (centered between the left actions and the Scan "+"):
            free sees "X of N scans left"; premium sees nothing (its shared AI
            budget is in the main menu meter) unless that budget is too low to
            scan. Hidden for read-only members. */}
        <EBToolbar
          className="receipts-toolbar"
          testId="receipts-toolbar"
          leftItems={toolbarItems}
          centerContent={
            quota && !isReadOnly && quotaLabel ? (
              <IonNote
                color={scanQuotaColor(quota)}
                data-testid="scan-quota-line"
              >
                {quotaLabel}
              </IonNote>
            ) : undefined
          }
          // Pin the primary Scan action so it never collapses into the overflow
          // menu on narrow screens (read-only members cannot scan). Premium with
          // no AI budget left is disabled; free at cap stays tappable (paywall).
          rightContent={
            isReadOnly ? undefined : (
              <IconButton
                ionIcon={addOutline}
                ariaLabel="Scan receipt"
                title={scanDisabled ? 'Monthly AI budget reached' : undefined}
                testId="scan-fab"
                onClick={handleScanTap}
                disabled={scanDisabled}
              />
            )
          }
        />

        {batchUpload.isRunning && batchUpload.progress && (
          <div className="receipts-batch-progress" data-testid="batch-progress">
            <IonProgressBar
              type={
                batchUpload.progress.phase === 'uploading' &&
                batchUpload.progress.total > 0
                  ? 'determinate'
                  : 'indeterminate'
              }
              value={
                batchUpload.progress.total > 0
                  ? batchUpload.progress.uploaded / batchUpload.progress.total
                  : 0
              }
            />
            <IonNote color="medium">
              {batchUpload.progress.phase === 'hashing'
                ? 'Checking for duplicates…'
                : batchUpload.progress.phase === 'finalizing'
                  ? 'Finishing up…'
                  : `Uploading ${batchUpload.progress.uploaded} of ${batchUpload.progress.total}`}
            </IonNote>
          </div>
        )}

        {reviewCount > 0 && (
          // No `color="warning"`: that paints the chip background/text directly
          // inside the shadow DOM (gold-on-gold). The colors come from the CSS
          // --background/--color custom props instead (solid warning + contrast).
          <IonChip
            className="receipts-review-chip"
            data-testid="review-chip"
            onClick={() => {
              const next = receipts.find((r) => r.review);
              if (next) openReceipt(next.id);
            }}
          >
            <IonLabel>
              {reviewCount} receipt{reviewCount === 1 ? '' : 's'} need
              {reviewCount === 1 ? 's' : ''} review →
            </IonLabel>
          </IonChip>
        )}

        {receipts.length === 0 && !isLoading ? (
          <EmptyListMessage
            listName="Receipts"
            title={
              isFiltered
                ? 'No receipts match these filters'
                : 'Scan your first receipt'
            }
            description={
              isFiltered
                ? 'Try widening or clearing your filters to see more receipts.'
                : 'Snap a photo of any receipt and it files itself. Cash receipts can become real transactions on your budget.'
            }
            showToolbarTip={false}
            userInstructions={
              isFiltered
                ? 'Open the filter panel and tap Clear all, or change a filter.'
                : 'Tap the + button to scan or upload a receipt.'
            }
          />
        ) : (
          <IonList data-testid="receipts-list">
            {receipts.map((receipt) => (
              <ReceiptListItem
                key={receipt.id}
                receipt={receipt}
                isNew={newIds.has(receipt.id)}
                onClick={() => {
                  // Opening = seen: clear the "new" marker AND stop
                  // watching for an auto-link toast (a link made by the
                  // user from detail must never trigger the auto toast)
                  pendingUploads.current.delete(receipt.id);
                  const graceTimer = autoLinkGraceTimers.current.get(
                    receipt.id,
                  );
                  if (graceTimer) {
                    clearTimeout(graceTimer);
                    autoLinkGraceTimers.current.delete(receipt.id);
                  }
                  setNewIds((current) => {
                    if (!current.has(receipt.id)) return current;
                    const next = new Set(current);
                    next.delete(receipt.id);
                    return next;
                  });
                  openReceipt(receipt.id);
                }}
              />
            ))}
          </IonList>
        )}

        {/* Always mounted so its IntersectionObserver is attached when rows
            exist (CLAUDE.md rule 8); disabled at the end of the list. */}
        <IonInfiniteScroll
          onIonInfinite={handleInfinite}
          disabled={!hasMore}
          data-testid="receipts-infinite-scroll"
        >
          <IonInfiniteScrollContent loadingText="Loading more receipts…" />
        </IonInfiniteScroll>

        <IonActionSheet
          isOpen={showCaptureSheet}
          onDidDismiss={() => setShowCaptureSheet(false)}
          header={
            quotaLow && quota
              ? `Scan Receipt (${quota.remaining} scan${quota.remaining === 1 ? '' : 's'} left this month)`
              : 'Scan Receipt'
          }
          buttons={captureActions}
        />

        <IonToast
          isOpen={toastMessage !== null}
          message={toastMessage ?? ''}
          duration={6000}
          onDidDismiss={() => setToastMessage(null)}
        />
        <IonActionSheet
          isOpen={partConfirm !== null}
          header="Got that part. More of this receipt?"
          onDidDismiss={() => {
            partConfirm?.resolve(false);
            setPartConfirm(null);
          }}
          buttons={[
            {
              text: 'Add Next Part',
              handler: () => {
                partConfirm?.resolve(true);
                setPartConfirm(null);
              },
            },
            { text: 'Done', role: 'cancel' },
          ]}
          data-testid="long-receipt-part-confirm"
        />

        <TaxReportModal
          isOpen={showTaxReport}
          onClose={() => setShowTaxReport(false)}
          budgetId={budgetId}
        />

        {/* Scan-cap paywall (the conversion surface): the modal leads with
            more receipt scanning + automatic bank sync. Final price / trial /
            copy still need owner sign-off before launch. Refetch the quota on
            close in case they upgraded. */}
        <SubscribeToPremiumModal
          isOpen={showPaywall}
          onClose={() => {
            setShowPaywall(false);
            void receiptApiService
              .getQuota(budgetId)
              .then(setQuota)
              .catch(() => undefined);
          }}
        />

        <ReceiptsFilterModal
          isOpen={showFilter}
          onClose={() => setShowFilter(false)}
          query={query}
          onApply={setQuery}
        />

        <FirstScanSharePrompt
          isOpen={showSharePrompt}
          onChoice={(share) => {
            setShowSharePrompt(false);
            void sharing.setEnabled(share);
          }}
          onDismiss={() => setShowSharePrompt(false)}
        />

        {/* Scan-cap conversion message: shown when a free user is out of scans;
            the Upgrade action opens the paywall. The count tracks the LIVE free
            cap (quota.limit), so the copy stays correct if RECEIPT_QUOTA_FREE_MONTHLY
            is ever changed; the toast only opens with a non-null quota, but if it
            is somehow null we drop the number rather than hardcode a stale one. */}
        <IonToast
          isOpen={showScanCapToast}
          message={
            quota && quota.limit !== null
              ? `You've used all ${quota.limit} free scans this month. Upgrade to scan more and auto-sync your bank.`
              : `You've used all your free scans this month. Upgrade to scan more and auto-sync your bank.`
          }
          duration={8000}
          onDidDismiss={() => setShowScanCapToast(false)}
          data-testid="scan-cap-toast"
          buttons={[
            { text: 'Upgrade', handler: () => setShowPaywall(true) },
            { text: 'Dismiss', role: 'cancel' },
          ]}
        />

        {triageBatchId && (
          <BatchTriageModal
            isOpen={!!triageBatchId}
            onClose={() => setTriageBatchId(null)}
            budgetId={budgetId}
            batchId={triageBatchId}
          />
        )}

        <IonToast
          isOpen={autoLinkToast !== null}
          message={
            autoLinkToast ? `Saved and linked: ${autoLinkToast.itemLabel}` : ''
          }
          duration={6000}
          onDidDismiss={() => setAutoLinkToast(null)}
          buttons={[
            {
              text: 'View',
              handler: () => {
                if (autoLinkToast) openReceipt(autoLinkToast.receiptId);
              },
            },
            { text: 'Undo', handler: () => void handleUndoAutoLink() },
          ]}
          data-testid="auto-link-toast"
        />
      </IonContent>
    </IonPage>
  );
};

export default ReceiptsPage;
