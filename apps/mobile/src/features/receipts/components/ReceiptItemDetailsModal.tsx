/**
 * The item details dialog (photo-first capture C.1; P14, P15; D7, D13).
 *
 * Tapping a read-mode row, or its thumbnail, opens this: the package photo full
 * width when one is held, then the product's own facts (Name, Size, Pack,
 * Barcode) each with the word for where it came from, then what THIS receipt
 * says about the line (Bought, Total), and one action, Scan Package. It REPLACES
 * the provenance view the barcode identity milestone shipped (R18); there is
 * one dialog for a row, not two.
 *
 * IT NEVER EDITS (D7). Edit mode (the pencil) is the only place a saved row is
 * changed, and the capture flow's confirm step is the only place a name, a size
 * or a pack count is adjusted, and only for the capture in progress. So this
 * dialog contains no input at all: a `StandardModalLayout` with no Save, and
 * Scan Package as its one action, which hands the row back to the caller to
 * open the photo-first session with the row's barcode as the one it expects.
 * The same button is the first scan and a later one: the session shortens
 * itself when the row already holds a product record.
 *
 * ONE WORD NEVER NAMES TWO FACTS (D13). The product's facts are Name / Size /
 * Pack / Barcode, the same three words the confirm step uses for what it reads
 * off the package; the receipt's own quantity is Bought and its money is Total,
 * so "quantity" is never both a pack count and a purchase count.
 *
 * THE FOUR WORDS ARE THE STORED VOCABULARY'S FIVE, FOLDED ONCE.
 * `ReceiptFactProvenanceSchema` (`receipt-product-record.schema.ts`) is the
 * stored vocabulary and the one every rule is written in: `decoder_verified`,
 * `camera_read`, `typed`, `remembered`, `model_guessed`. The two strongest are
 * one thing to a shopper - a machine read it off the product itself, whether
 * from the barcode's digits or from the front of the package - so they fold
 * into "Scanned" and the remaining three keep their own names. The fold is one
 * table (`ORIGIN_OF_PROVENANCE`) rather than a condition at each render site,
 * so a sixth stored origin added later fails to compile in ONE place instead
 * of silently reading as a guess in four.
 *
 * THE NAME'S PRECEDENCE IS THE SERVER'S (P5, D8): a name this budget typed for
 * the line (`rem`) > the paired record's name > the parse's read. The server
 * already resolves `line.nm` that way and marks a record-supplied name `scn`;
 * this view reports the ORIGIN in the same order, so a typed name is never
 * reported as scanned however good the record behind it is.
 *
 * WHAT A LINE ALONE CAN SAY. The provenance of a size, a pack count and a
 * barcode lives on the trade item's record, which a scan writes and which
 * reaches this view through `product`. A line with no record still answers
 * honestly (P15): `rem` reads as remembered, and everything else on the line
 * is the parse's read of a photograph no person has confirmed (guessed). That
 * is not a placeholder for a better answer, it IS the answer, and Scan Package
 * is offered exactly so the person can supply a better one.
 *
 * The money is never re-derived here: `tot` and `unitPrice` are shown through
 * `formatCents`, the one currency formatter this feature uses.
 */

