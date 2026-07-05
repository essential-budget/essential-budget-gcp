/**
 * Unified "Receipt Line Items" card (Track 3, slice C1; decisions D13-D16 +
 * old unified-card plan D1/D2/D4/D5 by reference).
 *
 * The ONE line-items surface on the receipt detail page: the first card in the
 * association column (right side on desktop, stacked on mobile). Every product
 * renders as a collapsed canonical group in mandatory alphabetical order
 * (D14b), at the compact density of the old left-card list (D14c), and rows
 * NEVER leave the list: mapping only changes a row's status chip (D15).
 *
 * View-mode anatomy per row: name, the collapsed quantity note ("6 x $5.38"),
 * a right-aligned price, and status chips only - a "-> {Item}" chip when the
 * product is mapped, a muted "Unmapped" chip otherwise, a "Deductible" tag
 * when a member line is flagged, and a "Reduction" chip on discount rows
 * (which are not mappable and show their amount as a credit). Mapping
 * dropdowns and Deductible checkboxes appear ONLY in edit mode; slice C2 adds
 * them here - this card carries no controls.
 *
 * The header carries the counts that replaced the left card's "Total Items"
 * field (old plan D4): total units, mapped-of-mappable groups, and the
 * needs-a-clearer-name count. The footer carries the deductible summary that
 * replaced the left card's note (old plan D5).
 *
 * Data flow (old plan D7): `ReceiptReviewContent` owns the lines (and their
 * edit-session drafts) and reports this view model up to the page;
 * `ReceiptAssociation` joins it with the lineId -> Item lookup it derives
 * from the split proposal and renders this card. Pure presentation here - no
 * fetches, no mutations.
 */

import React from 'react';
import { IonNote } from '@ionic/react';
import type { ReceiptLineItem } from '@my-eb-app/shared/schemas/budget-tracker';
import FieldLabel from '@/core/components/FieldLabel';
import {
  byLineName,
  collapseReceiptLines,
  groupDisplay,
  memberAmount,
  type CollapsedReceiptLine,
} from '../utils/collapseReceiptLines';
import { computeTaxAllocation } from '../utils/taxAllocation';
import { isUnclearLine } from '../utils/receiptLines';
import { formatCents } from '../utils/receiptMoney';
import '../receipts.scss';

/**
 * The line-items view model `ReceiptReviewContent` reports up to the page
 * (D7 state lift): the EFFECTIVE lines (edit-session draft when one exists,
 * else the saved rows) plus the receipt fields the card's money math needs.
 */
export interface ReceiptLineItemsView {
  lines: ReceiptLineItem[];
  /** Effective sales tax in cents (the drafted field value, else the saved). */
  taxCents: number | null;
  cur?: string;
  country?: string;
}

interface ReceiptLineItemsCardProps extends ReceiptLineItemsView {
  /** lineId -> mapped budget Item name, derived from the split proposal. */
  mappedItemByLineId: ReadonlyMap<string, string>;
}

