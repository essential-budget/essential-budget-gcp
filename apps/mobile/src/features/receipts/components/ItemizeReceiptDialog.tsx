/**
 * Itemize dialog (receipt plan 1, 7.9 / D12): the editing surface for
 * line items. Per-line name/price editing, the printed taxability code,
 * and the deductible checkbox, with a running deductible total in the
 * footer. Tax allocation is computed at render time and never persisted.
 *
 * Edits are DRAFTS, exactly like typing in the receipt-fields form: every
 * change reports up via `onLinesChange` and the page toolbar's single Save
 * persists them with the rest of the receipt, so this dialog has no Save of
 * its own and closing it keeps the edits (the page toolbar's cancel-editing
 * undo arrow discards them).
 * The dialog is reachable only inside the page's edit mode.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  IonCheckbox,
  IonInput,
  IonItem,
  IonLabel,
  IonList,
} from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type {
  Receipt,
  ReceiptLineItem,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { computeTaxAllocation } from '../utils/taxAllocation';
import { NumberUtils } from '@/core/utils/NumberUtils';
import '../receipts.scss';

interface ItemizeReceiptDialogProps {
  isOpen: boolean;
  onClose: () => void;
  receipt: Receipt;
  /** The rows to edit: the host passes its draft when one exists. */
  lines: ReceiptLineItem[];
  /** Fires the full merged draft rows on every edit; the host holds them. */
  onLinesChange?: (lines: ReceiptLineItem[]) => void;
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

// Seed an editable price field from cents. Conversion goes through NumberUtils
// (no ad-hoc /100); toFixed pins the currency's decimal places so the field
// shows trailing zeros (e.g. "4.30").
function centsToDollars(cents: number): string {
  return NumberUtils.currencyToMajorUnits(cents, 'USD').toFixed(
    NumberUtils.getDecimalPlaces('USD'),
  );
}

// Parse an edited price back to cents. Tolerant (empty/garbage -> 0, unsigned)
// like before, but the dollars->cents math runs through NumberUtils.
function dollarsToCents(value: string): number {
  try {
    return Math.abs(NumberUtils.currencyToMinorUnits(value || '0', 'USD'));
  } catch {
    return 0;
  }
}

export function formatCents(
  cents: number | undefined,
  currency = 'USD',
): string {
  if (cents === undefined) return '-';
  return NumberUtils.formatCurrency(cents, currency);
}

