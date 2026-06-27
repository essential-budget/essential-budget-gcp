/**
 * Itemize dialog (receipt plan 1, 7.9 / D12): the editing surface for
 * line items. Per-line name/price editing, the printed taxability code,
 * and the deductible checkbox, with a running deductible total in the
 * footer. Tax allocation is computed at render time and never persisted.
 */

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  IonCheckbox,
  IonInput,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  useIonAlert,
} from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import InfoPopover from '@/core/components/InfoPopover';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import type {
  Receipt,
  ReceiptLineItem,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { receiptApiService } from '../services/ReceiptApiService';
import { computeTaxAllocation, formatRate } from '../utils/taxAllocation';
import '../receipts.scss';

interface ItemizeReceiptDialogProps {
  isOpen: boolean;
  onClose: () => void;
  receipt: Receipt;
  lines: ReceiptLineItem[];
  onSaved?: (receipt: Receipt) => void;
}

interface EditableLine {
  id: string;
  line: number;
  raw: string;
  nm: string;
  totDollars: string; // edited as dollars text, stored as cents
  disc: boolean;
  taxable: boolean | null | undefined;
  ded: boolean;
  // untouched passthrough fields
  brand?: string;
  prod?: string;
  qty?: number;
  unit?: string;
  unitPrice?: number;
  catHint?: string;
  taxonomyVer?: number;
}

function centsToDollars(cents: number): string {
  return (cents / 100).toFixed(2);
}

function dollarsToCents(value: string): number {
  const parsed = Math.round(parseFloat(value || '0') * 100);
  return Number.isFinite(parsed) ? Math.abs(parsed) : 0;
}

export function formatCents(
  cents: number | undefined,
  currency = 'USD',
): string {
  if (cents === undefined) return '-';
  return new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency,
  }).format(cents / 100);
}