const ReceiptLineItemsCard: React.FC<ReceiptLineItemsCardProps> = ({
  lines,
  taxCents,
  cur,
  country,
  mappedItemByLineId,
}) => {
  // Slice C4 owns the empty state (header-only card); until then an
  // un-itemized receipt simply has no line-items surface.
  if (lines.length === 0) return null;

  // Display lines always carry a name (the printed raw text when the parser
  // produced no normalized name), so no row ever falls back to a bare "Item".
  const displayLines = lines.map((l) => ({ ...l, nm: l.nm ?? l.raw }));
  const productLines = displayLines.filter((l) => !l.disc);
  const reductionLines = displayLines.filter((l) => l.disc);

  // Alphabetical canonical groups (D14b): sort by product identity, then
  // collapse per canonical. Reductions are not mappable, so they collapse per
  // printed line (identical duplicates merge) and list after the products,
  // the way a receipt prints its discounts.
  const productGroups = collapseReceiptLines(
    [...productLines].sort(byLineName),
    'product',
  );
  const reductionGroups = collapseReceiptLines(
    [...reductionLines].sort(byLineName),
    'printed',
  );

  const dedLineIds = new Set(
    lines.filter((l) => l.ded && !l.disc).map((l) => l.id),
  );

  // Header counts (old plan D4). Total units: an integer quantity > 0 counts
  // as that many items, anything else as 1; reductions are excluded - the
  // exact rule of the retired left-card "Total Items" field.
  const totalItemCount = lines
    .filter((l) => !l.disc)
    .reduce((sum, l) => {
      const qty = l.qty;
      return (
        sum +
        (typeof qty === 'number' && Number.isInteger(qty) && qty > 0 ? qty : 1)
      );
    }, 0);
  const mappedGroupCount = productGroups.filter(
    (g) => g.ids.length > 0 && g.ids.every((id) => mappedItemByLineId.has(id)),
  ).length;
  const unclearCount = lines.filter(isUnclearLine).length;
  const statusParts = [
    `${totalItemCount} ${totalItemCount === 1 ? 'item' : 'items'}`,
  ];
  if (productGroups.length > 0) {
    statusParts.push(`${mappedGroupCount} of ${productGroups.length} mapped`);
  }
  if (unclearCount > 0) {
    statusParts.push(
      `${unclearCount} ${unclearCount === 1 ? 'needs' : 'need'} a clearer name`,
    );
  }

  // Deductible footer (old plan D5): the same allocation the retired left-card
  // note computed, from the effective tax + lines this card was handed.
  const allocation = computeTaxAllocation({
    taxAmount: taxCents ?? undefined,
    storeCountry: country,
    lines,
  });
  const deductibleCount = dedLineIds.size;

  const renderGroup = (g: CollapsedReceiptLine, reduction: boolean) => {
    const d = groupDisplay(g, !reduction);
    const mappedTo = reduction
      ? undefined
      : mappedItemByLineId.get(g.ids[0] ?? '');
    const deductible = g.ids.some((id) => dedLineIds.has(id));
    return (
      <li
        key={g.key}
        className="receipt-line-items__row"
        data-testid={`line-group-${g.key}`}
      >
        <div className="receipt-line-items__line">
          <span className="receipt-line-items__name">
            {d.label}
            {!d.showMembers && g.count > 1 && g.unit !== null && (
              <span className="receipt-line-items__qty">
                {`${g.count} × ${formatCents(g.unit, cur)}`}
              </span>
            )}
          </span>
          <span className="receipt-line-items__amt">
            {reduction ? '-' : ''}
            {formatCents(g.total, cur)}
          </span>
        </div>
        {d.showMembers &&
          d.entries.map((e) => (
            <span key={e.key} className="receipt-line-items__subline">
              <span>{e.nm}</span>
              <span>{memberAmount(e, g.count, cur)}</span>
            </span>
          ))}
        <div className="receipt-line-items__chips">
          {reduction ? (
            <span
              className="receipt-line-items__chip receipt-line-items__chip--reduction"
              data-testid={`chip-reduction-${g.key}`}
            >
              Reduction
            </span>
          ) : mappedTo ? (
            <span
              className="receipt-line-items__chip receipt-line-items__chip--mapped"
              data-testid={`chip-mapped-${g.key}`}
            >
              {`→ ${mappedTo}`}
            </span>
          ) : (
            <span
              className="receipt-line-items__chip receipt-line-items__chip--unmapped"
              data-testid={`chip-unmapped-${g.key}`}
            >
              Unmapped
            </span>
          )}
          {deductible && (
            <span
              className="receipt-line-items__chip receipt-line-items__chip--ded"
              data-testid={`chip-ded-${g.key}`}
            >
              Deductible
            </span>
          )}
        </div>
      </li>
    );
  };

  return (
    <div className="receipt-line-items" data-testid="receipt-line-items-card">
      <div className="receipt-line-items__head">
        <FieldLabel
          label="Receipt Line Items"
          info="Every product the scan read off this receipt, with its mapping status. Start editing to map products to budget items or mark lines tax-deductible."
        />
        <IonNote
          className="receipt-line-items__status"
          data-testid="line-items-status"
        >
          {statusParts.join(' · ')}
        </IonNote>
      </div>
      <ul className="receipt-line-items__list">
        {productGroups.map((g) => renderGroup(g, false))}
        {reductionGroups.map((g) => renderGroup(g, true))}
      </ul>
      {deductibleCount > 0 && (
        <IonNote
          className="receipt-line-items__deductible"
          data-testid="deductible-summary-line"
        >
          Deductible: {formatCents(allocation.deductibleSubtotal, cur)}
          {allocation.deductibleTax > 0 &&
            ` (incl. ${formatCents(allocation.deductibleTax, cur)}${allocation.isEstimate ? ' est.' : ''} tax)`}
        </IonNote>
      )}
    </div>
  );
};

export default ReceiptLineItemsCard;
