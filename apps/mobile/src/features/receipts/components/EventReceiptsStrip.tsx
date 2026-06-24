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

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { IonButton, IonItem, IonLabel, IonNote } from '@ionic/react';
import { attachOutline, cameraOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { useBudgetPermission } from '@/features/budget-tracker/hooks/useBudgetPermission';
import type { Receipt } from '@my-eb-app/shared/schemas/budget-tracker';
import { receiptApiService } from '../services/ReceiptApiService';
import { useReceiptCapture } from '../hooks/useReceiptCapture';
import { formatCents } from './ItemizeReceiptDialog';
import ReceiptReviewModal from './ReceiptReviewModal';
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
}

const EventReceiptsStrip: React.FC<EventReceiptsStripProps> = ({
  budgetId,
  schId,
  pos,
  histId,
  onBusyChange,
}) => {
  const { request } = useApiRequest();
  const { isReadOnly } = useBudgetPermission();
  const { captureFromCamera } = useReceiptCapture();
  const [receipts, setReceipts] = useState<Receipt[] | null>(null);
  const [openReceiptId, setOpenReceiptId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  // After the safety cap elapses we stop blocking even if a parse is still
  // pending; reset at the start of each new scan.
  const [parseWaitExpired, setParseWaitExpired] = useState(false);
  // `uploading` only flips true AFTER the camera returns, so a double-tap
  // during the camera-open window would launch two captures. This ref is set
  // synchronously, before the camera opens, to drop the second tap.
  const scanInFlight = useRef(false);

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
      setParseWaitExpired(false);
      setUploading(true);
      await request(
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
    } finally {
      scanInFlight.current = false;
    }
  };

  if (receipts === null) return null;
  if (receipts.length === 0 && isReadOnly) return null;

  return (
    <div className="event-receipts-strip" data-testid="event-receipts-strip">
      {receipts.map((receipt) => (
        <IonItem
          key={receipt.id}
          button
          lines="none"
          onClick={() => setOpenReceiptId(receipt.id)}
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
        <IonButton
          fill="clear"
          size="small"
          disabled={busy}
          onClick={() => void handleScan()}
          data-testid="scan-for-event"
        >
          <Icon ionIcon={cameraOutline} />
          &nbsp;Scan receipt
        </IonButton>
      )}
      {openReceiptId && (
        <ReceiptReviewModal
          isOpen={!!openReceiptId}
          onClose={() => {
            setOpenReceiptId(null);
            reload();
          }}
          budgetId={budgetId}
          receiptId={openReceiptId}
        />
      )}
    </div>
  );
};

export default EventReceiptsStrip;
