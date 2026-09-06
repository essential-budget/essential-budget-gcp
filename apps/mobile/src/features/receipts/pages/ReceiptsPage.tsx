/**
 * Receipts tab (receipt plan 1, 7.4 - Phase 2 scope: capture + list +
 * review; filters/sort/suggestions land in Phase 3).
 *
 * Scanning is free up to a LIFETIME allowance (v2 pricing D1/D3: 10 scans
 * granted at sign-up plus a 20-attempt backstop for failed parses; nothing
 * refreshes monthly). Premium has no count cap; premium scanning draws the
 * shared AI credit allowance (shown in the main menu meter), so premium sees
 * no allowance line here, only a disabled FAB when that budget is too low
 * to scan. Read-only members (shared budgets) can VIEW receipts but get
 * neither line nor FAB. When a free user exhausts either allowance, the FAB
 * opens the upgrade paywall (scan more + auto-sync your bank) instead of
 * the capture sheet - the primary conversion surface.
 *
 * Scan/upload FAB opens an action sheet (camera / photo library / file
 * picker - multi-select IS the batch flow); uploads run sequentially in
 * the background while parsed receipts land via SSE. The remaining scan
 * allowance is always visible in the toolbar row (warning color at <=20%,
 * danger at 0) and repeated in the capture sheet header once low; it
 * refreshes live as uploads land and parses settle.
 *
 * Receipts-first budgets also pin a Sync button beside the Scan "+"
 * (`ReceiptBudgetSyncButton`): the single entry point to building and updating
 * a budget from these receipts. It owns its own state, fetches on tap, and
 * gates itself, so this page just mounts it.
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
  IonButton,
  IonContent,
  IonHeader,
  IonInfiniteScroll,
  IonInfiniteScrollContent,
  IonList,
  IonNote,
  IonPage,
  IonProgressBar,
  IonSpinner,
  IonToast,
} from '@ionic/react';
import type { IonInfiniteScrollCustomEvent } from '@ionic/core';
import {
  addOutline,
  cloudUploadOutline,
  barChartOutline,
  documentTextOutline,
  funnelOutline,
  receiptOutline,
} from 'ionicons/icons';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { IconButton } from '@/core/components/IconButton';
import { Icon } from '@/core/components/Icon';
import { useAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import EmptyListMessage from '@/core/components/EmptyListMessage/EmptyListMessage';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import {
  useAppToast,
  APP_TOAST_POSITION,
  APP_TOAST_CSS_CLASS,
} from '@/core/hooks/useAppToast';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';
import { useReceipts } from '../hooks/useReceipts';
import {
  useReceiptCapture,
  prepareReceiptFiles,
  segmentsFitUploadCaps,
  type PreparedReceipt,
  type CapturedReceiptImage,
  type ReceiptCaptureSource,
} from '../hooks/useReceiptCapture';
import { createUploadPlaceholder } from '../utils/uploadPlaceholder';
import type { Receipt } from '@my-eb-app/shared/schemas/budget-tracker';
import { useReceiptFileDrop } from '../hooks/useReceiptFileDrop';
import {
  buildReceiptUploadArgs,
  shouldUseBatchUpload,
} from '../utils/uploadPlanning';
import {
  screenPreparedReceipts,
  screenLongReceiptSegments,
  receiptQualityRejectionMessage,
  longReceiptQualityMessage,
} from '../utils/receiptQualityGate';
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
import { useLinkedFlowNames } from '../hooks/useLinkedFlowNames';
import FirstScanSharePrompt from '../components/FirstScanSharePrompt';
import { SubscribeToPremiumModal } from '@/core/features/subscription/components/SubscribeToPremiumModal';
import { useReceiptSharing } from '../sharing/useReceiptSharing';
import {
  scanQuotaColor,
  scanQuotaLabel,
  isAtFreeScanCap,
  freeScanCapKind,
  OUT_OF_AI_CREDITS_NOTICE,
} from '../utils/scanQuota';
import {
  RECEIPT_SCAN_CAP_MESSAGE,
  RECEIPT_SCAN_ATTEMPT_CAP_MESSAGE,
  ADD_AI_CREDITS_LABEL,
} from '@my-eb-app/shared';
import { AddAiCreditsModal } from '@/features/credits';
import { receiptDetailPath } from '../utils/receiptRoutes';
import BatchTriageModal from '../components/BatchTriageModal';
import TaxReportModal from '../components/TaxReportModal';
import ReceiptsFilterModal from '../components/ReceiptsFilterModal';
import ScanReceiptMenu from '../components/ScanReceiptMenu';
import ReceiptScanBenefits from '../components/ReceiptScanBenefits';
import { useSupportModal } from '@/core/features/support/SupportModalContext';
import { SUPPORT_STRINGS } from '@/core/features/support/supportStrings';
import ReceiptBudgetSyncButton from '../components/ReceiptBudgetSyncButton';
import ReceiptSyncPanel from '../components/ReceiptSyncPanel';
import { useReceiptBudgetSync } from '../hooks/useReceiptBudgetSync';
import '../receipts.scss';

interface RouteParams {
  budgetId: string;
}

const QUOTA_HINT_THRESHOLD = 0.2;

/** The backend's free-cap 429 messages (shared constants, so the match can
 * never drift). Matched so a free user who races past a lifetime cap
 * mid-upload still gets the upgrade paywall rather than a bare error toast. */
