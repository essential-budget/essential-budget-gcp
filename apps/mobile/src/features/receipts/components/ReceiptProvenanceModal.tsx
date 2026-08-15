/**
 * Where each value on one receipt line came from (barcode identity D.3, R18).
 *
 * Tapping a line OUTSIDE edit mode opens this. It is READ-ONLY on purpose: the
 * card's edit mode is already the place a value is changed, and the question
 * this answers is a different one. "Is that really what I bought?" cannot be
 * settled by looking at a name, because a name a person confirmed and a name a
 * language model produced from a blurry photograph render identically. So the
 * app says which it is, per value, in words rather than in an icon.
 *
 * THE FOUR WORDS ARE THE MILESTONE'S FIVE, FOLDED ONCE.
 * `ReceiptFactProvenanceSchema` (`receipt-product-record.schema.ts`) is the
 * stored vocabulary and the one every rule is written in: `decoder_verified`,
 * `camera_read`, `typed`, `remembered`, `model_guessed`. The two strongest are
 * one thing to a shopper - a machine read it off the product itself, whether
 * from the barcode's digits or from the front of the package - so they fold
 * into "Scanned" and the remaining three keep their own names. The fold is one
 * table here (`ORIGIN_OF_PROVENANCE`) rather than a condition at each render
 * site, so a sixth stored origin added later fails to compile in ONE place
 * instead of silently reading as a guess in four.
 *
 * WHAT A LINE ALONE CAN SAY, TODAY. The provenance of a name, a size and a
 * product code is held on the trade item's record, which a scan writes and
 * which reaches this view through `product`. A line with no scan bound to it
 * still answers the question honestly: `rem` means this budget's own name for
 * the product supplied what is on screen (remembered), and everything else on
 * the line is the parse's read of a photograph that no person has confirmed
 * (guessed). That is not a placeholder for a better answer - it IS the answer,
 * and it is the one strategy 6.5 states: every name no human has confirmed is a
 * guess. `product` is supplied once B.4 binds a scan to a line and C.5 fetches
 * the records for a receipt.
 *
 * The money is never re-derived here: `tot` is shown through `formatCents`, the
 * one currency formatter this feature uses.
 */

