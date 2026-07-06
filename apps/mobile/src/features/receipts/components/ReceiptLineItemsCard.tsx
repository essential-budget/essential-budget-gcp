/**
 * Unified "Receipt Line Items" card: the ONE line-items surface on the receipt
 * detail page (the first card in the association column, right on desktop and
 * stacked on mobile). Every product renders as a collapsed canonical group in
 * mandatory alphabetical order (D14b), and rows NEVER leave the list: mapping
 * only changes a row's status (D15).
 *
 * VIEW mode (chips only): name, the collapsed quantity note ("6 x $5.38"), a
 * right-aligned price, and status chips - a "-> {Item}" chip when mapped, a
 * muted "Unmapped" chip otherwise, a "Deductible" tag on flagged member lines,
 * and a "Reduction" chip on discount rows (not mappable, shown as a credit).
 *
 * EDIT mode (this fold absorbed the old inline editor AND the separate
 * "Transaction mapping" checklist): each product group gets its OWN Map picker
 * (the group's mapping rule) and each member line gets name / price inputs and
 * a Deductible checkbox; a header toolbar carries Suggest-with-AI and the
 * premium note. Mapping is per canonical product only - there is no bulk
 * multi-select (no select-all, no per-row selection checkbox, no "Map N to..."
 * bar). Reductions show their amount as a credit with the Deductible control
 * disabled and no mapping (a reduction is never a deduction). The controls are
 * DELEGATED: the association owns the proposal, the mapping handlers, and the
 * draft state; the review body owns the line drafts (via the page's
 * `onEditLine` -> `patchLine`). This card is pure presentation - no fetches,
 * no persistence.
 *
 * The header carries the counts that replaced the left card's "Total Items"
 * field (old plan D4); the footer carries the deductible summary (old plan D5).
 */

import React, { useEffect, useState } from 'react';
import {
  IonButton,
  IonCheckbox,
  IonInput,
  IonNote,
  IonSelect,
} from '@ionic/react';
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
import {
  centsToDollars,
  dollarsToCents,
  formatCents,
} from '../utils/receiptMoney';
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

/** A single line's edit patch, forwarded to the review body's `patchLine`. */
export interface ReceiptLinePatch {
  nm?: string;
  tot?: number;
  ded?: boolean;
}

/** A detail line with its display name resolved (raw text as the fallback). */
type DisplayLine = ReceiptLineItem & { nm: string };

/**
 * The edit-mode wiring, DELEGATED from `ReceiptAssociation` (which owns the
 * proposal + mapping handlers) and the page (`onEditLine` -> the review body's
 * `patchLine`). Absent -> the card renders view-only (chips), unchanged.
 */
export interface ReceiptLineItemsEdit {
  /** The page edit session is on; false renders the chips-only view. */
  editing: boolean;
  /** lineId -> mapped budget Item id, for the group Map picker's value. */
  mappedItemIdByLineId: ReadonlyMap<string, string>;
  /** Option nodes for the Map / bulk pickers (association's itemPickerOptions). */
  itemPickerOptions: () => React.ReactNode;
  /** Map a whole product group (its canonical rule) to a budget Item. */
  onMap: (prod: string, taxonomyVer: number, itemId: string) => void;
  /** Ask the model to map every unmapped product (premium) / open the paywall. */
  onSuggestAI: () => void;
  /** A per-line field edit (name / price / deductible) rides the toolbar Save. */
  onEditLine: (lineId: string, patch: ReceiptLinePatch) => void;
  /** A map / AI action is in flight: disable the pickers, show the spinner. */
  mapBusy: boolean;
  /** Free user: show the "Premium maps every product in one tap." upsell note. */
  showAiNote: boolean;
}

interface ReceiptLineItemsCardProps extends ReceiptLineItemsView {
  /** lineId -> mapped budget Item name, derived from the split proposal. */
  mappedItemByLineId: ReadonlyMap<string, string>;
  /** Edit-mode controls; absent (or `editing: false`) keeps the chips-only view. */
  edit?: ReceiptLineItemsEdit;
}