const ItemizeReceiptDialog: React.FC<ItemizeReceiptDialogProps> = ({
  isOpen,
  onClose,
  receipt,
  lines,
  onLinesChange,
}) => {
  const [editableLines, setEditableLines] = useState<EditableLine[]>([]);
  // Seed ONCE per open, never on a `lines` identity change while open: every
  // edit reports up and flows back down as the new `lines` prop, and a
  // re-seed on that echo would reshuffle rows and reset fields mid-typing.
  const seededRef = useRef(false);

  useEffect(() => {
    if (!isOpen) {
      seededRef.current = false;
      return;
    }
    if (seededRef.current) return;
    seededRef.current = true;
    // Sort alphabetically by name once, at open. Sorting the loaded source (not
    // the live editable state) fixes the display order so editing a line's name
    // never reshuffles the rows out from under the user. Each row keeps its own
    // `line` number, so save order is unaffected.
    const sorted = [...lines].sort(
      (a, b) => (a.nm ?? a.raw).localeCompare(b.nm ?? b.raw) || a.line - b.line,
    );
    setEditableLines(
      sorted.map((line) => ({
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

  // Column totals shown under the Price, Tax, and Deductible columns. The price
  // total nets reductions (a disc line subtracts, matching its leading "-"); the
  // tax total sums the per-line shares; the deductible total is
  // `allocation.deductibleSubtotal` (disc lines are already excluded there).
  const priceTotalCents = editableLines.reduce((sum, l) => {
    const cents = dollarsToCents(l.totDollars);
    return sum + (l.disc ? -cents : cents);
  }, 0);
  const taxTotalCents = Array.from(allocation.taxByLineId.values()).reduce(
    (sum, cents) => sum + cents,
    0,
  );
  // On a refund/credit receipt (adjusts_receipt_id set, Plan 5 R2) the
  // deductible flag means "this line REDUCES the linked purchase's deductible
  // base", so the direction is relabeled to be unmistakable.
  const isRefund = !!receipt.adj;
  const deductibleLabel = isRefund ? 'Reduces deduction' : 'Deductible';

  // Apply the edit locally AND report the full merged draft rows up, so the
  // host's state (and everything derived from it: the deductible summary, the
  // dirty flag, the eventual toolbar Save) tracks every keystroke.
  const updateLine = (id: string, patch: Partial<EditableLine>) => {
    const next = editableLines.map((l) =>
      l.id === id ? { ...l, ...patch } : l,
    );
    setEditableLines(next);
    onLinesChange?.(
      next.flatMap((el) => {
        const orig = lines.find((l) => l.id === el.id);
        if (!orig) return [];
        return [
          {
            ...orig,
            nm: el.nm || undefined,
            tot: dollarsToCents(el.totDollars),
            ded: el.ded,
          },
        ];
      }),
    );
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Itemize Receipt"
    >
      <IonList data-testid="itemize-lines">
        {editableLines.length > 0 ? (
          <IonItem lines="none">
            <div className="receipt-itemize-body">
              <p className="receipt-itemize-hint" data-testid="itemize-hint">
                {isRefund
                  ? 'Check "Reduces deduction" to mark a returned item that lowers an earlier deduction.'
                  : 'Check "Ded" to mark an item as tax-deductible for your year-end tax report.'}
              </p>
              {/* One grid for the whole table: the header, every line, and the
                  Total row are `display: contents`, so all their cells are items
                  of this single grid and the columns line up exactly. (Separate
                  per-row grids drift because each ion-item sizes differently.) */}
              <div className="receipt-itemize-table">
                <div
                  className="receipt-itemize-head"
                  data-testid="itemize-head"
                >
                  <span className="receipt-itemize-head__name">Item</span>
                  <span className="receipt-itemize-head__num">Price</span>
                  <span className="receipt-itemize-head__num">Tax</span>
                  <span className="receipt-itemize-head__ded">
                    {isRefund ? deductibleLabel : 'Ded'}
                  </span>
                </div>
                {editableLines.map((line) => {
                  // A reduction line: the scan tags discounts, coupons, and
                  // rebates as disc. It reads distinctly (a leading "-" on the
                  // amount, and the deductible control disabled, since a reduction
                  // is never a deduction; the shared allocation already excludes
                  // disc lines). This is read-only - the per-line Credit toggle
                  // was removed - so it reflects only what the scan detected.
                  const isCredit = line.disc;
                  return (
                    <div
                      key={line.id}
                      className={`receipt-itemize-line${isCredit ? ' receipt-itemize-line--credit' : ''}`}
                    >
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
                      <span
                        className="receipt-itemize-linetax"
                        data-testid={`tax-amt-${line.line}`}
                        title="This item's share of the receipt's sales tax"
                      >
                        {formatCents(
                          allocation.taxByLineId.get(line.id) ?? 0,
                          receipt.cur,
                        )}
                      </span>
                      <span className="receipt-itemize-ded">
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
                  );
                })}
                <div
                  className="receipt-itemize-totals"
                  data-testid="itemize-totals"
                >
                  <span className="receipt-itemize-totals__label">Total</span>
                  <span
                    className="receipt-itemize-totals__num"
                    data-testid="itemize-total-price"
                  >
                    {formatCents(priceTotalCents, receipt.cur)}
                  </span>
                  <span
                    className="receipt-itemize-totals__num"
                    data-testid="itemize-total-tax"
                  >
                    {formatCents(taxTotalCents, receipt.cur)}
                  </span>
                  <span
                    className="receipt-itemize-totals__ded"
                    data-testid="itemize-total-ded"
                  >
                    {formatCents(allocation.deductibleSubtotal, receipt.cur)}
                  </span>
                </div>
              </div>
            </div>
          </IonItem>
        ) : (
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