import React from 'react';
import {
  IonButton,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
} from '@ionic/react';
import { barcodeOutline } from 'ionicons/icons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import FieldLabel from '@/core/components/FieldLabel';
import type {
  ReceiptFactProvenance,
  ReceiptLineItem,
  ReceiptProductRecord,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { formatCents } from '../utils/receiptMoney';
import { productMeasureLabel } from '../utils/receiptProductSize';
import '../receipts.scss';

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
export const ORIGIN_OF_PROVENANCE: Readonly<
  Record<ReceiptFactProvenance, ReceiptValueOrigin>
> = {
  decoder_verified: 'scanned',
  camera_read: 'scanned',
  typed: 'typed',
  remembered: 'remembered',
  model_guessed: 'guessed',
};

/** One of the product's facts, and where it came from. */
export interface ReceiptProvenanceRow {
  /** Stable React key, and the suffix of this row's test id. */
  key: 'name' | 'size' | 'pack' | 'code';
  /** What the value is (D13): "Name", "Size", "Pack", "Barcode". */
  label: string;
  /** The value, exactly as the dialog shows it. */
  value: string;
  origin: ReceiptValueOrigin;
}

/**
 * The product's facts as this line shows them, each with the word for where it
 * came from.
 *
 * Pure, and exported for its own tests: the mapping is the requirement, and a
 * component test that could only reach it through a rendered modal would be
 * asserting on layout to prove a rule about origins.
 *
 * A value with no origin is not listed. A record that holds no size has
 * nothing to report about one, and a row reading "unknown" would only be a
 * fifth word in a vocabulary that has four.
 */
export function receiptLineProvenance(
  line: ReceiptLineItem,
  product?: ReceiptProductRecord | null,
): ReceiptProvenanceRow[] {
  const rows: ReceiptProvenanceRow[] = [];

  // The name, in the server's own order (P5, D8): the budget's typed name for
  // this line outranks the record, and the record outranks the parse. `rem`
  // is the typed layer on the wire, so a record can never be reported over it.
  const recordName =
    product?.nm && product.nmSrc
      ? { value: product.nm, origin: ORIGIN_OF_PROVENANCE[product.nmSrc] }
      : null;
  if (line.rem) {
    rows.push({
      key: 'name',
      label: 'Name',
      value: line.nm ?? line.raw,
      origin: 'remembered',
    });
  } else if (recordName) {
    rows.push({ key: 'name', label: 'Name', ...recordName });
  } else {
    rows.push({
      key: 'name',
      label: 'Name',
      value: line.nm ?? line.raw,
      origin: 'guessed',
    });
  }

  // The package size and its pack count: what is IN the package, which only
  // the record holds. The size provenance covers the whole triple, so the two
  // rows carry one origin between them. The line's own quantity is how many
  // were BOUGHT, reported separately as the receipt's own fact.
  const measure = product ? productMeasureLabel(product) : null;
  if (measure && product?.sizeSrc) {
    rows.push({
      key: 'size',
      label: 'Size',
      value: measure,
      origin: ORIGIN_OF_PROVENANCE[product.sizeSrc],
    });
  }
  if (typeof product?.packCount === 'number' && product.sizeSrc) {
    rows.push({
      key: 'pack',
      label: 'Pack',
      value: `${product.packCount}`,
      origin: ORIGIN_OF_PROVENANCE[product.sizeSrc],
    });
  }

  // The barcode. The record's is a key something validated; the line's is
  // digits a model read off a photograph, which is why B1 refuses to treat a
  // model-read code as identity, and why it reports as a guess here.
  if (product) {
    rows.push({
      key: 'code',
      label: 'Barcode',
      value: product.gtin,
      origin: ORIGIN_OF_PROVENANCE[product.gtinSrc],
    });
  } else if (line.upc) {
    rows.push({
      key: 'code',
      label: 'Barcode',
      value: line.upc,
      origin: 'guessed',
    });
  }

  return rows;
}

/**
 * What the receipt says was bought on this line, as one phrase: the quantity
 * (with its printed unit where the register printed one) and the unit price
 * where one is known ("2 × $4.36", "2.4 lb", "3"). Null when the line prints
 * no quantity, so nothing is invented for it: a line with no quantity is not
 * "1 of something", it is a line whose count the receipt did not state.
 */
export function boughtLabel(
  line: ReceiptLineItem,
  cur?: string,
): string | null {
  if (line.qty === undefined) return null;
  const quantity = line.unit ? `${line.qty} ${line.unit}` : `${line.qty}`;
  return line.unitPrice !== undefined
    ? `${quantity} × ${formatCents(line.unitPrice, cur)}`
    : quantity;
}

interface ReceiptItemDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** The tapped line. */
  line: ReceiptLineItem;
  /**
   * The trade item this line resolves to, when a scan has bound one. Absent
   * means no scan has: the line then reads as remembered or guessed, which is
   * what it is (P15).
   */
  product?: ReceiptProductRecord | null;
  /** A displayable URL for the package photo held for that trade item, if any. */
  photoUrl?: string | null;
  /** The receipt's currency, for the money rows. */
  cur?: string;
  /**
   * Open the photo-first session for this row (P14). Absent where nothing can
   * scan (no camera, or the caller offered no scan wiring), and never offered
   * for a reduction, which is a coupon rather than a package.
   */
  onScanPackage?: (line: ReceiptLineItem) => void;
  /**
   * A scan session, or the write behind one, is in flight: Scan Package waits
   * (disabled, still shown) rather than opening a second session over it.
   */
  scanBusy?: boolean;
}

