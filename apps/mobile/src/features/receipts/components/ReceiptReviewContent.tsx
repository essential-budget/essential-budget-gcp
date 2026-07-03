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
 *
 * The parsed fields render as read-only labels until the HOST turns on edit
 * mode (the `editing` prop; the page toolbar owns the pencil/cancel/save).
 * The Itemize dialog is a draft editor: its line edits report back here via
 * `onLinesChange` and persist with everything else on the host's save (lines
 * first, then fields, each step advancing the receipt version). `revert()` on
 * the imperative handle throws the in-progress edits away (re-seeds the
 * fields, drops the line draft) for the host's cancel. A parse-failed receipt
 * reports itself via `onParseFailedChange` so the host can auto-enter edit
 * mode (the fields must be typed in).
 */

import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useState,
} from 'react';
import { IonButton, IonInput, IonNote } from '@ionic/react';
import FieldLabel from '@/core/components/FieldLabel';
import AiPigLoader from '@/core/components/AiPigLoader';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import type {
  Receipt,
  ReceiptLineItem,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { receiptApiService } from '../services/ReceiptApiService';
import { computeTaxAllocation, formatRate } from '../utils/taxAllocation';
import ItemizeReceiptDialog, { formatCents } from './ItemizeReceiptDialog';
import ClarifyProductsDialog, { isUnclearLine } from './ClarifyProductsDialog';
import ReceiptImageViewer from './ReceiptImageViewer';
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
  /** Throw away in-progress edits: re-seed every field from the loaded row. */
  revert: () => void;
}

