/**
 * "Which item did you scan?" - the picker the toolbar scan opens when a
 * barcode does not match any line by itself.
 *
 * WHY IT EXISTS. The scan flow used to run the other way round: arm a scan on
 * the line-items card, tap the row you were holding the package for, and the
 * camera opened on that tap. That asks a shopper to find the line BEFORE they
 * scan, which is backwards from what they are actually doing (holding a box),
 * and the toolbar's own scan button attached nothing at all. Now the toolbar
 * scans first and asks afterwards, and only when it has to: a line whose
 * printed code matches the barcode is attached with no question asked
 * (`resolveScan` with no indicated row), and this dialog is what happens when
 * nothing matched - which is MOST receipts, because five of the six sampled
 * chains print no product code at all.
 *
 * IT LISTS THE SAME ROWS THE CARD SHOWS, from the same `receiptRows` model, in
 * the same mandatory alphabetical canonical order (D14b). A picker that
 * ordered or worded its rows differently would make the user translate between
 * two lists of the same receipt.
 *
 * SKIP IS NOT CANCEL. A session can read several packages, so skipping moves
 * to the next barcode while closing abandons the rest: a shopper who scanned a
 * bag of six and cannot place the third must not lose the other three.
 * Skipping attaches NOTHING for that barcode - an unattached scan costs one
 * more scan later, a wrongly attached one writes a false verified fact about
 * somebody's product (B1).
 *
 * THE CONFIRMED NAME LEADS (photo-first capture P9, D.1). A package the
 * session photographed carries the name the person confirmed in the camera,
 * and that is what a shopper matches against the rows: "Honey Nut Cheerios"
 * over a fourteen-digit barcode nobody can read a package by. The barcode
 * stays under it, since it is the one fact that identifies the package for
 * certain, and a Barcode only package (which confirmed no name) shows the
 * barcode alone, exactly as before.
 */

import React from 'react';
import { IonItem, IonLabel, IonList, IonNote } from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type { GroupMemberEntry } from '../utils/collapseReceiptLines';
import { memberAmount } from '../utils/collapseReceiptLines';
import '../receipts.scss';

interface ReceiptScanTargetDialogProps {
  isOpen: boolean;
  /** The barcode awaiting a row, shown so the user can check the package. */
  gtin: string;
  /**
   * The name the person confirmed for this package in the camera (P9), shown
   * at the head of the picker; absent or null for a Barcode only package.
   */
  productName?: string | null;
  /** How many barcodes (including this one) still need placing. */
  remaining: number;
  /** The receipt's product rows, in the card's own order. */
  entries: readonly GroupMemberEntry[];
  cur?: string;
  /** Attach this barcode to the chosen row. */
  onSelect: (entry: GroupMemberEntry) => void;
  /** Leave this barcode unattached and move to the next one. */
  onSkip: () => void;
  /** Abandon this barcode and every one still queued behind it. */
  onClose: () => void;
}

const ReceiptScanTargetDialog: React.FC<ReceiptScanTargetDialogProps> = ({
  isOpen,
  gtin,
  productName,
  remaining,
  entries,
  cur,
  onSelect,
  onSkip,
  onClose,
}) => (
  <StandardModalLayout
    isOpen={isOpen}
    onClose={onClose}
    hideSave
    title="Which item did you scan?"
  >
    <div className="receipt-scan-target__head">
      {productName && (
        <p className="receipt-scan-target__name" data-testid="scan-target-name">
          {productName}
        </p>
      )}
      <IonNote data-testid="scan-target-code">
        {remaining > 1
          ? `Barcode ${gtin} (${remaining} left to place)`
          : `Barcode ${gtin}`}
      </IonNote>
    </div>
    <IonList data-testid="scan-target-list">
      {entries.map((e) => (
        <IonItem
          key={e.key}
          button
          detail={false}
          onClick={() => onSelect(e)}
          data-testid={`scan-target-${e.key}`}
        >
          <IonLabel>
            {e.nm}
            <IonNote className="receipt-scan-target__amount">
              {memberAmount(e, cur)}
            </IonNote>
          </IonLabel>
        </IonItem>
      ))}
      {entries.length === 0 && (
        <IonItem lines="none">
          <IonLabel>This receipt has no products to attach a scan to.</IonLabel>
        </IonItem>
      )}
    </IonList>
    <button
      type="button"
      className="receipt-scan-target__skip"
      onClick={onSkip}
      data-testid="scan-target-skip"
    >
      {remaining > 1 ? 'Skip this barcode' : 'It is not on this receipt'}
    </button>
  </StandardModalLayout>
);

export default ReceiptScanTargetDialog;
