/**
 * Reciprocal receipt visibility + scan entry point (receipt plan 1, 7.2 /
 * 7.4): attached receipts surface on the event modal and on History
 * detail (paperclip + merchant/total), and both offer the same scan
 * action. A scan from an event pre-sets the attachment (no suggestion
 * run); a scan from History lands as a history_id attachment.
 *
 * Scanning is an AI operation, so the strip reports a `busy` flag to its host
 * modal (onBusyChange) that spans the whole wait - the upload AND the
 * server-side parse (pst 'P', "reading…"). The host raises the standard AI
 * wait overlay (the pig) and blocks dismissal until the receipt is read, so a
 * user can't close the dialog out from under an in-flight parse. A missed
 * parse-completion event can't trap them: after PARSE_BLOCK_TIMEOUT_MS the
 * strip stops blocking and falls back to the passive "(reading…)" row.
 */

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { IonItem, IonItemGroup, IonLabel, IonNote } from '@ionic/react';
import { attachOutline, cameraOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { useAppToast } from '@/core/hooks/useAppToast';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';
import type { Receipt } from '@my-eb-app/shared/schemas/budget-tracker';
import { receiptApiService } from '../services/ReceiptApiService';
import { useReceiptCapture } from '../hooks/useReceiptCapture';
import {
  checkReceiptImageQuality,
  receiptQualityRejectionMessage,
} from '../utils/receiptQualityGate';
import { formatCents } from '../utils/receiptMoney';
import '../receipts.scss';

/**
 * Safety cap on how long the host modal stays blocked waiting for a parse.
 * Mirrors the receipt list's processing-poll timeout: a missed completion
 * event must never leave an eternal wait overlay.
 */
const PARSE_BLOCK_TIMEOUT_MS = 30_000;

interface EventReceiptsStripProps {
  budgetId: string;
  schId?: string;
  pos?: number;
  histId?: string;
  /**
   * Reports whether a scan/parse is in flight so the host modal can show the
   * standard AI wait overlay (pig) and block dismissal until the receipt is
   * read. Fires false on unmount so a closing modal never stays blocked.
   */
  onBusyChange?: (busy: boolean) => void;
  /**
   * Open the full-page receipt detail (D7 / slice 5d). The strip is reused
   * inside two host modals, so it does NOT own navigation: it raises the open
   * intent and each host runs its own dismiss-then-navigate (via
   * `useOpenReceiptDetail`), otherwise the detail page would render behind the
   * host's modal overlay.
   *
   * `targetEvent` (slice 8 / D5): in the live event-edit context the strip
   * passes the event the receipt belongs to so the detail page pre-selects it
   * as the association target. Omitted in the History context (a resolved
   * event), so a History open stays a plain attachment view.
   */
  onOpenReceipt: (
    receiptId: string,
    targetEvent?: { schId: string; pos: number },
  ) => void;
}

const EventReceiptsStrip: React.FC<EventReceiptsStripProps> = ({
  budgetId,
  schId,
  pos,
  histId,
  onBusyChange,
  onOpenReceipt,
}) => {
  const { request } = useApiRequest();
  const { present } = useAppToast();
  const { isReadOnly } = useBudgetPermission();
  const { captureFromCamera } = useReceiptCapture();
  const [receipts, setReceipts] = useState<Receipt[] | null>(null);
  const [uploading, setUploading] = useState(false);
  // After the safety cap elapses we stop blocking even if a parse is still
  // pending; reset at the start of each new scan.
  const [parseWaitExpired, setParseWaitExpired] = useState(false);
  // `uploading` only flips true AFTER the camera returns, so a double-tap
  // during the camera-open window would launch two captures. This ref is set
  // synchronously, before the camera opens, to drop the second tap.
  const scanInFlight = useRef(false);
  // Slice 8 (D5): the just-scanned receipt to auto-open once it finishes
  // parsing. The detail page loads the receipt + its parsed lines ONCE, so we
  // wait for the parse to complete (the same wait the busy overlay already
  // spans) before navigating, rather than landing on an empty "reading…" page.
  const [autoOpenId, setAutoOpenId] = useState<string | null>(null);

  // The event this strip belongs to, surfaced to the detail page as the
  // association pre-target (D5). Defined ONLY in the live event-edit context
  // (schId + pos, no histId): a History attachment points at a resolved event
  // that the confirm cannot post toward, so opens from History carry no target.
  const eventTarget = useMemo(
    () => (!histId && schId && pos !== undefined ? { schId, pos } : undefined),
    [histId, schId, pos],
  );

  const reload = useCallback(() => {
    void receiptApiService
      .listForAttachment(budgetId, { schId, pos, histId })
      .then(setReceipts)
      .catch(() => setReceipts([]));
  }, [budgetId, schId, pos, histId]);

  useEffect(() => {
    if (!histId && (!schId || pos === undefined)) {
      setReceipts([]);
      return;
    }
    reload();
  }, [reload, histId, schId, pos]);

  // Keep the strip live: any receipt SSE for this budget (the scan saving, the
  // parse completing, a delete) refreshes the attached set. Without this the
  // "(reading…)" row would never flip to the parsed merchant/total - or clear
  // the wait overlay - until the modal was reopened.
  useEffect(() => {
    const sub = receiptApiService.receiptsChanged$.subscribe((changed) => {
      if (changed !== null && changed !== budgetId) return;
      reload();
    });
    return () => sub.unsubscribe();
  }, [budgetId, reload]);

  const hasPending = receipts?.some((r) => r.pst === 'P') ?? false;
  const busy = uploading || (hasPending && !parseWaitExpired);

  // Safety cap: a missed parse-completion event must never trap the user
  // behind the wait overlay. After the timeout we stop blocking and fall back
  // to the passive "(reading…)" row (the list poll + reconnect heal the row).
  useEffect(() => {
    if (!hasPending || parseWaitExpired) return;
    const timer = setTimeout(
      () => setParseWaitExpired(true),
      PARSE_BLOCK_TIMEOUT_MS,
    );
    return () => clearTimeout(timer);
  }, [hasPending, parseWaitExpired]);

  // Report the wait state to the host modal; release it on unmount so a modal
  // that closes mid-parse (via its own flow) never stays blocked.
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);
  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);

  // Slice 8 (D5): once the just-scanned receipt finishes parsing (no longer
  // 'P', whether it completed or failed), open the detail page pre-targeted to
  // this event. Driven by the same SSE-fed `receipts` refresh that clears the
  // busy overlay, so the page never opens on a still-reading receipt. The host
  // runs its own dismiss-then-navigate (and may veto on unsaved edits).
  useEffect(() => {
    if (!autoOpenId || !receipts) return;
    const scanned = receipts.find((r) => r.id === autoOpenId);
    if (scanned && scanned.pst !== 'P') {
      setAutoOpenId(null);
      onOpenReceipt(autoOpenId, eventTarget);
    }
  }, [autoOpenId, receipts, onOpenReceipt, eventTarget]);

  const handleScan = async () => {
    if (!schId || pos === undefined) return;
    // Synchronous in-flight guard: a second tap before the camera returns
    // (and before `uploading` flips true) is ignored, so we never run two
    // captures/uploads from one intent.
    if (scanInFlight.current) return;
    scanInFlight.current = true;
    try {
      const images = await captureFromCamera();
      if (images.length === 0) return;
      // Quality pre-check (D4): reject an obviously bad photo BEFORE the
      // upload spends a scan/attempt, with guidance on how to retake it.
      const qualityIssue = await checkReceiptImageQuality(images[0], true);
      if (qualityIssue) {
        present({
          message: receiptQualityRejectionMessage([qualityIssue], 1),
          duration: 6000,
        });
        return;
      }
      setParseWaitExpired(false);
      setUploading(true);
      const result = await request(
        (opts) =>
          receiptApiService.upload(
            budgetId,
            images[0].base64,
            images[0].mimeType,
            { schId, pos, ...(histId && { histId }) },
            opts,
          ),
        {
          context: 'scan receipt for event',
          successMessage: 'Receipt saved; reading it now',
          awaitSSEConfirmation: true,
          onSettled: () => {
            setUploading(false);
            reload();
          },
        },
      );
      // D5: queue the auto-open of the freshly-scanned receipt, but only in the
      // live event-edit context (eventTarget present). A History scan keeps its
      // attach-only behavior. The auto-open effect fires once the parse settles.
      if (result.ok && result.data && eventTarget) {
        setAutoOpenId(result.data.receipt.id);
      }
    } finally {
      scanInFlight.current = false;
    }
  };

  if (receipts === null) return null;
  if (receipts.length === 0 && isReadOnly) return null;

  // The strip renders INSIDE its host modal's IonList, as rows of that list:
  // an IonItemGroup (not a bare div, which would sit between the list and its
  // items) whose items inherit the host's item padding and type scale. The
  // scan control is a field row like its neighbours, so its icon starts on the
  // same edge as their labels and its text follows the app font size (R001).
  return (
    <IonItemGroup data-testid="event-receipts-strip">
      {receipts.map((receipt) => (
        <IonItem
          key={receipt.id}
          button
          lines="none"
          onClick={() => onOpenReceipt(receipt.id, eventTarget)}
          data-testid="event-receipt-row"
        >
          <Icon ionIcon={attachOutline} slot="start" />
          <IonLabel>
            {receipt.mer ?? 'Receipt'}
            {receipt.pst === 'P' && ' (reading…)'}
          </IonLabel>
          <IonNote slot="end">{formatCents(receipt.tot, receipt.cur)}</IonNote>
        </IonItem>
      ))}
      {!isReadOnly && schId && pos !== undefined && (
        <IonItem
          button
          detail={false}
          lines="none"
          disabled={busy}
          onClick={() => void handleScan()}
          data-testid="scan-for-event"
        >
          <Icon ionIcon={cameraOutline} slot="start" />
          <IonLabel>Scan receipt</IonLabel>
        </IonItem>
      )}
    </IonItemGroup>
  );
};

export default EventReceiptsStrip;