interface ReceiptReviewContentProps {
  budgetId: string;
  receiptId: string;
  /**
   * Host-controlled edit mode: false renders the parsed fields as read-only
   * labels, true renders the inputs. The page toolbar owns the toggle.
   */
  editing?: boolean;
  /** The host's "leave" action after a retry-scan (back to the processing list). */
  onDone: () => void;
  /** Reports load state so the host can gate (disable) its Save affordance. */
  onLoadedChange?: (loaded: boolean) => void;
  /**
   * Reports whether the editable fields differ from the saved receipt, so the
   * host can enable Save and warn before discarding on navigate-away.
   */
  onDirtyChange?: (dirty: boolean) => void;
  /**
   * Fires after each load with whether the parse failed ('F'). A failed parse
   * has nothing to read, so the host auto-enters edit mode for manual entry.
   */
  onParseFailedChange?: (failed: boolean) => void;
  /**
   * Fires after a successful clarify-products save (line canonicals may have
   * changed), so the host can refresh the itemized split preview.
   */
  onProductsClarified?: () => void;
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

// The replaceLines wire row for a (possibly drafted) line item. Mirrors what
// the Itemize dialog's own save used to send.
function toLinePayload(l: ReceiptLineItem): Record<string, unknown> {
  return {
    line: l.line,
    raw: l.raw,
    nm: l.nm || undefined,
    brand: l.brand,
    prod: l.prod,
    qty: l.qty,
    unit: l.unit,
    unitPrice: l.unitPrice,
    tot: l.tot,
    disc: l.disc,
    catHint: l.catHint,
    taxable: l.taxable,
    ded: l.ded,
    taxonomyVer: l.taxonomyVer,
  };
}

const ReceiptReviewContent = forwardRef<
  ReceiptReviewContentHandle,
  ReceiptReviewContentProps
>(
  (
    {
      budgetId,
      receiptId,
      editing = false,
      onDone,
      onLoadedChange,
      onDirtyChange,
      onParseFailedChange,
      onProductsClarified,
    },
    ref,
  ) => {
    const { request, requestOrThrow } = useApiRequest();
    const [receipt, setReceipt] = useState<Receipt | null>(null);
    const [lines, setLines] = useState<ReceiptLineItem[]>([]);
    // Un-saved line edits from the Itemize dialog (null = none). They ride the
    // toolbar Save with everything else and are dropped by revert()/cancel.
    const [draftLines, setDraftLines] = useState<ReceiptLineItem[] | null>(
      null,
    );
    // One object URL per image segment (index 0 = the primary photo). A long
    // receipt captured as several overlapping photos has more than one; the
    // viewer renders a single image or a swipeable carousel accordingly.
    const [imageUrls, setImageUrls] = useState<string[]>([]);
    const [showItemize, setShowItemize] = useState(false);
    // The post-scan clarify dialog: auto-presented once per open when the scan
    // left unclear products, re-enterable from the banner.
    const [showClarify, setShowClarify] = useState(false);
    // True while an AI re-scan is in flight (shows the pig overlay).
    const [retrying, setRetrying] = useState(false);

    const [merchant, setMerchant] = useState('');
    const [date, setDate] = useState('');
    const [subtotal, setSubtotal] = useState('');
    const [tax, setTax] = useState('');
    const [tip, setTip] = useState('');
    const [total, setTotal] = useState('');

    // Seed the editable field state from a receipt row, deriving each value the
    // same way `isDirty` compares it, so a freshly seeded form always reads clean
    // (initial load, cancel-edit, and post-save normalization all land here).
    const seedFields = useCallback((r: Receipt) => {
      setMerchant(r.mer ?? '');
      setDate(r.dt ? new Date(r.dt).toISOString().split('T')[0] : '');
      setSubtotal(centsToDollars(r.sub));
      setTax(centsToDollars(r.tax));
      setTip(centsToDollars(r.tip));
      setTotal(centsToDollars(r.tot));
    }, []);

    useEffect(() => {
      let cancelled = false;
      // Object URLs created this run, revoked on cleanup (receiptId change /
      // unmount) so a long receipt's several blobs never leak.
      let createdUrls: string[] = [];
      // Reset all per-receipt state BEFORE fetching, so when the receiptId advances
      // on a single instance the form never shows (or saves) the previous receipt's
      // fields and version during the load window.
      setReceipt(null);
      setLines([]);
      setDraftLines(null);
      setImageUrls([]);
      setShowClarify(false);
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
        seedFields(detail.receipt);
        // A failed parse has nothing to read; tell the host so it can auto-enter
        // edit mode (filling the fields by hand is not an extra tap away).
        onParseFailedChange?.(detail.receipt.pst === 'F');
        // The best moment to clarify unclear products is right after the scan:
        // auto-present the clarify dialog when a parsed receipt opens with
        // lines the scan could not confidently place (the banner re-enters).
        if (detail.receipt.pst === 'C' && detail.lines.some(isUnclearLine)) {
          setShowClarify(true);
        }
        // Fetch every segment (segment 1 = the primary photo). Long receipts
        // store each captured photo as its own object; a single scan just
        // resolves one URL. Missing/failed segments drop out so the viewer
        // shows what exists.
        const segCount = detail.receipt.segs || 1;
        const urls = (
          await Promise.all(
            Array.from({ length: segCount }, (_, i) =>
              receiptApiService.getImageUrl(budgetId, receiptId, i + 1),
            ),
          )
        ).filter((u): u is string => u !== null);
        if (cancelled) {
          urls.forEach((u) => URL.revokeObjectURL(u));
          return;
        }
        createdUrls = urls;
        setImageUrls(urls);
      })();
      return () => {
        cancelled = true;
        createdUrls.forEach((u) => URL.revokeObjectURL(u));
      };
      // onParseFailedChange is a host callback, deliberately not a dependency:
      // a new identity must not refetch the receipt.
    }, [budgetId, receiptId, seedFields]);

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

    // Draft line edits count as dirty only while they actually differ from the
    // saved rows (editing a value back to the original reads clean again).
    const linesDirty = useMemo(() => {
      if (!draftLines) return false;
      return draftLines.some((d) => {
        const orig = lines.find((l) => l.id === d.id);
        if (!orig) return true;
        return (
          (d.nm ?? d.raw) !== (orig.nm ?? orig.raw) ||
          d.tot !== orig.tot ||
          d.ded !== orig.ded
        );
      });
    }, [draftLines, lines]);

    useEffect(() => {
      onDirtyChange?.(isDirty || linesDirty);
    }, [isDirty, linesDirty, onDirtyChange]);

    // Everything derived from the rows previews the draft when one exists, so
    // the card (deductible summary, tax-rate hint) tracks the dialog live.
    const effectiveLines = draftLines ?? lines;
    const allocation = useMemo(
      () =>
        computeTaxAllocation({
          taxAmount: dollarsToCentsOrNull(tax) ?? undefined,
          storeCountry: receipt?.country,
          lines: effectiveLines,
        }),
      [tax, receipt?.country, effectiveLines],
    );
    const deductibleCount = effectiveLines.filter(
      (l) => l.ded && !l.disc,
    ).length;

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