const ReceiptLineItemsCard: React.FC<ReceiptLineItemsCardProps> = ({
  lines,
  taxCents,
  cur,
  country,
  mappedItemByLineId,
  edit,
}) => {
  const editMode = !!edit?.editing;
  // Local input buffers keep name/price typing snappy and decoupled from the
  // draft's round trip (edit -> patchLine -> page -> back down). Cleared when
  // edit mode ends so the next session seeds fresh from the saved rows.
  const [nameBuffers, setNameBuffers] = useState<Record<string, string>>({});
  const [priceBuffers, setPriceBuffers] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!editMode) {
      setNameBuffers({});
      setPriceBuffers({});
    }
  }, [editMode]);

  // Slice C4 owns the empty state (header-only card); until then an
  // un-itemized receipt simply has no line-items surface.
  if (lines.length === 0) return null;

  // Display lines always carry a name (the printed raw text when the parser
  // produced no normalized name), so no row ever falls back to a bare "Item".
  const displayLines: DisplayLine[] = lines.map((l) => ({
    ...l,
    nm: l.nm ?? l.raw,
  }));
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

  // The collapse helper types `group.lines` as the mapping-only `ProposedLine`;
  // the card's edit controls need the full detail row (its `line` number, raw
  // text, and `ded` flag), so resolve members from the display lines by id.
  const lineById = new Map(displayLines.map((l) => [l.id, l]));

  const isGroupMapped = (g: CollapsedReceiptLine) =>
    g.ids.length > 0 && g.ids.every((id) => mappedItemByLineId.has(id));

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
  const mappedGroupCount = productGroups.filter(isGroupMapped).length;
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

  // The unmapped product groups the AI suggest maps (a mapped group is
  // settled; a reduction and a no-canonical line are never mappable). Drives
  // whether the Suggest-with-AI toolbar shows at all.
  const mappableGroups = productGroups.filter(
    (g) => !!g.prod && !isGroupMapped(g),
  );

  const renderViewGroup = (g: CollapsedReceiptLine, reduction: boolean) => {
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
              <span>{memberAmount(e, cur)}</span>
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

  // One editable member line: name + price inputs and a Deductible checkbox.
  const renderMemberEdit = (line: DisplayLine, reduction: boolean) => {
    const nameValue = nameBuffers[line.id] ?? line.nm;
    const priceValue = priceBuffers[line.id] ?? centsToDollars(line.tot, cur);
    return (
      <div
        key={line.id}
        className={`receipt-line-items__editline${reduction ? ' receipt-line-items__editline--credit' : ''}`}
      >
        <IonInput
          className="receipt-line-items__name-input"
          aria-label={`Item name line ${line.line}`}
          value={nameValue}
          onIonInput={(e) => {
            const v = e.detail.value ?? '';
            setNameBuffers((prev) => ({ ...prev, [line.id]: v }));
            edit!.onEditLine(line.id, { nm: v });
          }}
        />
        <div className="receipt-line-items__price">
          {reduction && (
            <span
              className="receipt-line-items__price-sign"
              data-testid={`credit-sign-${line.line}`}
              aria-hidden="true"
            >
              -
            </span>
          )}
          <IonInput
            aria-label={`Price line ${line.line}`}
            inputmode="decimal"
            value={priceValue}
            onIonInput={(e) => {
              const v = e.detail.value ?? '0';
              setPriceBuffers((prev) => ({ ...prev, [line.id]: v }));
              edit!.onEditLine(line.id, { tot: dollarsToCents(v, cur) });
            }}
          />
        </div>
        <span className="receipt-line-items__ded">
          <IonCheckbox
            aria-label={`Deductible line ${line.line}`}
            checked={!!line.ded && !reduction}
            disabled={reduction}
            onIonChange={(e) =>
              edit!.onEditLine(line.id, { ded: e.detail.checked })
            }
          />
        </span>
      </div>
    );
  };

  const renderEditGroup = (g: CollapsedReceiptLine, reduction: boolean) => {
    const d = groupDisplay(g, !reduction);
    const mappable = !reduction && !!g.prod;
    // Every product group carries its own Map picker (mapped shows its item,
    // unmapped shows the "Map" placeholder). Mapping is per canonical product
    // only - there is no bulk multi-select.
    const currentItemId = mappable
      ? edit!.mappedItemIdByLineId.get(g.ids[0] ?? '')
      : undefined;
    const memberLines = g.ids
      .map((id) => lineById.get(id))
      .filter((l): l is DisplayLine => !!l);
    return (
      <li
        key={g.key}
        className="receipt-line-items__row receipt-line-items__row--edit"
        data-testid={`line-group-${g.key}`}
      >
        <div className="receipt-line-items__edithead">
          <span className="receipt-line-items__name">{d.label}</span>
          {mappable ? (
            <IonSelect
              className="receipt-line-items__map"
              aria-label={`Map ${d.label}`}
              placeholder="Map"
              value={currentItemId || undefined}
              disabled={edit!.mapBusy}
              onIonChange={(e) => {
                const itemId = e.detail.value as string;
                if (itemId && g.prod) {
                  edit!.onMap(g.prod, g.taxonomyVer, itemId);
                }
              }}
            >
              {edit!.itemPickerOptions()}
            </IonSelect>
          ) : reduction ? (
            <span
              className="receipt-line-items__chip receipt-line-items__chip--reduction"
              data-testid={`chip-reduction-${g.key}`}
            >
              Reduction
            </span>
          ) : null}
        </div>
        {reduction ? (
          <div className="receipt-line-items__editline receipt-line-items__editline--credit">
            <span className="receipt-line-items__amt">
              -{formatCents(g.total, cur)}
            </span>
            <span className="receipt-line-items__ded">
              <IonCheckbox
                aria-label={`Deductible line ${memberLines[0]?.line ?? g.key}`}
                checked={false}
                disabled
              />
            </span>
          </div>
        ) : (
          memberLines.map((line) => renderMemberEdit(line, false))
        )}
      </li>
    );
  };

  const renderGroup = (g: CollapsedReceiptLine, reduction: boolean) =>
    editMode ? renderEditGroup(g, reduction) : renderViewGroup(g, reduction);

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
      {editMode && mappableGroups.length > 0 && (
        <div
          className="receipt-line-items__toolbar"
          data-testid="line-items-toolbar"
        >
          <div className="receipt-line-items__toolbar-row">
            <IonButton
              className="receipt-line-items__ai"
              fill="outline"
              size="small"
              data-testid="ai-suggest"
              disabled={edit!.mapBusy}
              onClick={() => edit!.onSuggestAI()}
            >
              Suggest with AI
            </IonButton>
          </div>
          {edit!.showAiNote && (
            <IonNote
              className="receipt-line-items__ai-note"
              data-testid="ai-premium-note"
            >
              Premium maps every product in one tap.
            </IonNote>
          )}
          {edit!.mapBusy && (
            <IonNote
              className="receipt-line-items__map-busy"
              data-testid="map-busy"
            >
              Mapping…
            </IonNote>
          )}
        </div>
      )}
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
