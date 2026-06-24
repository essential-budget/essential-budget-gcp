/**
 * Link section for review modal and receipt detail (receipt plan 1, 7.3).
 *
 * Renders by attachment state:
 * - Linked: who it's linked to + Unlink (Record-mode unlink confirms via
 *   ConfirmDeleteDialog because it also deletes the generated transaction;
 *   the ONLY confirm dialog in the feature besides Record deletion).
 * - Unlinked with a suggestion: one-tap Link accept. Progressive
 *   disclosure (7.1 step 5): the attach-mode radio appears only when the
 *   suggestion did NOT come from a transaction match; Record shows its
 *   financial effect inline before linking.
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
  IonNote,
  IonRadio,
  IonRadioGroup,
  IonSelect,
  IonSelectOption,
} from '@ionic/react';
import ConfirmDeleteDialog from '@/core/components/ConfirmDeleteDialog';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { EntityStateStore } from '@/services/api/EntityStateStore';
import type { Receipt } from '@my-eb-app/shared/schemas/budget-tracker';
import {
  receiptApiService,
  type ReceiptSuggestion,
} from '../services/ReceiptApiService';
import { attachmentState } from './ReceiptListItem';
import { formatCents } from './ItemizeReceiptDialog';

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
  const [mode, setMode] = useState<'A' | 'R'>('A');
  const [paidFrom, setPaidFrom] = useState<string>('none');
  const [confirmUnlink, setConfirmUnlink] = useState(false);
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
  // Transaction-backed matches make Annotation self-evident: hide the radio
  const showModeChoice = top !== undefined && top.stage !== 'transaction';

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
            mode: top.stage === 'transaction' ? 'A' : mode,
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
        onSettled: () => {
          setBusy(false);
          setConfirmUnlink(false);
        },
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
    const isRecord = receipt.mode === 'R';
    return (
      <IonItem lines="none" data-testid="link-section-linked">
        <IonLabel>
          {state === 'resolved' ? 'Linked (resolved)' : 'Linked'}
          {isRecord && receipt.tot !== undefined && (
            <p>
              Recorded as a {formatCents(receipt.tot, receipt.cur)} transaction
            </p>
          )}
        </IonLabel>
        <IonButton
          slot="end"
          fill="outline"
          disabled={busy || state === 'resolved'}
          data-testid="unlink-button"
          onClick={() => (isRecord ? setConfirmUnlink(true) : handleUnlink())}
        >
          Unlink
        </IonButton>
        <ConfirmDeleteDialog
          isOpen={confirmUnlink}
          onClose={() => setConfirmUnlink(false)}
          onConfirm={handleUnlink}
          title="Unlink Receipt"
          confirmLabel="Unlink Receipt"
        >
          <p>
            Unlinking also removes the {formatCents(receipt.tot, receipt.cur)}{' '}
            transaction this receipt recorded on the event.
          </p>
        </ConfirmDeleteDialog>
      </IonItem>
    );
  }

  return (
    <div data-testid="link-section-unattached">
      {top ? (
        <>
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
          {showModeChoice && (
            <IonRadioGroup
              className="receipt-attach-mode"
              value={mode}
              onIonChange={(e) => setMode(e.detail.value)}
              data-testid="attach-mode-choice"
            >
              <IonItem lines="none">
                <IonRadio value="A" labelPlacement="end" justify="start">
                  Already in my bank transactions
                </IonRadio>
              </IonItem>
              <IonItem lines="none">
                <IonRadio value="R" labelPlacement="end" justify="start">
                  Record as a transaction
                </IonRadio>
              </IonItem>
              {mode === 'R' && receipt.tot !== undefined && (
                <IonNote data-testid="record-effect-note">
                  Adds a {formatCents(receipt.tot, receipt.cur)} transaction to
                  the event
                  {receipt.dt
                    ? `, ${new Date(receipt.dt).toLocaleDateString()}`
                    : ''}
                </IonNote>
              )}
            </IonRadioGroup>
          )}
        </>
      ) : (
        // No match (7.3 stage 4): explicit "Paid from" step
        <IonItem lines="none" data-testid="paid-from-step">
          <IonSelect
            label="Paid from"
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
        </IonItem>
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
