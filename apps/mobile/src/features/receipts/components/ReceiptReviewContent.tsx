/**
 * Receipt review/edit body (receipt plan 1, 7.1 step 5 + 7.9), hosted by the
 * full-page `ReceiptDetailPage` (slice 5d-3 retired the legacy review modal, so
 * the page is now the only host).
 *
 * Exception-based review: confident parses never reach this screen. Editable
 * parsed fields, a computed effective tax rate next to the tax line (a 31% rate
 * is a parse error the user can eyeball), a one-line deductible summary when
 * lines are flagged, and the Itemize dialog as the line-editing surface. Saving
 * an edit marks the receipt corrected and clears its review flag (deterministic
 * recompute, no AI re-parse).
 *
 * The body is host-agnostic: it owns all field state, the load, and the save,
 * and exposes `save()` via an imperative handle so each host renders Save in its
 * own chrome (the modal header / the page toolbar) with no duplicated form
 * markup. `onDone` is the host's "leave" action (page -> goBack, modal -> close),
 * fired after a successful save or a retry-scan. `onLoadedChange` lets the host
 * gate its Save affordance until the detail has loaded - which also resets when
 * the receiptId advances on a single instance, so a prior receipt's fields and
 * version can never be saved against the next id (the batch-triage cross-save
 * bug this screen has always guarded against).
 */

import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { IonButton, IonInput, IonNote } from '@ionic/react';
import { expandOutline } from 'ionicons/icons';
import { IconButton } from '@/core/components/IconButton';
import FieldLabel from '@/core/components/FieldLabel';
import AiPigLoader from '@/core/components/AiPigLoader';
import ZoomableImage from '@/core/components/ZoomableImage';
import { useFullscreenOverlay } from '@/core/contexts/FullscreenOverlayContext';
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
import { NumberUtils } from '@/core/utils/NumberUtils';
import '../receipts.scss';

export interface ReceiptReviewContentHandle {
  /**
   * Persist the edited fields. Resolves once the change is confirmed, throws on
   * failure so the host can surface the error. Navigation is the host's call: the
   * page now commits in place (Save stays on the page) rather than leaving here.
   */
  save: () => Promise<void>;
}

interface ReceiptReviewContentProps {
  budgetId: string;
  receiptId: string;
  /** The host's "leave" action after a retry-scan (back to the processing list). */
  onDone: () => void;
  /** Reports load state so the host can gate (disable) its Save affordance. */
  onLoadedChange?: (loaded: boolean) => void;
  /**
   * Reports whether the editable fields differ from the saved receipt, so the
   * host can enable Save and warn before discarding on navigate-away.
   */
  onDirtyChange?: (dirty: boolean) => void;
}

function centsToDollars(cents: number | undefined): string {
  return cents === undefined
    ? ''
    : NumberUtils.currencyToMajorUnits(cents, 'USD').toFixed(
        NumberUtils.getDecimalPlaces('USD'),
      );
}

function dollarsToCentsOrNull(value: string): number | null {
  if (!value.trim()) return null;
  try {
    return Math.abs(NumberUtils.currencyToMinorUnits(value, 'USD'));
  } catch {
    return null;
  }
}

const ReceiptReviewContent = forwardRef<
  ReceiptReviewContentHandle,
  ReceiptReviewContentProps
