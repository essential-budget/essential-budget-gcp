/**
 * Refund / credit link section (Plan 5, R1/R3/R5).
 *
 * Lets the user mark this receipt as a refund or credit for an earlier
 * purchase (a one-tap judgment call, never bookkeeping): pick the original
 * from the budget's receipts, and the year-end report nets this receipt's
 * deductible against it within the same tax year. A linked receipt shows
 * "Refund for {merchant} {date}"; a purchase that HAS refunds linked to it
 * shows that too (R3: the original surfaces its adjustments). The link is
 * always the user's confirmed action; the matcher suggestions are Phase 2.
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  IonButton,
  IonInput,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
} from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { DateUtils } from '@my-eb-app/shared';
import type { DateFormatType } from '@my-eb-app/shared';
import { useDateFormatPreference } from '@/core/contexts/DateFormatContext';
import type { Receipt } from '@my-eb-app/shared/schemas/budget-tracker';
import {
  receiptApiService,
  type RefundSuggestion,
} from '../services/ReceiptApiService';
import { formatCents } from '../utils/receiptMoney';
import '../receipts.scss';

interface RefundLinkSectionProps {
  receipt: Receipt;
  budgetId: string;
  onChanged: (receipt: Receipt) => void;
  /**
   * The host page's edit-mode flag. The manual actions (Mark as refund,
   * Remove) render only inside the edit session, like every other form
   * action; read-only shows just the "Refund or credit for X" status. The
   * matcher's suggestion banner stays a one-tap confirm in both modes. The
   * mutations are immediate (not drafts) and report the bumped version back
   * via onChanged, so a pending combined Save always uses the fresh version.
   */
  editing?: boolean;
}

function fmtDate(
  dt: Receipt['dt'] | undefined,
  dateFormat: DateFormatType,
): string {
  if (!dt) return '';
  return DateUtils.formatDate(new Date(dt), dateFormat);
}