    // Persist the edits (the host toolbar's combined save, via the imperative
    // handle): drafted line edits first (replaceLines bumps the version the
    // field save must then use), then the field edits. Throws on failure
    // (requestOrThrow is toast-silent by design) so the host surfaces the
    // error exactly once in its own chrome; a lines-saved/fields-failed retry
    // is safe because the draft clears and the version advances step by step.
    const saveFields = useCallback(async () => {
      if (!receipt) return;
      let current = receipt;
      if (linesDirty && draftLines) {
        const afterLines = await requestOrThrow(
          (opts) =>
            receiptApiService.replaceLines(
              budgetId,
              receiptId,
              draftLines.map(toLinePayload),
              current.ver,
              opts,
            ),
          {
            context: 'save receipt line items',
            awaitSSEConfirmation: true,
            showErrorToast: false,
          },
        );
        if (afterLines) {
          current = afterLines;
          setReceipt(afterLines);
          setDraftLines(null);
          // The server regenerates the line rows; refresh them in the
          // background (display-only, nothing downstream awaits it).
          void receiptApiService
            .getDetail(budgetId, receiptId)
            .then((d) => setLines(d.lines))
            .catch(() => {});
        }
      }
      if (isDirty) {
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
                ver: current.ver,
              },
              opts,
            ),
          {
            context: 'save receipt review',
            awaitSSEConfirmation: true,
            showErrorToast: false,
          },
        );
        if (updated) {
          setReceipt(updated);
          // Re-seed from the server row so the form reads clean: a raw entry
          // like "5" versus the server's "5.00" would otherwise leave isDirty
          // true right after a successful save.
          seedFields(updated);
        }
      }
    }, [
      receipt,
      linesDirty,
      draftLines,
      isDirty,
      budgetId,
      receiptId,
      merchant,
      date,
      subtotal,
      tax,
      tip,
      total,
      requestOrThrow,
      seedFields,
    ]);

    // revert: the host's cancel-editing throws the in-progress edits away by
    // re-seeding every field from the loaded row and dropping any line draft.
    useImperativeHandle(
      ref,
      () => ({
        save: saveFields,
        revert: () => {
          if (receipt) seedFields(receipt);
          setDraftLines(null);
        },
      }),
      [saveFields, receipt, seedFields],
    );

    // Render nothing while the detail loads. The host page shows ONE centered
    // spinner and gates Save off the not-loaded state this reports via
    // onLoadedChange, so there is never a second spinner stacked under the page's.
    if (!receipt) return null;

    // The clarify/rename entry point. Any parsed receipt with renameable
    // product lines (everything except discount lines) can open the dialog:
    // when the scan left unclear lines the banner nudges a fix ("N need a
    // clearer name" + Clarify); otherwise it is a standing "rename anything"
    // affordance (+ Rename) so a fully-recognized scan is still reachable. Only
    // unclear lines AUTO-open the dialog (the load effect above) - a clean scan
    // is never interrupted by a modal, just offered the banner.
    const unclearCount = lines.filter(isUnclearLine).length;
    const hasRenameableLines = lines.some((l) => !l.disc);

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
        {receipt.pst === 'C' && hasRenameableLines && (
          <div
            className="receipt-review__clarify-banner"
            data-testid="clarify-banner"
          >
            <IonNote>
              {unclearCount > 0
                ? `${unclearCount} ${unclearCount === 1 ? 'product needs' : 'products need'} a clearer name.`
                : 'Rename any product for a clearer name.'}
            </IonNote>
            <IonButton
              size="small"
              fill="outline"
              onClick={() => setShowClarify(true)}
              data-testid="clarify-open"
            >
              {unclearCount > 0 ? 'Clarify' : 'Rename'}
            </IonButton>
          </div>
        )}
        <div className="receipt-review__body">
          <div className="receipt-review__media">
            <ReceiptImageViewer urls={imageUrls} />
          </div>
          <div className="receipt-review__form">
            <div className="receipt-fields">
              <div className="receipt-field receipt-field--full">
                <FieldLabel
                  label="Merchant"
                  info="The store or business where you made this purchase. We use it to match the receipt to your transactions."
                  stacked
                />
                {editing ? (
                  <IonInput
                    className="no-underline receipt-field__input"
                    aria-label="Merchant"
                    value={merchant}
                    onIonInput={(e) => setMerchant(e.detail.value ?? '')}
                  />
                ) : (
                  <div
                    className="receipt-field__value"
                    data-testid="merchant-value"
                  >
                    {merchant || '-'}
                  </div>
                )}
              </div>
              <div className="receipt-field receipt-field--full">
                <FieldLabel
                  label="Date"
                  info="The date printed on the receipt. We use it to file the receipt in the right period and match it to a transaction."
                  stacked
                />
                {editing ? (
                  <IonInput
                    className="no-underline receipt-field__input"
                    type="date"
                    aria-label="Date"
                    value={date}
                    onIonInput={(e) => setDate(e.detail.value ?? '')}
                  />
                ) : (
                  <div
                    className="receipt-field__value"
                    data-testid="date-value"
                  >
                    {date || '-'}
                  </div>
                )}
              </div>
              <div className="receipt-field">
                <FieldLabel
                  label="Subtotal"
                  info="The total of the items before sales tax and any tip."
                  stacked
                />
                {editing ? (
                  <IonInput
                    className="no-underline receipt-field__input"
                    inputmode="decimal"
                    placeholder="0.00"
                    aria-label="Subtotal"
                    value={subtotal}
                    onIonInput={(e) => setSubtotal(e.detail.value ?? '')}
                  />
                ) : (
                  <div
                    className="receipt-field__value"
                    data-testid="subtotal-value"
                  >
                    {formatCents(receipt.sub, receipt.cur)}
                  </div>
                )}
              </div>
              <div className="receipt-field">
                <FieldLabel
                  label="Sales Tax"
                  info="The sales tax charged on this receipt. The rate shown next to the amount is what we calculated from the subtotal, so a misread is easy to spot."
                  stacked
                />
                <div className="receipt-field__inputrow">
                  {editing ? (
                    <IonInput
                      className="no-underline receipt-field__input"
                      inputmode="decimal"
                      placeholder="0.00"
                      aria-label="Sales Tax"
                      value={tax}
                      onIonInput={(e) => setTax(e.detail.value ?? '')}
                    />
                  ) : (
                    <div
                      className="receipt-field__value"
                      data-testid="tax-value"
                    >
                      {formatCents(receipt.tax, receipt.cur)}
                    </div>
                  )}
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
                {editing ? (
                  <IonInput
                    className="no-underline receipt-field__input"
                    inputmode="decimal"
                    placeholder="0.00"
                    aria-label="Tip"
                    value={tip}
                    onIonInput={(e) => setTip(e.detail.value ?? '')}
                  />
                ) : (
                  <div className="receipt-field__value" data-testid="tip-value">
                    {formatCents(receipt.tip, receipt.cur)}
                  </div>
                )}
              </div>
              <div className="receipt-field">
                <FieldLabel
                  label="Total"
                  info="The final amount you paid, including sales tax and tip."
                  stacked
                />
                {editing ? (
                  <IonInput
                    className="no-underline receipt-field__input"
                    inputmode="decimal"
                    placeholder="0.00"
                    aria-label="Total"
                    value={total}
                    onIonInput={(e) => setTotal(e.detail.value ?? '')}
                  />
                ) : (
                  <div
                    className="receipt-field__value"
                    data-testid="total-value"
                  >
                    {formatCents(receipt.tot, receipt.cur)}
                  </div>
                )}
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
                disabled={!editing}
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
            <ReceiptLinkSection
              receipt={receipt}
              editing={editing}
              onChanged={setReceipt}
            />
            <RefundLinkSection
              receipt={receipt}
              budgetId={budgetId}
              editing={editing}
              onChanged={setReceipt}
            />
          </div>
        </div>
        <ItemizeReceiptDialog
          isOpen={showItemize}
          onClose={() => setShowItemize(false)}
          receipt={receipt}
          lines={draftLines ?? lines}
          onLinesChange={setDraftLines}
        />
        <ClarifyProductsDialog
          isOpen={showClarify}
          onClose={() => setShowClarify(false)}
          budgetId={budgetId}
          receipt={receipt}
          lines={lines}
          onSaved={(updated) => {
            setReceipt(updated);
            // The canonicals may have changed: refresh the rows and let the
            // host refresh the split preview.
            void receiptApiService
              .getDetail(budgetId, receiptId)
              .then((d) => setLines(d.lines))
              .catch(() => {});
            onProductsClarified?.();
          }}
        />
      </div>
    );
  },
);

ReceiptReviewContent.displayName = 'ReceiptReviewContent';

export default ReceiptReviewContent;