const FREE_CAP_MESSAGES: readonly string[] = [
  RECEIPT_SCAN_CAP_MESSAGE,
  RECEIPT_SCAN_ATTEMPT_CAP_MESSAGE,
];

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

// Hoisted so the auto-link IonToast gets a stable htmlAttributes identity -
// defensive against Ionic re-presenting the overlay when this page re-renders
// in bursts during the receipts SSE storm.
const AUTO_LINK_TOAST_ATTRS = { 'data-testid': 'auto-link-toast' };

const ReceiptsPage: React.FC = () => {
  const { budgetId } = useParams<RouteParams>();
  const { navigate } = useNavigation();
  const {
    receipts,
    isLoading,
    hasMore,
    error,
    loadMore,
    insertReceipt,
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
  // All receipt toasts go through the central utility so they appear at the top,
  // by the logo, with a close button - not the bottom default of a raw IonToast.
  const { present } = useAppToast();
  // R8: null unless the `support` flag is on, which is what hides the toast's
  // Report button for everyone else.
  const support = useSupportModal();
  // Label the header chip "Receipts" (overrides the budget name) so the page
  // names itself, like the app's other sections.
  const { setConfig } = useAppHeaderConfig();
  useEffect(() => {
    setConfig({ contextName: 'Receipts' });
    return () => setConfig({});
  }, [setConfig]);
  const {
    captureFromCamera,
    pickFromLibrary,
    pickFiles,
    captureLongReceipt,
    captureLongReceiptSweep,
    canSweep,
  } = useReceiptCapture();
  const batchUpload = useReceiptBatchUpload(budgetId);
  // The Sync flow's one state owner (S7): the toolbar button and the page's
  // sync surfaces (progress/failed/confirm/review) share this controller.
  const receiptSync = useReceiptBudgetSync(budgetId);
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
  // Premium blocked on AI credits: the purchase surface (v2 pricing D8).
  const [showAddAiCredits, setShowAddAiCredits] = useState(false);
  // First-scan sharing consent (Plan 2 decision 7): an active choice prompted
  // once, after a scan, while the user has not yet decided.
  const sharing = useReceiptSharing();
  const [showSharePrompt, setShowSharePrompt] = useState(false);
  const [triageBatchId, setTriageBatchId] = useState<string | null>(null);
  const [quota, setQuota] = useState<ReceiptQuota | null>(null);
  const quotaRequestSeq = useRef(0);
  const lastQuotaPendingCount = useRef<number | null>(null);
  // Auto-link toast (7.3): a trigger the present effect below turns into a
  // central toast. Undo is a shortcut, not a deadline - unlink stays available
  // from receipt detail indefinitely.
  const [autoLinkToast, setAutoLinkToast] = useState<{
    receiptId: string;
    itemLabel: string;
  } | null>(null);
  // "new" marker: auto-filed receipts stay marked until actually seen
  const pendingUploads = useRef(new Set<string>());
  // A SINGLE foreground scan auto-opens its receipt detail the moment the
  // parse lands (the natural next step is reviewing/clarifying it). Batches
  // and multi-selects never auto-open - they end in the list / triage.
  const autoOpenScanId = useRef<string | null>(null);
  // Pending uploads that have appeared in the list at least once. A later
  // disappearance then reads as a discard (a failed scan we no longer save),
  // not as the brief window before the receipt.created event lands.
  const seenUploads = useRef(new Set<string>());
  const [newIds, setNewIds] = useState<Set<string>>(new Set());
  // Resolved ONCE for the whole list (rows are presentational): a linked row's
  // badge names the flow it is linked to, and an unlinked row shows no badge.
  const linkedFlowNames = useLinkedFlowNames();
  // Auto-dismiss the auto-link toast after a few seconds. The controlled
  // IonToast deliberately does NOT use the `duration` prop: combined with
  // `isOpen` it fires onDidDismiss the instant it presents, so the toast never
  // shows. A timer that clears the trigger (-> isOpen=false) replaces it.
  useEffect(() => {
    if (!autoLinkToast) return;
    const timer = setTimeout(() => setAutoLinkToast(null), 6000);
    return () => clearTimeout(timer);
  }, [autoLinkToast]);

  // The one navigation primitive into a receipt (rows, auto-link "View", and
  // the single-scan auto-open all route through here). Declared
  // before the upload watcher below, which lists it as a dependency.
  const openReceipt = useCallback(
    (receiptId: string) => {
      navigate(receiptDetailPath(budgetId, receiptId));
    },
    [navigate, budgetId],
  );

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

      // A single foreground scan finished parsing: jump straight into the
      // receipt (review/clarify is the natural next step). The auto-open
      // REPLACES the list-side notifications for this receipt - the auto-link
      // toast and the "new" row marker are redundant noise about a receipt
      // the user is now looking at (and undo is the detail's own Unlink).
      if (autoOpenScanId.current === receipt.id && receipt.pst === 'C') {
        autoOpenScanId.current = null;
        pendingUploads.current.delete(receipt.id);
        const autoOpenGrace = autoLinkGraceTimers.current.get(receipt.id);
        if (autoOpenGrace) {
          clearTimeout(autoOpenGrace);
          autoLinkGraceTimers.current.delete(receipt.id);
        }
        openReceipt(receipt.id);
        continue;
      }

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
      present({
        message:
          "We couldn't read this receipt, so nothing was saved. Try a clearer photo.",
        duration: 6000,
      });
    }
  }, [receipts, present, openReceipt]);

  const handleUndoAutoLink = useCallback(
    async (receiptId: string) => {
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
    },
    [budgetId, request],
  );

  const refreshQuota = useCallback(() => {
    const requestSeq = ++quotaRequestSeq.current;
    void receiptApiService
      .getQuota(budgetId)
      .then((nextQuota) => {
        if (requestSeq === quotaRequestSeq.current) {
          setQuota(nextQuota);
        }
      })
      .catch(() => {
        if (requestSeq === quotaRequestSeq.current) {
          setQuota(null);
        }
      });
  }, [budgetId]);

  // Keep the visible allowance fresh without double-fetching on initial list
  // hydration: one read per budget, then refresh only when pending parses enter
  // or leave the list (P reserves, C consumes, F releases).
  const pendingCount = receipts.filter((r) => r.pst === 'P').length;
  useEffect(() => {
    lastQuotaPendingCount.current = null;
    refreshQuota();
  }, [refreshQuota]);

  useEffect(() => {
    const previous = lastQuotaPendingCount.current;
    lastQuotaPendingCount.current = pendingCount;

    if (previous === null || previous === pendingCount) {
      return;
    }

    if (previous > 0 || pendingCount > 0) {
      refreshQuota();
    }
  }, [pendingCount, refreshQuota]);

  useEffect(() => {
    return () => {
      quotaRequestSeq.current += 1;
    };
  }, []);

  // Free-cap conversion toast (v2 pricing D1/D3): a free user out of scans
  // (or out of parse attempts) sees this instead of the capture menu; Upgrade
  // opens the paywall. The count tracks the live free cap (quota.limit) so
  // the copy stays correct if the dial changes; if quota is somehow null we
  // drop the number rather than show stale.
  const presentScanCapPaywall = useCallback(() => {
    const message =
      freeScanCapKind(quota) === 'attempts'
        ? `You've used all your free scan attempts. Upgrade to scan more and auto-sync your bank.`
        : quota && quota.limit !== null
          ? `You've used all ${quota.limit} free scans. Upgrade to scan more and auto-sync your bank.`
          : `You've used all your free scans. Upgrade to scan more and auto-sync your bank.`;
    present({
      message,
      duration: 8000,
      buttons: [{ text: 'Upgrade', handler: () => setShowPaywall(true) }],
    });
  }, [present, quota]);

  // Upload error router: a free user's cap 429 (scan or attempt) opens the
  // upgrade paywall (isPremium is session-stable, so a stale `quota` is fine
  // here); any other failure falls back to a plain toast. Pairs with
  // showErrorToast: false.
  const handleScanError = useCallback(
    (error: { message: string }) => {
      if (
        FREE_CAP_MESSAGES.includes(error.message) &&
        quota &&
        !quota.isPremium
      ) {
        presentScanCapPaywall();
      } else {
        // R8: a scan that failed is the moment a user wants to tell us. The
        // second button opens the support modal preset to a bug report about
        // this page; it is absent unless the `support` flag is on for them
        // (useSupportModal answers null otherwise).
        present({
          message: error.message,
          duration: 6000,
          ...(support
            ? {
                buttons: [
                  {
                    text: SUPPORT_STRINGS.reportButton,
                    // No `route`: the provider fills in the path the user is
                    // actually on, which is the originating route R8 asks for
                    // (the receipts route is a template, not a path).
                    handler: () => support.open({ category: 'bug' }),
                  },
                ],
              }
            : {}),
        });
      }
    },
    [quota, present, presentScanCapPaywall, support],
  );

  // After a successful scan, ask an undecided user to make their one-time
  // active sharing choice (decision 7). Recording either choice stops it.
  const maybePromptShare = useCallback(() => {
    if (sharing.settings && !sharing.settings.decided) {
      setShowSharePrompt(true);
    }
  }, [sharing.settings]);

  // Instant "Reading receipt…" placeholders (IP1-IP7): synthetic pst:'P'
  // receipts shown the moment an image is picked, BEFORE the upload POST is
  // sent, so the feedback never waits on the backend. Held HERE (not in
  // useReceipts) so a concurrent SSE-driven refetchLoaded cannot wipe an
  // in-flight upload's card (IP2). Each is dropped on handoff to the real 201
  // row (IP4) or on upload error (IP5). Rendered ABOVE the useReceipts rows.
  const [uploadingPlaceholders, setUploadingPlaceholders] = useState<Receipt[]>(
    [],
  );
  const placeholderCounter = useRef(0);
  const addUploadingPlaceholder = useCallback(
    (src: ReceiptCaptureSource): string => {
      const placeholder = createUploadPlaceholder(
        placeholderCounter.current++,
        budgetId,
        src,
      );
      setUploadingPlaceholders((prev) => [placeholder, ...prev]);
      return placeholder.id;
    },
    [budgetId],
  );
  const removeUploadingPlaceholder = useCallback((tempId: string) => {
    setUploadingPlaceholders((prev) => prev.filter((p) => p.id !== tempId));
  }, []);

  const uploadAll = useCallback(
    async (prepared: PreparedReceipt[]) => {
      if (prepared.length === 0) return;
      // Exactly ONE receipt uploading -> auto-open its detail when the parse
      // lands; any multi-select supersedes a still-pending single auto-open.
      const single = prepared.length === 1;
      if (!single) autoOpenScanId.current = null;
      let uploaded = 0;
      let duplicates = 0;
      for (const receipt of prepared) {
        const args = buildReceiptUploadArgs(receipt);
        if (!args) continue;
        // IP1: show the "Reading receipt…" card NOW, before the POST is sent -
        // the feedback never waits on the network.
        const tempId = addUploadingPlaceholder(receipt.src);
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
                if (single) autoOpenScanId.current = response.receipt.id;
                // IP4 atomic handoff: in ONE batched update drop the temp
                // placeholder AND insert the real persisted receipt (pst 'P',
                // Track 2 D12) the 201 returned. Both render the same "Reading
                // receipt…" card, so the swap is invisible - no gap, no lasting
                // duplicate. Held near-duplicates are excluded from the main
                // list, so their placeholder is just removed (keep the !held
                // guard).
                removeUploadingPlaceholder(tempId);
                if (!response.held) insertReceipt(response.receipt);
                return response;
              }),
          {
            context: 'upload receipt',
            // The receipt.created event is the confirmation signal
            awaitSSEConfirmation: true,
            // A free user can race past the cap mid multi-select: route the
            // scan-cap 429 to the paywall, everything else to a toast.
            showErrorToast: false,
            // IP5 rollback: drop the placeholder, then route the error.
            onError: (error) => {
              removeUploadingPlaceholder(tempId);
              handleScanError(error);
            },
          },
        );
      }
      if (uploaded > 0) {
        // Toasts coalesce during rapid multi-scan (7.1 step 5)
        present({
          message:
            uploaded === 1
              ? duplicates > 0
                ? 'Saved. Looks like you may have scanned this before; check the review list.'
                : 'Receipt saved; reading it now'
              : `${uploaded} receipts saved${duplicates > 0 ? `, ${duplicates} possible duplicate${duplicates === 1 ? '' : 's'}` : ''}`,
          duration: 6000,
        });
        maybePromptShare();
      }
    },
    [
      budgetId,
      request,
      present,
      handleScanError,
      maybePromptShare,
      insertReceipt,
      addUploadingPlaceholder,
      removeUploadingPlaceholder,
    ],
  );

  // A large multi-select enters the bulk-backfill flow (Plan 3): client-side
  // dedup + precheck + throttled parallel upload, with no per-receipt SSE
  // storm. Smaller selections keep the immediate per-file upload.
  const handlePrepared = useCallback(
    async (prepared: PreparedReceipt[]) => {
      if (prepared.length === 0) return;
      // Quality pre-check (D4): drop obviously bad photos BEFORE any upload,
      // so neither a lifetime scan/attempt nor AI budget is spent on a photo
      // the parse would fail anyway. The toast tells the user how to retake.
      const { accepted, rejected } = await screenPreparedReceipts(prepared);
      if (rejected.length > 0) {
        present({
          message: receiptQualityRejectionMessage(rejected, prepared.length),
          duration: 6000,
        });
      }
      if (accepted.length === 0) return;
      // Bulk backfill is only for many independent single photos (a large
      // multi-select). PDFs and multi-segment receipts always upload one by one.
      if (shouldUseBatchUpload(accepted, RECEIPT_BATCH_MIN_FILES)) {
        // Batches end in the list/triage, never in an auto-opened detail.
        autoOpenScanId.current = null;
        const images = accepted.map((receipt) => receipt.images[0]);
        const result = await batchUpload.startBatch(images);
        if (result) {
          // The batch's receipts are suppressed from per-entity events; reload
          // page 0 so they appear (the complete event reloads other members the
          // same way), then open triage as the post-batch home.
          await reload();
          present({ message: batchSummaryMessage(result), duration: 6000 });
          setTriageBatchId(result.batchId);
        }
        return;
      }
      await uploadAll(accepted);
    },
    [batchUpload, reload, uploadAll, present],
  );

  // Shared upload for a captured long receipt (manual multi-photo OR sweep): the
  // capture step already downscaled to fit the caps; upload the segments as one
  // scan the server merges. Kept separate so both capture flows reuse it.
  const uploadReceiptSegments = useCallback(
    async (segments: CapturedReceiptImage[]) => {
      if (segments.length === 0) return;
      // Quality pre-check (D4): a blurred or washed-out part would fail the
      // whole merged parse, so reject before upload with retake guidance.
      // Cut-off is not checked - segments clip the receipt by design.
      const qualityIssue = await screenLongReceiptSegments(segments);
      if (qualityIssue) {
        present({
          message: longReceiptQualityMessage(qualityIssue),
          duration: 6000,
        });
        return;
      }
      // If a pathological capture still can't fit BOTH the combined and the
      // per-segment caps, tell the user plainly instead of firing a request the
      // server rejects as a generic "Invalid input" (which reads as a silent
      // failure - the receipt never appears).
      if (!segmentsFitUploadCaps(segments)) {
        present({
          message:
            'This long receipt is too large to upload. Try two tighter, closer photos.',
          duration: 6000,
        });
        return;
      }
      const [first, ...rest] = segments;
      // IP1: instant "Reading receipt…" card before the POST is sent. A long
      // receipt is always a camera capture.
      const tempId = addUploadingPlaceholder('camera');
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
              // A long receipt is one scan: auto-open it when the parse lands.
              autoOpenScanId.current = response.receipt.id;
              // IP4 atomic handoff: drop the placeholder AND insert the real
              // 'P' row the 201 returned in one batched update (same as
              // uploadAll). Held rows are excluded from the list, so only the
              // placeholder is removed.
              removeUploadingPlaceholder(tempId);
              if (!response.held) insertReceipt(response.receipt);
              return response;
            }),
        {
          context: 'upload long receipt',
          awaitSSEConfirmation: true,
          showErrorToast: false,
          // IP5 rollback: drop the placeholder, then route the error.
          onError: (error) => {
            removeUploadingPlaceholder(tempId);
            handleScanError(error);
          },
        },
      );
      // Only confirm on success - a long receipt is one scan, so the cap 429
      // routes to the paywall via handleScanError instead of a false "saved".
      if (result.ok) {
        present({
          message:
            segments.length === 1
              ? 'Receipt saved; reading it now'
              : `Receipt saved (${segments.length} photos merged); reading it now`,
          duration: 6000,
        });
        maybePromptShare();
      }
    },
    [
      budgetId,
      request,
      present,
      handleScanError,
      maybePromptShare,
      insertReceipt,
      addUploadingPlaceholder,
      removeUploadingPlaceholder,
    ],
  );

  const uploadLongReceipt = useCallback(async () => {
    const segments = await captureLongReceipt(
      () =>
        new Promise<boolean>((resolve) => {
          setPartConfirm({ resolve });
        }),
    );
    await uploadReceiptSegments(segments);
  }, [captureLongReceipt, uploadReceiptSegments]);

  // Prototype: long receipt captured as one continuous top-to-bottom sweep.
  const uploadLongReceiptSweep = useCallback(async () => {
    const segments = await captureLongReceiptSweep();
    await uploadReceiptSegments(segments);
  }, [captureLongReceiptSweep, uploadReceiptSegments]);

  // Capture sources, passed to ScanReceiptMenu which decides which to show per
  // platform (e.g. "Choose from Library" only on native; camera options only
  // when a camera exists). The menu renders as a drawer on phones and a dialog
  // on desktop.
  const handleTakePhoto = useCallback(() => {
    void captureFromCamera().then((images) =>
      handlePrepared(
        images.map((image) => ({ images: [image], src: 'camera' as const })),
      ),
    );
  }, [captureFromCamera, handlePrepared]);

  const handleChooseLibrary = useCallback(() => {
    void pickFromLibrary().then(handlePrepared);
  }, [pickFromLibrary, handlePrepared]);

  const handlePickFiles = useCallback(() => {
    void pickFiles().then(handlePrepared);
  }, [pickFiles, handlePrepared]);

  const quotaLow =
    quota !== null && quota.limit !== null && quota.remaining !== null
      ? quota.remaining / quota.limit <= QUOTA_HINT_THRESHOLD
      : false;

  // The capture menu header repeats the remaining allowance once it runs low.
  const captureTitle =
    quotaLow && quota
      ? `Scan Receipt (${quota.remaining} scan${quota.remaining === 1 ? '' : 's'} left)`
      : 'Scan Receipt';

  // Allowance line: free shows "X of N scans left"; premium shows nothing
  // (its credit allowance lives in the main menu meter), except a brief notice
  // when the shared AI credits are too low to scan, explaining the disabled
  // button.
  const quotaLabel: string | null = !quota
    ? null
    : quota.limit !== null
      ? scanQuotaLabel(quota)
      : quota.canScan
        ? null
        : OUT_OF_AI_CREDITS_NOTICE;

  // Premium with no AI credits left to finish a scan: hard-disable the button.
  // Free at cap stays tappable so the tap opens the conversion paywall.
  const scanDisabled = quota?.isPremium === true && !quota.canScan;
  // The reason a disabled Scan shows, on the toolbar button and the empty state alike.
  const scanDisabledTitle = scanDisabled ? OUT_OF_AI_CREDITS_NOTICE : undefined;

  // A free user who has exhausted their lifetime allowance sees the upgrade
  // paywall instead of the capture sheet (the conversion moment).
  const handleScanTap = useCallback(() => {
    if (isAtFreeScanCap(quota)) presentScanCapPaywall();
    else setShowCaptureSheet(true);
  }, [quota, presentScanCapPaywall]);

  // Desktop drag-and-drop: a dropped receipt or PDF uploads without opening the
  // menu. Mirrors the scan button's gating (free at cap -> upgrade paywall,
  // premium out of AI credits -> credits notice), since a drop has no disabled
  // state to lean on the way the button does. Inert on touch, which never fires
  // drag events, so the overlay only ever appears on desktop.
  const handleFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      if (scanDisabled) {
        // Blocked premium user: pair the refusal with the purchase surface.
        present({
          message: OUT_OF_AI_CREDITS_NOTICE,
          duration: 6000,
          buttons: [
            {
              text: ADD_AI_CREDITS_LABEL,
              handler: () => setShowAddAiCredits(true),
            },
          ],
        });
        return;
      }
      if (isAtFreeScanCap(quota)) {
        presentScanCapPaywall();
        return;
      }
      const prepared = await prepareReceiptFiles(files, 'file');
      await handlePrepared(prepared);
    },
    [scanDisabled, quota, present, presentScanCapPaywall, handlePrepared],
  );

  // Disabled while the capture menu is open so the dialog's own drop zone is the
  // single target then (the dialog lives inside this content in the React tree).
  const { isDragging, dragProps } = useReceiptFileDrop(
    handleFiles,
    showCaptureSheet,
  );

  // Opening a receipt navigates to its full-page detail (slice 5a). Every open
  // site on this page - the list row and the post-upload auto-open -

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

  // Stable props for the auto-link IonToast so storm re-renders do not recreate
  // the overlay (see AUTO_LINK_TOAST_ATTRS).
  const dismissAutoLinkToast = useCallback(() => setAutoLinkToast(null), []);
  const autoLinkToastButtons = useMemo(
    () =>
      autoLinkToast
        ? [
            {
              text: 'View',
              handler: () => openReceipt(autoLinkToast.receiptId),
            },
            {
              text: 'Undo',
              handler: () => void handleUndoAutoLink(autoLinkToast.receiptId),
            },
            { text: '✕', role: 'cancel' as const },
          ]
        : [],
    [autoLinkToast, openReceipt, handleUndoAutoLink],
  );

  return (
    <IonPage>
      {/* Allowance line (centered between the left actions and the Scan "+"):
          free sees "X of N scans left"; premium sees nothing (its shared AI
          credit allowance is in the main menu meter) unless the credits are
          too low to scan. Hidden for read-only members. The toolbar lives in the header so
          it stays pinned and never scrolls with the receipt list. */}
      <IonHeader className="ion-no-border">
        <EBToolbar
          className="receipts-toolbar"
          testId="receipts-toolbar"
          leftItems={toolbarItems}
          centerContent={
            quota && !isReadOnly && quotaLabel ? (
              <span className="receipts-quota-center">
                <IonNote
                  color={scanQuotaColor(quota)}
                  data-testid="scan-quota-line"
                >
                  {quotaLabel}
                </IonNote>
                {/* Premium blocked on AI credits: the purchase surface (D8)
                    sits right beside the notice that explains it. */}
                {scanDisabled && (
                  <IonButton
                    size="small"
                    fill="clear"
                    onClick={() => setShowAddAiCredits(true)}
                    data-testid="add-ai-credits-button"
                  >
                    {ADD_AI_CREDITS_LABEL}
                  </IonButton>
                )}
              </span>
            ) : undefined
          }
          // Pin the two primary actions so neither collapses into the overflow
          // menu on narrow screens (read-only members get neither): Sync, which
          // builds or updates the budget from these receipts, then the Scan "+".
          // Premium with no AI credits left is disabled; free at cap stays
          // tappable (paywall).
          rightContent={
            isReadOnly ? undefined : (
              <>
                <ReceiptBudgetSyncButton
                  budgetId={budgetId}
                  sync={receiptSync}
                />
                <IconButton
                  ionIcon={addOutline}
                  ariaLabel="Scan receipt"
                  title={scanDisabledTitle}
                  testId="scan-fab"
                  onClick={handleScanTap}
                  disabled={scanDisabled}
                />
              </>
            )
          }
        />
      </IonHeader>
      <IonContent {...dragProps}>
        {/* Desktop drag-and-drop affordance: shown only while a file is dragged
            over the page. Touch devices fire no drag events, so it never appears
            there; pointer-events:none lets the drop fall through to IonContent. */}
        {isDragging && (
          <div className="receipts-dropzone-overlay" aria-hidden="true">
            <Icon
              ionIcon={cloudUploadOutline}
              size="56px"
              color="var(--ion-color-primary)"
            />
            <span className="receipts-dropzone-overlay__text">
              Drop receipt or PDF to scan
            </span>
          </div>
        )}

        {/* Collapsed-by-default explainer of what scanning gets the user
            (budgeting, free insights, honest price comparison, recaps, tax
            report). Shown to everyone, including read-only members, as feature
            context. */}
        <ReceiptScanBenefits />

        {/* Sync-flow surfaces (S7): progress strip, retryable failure with
            the credits purchase surface, the pre-spend confirm, and the
            Build review. Rendered for edit members only (read-only members
            cannot sync; the toolbar button is gated the same way). */}
        {!isReadOnly && (
          <ReceiptSyncPanel budgetId={budgetId} sync={receiptSync} />
        )}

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

        {/* An in-flight instant placeholder counts as content: it must show
            even before the first real row exists, so the loading/empty/error
            branches only apply when BOTH lists are empty (IP2). */}
        {receipts.length === 0 &&
        uploadingPlaceholders.length === 0 &&
        isLoading ? (
          // The initial page-0 fetch: without this branch the page rendered an
          // empty IonList (no rows, no spinner, no empty-state) for the whole
          // load window, which read as "the list does not render".
          <div className="receipts-list-loading" data-testid="receipts-loading">
            <IonSpinner />
          </div>
        ) : receipts.length === 0 &&
          uploadingPlaceholders.length === 0 &&
          error ? (
          <div className="receipts-list-error" data-testid="receipts-error">
            <IonNote color="danger">{error}</IonNote>
            <IonButton
              fill="outline"
              size="small"
              onClick={() => void reload()}
            >
              Try again
            </IonButton>
          </div>
        ) : receipts.length === 0 && uploadingPlaceholders.length === 0 ? (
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
            icon={receiptOutline}
            // The same gates as the toolbar's Scan button: a read-only viewer
            // gets no scan entry point, and premium with no AI credits left is
            // disabled (free at cap stays tappable: the paywall speaks).
            action={
              isFiltered || isReadOnly
                ? undefined
                : {
                    label: 'Scan a receipt',
                    onClick: handleScanTap,
                    disabled: scanDisabled,
                    title: scanDisabledTitle,
                  }
            }
          />
        ) : (
          <IonList className="eb-lined-list" data-testid="receipts-list">
            {/* Instant "Reading receipt…" placeholders (IP1-IP3), newest first,
                rendered ABOVE the real rows. They carry no real receipt to open,
                so their chevron is inert. */}
            {uploadingPlaceholders.map((placeholder) => (
              <ReceiptListItem
                key={placeholder.id}
                receipt={placeholder}
                onClick={() => {}}
              />
            ))}
            {receipts.map((receipt) => (
              <ReceiptListItem
                key={receipt.id}
                receipt={receipt}
                isNew={newIds.has(receipt.id)}
                linkedTo={
                  receipt.schId ? linkedFlowNames.get(receipt.schId) : undefined
                }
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
          // Disable while a page-0 reload is in flight (e.g. applying a filter)
          // so the in-flight reload cannot consume the one infinite-scroll
          // trigger; re-enabling once isLoading settles re-arms the observer.
          disabled={!hasMore || isLoading}
          data-testid="receipts-infinite-scroll"
        >
          <IonInfiniteScrollContent loadingText="Loading more receipts…" />
        </IonInfiniteScroll>

        <ScanReceiptMenu
          isOpen={showCaptureSheet}
          onClose={() => setShowCaptureSheet(false)}
          title={captureTitle}
          onTakePhoto={handleTakePhoto}
          onChooseLibrary={handleChooseLibrary}
          onPickFiles={handlePickFiles}
          onLongReceipt={uploadLongReceipt}
          onLongReceiptSweep={canSweep ? uploadLongReceiptSweep : undefined}
          onDropFiles={handleFiles}
        />

        {/* Zero-touch auto-link toast. Declarative (not the imperative central
            present()) on purpose: the auto-link fires from an SSE-driven state
            update amid a burst of receipts re-renders, and an imperatively
            presented overlay does not survive that render storm (it resolves
            but never sticks in the DOM). A state-driven IonToast is reconciled
            by React and is reliable. Styled to match the central toast. */}
        <IonToast
          isOpen={!!autoLinkToast}
          message={
            autoLinkToast ? `Saved and linked: ${autoLinkToast.itemLabel}` : ''
          }
          position={APP_TOAST_POSITION}
          cssClass={APP_TOAST_CSS_CLASS}
          htmlAttributes={AUTO_LINK_TOAST_ATTRS}
          onDidDismiss={dismissAutoLinkToast}
          buttons={autoLinkToastButtons}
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

        {/* "Add 500 AI Credits" (D8): offered wherever the scan gate blocks a
            premium member. Refetch the quota on close - a completed purchase
            unblocks scanning immediately. */}
        <AddAiCreditsModal
          isOpen={showAddAiCredits}
          onClose={() => {
            setShowAddAiCredits(false);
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

        {triageBatchId && (
          <BatchTriageModal
            isOpen={!!triageBatchId}
            onClose={() => setTriageBatchId(null)}
            budgetId={budgetId}
            batchId={triageBatchId}
          />
        )}
      </IonContent>
    </IonPage>
  );
};

export default ReceiptsPage;