>(({ budgetId, receiptId, onDone, onLoadedChange, onDirtyChange }, ref) => {
  const { request, requestOrThrow } = useApiRequest();
  const { showFullscreen } = useFullscreenOverlay();
  const imageWrapRef = useRef<HTMLDivElement>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [lines, setLines] = useState<ReceiptLineItem[]>([]);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [showItemize, setShowItemize] = useState(false);
  // True while an AI re-scan is in flight (shows the pig overlay).
  const [retrying, setRetrying] = useState(false);

  const [merchant, setMerchant] = useState('');
  const [date, setDate] = useState('');
  const [subtotal, setSubtotal] = useState('');
  const [tax, setTax] = useState('');
  const [tip, setTip] = useState('');
  const [total, setTotal] = useState('');

  useEffect(() => {
    let cancelled = false;
    // Reset all per-receipt state BEFORE fetching, so when the receiptId advances
    // on a single instance the form never shows (or saves) the previous receipt's
    // fields and version during the load window.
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
  }, [budgetId, receiptId]);

  // Report load state to the host (true once the detail resolves, false while a
  // new receiptId is loading) so it can gate its Save affordance.
  useEffect(() => {
    onLoadedChange?.(receipt !== null);
  }, [receipt, onLoadedChange]);

  // Whether any editable field diverges from the saved receipt. Compared against
  // the loaded receipt the same way the load seeds each field, so a freshly
  // loaded (or freshly saved, since save swaps in the server row) form reads
  // clean. Drives the host's Save enablement and its discard-on-leave warning.
  const isDirty = useMemo(() => {
    if (!receipt) return false;
    const loadedDate = receipt.dt
      ? new Date(receipt.dt).toISOString().split('T')[0]
      : '';
    return (
      merchant !== (receipt.mer ?? '') ||
      date !== loadedDate ||
      subtotal !== centsToDollars(receipt.sub) ||
      tax !== centsToDollars(receipt.tax) ||
      tip !== centsToDollars(receipt.tip) ||
      total !== centsToDollars(receipt.tot)
    );
  }, [receipt, merchant, date, subtotal, tax, tip, total]);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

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
    setRetrying(true);
    try {
      await request(
        (opts) => receiptApiService.retryParse(budgetId, receiptId, opts),
        {
          context: 'retry scan',
          successMessage: 'Scanning again',
          awaitSSEConfirmation: true,
          // Leave back to the list, where the processing card takes over.
          onSuccess: () => onDone(),
        },
      );
    } finally {
      setRetrying(false);
    }
  };

  useImperativeHandle(ref, () => ({
    save: async () => {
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
    },
  }));

  // Render nothing while the detail loads. The host page shows ONE centered
  // spinner and gates Save off the not-loaded state this reports via
  // onLoadedChange, so there is never a second spinner stacked under the page's.
  if (!receipt) return null;

  return (
    <div className="receipt-review">
      {retrying && (
        <AiPigLoader
          message="Scanning your receipt again..."
          testId="receipt-retry-loading"
        />
      )}
      {receipt.pst === 'F' && (
        <>
          <IonNote color="danger" data-testid="parse-failed-note">
            Scan failed{receipt.perr ? `: ${receipt.perr}` : ''}. You can retry
            the scan, or fill the fields in manually.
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
      <div className="receipt-review__body">
        <div className="receipt-review__media">
          {imageUrl ? (
            <div className="receipt-review-image-wrap" ref={imageWrapRef}>
              <img
                src={imageUrl}
                alt="Receipt"
                className="receipt-review-image"
              />
              <IconButton
                ionIcon={expandOutline}
                onClick={() =>
                  showFullscreen(
                    <ZoomableImage
                      src={imageUrl}
                      alt="Receipt"
                      testId="receipt-fullscreen-zoom"
                    />,
                    imageWrapRef.current,
                  )
                }
                ariaLabel="View receipt fullscreen"
                className="receipt-review-image-expand"
                testId="receipt-image-expand"
              />
            </div>
          ) : (
            <div
              className="receipt-review-image-placeholder"
              data-testid="image-placeholder"
            >
              Image unavailable
            </div>
          )}
        </div>
        <div className="receipt-review__form">
          <div className="receipt-fields">
            <div className="receipt-field receipt-field--full">
              <FieldLabel
                label="Merchant"
                info="The store or business where you made this purchase. We use it to match the receipt to your transactions."
                stacked
              />
              <IonInput
                className="no-underline receipt-field__input"
                aria-label="Merchant"
                value={merchant}
                onIonInput={(e) => setMerchant(e.detail.value ?? '')}
              />
            </div>
            <div className="receipt-field receipt-field--full">
              <FieldLabel
                label="Date"
                info="The date printed on the receipt. We use it to file the receipt in the right period and match it to a transaction."
                stacked
              />
              <IonInput
                className="no-underline receipt-field__input"
                type="date"
                aria-label="Date"
                value={date}
                onIonInput={(e) => setDate(e.detail.value ?? '')}
              />
            </div>
            <div className="receipt-field">
              <FieldLabel
                label="Subtotal"
                info="The total of the items before sales tax and any tip."
                stacked
              />
              <IonInput
                className="no-underline receipt-field__input"
                inputmode="decimal"
                placeholder="0.00"
                aria-label="Subtotal"
                value={subtotal}
                onIonInput={(e) => setSubtotal(e.detail.value ?? '')}
              />
            </div>
            <div className="receipt-field">
              <FieldLabel
                label="Sales Tax"
                info="The sales tax charged on this receipt. The rate shown next to the amount is what we calculated from the subtotal, so a misread is easy to spot."
                stacked
              />
              <div className="receipt-field__inputrow">
                <IonInput
                  className="no-underline receipt-field__input"
                  inputmode="decimal"
                  placeholder="0.00"
                  aria-label="Sales Tax"
                  value={tax}
                  onIonInput={(e) => setTax(e.detail.value ?? '')}
                />
                <IonNote
                  className="receipt-field__hint"
                  data-testid="effective-tax-rate"
                >
                  {allocation.vatInclusive
                    ? 'incl.'
                    : formatRate(allocation.effectiveRate)}
                  {allocation.isEstimate && allocation.effectiveRate !== null
                    ? ' (est.)'
                    : ''}
                </IonNote>
              </div>
            </div>
            <div className="receipt-field">
              <FieldLabel
                label="Tip"
                info="Any tip or gratuity added to the bill."
                stacked
              />
              <IonInput
                className="no-underline receipt-field__input"
                inputmode="decimal"
                placeholder="0.00"
                aria-label="Tip"
                value={tip}
                onIonInput={(e) => setTip(e.detail.value ?? '')}
              />
            </div>
            <div className="receipt-field">
              <FieldLabel
                label="Total"
                info="The final amount you paid, including sales tax and tip."
                stacked
              />
              <IonInput
                className="no-underline receipt-field__input"
                inputmode="decimal"
                placeholder="0.00"
                aria-label="Total"
                value={total}
                onIonInput={(e) => setTotal(e.detail.value ?? '')}
              />
            </div>
          </div>
          <div className="receipt-review__row">
            <span>
              {receipt.lineCount > 0
                ? `${receipt.lineCount} items`
                : 'Not itemized'}
            </span>
            <IonButton
              size="small"
              fill="outline"
              onClick={() => setShowItemize(true)}
              data-testid="open-itemize"
            >
              Itemize
            </IonButton>
          </div>
          {deductibleCount > 0 && (
            <IonNote
              className="receipt-review__deductible"
              data-testid="deductible-summary-line"
            >
              Deductible:{' '}
              {formatCents(allocation.deductibleSubtotal, receipt.cur)}
              {allocation.deductibleTax > 0 &&
                ` (incl. ${formatCents(allocation.deductibleTax, receipt.cur)}${allocation.isEstimate ? ' est.' : ''} tax)`}
            </IonNote>
          )}
          <ReceiptLinkSection receipt={receipt} onChanged={setReceipt} />
          <RefundLinkSection
            receipt={receipt}
            budgetId={budgetId}
            onChanged={setReceipt}
          />
        </div>
      </div>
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
    </div>
  );
});

ReceiptReviewContent.displayName = 'ReceiptReviewContent';

export default ReceiptReviewContent;