const RefundLinkSection: React.FC<RefundLinkSectionProps> = ({
  receipt,
  budgetId,
  onChanged,
  editing = false,
}) => {
  const dateFormat = useDateFormatPreference();
  const { request } = useApiRequest();
  const [candidates, setCandidates] = useState<Receipt[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState('');
  // Plan 5 Phase 2 (R7): the matcher's proposed original for this refund.
  const [suggestion, setSuggestion] = useState<RefundSuggestion | null>(null);
  const [suggestionDismissed, setSuggestionDismissed] = useState(false);

  // Load the budget's receipts to resolve the linked original + populate the
  // picker. Use the live cache when it is loaded for this budget, else fetch.
  useEffect(() => {
    const cached = receiptApiService.currentList;
    if (cached && cached.budgetId === budgetId) {
      setCandidates(cached.receipts);
      return;
    }
    let cancelled = false;
    void receiptApiService
      .loadList(budgetId)
      .then((state) => {
        if (!cancelled) setCandidates(state.receipts);
      })
      .catch(() => {
        /* picker just stays empty if the list cannot load */
      });
    return () => {
      cancelled = true;
    };
  }, [budgetId, receipt.id, receipt.adj]);

  // Switching to a different receipt clears a prior dismissal.
  useEffect(() => {
    setSuggestionDismissed(false);
  }, [receipt.id]);

  // Fetch the proposed original for an unlinked, parsed refund. A normal
  // purchase (not refund-shaped) returns null, so no banner ever shows on one.
  useEffect(() => {
    if (receipt.adj || receipt.pst !== 'C') {
      setSuggestion(null);
      return;
    }
    let cancelled = false;
    void receiptApiService
      .getRefundSuggestion(budgetId, receipt.id)
      .then((res) => {
        if (!cancelled) setSuggestion(res.suggestion);
      })
      .catch(() => {
        if (!cancelled) setSuggestion(null);
      });
    return () => {
      cancelled = true;
    };
  }, [budgetId, receipt.id, receipt.adj, receipt.pst]);

  const linkedOriginal = useMemo(
    () =>
      receipt.adj ? candidates.find((r) => r.id === receipt.adj) : undefined,
    [candidates, receipt.adj],
  );

  // R3: a purchase shows the refunds linked to it (reverse lookup over the
  // loaded list), so the netting is visible from the original's side too.
  const refundsHere = useMemo(
    () => candidates.filter((r) => r.adj === receipt.id),
    [candidates, receipt.id],
  );

  const pickerCandidates = useMemo(() => {
    const q = search.trim().toLowerCase();
    const currency = receipt.cur ?? 'USD';
    return candidates
      .filter(
        (r) =>
          r.id !== receipt.id && // not itself
          !r.adj && // not already a refund of something
          r.pst === 'C' && // a completed purchase
          (r.cur ?? 'USD') === currency, // never net across currencies
      )
      .filter((r) => !q || (r.mer ?? '').toLowerCase().includes(q))
      .slice(0, 50);
  }, [candidates, receipt.id, receipt.cur, search]);

  const link = async (targetId: string | null) => {
    await request(
      (opts) =>
        receiptApiService.setAdjusts(
          budgetId,
          receipt.id,
          targetId,
          receipt.ver,
          opts,
        ),
      {
        context: targetId ? 'mark as refund' : 'remove refund',
        successMessage: targetId ? 'Marked as a refund' : 'Refund removed',
        awaitSSEConfirmation: true,
        onSuccess: (updated: Receipt) => onChanged(updated),
      },
    );
    setPickerOpen(false);
  };

  // Render nothing (not an empty, margin'd wrapper) when there is nothing to act
  // on: a plain purchase in the read-only view with no refund link, no suggestion,
  // and no refunds pointing back at it. Editing always shows the "Mark as refund"
  // row, so the section never collapses mid-edit.
  const hasRefundContent =
    Boolean(receipt.adj) ||
    (Boolean(suggestion) && !suggestionDismissed) ||
    refundsHere.length > 0 ||
    editing;
  if (!hasRefundContent) return null;

  return (
    <div className="receipt-refund-link" data-testid="refund-link-section">
      {receipt.adj ? (
        <IonItem lines="none">
          <IonLabel className="ion-text-wrap">
            <p data-testid="refund-for-label">
              Refund or credit for {linkedOriginal?.mer ?? 'a purchase'}
              {linkedOriginal?.dt
                ? ` (${fmtDate(linkedOriginal.dt, dateFormat)})`
                : ''}
            </p>
            <IonNote className="receipt-report-note">
              The year-end report subtracts this from that purchase, same tax
              year only.
            </IonNote>
          </IonLabel>
          {editing && (
            <IonButton
              slot="end"
              size="small"
              fill="clear"
              onClick={() => void link(null)}
              data-testid="refund-unlink"
            >
              Remove
            </IonButton>
          )}
        </IonItem>
      ) : (
        <>
          {/* R7: the matcher's one-tap proposal, shown above the manual path.
              R5: this only proposes; Apply is the user's confirmed link. */}
          {suggestion && !suggestionDismissed && (
            <IonItem lines="none" data-testid="refund-suggestion-banner">
              <IonLabel className="ion-text-wrap">
                <p data-testid="refund-suggestion-text">
                  This refund looks like it is for your{' '}
                  {suggestion.merchant ?? 'earlier'} purchase
                  {suggestion.date ? ` on ${suggestion.date}` : ''}
                  {suggestion.totalCents !== null
                    ? ` (${formatCents(suggestion.totalCents, receipt.cur)})`
                    : ''}
                  . Apply it?
                </p>
                <IonNote className="receipt-report-note">
                  The year-end report will subtract this from that purchase,
                  same tax year only. You can change it anytime.
                </IonNote>
              </IonLabel>
              <IonButton
                slot="end"
                size="small"
                className="receipt-link-action"
                onClick={() => void link(suggestion.originalId)}
                data-testid="refund-suggestion-apply"
              >
                Apply
              </IonButton>
              <IonButton
                slot="end"
                size="small"
                fill="clear"
                onClick={() => setSuggestionDismissed(true)}
                data-testid="refund-suggestion-dismiss"
              >
                Dismiss
              </IonButton>
            </IonItem>
          )}
          {/* Identical markup + button props to the Itemize row in the card
              above (a plain flex row, size="small" fill="outline", no width
              class), so the two actions read as one consistent set: same size,
              font, and right edge. An IonItem slot here rendered the button at a
              different height/width and broke that match. Edit-mode only, like
              Itemize: an unlinked purchase shows nothing in the read-only view. */}
          {editing && (
            <div className="receipt-review__row">
              <span>
                Is this a refund, return, or credit for an earlier purchase?
              </span>
              <IonButton
                size="small"
                fill="outline"
                onClick={() => setPickerOpen(true)}
                data-testid="refund-link-open"
              >
                Mark as refund
              </IonButton>
            </div>
          )}
        </>
      )}

      {refundsHere.length > 0 && (
        <IonItem lines="none" data-testid="refunds-here">
          <IonNote className="receipt-report-note">
            This purchase has {refundsHere.length} refund
            {refundsHere.length === 1 ? '' : 's'}; the year-end report nets{' '}
            {refundsHere.length === 1 ? 'it' : 'them'} against it.
          </IonNote>
        </IonItem>
      )}

      <StandardModalLayout
        isOpen={pickerOpen}
        onClose={() => setPickerOpen(false)}
        title="Refund for which purchase?"
        hideSave
      >
        <IonInput
          className="receipt-refund-picker-search"
          aria-label="Search purchases"
          placeholder="Search by merchant"
          value={search}
          onIonInput={(e) => setSearch(e.detail.value ?? '')}
        />
        <IonList data-testid="refund-picker-list">
          {pickerCandidates.map((r) => (
            <IonItem
              key={r.id}
              button
              detail
              onClick={() => void link(r.id)}
              data-testid="refund-picker-option"
            >
              <IonLabel className="ion-text-wrap">
                {r.mer ?? 'Untitled receipt'}
                {r.dt ? ` · ${fmtDate(r.dt, dateFormat)}` : ''}
              </IonLabel>
              <IonNote slot="end">
                {r.tot !== undefined ? formatCents(r.tot, r.cur) : ''}
              </IonNote>
            </IonItem>
          ))}
          {pickerCandidates.length === 0 && (
            <IonItem lines="none">
              <IonLabel>No matching purchases in this budget.</IonLabel>
            </IonItem>
          )}
        </IonList>
      </StandardModalLayout>
    </div>
  );
};

export default RefundLinkSection;
