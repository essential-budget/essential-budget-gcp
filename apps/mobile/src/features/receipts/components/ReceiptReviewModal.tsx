/**
 * Receipt review screen (receipt plan 1, 7.1 step 5 + 7.9).
 *
 * Exception-based review: confident parses never reach this screen.
 * Editable parsed fields, computed effective tax rate next to the tax
 * line (a 31% rate is a parse error the user can eyeball), one-line
 * deductible summary when lines are flagged, and the Itemize dialog as
 * the line-editing surface. Saving an edit marks the receipt corrected
 * and clears its review flag (deterministic recompute, no AI re-parse).
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  IonButton,
  IonInput,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonSpinner,
} from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import type {
  Receipt,
  ReceiptLineItem,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { receiptApiService } from '../services/ReceiptApiService';
import { computeTaxAllocation, formatRate } from '../utils/taxAllocation';
import ItemizeReceiptDialog, { formatCents } from './ItemizeReceiptDialog';
import ReceiptLinkSection from './ReceiptLinkSection';
import RefundLinkSection from './RefundLinkSection';
import '../receipts.scss';

interface ReceiptReviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  budgetId: string;
  receiptId: string;
}

function centsToDollars(cents: number | undefined): string {
  return cents === undefined ? '' : (cents / 100).toFixed(2);
}

function dollarsToCentsOrNull(value: string): number | null {
  if (!value.trim()) return null;
  const parsed = Math.round(parseFloat(value) * 100);
  return Number.isFinite(parsed) ? Math.abs(parsed) : null;
}

const ReceiptReviewModal: React.FC<ReceiptReviewModalProps> = ({
  isOpen,
  onClose,
  budgetId,
  receiptId,
}) => {
  const { request, requestOrThrow } = useApiRequest();
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [lines, setLines] = useState<ReceiptLineItem[]>([]);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [showItemize, setShowItemize] = useState(false);

  const [merchant, setMerchant] = useState('');
  const [date, setDate] = useState('');
  const [subtotal, setSubtotal] = useState('');
  const [tax, setTax] = useState('');
  const [tip, setTip] = useState('');
  const [total, setTotal] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    // Reset all per-receipt state BEFORE fetching, so when the parent swaps
    // receiptId on a single modal instance the form never shows (or saves) the
    // previous receipt's fields and version during the load window. Save stays
    // disabled (receipt === null) until the new detail resolves.
    setReceipt(null);
    setLines([]);
    setImageUrl(null);
    setMerchant('');
    setDate('');
    setSubtotal('');
    setTax('');
    setTip('');
    setTotal('');
    void (async () => {
      const detail = await receiptApiService.getDetail(budgetId, receiptId);
      if (cancelled) return;
      setReceipt(detail.receipt);
      setLines(detail.lines);
      setMerchant(detail.receipt.mer ?? '');
      setDate(
        detail.receipt.dt
          ? new Date(detail.receipt.dt).toISOString().split('T')[0]
          : '',
      );
      setSubtotal(centsToDollars(detail.receipt.sub));
      setTax(centsToDollars(detail.receipt.tax));
      setTip(centsToDollars(detail.receipt.tip));
      setTotal(centsToDollars(detail.receipt.tot));
      const url = await receiptApiService.getImageUrl(budgetId, receiptId);
      if (!cancelled) setImageUrl(url);
    })();
    return () => {
      cancelled = true;
    };
  }, [isOpen, budgetId, receiptId]);

  const allocation = useMemo(
    () =>
      computeTaxAllocation({
        taxAmount: dollarsToCentsOrNull(tax) ?? undefined,
        storeCountry: receipt?.country,
        lines,
      }),
    [tax, receipt?.country, lines],
  );
  const deductibleCount = lines.filter((l) => l.ded && !l.disc).length;

  const handleRetry = async () => {
    await request(
      (opts) => receiptApiService.retryParse(budgetId, receiptId, opts),
      {
        context: 'retry scan',
        successMessage: 'Scanning again',
        awaitSSEConfirmation: true,
        // Close back to the list, where the processing card takes over
        onSuccess: () => onClose(),
      },
    );
  };

  const handleSave = async () => {
    if (!receipt) return;
    const updated = await requestOrThrow(
      (opts) =>
        receiptApiService.updateFields(
          budgetId,
          receiptId,
          {
            mer: merchant || null,
            dt: date || null,
            sub: dollarsToCentsOrNull(subtotal),
            tax: dollarsToCentsOrNull(tax),
            tip: dollarsToCentsOrNull(tip),
            tot: dollarsToCentsOrNull(total),
            ver: receipt.ver,
          },
          opts,
        ),
      {
        context: 'save receipt review',
        awaitSSEConfirmation: true,
        showErrorToast: false,
      },
    );
    if (updated) setReceipt(updated);
    onClose();
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Review Receipt"
      onSave={handleSave}
      saveDisabled={!receipt}
    >
      {!receipt ? (
        <div className="receipt-review-loading" data-testid="review-loading">
          <IonSpinner />
        </div>
      ) : (
        <>
          {receipt.pst === 'F' && (
            <>
              <IonNote color="danger" data-testid="parse-failed-note">
                Scan failed{receipt.perr ? `: ${receipt.perr}` : ''}. You can
                retry the scan, or fill the fields in manually.
              </IonNote>
              <IonButton
                size="small"
                fill="outline"
                onClick={() => void handleRetry()}
                data-testid="retry-parse-button"
              >
                Retry Scan
              </IonButton>
            </>
          )}
          {receipt.review && receipt.pst === 'C' && (
            <IonNote data-testid="needs-review-note">
              Check the highlighted details; this scan needs a quick look.
            </IonNote>
          )}
          {imageUrl ? (
            <img
              src={imageUrl}
              alt="Receipt"
              className="receipt-review-image"
            />
          ) : (
            <div
              className="receipt-review-image-placeholder"
              data-testid="image-placeholder"
            >
              Image unavailable
            </div>
          )}
          <IonList>
            <IonItem>
              <IonInput
                label="Merchant"
                value={merchant}
                onIonInput={(e) => setMerchant(e.detail.value ?? '')}
              />
            </IonItem>
            <IonItem>
              <IonInput
                label="Date"
                type="date"
                value={date}
                onIonInput={(e) => setDate(e.detail.value ?? '')}
              />
            </IonItem>
            <IonItem>
              <IonInput
                label="Subtotal"
                inputmode="decimal"
                placeholder="0.00"
                value={subtotal}
                onIonInput={(e) => setSubtotal(e.detail.value ?? '')}
              />
            </IonItem>
            <IonItem>
              <IonInput
                label="Tax"
                inputmode="decimal"
                placeholder="0.00"
                value={tax}
                onIonInput={(e) => setTax(e.detail.value ?? '')}
              />
              <IonNote slot="end" data-testid="effective-tax-rate">
                {allocation.vatInclusive
                  ? 'incl.'
                  : formatRate(allocation.effectiveRate)}
                {allocation.isEstimate && allocation.effectiveRate !== null
                  ? ' (est.)'
                  : ''}
              </IonNote>
            </IonItem>
            <IonItem>
              <IonInput
                label="Tip"
                inputmode="decimal"
                placeholder="0.00"
                value={tip}
                onIonInput={(e) => setTip(e.detail.value ?? '')}
              />
            </IonItem>
            <IonItem>
              <IonInput
                label="Total"
                inputmode="decimal"
                placeholder="0.00"
                value={total}
                onIonInput={(e) => setTotal(e.detail.value ?? '')}
              />
            </IonItem>
            <IonItem lines="none">
              <IonLabel>
                {receipt.lineCount > 0
                  ? `${receipt.lineCount} items`
                  : 'Not itemized'}
              </IonLabel>
              <IonButton
                slot="end"
                fill="outline"
                onClick={() => setShowItemize(true)}
                data-testid="open-itemize"
              >
                Itemize
              </IonButton>
            </IonItem>
            {deductibleCount > 0 && (
              <IonItem lines="none" data-testid="deductible-summary-line">
                <IonNote>
                  Deductible:{' '}
                  {formatCents(allocation.deductibleSubtotal, receipt.cur)}
                  {allocation.deductibleTax > 0 &&
                    ` (incl. ${formatCents(allocation.deductibleTax, receipt.cur)}${allocation.isEstimate ? ' est.' : ''} tax)`}
                </IonNote>
              </IonItem>
            )}
          </IonList>
          <ReceiptLinkSection receipt={receipt} onChanged={setReceipt} />
          <RefundLinkSection
            receipt={receipt}
            budgetId={budgetId}
            onChanged={setReceipt}
          />
          <ItemizeReceiptDialog
            isOpen={showItemize}
            onClose={() => setShowItemize(false)}
            receipt={receipt}
            lines={lines}
            onSaved={(updated) => {
              setReceipt(updated);
              void receiptApiService
                .getDetail(budgetId, receiptId)
                .then((d) => setLines(d.lines));
            }}
          />
        </>
      )}
    </StandardModalLayout>
  );
};

export default ReceiptReviewModal;
