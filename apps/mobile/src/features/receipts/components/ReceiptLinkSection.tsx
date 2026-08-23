/**
 * Link section for the receipt detail page (receipt plan 1, 7.3).
 *
 * Receipts attach as annotations only (mode 'A'). The "Record as a
 * transaction" path (mode 'R') was retired (D6) once itemized association
 * took over posting, so there is no attach-mode choice and unlink is a
 * single tap.
 *
 * Renders by attachment state:
 * - Linked: who it's linked to + a one-tap Unlink.
 * - Unlinked with a suggestion: one-tap Link accept.
 * - No match: nothing to act on here (the user itemizes / adds to budget).
 * - bnk offer (D10): "Always match {merchant} to {item}?" one tap,
 *   declinable.
 */

import React, { useEffect, useState } from 'react';
import { IonButton, IonChip, IonItem, IonLabel } from '@ionic/react';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { DateUtils } from '@my-eb-app/shared';
import { useDateFormatPreference } from '@/core/contexts/DateFormatContext';
import type { Receipt } from '@my-eb-app/shared/schemas/budget-tracker';
import {
  receiptApiService,
  type ReceiptSuggestion,
} from '../services/ReceiptApiService';
import { attachmentState } from './ReceiptListItem';
import { useLinkedFlowNames } from '../hooks/useLinkedFlowNames';

interface ReceiptLinkSectionProps {
  receipt: Receipt;
  onChanged: (receipt: Receipt) => void;
  /**
   * The host page's edit-mode flag. Link/unlink/offer are IMMEDIATE
   * mutations (not drafts), so - like the toolbar Delete - they stay usable
   * from the read-only view and lock only WHILE an edit session is open:
   * they bump the receipt version, which must never collide with the pending
   * combined Save.
   */
  editing?: boolean;
}

const ReceiptLinkSection: React.FC<ReceiptLinkSectionProps> = ({
  receipt,
  onChanged,
  editing = false,
}) => {
  const dateFormat = useDateFormatPreference();
  const { request } = useApiRequest();
  const [suggestions, setSuggestions] = useState<ReceiptSuggestion[]>([]);
  const [bnkOffer, setBnkOffer] = useState<{
    flowId: string;
    flowName: string;
    merchant: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const state = attachmentState(receipt);
  // Same lookup the list uses: the payload carries the schedule id, not the
  // flow name (no extra request, the flows are already hydrated app-wide).
  const linkedFlowNames = useLinkedFlowNames();
  const linkedTo = receipt.schId
    ? linkedFlowNames.get(receipt.schId)
    : undefined;

  useEffect(() => {
    if (state !== 'unattached' || receipt.pst !== 'C') return;
    let cancelled = false;
    void receiptApiService
      .getSuggestions(receipt.bgt, receipt.id)
      .then((result) => {
        if (cancelled) return;
        setSuggestions(result.suggestions);
        setBnkOffer(result.bnkOffer ?? null);
      })
      .catch(() => {
        if (!cancelled) setSuggestions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [receipt.bgt, receipt.id, receipt.ver, state, receipt.pst]);

  const top = suggestions[0];

  const handleAccept = async () => {
    if (!top) return;
    setBusy(true);
    await request(
      (opts) =>
        receiptApiService.attach(
          receipt.bgt,
          receipt.id,
          {
            schId: top.schId,
            pos: top.pos,
            mode: 'A',
            histId: top.histId,
            txHash: top.txHash,
            ver: receipt.ver,
            source: 'suggestion',
            stage: top.stage,
          },
          opts,
        ),
      {
        context: 'link receipt',
        successMessage: `Linked to ${top.flowName}`,
        awaitSSEConfirmation: true,
        onSuccess: (updated) => updated && onChanged(updated as Receipt),
        onSettled: () => setBusy(false),
      },
    );
  };

  const handleUnlink = async () => {
    setBusy(true);
    await request(
      (opts) =>
        receiptApiService.detach(
          receipt.bgt,
          receipt.id,
          { ver: receipt.ver },
          opts,
        ),
      {
        context: 'unlink receipt',
        successMessage: 'Receipt unlinked',
        awaitSSEConfirmation: true,
        onSuccess: (result) => {
          const detached = result as {
            receipt: Receipt;
          } | null;
          if (detached?.receipt) onChanged(detached.receipt);
        },
        onSettled: () => setBusy(false),
      },
    );
  };

  const handleBnkOffer = async () => {
    if (!bnkOffer) return;
    await request(
      (opts) =>
        receiptApiService
          .acceptBnkOffer(receipt.bgt, receipt.id, bnkOffer.flowId, opts)
          .then(() => setBnkOffer(null)),
      {
        context: 'set merchant match',
        successMessage: `${bnkOffer.merchant} will always match ${bnkOffer.flowName}`,
        awaitSSEConfirmation: true,
      },
    );
  };

  if (receipt.pst !== 'C') return null;

  if (state !== 'unattached') {
    return (
      <IonItem lines="none" data-testid="link-section-linked">
        <IonLabel>
          {/* Name the target, like the list badge does: "Linked" alone left the
              user to guess what it was linked to. */}
          {linkedTo
            ? state === 'resolved'
              ? `Linked to ${linkedTo} (resolved)`
              : `Linked to ${linkedTo}`
            : state === 'resolved'
              ? 'Linked (resolved)'
              : 'Linked'}
        </IonLabel>
        <IonButton
          slot="end"
          size="small"
          fill="outline"
          className="receipt-link-action"
          disabled={busy || state === 'resolved' || editing}
          data-testid="unlink-button"
          onClick={() => void handleUnlink()}
        >
          Unlink
        </IonButton>
      </IonItem>
    );
  }

  // Unattached with nothing to offer (no suggestion, no merchant-match): render
  // nothing rather than an empty box, so the review form carries no dead trailing
  // space beneath the fields in the read-only view.
  if (!top && !bnkOffer) return null;

  return (
    <div data-testid="link-section-unattached">
      {top && (
        <IonItem lines="none" data-testid="suggestion-card">
          <IonLabel>
            <h3>
              Link to {top.flowName}
              {top.eventDate
                ? `, ${DateUtils.formatDate(new Date(`${top.eventDate}T12:00:00Z`), dateFormat)}`
                : ''}
            </h3>
            <p>
              {top.stage === 'transaction'
                ? 'Matches a bank transaction'
                : top.stage === 'merchant'
                  ? 'You linked this merchant here before'
                  : 'Matches this event'}
            </p>
          </IonLabel>
          <IonButton
            slot="end"
            size="small"
            className="receipt-link-action"
            disabled={busy || editing}
            onClick={handleAccept}
            data-testid="accept-suggestion"
          >
            Link
          </IonButton>
        </IonItem>
      )}
      {bnkOffer && (
        <IonChip
          disabled={editing}
          onClick={editing ? undefined : handleBnkOffer}
          data-testid="bnk-offer-chip"
        >
          <IonLabel>
            Always match {bnkOffer.merchant} to {bnkOffer.flowName}?
          </IonLabel>
        </IonChip>
      )}
    </div>
  );
};

export default ReceiptLinkSection;