import React from 'react';
import { IonItem, IonLabel, IonList, IonNote } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type {
  ReceiptFactProvenance,
  ReceiptLineItem,
  ReceiptProductRecord,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { formatCents } from '../utils/receiptMoney';

/** The four words a value's origin is reported in (R18). */
export type ReceiptValueOrigin = 'scanned' | 'typed' | 'remembered' | 'guessed';

/** The word itself, as the view shows it. */
export const RECEIPT_VALUE_ORIGIN_LABEL: Readonly<
  Record<ReceiptValueOrigin, string>
> = {
  scanned: 'Scanned',
  typed: 'Typed',
  remembered: 'Remembered',
  guessed: 'Guessed',
};

/**
 * What each word means, in one sentence each.
 *
 * "Scanned" needs its sentence more than the other three: this app also calls
 * photographing a receipt a scan, and the two are not the same act. Here it
 * always means the product itself was read, never the paper.
 */
export const RECEIPT_VALUE_ORIGIN_MEANING: Readonly<
  Record<ReceiptValueOrigin, string>
> = {
  scanned:
    "Read from the product's own barcode or package, not from the paper.",
  typed: 'Someone entered this by hand.',
  remembered: 'Carried over from a product this budget had already named.',
  guessed: 'Read off the receipt photo. Nobody has confirmed it.',
};

/**
 * The stored vocabulary, folded into the four words. Total over the enum, so a
 * new stored origin is a compile error here rather than a wrong word on screen.
 */
const ORIGIN_OF_PROVENANCE: Readonly<
  Record<ReceiptFactProvenance, ReceiptValueOrigin>
> = {
  decoder_verified: 'scanned',
  camera_read: 'scanned',
  typed: 'typed',
  remembered: 'remembered',
  model_guessed: 'guessed',
};

/** One value on the line, and where it came from. */
export interface ReceiptProvenanceRow {
  /** Stable React key, and the suffix of this row's test id. */
  key: string;
  /** What the value is: "Name", "Product code", "Package size", "Price". */
  label: string;
  /** The value, exactly as the card shows it. */
  value: string;
  origin: ReceiptValueOrigin;
}

/** The package size as one readable phrase, null when the record holds none. */
function packageSize(product: ReceiptProductRecord): string | null {
  const { sizeQuantity, sizeUnit, packCount } = product;
  const parts: string[] = [];
  if (typeof sizeQuantity === 'number' && sizeUnit) {
    parts.push(`${sizeQuantity} ${sizeUnit}`);
  }
  if (typeof packCount === 'number') parts.push(`${packCount} pack`);
  return parts.length > 0 ? parts.join(', ') : null;
}

/**
 * Every value this line shows, each with the word for where it came from.
 *
 * Pure, and exported for its own tests: the mapping is the requirement, and a
 * component test that could only reach it through a rendered modal would be
 * asserting on layout to prove a rule about origins.
 *
 * A value with no origin is not listed. An absent product code has nothing to
 * report, and a row reading "unknown" would only be a fifth word in a
 * vocabulary that has four.
 */
export function receiptLineProvenance(
  line: ReceiptLineItem,
  product?: ReceiptProductRecord | null,
  cur?: string,
): ReceiptProvenanceRow[] {
  const rows: ReceiptProvenanceRow[] = [];

  // The name. A scanned record outranks the line, because the record is what a
  // person or a decoder established about the trade item itself.
  const namedProduct = product?.nm && product.nmSrc ? product : null;
  rows.push({
    key: 'name',
    label: 'Name',
    value: namedProduct?.nm ?? line.nm ?? line.raw,
    origin: namedProduct?.nmSrc
      ? ORIGIN_OF_PROVENANCE[namedProduct.nmSrc]
      : line.rem
        ? 'remembered'
        : 'guessed',
  });

  // The product code. The record's is a key something validated; the line's is
  // digits a model read off a photograph, which is why B1 refuses to treat a
  // model-read code as identity, and why it reports as a guess here.
  if (product) {
    rows.push({
      key: 'code',
      label: 'Product code',
      value: product.gtin,
      origin: ORIGIN_OF_PROVENANCE[product.gtinSrc],
    });
  } else if (line.upc) {
    rows.push({
      key: 'code',
      label: 'Product code',
      value: line.upc,
      origin: 'guessed',
    });
  }

  // The package size: what is IN the package, which only the record holds. The
  // line's own quantity is how many were bought, reported separately below.
  const size = product ? packageSize(product) : null;
  if (size && product?.sizeSrc) {
    rows.push({
      key: 'size',
      label: 'Package size',
      value: size,
      origin: ORIGIN_OF_PROVENANCE[product.sizeSrc],
    });
  }

  if (line.qty !== undefined) {
    rows.push({
      key: 'quantity',
      label: 'Quantity',
      value: line.unit ? `${line.qty} ${line.unit}` : `${line.qty}`,
      origin: 'guessed',
    });
  }

  rows.push({
    key: 'price',
    label: line.disc ? 'Reduction' : 'Price',
    value: formatCents(line.tot, cur),
    origin: 'guessed',
  });

  return rows;
}

interface ReceiptProvenanceModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** The tapped line. */
  line: ReceiptLineItem;
  /**
   * The trade item this line resolves to, when a scan has bound one (B.4/C.5).
   * Absent means no scan has: the line then reads as remembered or guessed,
   * which is what it is.
   */
  product?: ReceiptProductRecord | null;
  /** The receipt's currency, for the price row. */
  cur?: string;
}

const ReceiptProvenanceModal: React.FC<ReceiptProvenanceModalProps> = ({
  isOpen,
  onClose,
  line,
  product,
  cur,
}) => {
  const rows = receiptLineProvenance(line, product, cur);
  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Where this came from"
      hideSave
    >
      {/* lines="none": rows are separated by space, never by a rule. */}
      <IonList lines="none" data-testid="receipt-provenance">
        <IonItem data-testid="provenance-printed">
          <IonLabel className="ion-text-wrap">
            <h2>{line.nm ?? line.raw}</h2>
            <p>Printed on the receipt as: {line.raw}</p>
          </IonLabel>
        </IonItem>
        {rows.map((row) => (
          <IonItem key={row.key} data-testid={`provenance-${row.key}`}>
            <IonLabel className="ion-text-wrap">
              <h2>{row.label}</h2>
              <p>{row.value}</p>
              <p>{RECEIPT_VALUE_ORIGIN_MEANING[row.origin]}</p>
            </IonLabel>
            <IonNote slot="end" data-testid={`provenance-origin-${row.key}`}>
              {RECEIPT_VALUE_ORIGIN_LABEL[row.origin]}
            </IonNote>
          </IonItem>
        ))}
      </IonList>
    </StandardModalLayout>
  );
};

export default ReceiptProvenanceModal;