const ReceiptItemDetailsModal: React.FC<ReceiptItemDetailsModalProps> = ({
  isOpen,
  onClose,
  line,
  product,
  photoUrl,
  cur,
  onScanPackage,
  scanBusy = false,
}) => {
  const rows = receiptLineProvenance(line, product);
  const bought = boughtLabel(line, cur);
  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Item details"
      hideSave
      className="receipt-item-details"
    >
      {photoUrl && (
        <div className="receipt-item-details__photo-frame">
          <img
            className="receipt-item-details__photo"
            data-testid="item-details-photo"
            src={photoUrl}
            // Content here, not decoration: the row's thumbnail is decorative
            // and rightly empty-alt, but this picture IS what the dialog shows.
            alt="The front of the package"
            decoding="async"
          />
        </div>
      )}
      <div className="receipt-item-details__section">
        <FieldLabel label="Product" stacked />
      </div>
      {/* lines="none": rows are separated by space, never by a rule. */}
      <IonList inset lines="none" data-testid="item-details-product">
        {rows.map((row) => (
          <IonItem key={row.key} data-testid={`item-details-${row.key}`}>
            <IonLabel className="ion-text-wrap">
              <h2>{row.label}</h2>
              <p className="receipt-item-details__value">{row.value}</p>
              <p>{RECEIPT_VALUE_ORIGIN_MEANING[row.origin]}</p>
            </IonLabel>
            <IonNote slot="end" data-testid={`item-details-origin-${row.key}`}>
              {RECEIPT_VALUE_ORIGIN_LABEL[row.origin]}
            </IonNote>
          </IonItem>
        ))}
      </IonList>
      <div className="receipt-item-details__section">
        <FieldLabel label="On this receipt" stacked />
      </div>
      <IonList inset lines="none" data-testid="item-details-receipt">
        {bought && (
          <IonItem data-testid="item-details-bought">
            <IonLabel className="ion-text-wrap">
              <h2>Bought</h2>
              <p className="receipt-item-details__value">{bought}</p>
            </IonLabel>
          </IonItem>
        )}
        <IonItem data-testid="item-details-total">
          <IonLabel className="ion-text-wrap">
            <h2>{line.disc ? 'Reduction' : 'Total'}</h2>
            <p className="receipt-item-details__value">
              {line.disc ? '-' : ''}
              {formatCents(line.tot, cur)}
            </p>
          </IonLabel>
        </IonItem>
        <IonItem data-testid="item-details-printed">
          <IonLabel className="ion-text-wrap">
            <h2>Printed on the receipt as</h2>
            <p className="receipt-item-details__value">{line.raw}</p>
          </IonLabel>
        </IonItem>
      </IonList>
      {onScanPackage && !line.disc && (
        <div className="receipt-item-details__actions">
          <IonButton
            expand="block"
            fill="outline"
            data-testid="item-details-scan-package"
            disabled={scanBusy}
            onClick={() => onScanPackage(line)}
          >
            <IonIcon slot="start" icon={barcodeOutline} aria-hidden="true" />
            Scan Package
          </IonButton>
        </div>
      )}
    </StandardModalLayout>
  );
};

export default ReceiptItemDetailsModal;
