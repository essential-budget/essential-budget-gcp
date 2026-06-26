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
 * - No match: the "Paid from" selector becomes an explicit step (user
 *   decision: an account or None), stored as suggestion-scoping metadata.
 * - bnk offer (D10): "Always match {merchant} to {item}?" one tap,
 *   declinable.
 */

import React, { useEffect, useState } from 'react';
import {
  IonButton,
  IonChip,
  IonItem,
  IonLabel,
  IonSelect,
  IonSelectOption,
} from '@ionic/react';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import FieldLabel from '@/core/components/FieldLabel';
import { EntityStateStore } from '@/services/api/EntityStateStore';
import type { Receipt } from '@my-eb-app/shared/schemas/budget-tracker';
import {
  receiptApiService,
  type ReceiptSuggestion,
} from '../services/ReceiptApiService';
import { attachmentState } from './ReceiptListItem';

interface ReceiptLinkSectionProps {
  receipt: Receipt;
  onChanged: (receipt: Receipt) => void;
}

const ReceiptLinkSection: React.FC<ReceiptLinkSectionProps> = ({
  receipt,
  onChanged,
}) => {
  const { request } = useApiRequest();
  const [suggestions, setSuggestions] = useState<ReceiptSuggestion[]>([]);
  const [bnkOffer, setBnkOffer] = useState<{
    itemId: string;
    itemName: string;
    merchant: string;
  } | null>(null);
  const [paidFrom, setPaidFrom] = useState<string>('none');
  const [busy, setBusy] = useState(false);

  const state = attachmentState(receipt);
  const accounts = EntityStateStore.getInstance().currentAccounts ?? [];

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
        successMessage: `Linked to ${top.itemName}`,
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

  const handlePaidFrom = async (accountId: string) => {
    // Optimistic: reflect the choice immediately, but remember the prior value
    // so a failed persist reverts the selector (never show a value the server
    // did not actually store).
    const previous = receipt.paidFrom ?? paidFrom;
    setPaidFrom(accountId);
    await request(
      (opts) =>
        receiptApiService.updateFields(
          receipt.bgt,
          receipt.id,
          {
            paidFrom: accountId === 'none' ? null : accountId,
            ver: receipt.ver,
          },
          opts,
        ),
      {
        context: 'set paid-from account',
        awaitSSEConfirmation: true,
        onSuccess: (updated) => updated && onChanged(updated as Receipt),
        onError: () => setPaidFrom(previous),
      },
    );
  };

  const handleBnkOffer = async () => {
    if (!bnkOffer) return;
    await request(
      (opts) =>
        receiptApiService
          .acceptBnkOffer(receipt.bgt, receipt.id, bnkOffer.itemId, opts)
          .then(() => setBnkOffer(null)),
      {
        context: 'set merchant match',
        successMessage: `${bnkOffer.merchant} will always match ${bnkOffer.itemName}`,
        awaitSSEConfirmation: true,
      },
    );
  };

  if (receipt.pst !== 'C') return null;

  if (state !== 'unattached') {
    return (
      <IonItem lines="none" data-testid="link-section-linked">
        <IonLabel>
          {state === 'resolved' ? 'Linked (resolved)' : 'Linked'}
        </IonLabel>
        <IonButton
          slot="end"
          fill="outline"
          disabled={busy || state === 'resolved'}
          data-testid="unlink-button"
          onClick={() => void handleUnlink()}
        >
          Unlink
        </IonButton>
      </IonItem>
    );
  }

  return (
    <div data-testid="link-section-unattached">
      {top ? (
        <IonItem lines="none" data-testid="suggestion-card">
          <IonLabel>
            <h3>
              Link to {top.itemName}
              {top.eventDate
                ? `, ${new Date(`${top.eventDate}T12:00:00Z`).toLocaleDateString()}`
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
            disabled={busy}
            onClick={handleAccept}
            data-testid="accept-suggestion"
          >
            Link
          </IonButton>
        </IonItem>
      ) : (
        // No match (7.3 stage 4): explicit "Paid from" step
        <div
          className="receipt-field receipt-field--full"
          data-testid="paid-from-step"
        >
          <FieldLabel
            label="Paid from"
            info="The account this receipt was paid from. We use it to match the receipt to the right transaction on that account."
            stacked
          />
          <IonSelect
            className="no-underline receipt-field__input"
            aria-label="Paid from"
            value={receipt.paidFrom ?? paidFrom}
            onIonChange={(e) => void handlePaidFrom(e.detail.value)}
            interface="popover"
          >
            <IonSelectOption value="none">None</IonSelectOption>
            {accounts.map((account) => (
              <IonSelectOption key={account.id} value={account.id}>
                {account.nm}
              </IonSelectOption>
            ))}
          </IonSelect>
        </div>
      )}
      {bnkOffer && (
        <IonChip onClick={handleBnkOffer} data-testid="bnk-offer-chip">
          <IonLabel>
            Always match {bnkOffer.merchant} to {bnkOffer.itemName}?
          </IonLabel>
        </IonChip>
      )}
    </div>
  );
};

export default ReceiptLinkSection;