const ItemizeReceiptDialog: React.FC<ItemizeReceiptDialogProps> = ({
  isOpen,
  onClose,
  receipt,
  lines,
  onSaved,
}) => {
  const { requestOrThrow } = useApiRequest();
  const [presentAlert] = useIonAlert();
  const [editableLines, setEditableLines] = useState<EditableLine[]>([]);
  // True while a save-triggered close is in flight, so the discard guard does not
  // prompt on the programmatic close that follows a successful save.
  const isClosingRef = useRef(false);

  useEffect(() => {
    if (isOpen) isClosingRef.current = false;
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    setEditableLines(
      lines.map((line) => ({
        id: line.id,
        line: line.line,
        raw: line.raw,
        nm: line.nm ?? line.raw,
        totDollars: centsToDollars(line.tot),
        disc: line.disc,
        taxable: line.taxable,
        ded: line.ded,
        brand: line.brand,
        prod: line.prod,
        qty: line.qty,
        unit: line.unit,
        unitPrice: line.unitPrice,
        catHint: line.catHint,
        taxonomyVer: line.taxonomyVer,
      })),
    );
  }, [isOpen, lines]);

  const allocation = useMemo(
    () =>
      computeTaxAllocation({
        taxAmount: receipt.tax,
        storeCountry: receipt.country,
        lines: editableLines.map((l) => ({
          id: l.id,
          tot: dollarsToCents(l.totDollars),
          disc: l.disc,
          taxable: l.taxable,
          ded: l.ded,
        })),
      }),
    [editableLines, receipt.tax, receipt.country],
  );

  const deductibleCount = editableLines.filter((l) => l.ded && !l.disc).length;
  const hasCredit = editableLines.some((l) => l.disc);
  // On a refund/credit receipt (adjusts_receipt_id set, Plan 5 R2) the
  // deductible flag means "this line REDUCES the linked purchase's deductible
  // base", so the direction is relabeled to be unmistakable.
  const isRefund = !!receipt.adj;
  const deductibleLabel = isRefund ? 'Reduces deduction' : 'Deductible';

  const updateLine = (id: string, patch: Partial<EditableLine>) => {
    setEditableLines((current) =>
      current.map((l) => (l.id === id ? { ...l, ...patch } : l)),
    );
  };

  // Any per-line edit (name, price, credit, or deductible) vs the loaded lines.
  // The tax marker is read-only, so it is not part of the comparison.
  const isDirty = useMemo(
    () =>
      editableLines.some((el) => {
        const orig = lines.find((l) => l.id === el.id);
        if (!orig) return true;
        return (
          el.nm !== (orig.nm ?? orig.raw) ||
          el.totDollars !== centsToDollars(orig.tot) ||
          el.disc !== orig.disc ||
          el.ded !== orig.ded
        );
      }),
    [editableLines, lines],
  );

  // Warn before discarding unsaved edits (matches the app's modal discard flow).
  const confirmDiscard = useCallback(async (): Promise<boolean> => {
    if (isClosingRef.current || !isDirty) return true;
    return new Promise((resolve) => {
      presentAlert({
        header: 'Discard Changes?',
        message:
          'You have unsaved changes. Are you sure you want to discard them?',
        buttons: [
          { text: 'Cancel', role: 'cancel', handler: () => resolve(false) },
          {
            text: 'Discard',
            role: 'destructive',
            handler: () => resolve(true),
          },
        ],
      });
    });
  }, [isDirty, presentAlert]);

  const handleSave = async () => {
    isClosingRef.current = true;
    try {
      const updated = await requestOrThrow(
        (opts) =>
          receiptApiService.replaceLines(
            receipt.bgt,
            receipt.id,
            editableLines.map((l) => ({
              line: l.line,
              raw: l.raw,
              nm: l.nm || undefined,
              brand: l.brand,
              prod: l.prod,
              qty: l.qty,
              unit: l.unit,
              unitPrice: l.unitPrice,
              tot: dollarsToCents(l.totDollars),
              disc: l.disc,
              catHint: l.catHint,
              taxable: l.taxable,
              ded: l.ded,
              taxonomyVer: l.taxonomyVer,
            })),
            receipt.ver,
            opts,
          ),
        {
          context: 'save receipt line items',
          awaitSSEConfirmation: true,
          showErrorToast: false,
        },
      );
      if (updated) onSaved?.(updated);
      onClose();
    } catch (e) {
      // Save failed: re-arm the discard guard so a later close still prompts.
      isClosingRef.current = false;
      throw e;
    }
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Itemize Receipt"
      onSave={handleSave}
      canDismiss={confirmDiscard}
      footer={
        <div
          className="receipt-itemize-footer"
          data-testid="deductible-summary"
        >
          <IonNote>
            {allocation.vatInclusive
              ? 'Prices include tax'
              : `Tax rate on ${allocation.isEstimate ? 'all items (estimate)' : 'taxable items'}: ${formatRate(allocation.effectiveRate)}`}
          </IonNote>
          <IonLabel>
            {deductibleLabel}: {deductibleCount} item
            {deductibleCount === 1 ? '' : 's'}
            {'  '}
            {formatCents(allocation.deductibleSubtotal, receipt.cur)}
            {allocation.deductibleTax > 0 &&
              ` + ${formatCents(allocation.deductibleTax, receipt.cur)} tax`}
            {allocation.isEstimate && allocation.deductibleTax > 0 && ' (est.)'}
          </IonLabel>
          {isRefund && (
            <IonNote
              className="receipt-itemize-credit-hint"
              data-testid="refund-itemize-hint"
            >
              This is a refund. Marked items subtract from the linked purchase
              in the tax report.
            </IonNote>
          )}
          {!isRefund && hasCredit && (
            <IonNote
              className="receipt-itemize-credit-hint"
              data-testid="credit-hint"
            >
              Credits reduce the total and aren&apos;t tax-deductible.
            </IonNote>
          )}
        </div>
      }
    >
      {editableLines.length > 0 && (
        <div className="receipt-itemize-legend" data-testid="itemize-legend">
          <span className="receipt-itemize-legend__item">
            <span>Sales tax</span>
            <InfoPopover
              content="Whether the store charged sales tax on this line. T is taxable, F is tax-free, and a dash means it could not be determined. We use this to split the receipt's total sales tax across the taxable items."
              iconSize={18}
            />
          </span>
          <span className="receipt-itemize-legend__item">
            <span>Credit</span>
            <InfoPopover
              content="Turn this on for a discount, coupon, return, or rebate. A credit is subtracted from the total and is never tax-deductible."
              iconSize={18}
            />
          </span>
          <span className="receipt-itemize-legend__item">
            <span>{deductibleLabel}</span>
            <InfoPopover
              content={
                isRefund
                  ? 'Turn this on for a line that reduces an earlier deduction. The amount is subtracted from the purchase this refund is linked to in your year-end tax report.'
                  : 'Turn this on to count the line as a tax-deductible expense. It is included, with its share of sales tax, in your year-end tax report.'
              }
              iconSize={18}
            />
          </span>
        </div>
      )}
      <IonList data-testid="itemize-lines">
        {editableLines.map((line) => {
          // A reduction line (the parser tags discounts, coupons, credits,
          // prorations, returns, and rebates as disc). Surface it distinctly:
          // a "Credit" tag, the amount shown as a credit, and the deductible
          // control disabled (a credit is never a deduction; the shared
          // allocation already excludes disc lines, so this only makes the
          // math visible). The Credit checkbox doubles as the quiet
          // correction for the rare misread - it is not the expected path.
          const isCredit = line.disc;
          return (
            <IonItem key={line.id}>
              <div
                className={`receipt-itemize-line${isCredit ? ' receipt-itemize-line--credit' : ''}`}
              >
                <div className="receipt-itemize-line__main">
                  <IonInput
                    aria-label={`Item name line ${line.line}`}
                    value={line.nm}
                    onIonInput={(e) =>
                      updateLine(line.id, { nm: e.detail.value ?? '' })
                    }
                  />
                  <div className="receipt-itemize-amount">
                    {isCredit && (
                      <span
                        className="receipt-itemize-amount__sign"
                        data-testid={`credit-sign-${line.line}`}
                        aria-hidden="true"
                      >
                        -
                      </span>
                    )}
                    <IonInput
                      aria-label={`Price line ${line.line}`}
                      inputmode="decimal"
                      value={line.totDollars}
                      onIonInput={(e) =>
                        updateLine(line.id, {
                          totDollars: e.detail.value ?? '0',
                        })
                      }
                    />
                  </div>
                </div>
                <div className="receipt-itemize-line__meta">
                  <span className="receipt-line-flag">
                    <span className="receipt-line-flag__label">Sales tax</span>
                    <IonNote
                      data-testid={`tax-code-${line.line}`}
                      className="receipt-itemize-taxcode"
                      title={
                        line.taxable === true
                          ? 'Taxable'
                          : line.taxable === false
                            ? 'Tax-free'
                            : 'Tax status unknown'
                      }
                      aria-label={
                        line.taxable === true
                          ? 'Tax status: taxable'
                          : line.taxable === false
                            ? 'Tax status: tax-free'
                            : 'Tax status: unknown'
                      }
                    >
                      {line.taxable === true
                        ? 'T'
                        : line.taxable === false
                          ? 'F'
                          : '-'}
                    </IonNote>
                  </span>
                  <span
                    className={`receipt-line-flag${isCredit ? ' receipt-line-flag--credit' : ''}`}
                    data-testid={`credit-flag-${line.line}`}
                  >
                    <span className="receipt-line-flag__label">Credit</span>
                    <IonCheckbox
                      aria-label={`Credit line ${line.line}`}
                      checked={isCredit}
                      onIonChange={(e) =>
                        updateLine(line.id, { disc: e.detail.checked })
                      }
                    />
                  </span>
                  <span className="receipt-line-flag">
                    <span className="receipt-line-flag__label">
                      {deductibleLabel}
                    </span>
                    <IonCheckbox
                      aria-label={`Deductible line ${line.line}`}
                      checked={line.ded && !isCredit}
                      disabled={isCredit}
                      onIonChange={(e) =>
                        updateLine(line.id, { ded: e.detail.checked })
                      }
                    />
                  </span>
                </div>
              </div>
            </IonItem>
          );
        })}
        {editableLines.length === 0 && (
          <IonItem lines="none">
            <IonLabel>
              Not itemized. Line items appear here after a successful scan.
            </IonLabel>
          </IonItem>
        )}
      </IonList>
    </StandardModalLayout>
  );
};

export default ItemizeReceiptDialog;
