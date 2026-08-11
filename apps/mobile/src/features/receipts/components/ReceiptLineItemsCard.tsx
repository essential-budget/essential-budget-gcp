/**
 * Unified "Receipt Line Items" card: the ONE line-items surface on the receipt
 * detail page (the first card in the association column, right on desktop and
 * stacked on mobile). Every product renders as a collapsed canonical group in
 * mandatory alphabetical order (D14b), and rows NEVER leave the list: mapping
 * only changes a row's status (D15).
 *
 * VIEW mode (chips only): name, the collapsed quantity note ("6 x $5.38"), a
 * right-aligned price, and status chips - a "-> {Flow}" chip when mapped (an
 * unmapped product shows no badge), a "Deductible" tag on flagged member lines,
 * and a "Reduction" chip on discount rows (not mappable, shown as a credit).
 *
 * EDIT mode (this fold absorbed the old inline editor AND the separate
 * "Transaction mapping" checklist): a compact Product / Price / Ded column
 * header sits above the list; each product group gets a themed canonical label
 * and its OWN Map picker (the group's mapping rule); identical printed member
 * lines collapse to one editable row (name / price inputs, a Deductible
 * checkbox, and a "N x $unit" quantity) whose edits fan out to every line the
 * row stands for. A header toolbar carries an Auto-map-with-AI action (one tap
 * maps every product the model is confident about) and the premium note, and a
 * "Map all" picker beside the counts maps every still-unmapped product to one
 * chosen flow in a tap. Mapping is still per canonical product -
 * there is no per-row multi-select (no select-all, no per-row selection
 * checkbox). Reductions show their amount as a credit with no mapping and no
 * Deductible control (a reduction is never a deduction). The
 * controls are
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
  collapseMembers,
  collapseReceiptLines,
  groupDisplay,
  memberAmount,
  type CollapsedReceiptLine,
  type GroupMemberEntry,
} from '../utils/collapseReceiptLines';
import { computeTaxAllocation } from '../utils/taxAllocation';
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
  /** lineId -> mapped budget Flow id, for the group Map picker's value. */
  mappedItemIdByLineId: ReadonlyMap<string, string>;
  /** Option nodes for the Map / bulk pickers (association's itemPickerOptions). */
  itemPickerOptions: () => React.ReactNode;
  /** Map a whole product group (its canonical rule) to a budget Flow. */
  onMap: (prod: string, taxonomyVer: number, flowId: string) => void;
  /** Map every still-unmapped canonical product to one Flow (the "Map all"). */
  onMapAll: (flowId: string) => void;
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
  /** lineId -> mapped budget Flow name, derived from the split proposal. */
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

  // Lines whose name is the one THIS budget gave the product, carried over
  // from an earlier correction rather than read off this receipt (S8). Shown
  // so a remembered name is never mistaken for a fresh identification. The
  // server resolves it on the printed product code where a store prints one
  // and on the store's own printed wording where it does not (I.4), so the
  // mark is not limited to lines that carry a code.
  const rememberedLineIds = new Set(
    lines.filter((l) => l.rem).map((l) => l.id),
  );
  const rememberedMark = (ids: readonly string[]) =>
    ids.some((id) => rememberedLineIds.has(id)) ? (
      <span
        className="receipt-line-items__remembered"
        title="You named this product on an earlier receipt, so this scan used your name."
      >
        Your name
      </span>
    ) : null;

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
  const statusParts = [
    `${totalItemCount} ${totalItemCount === 1 ? 'item' : 'items'}`,
  ];
  if (productGroups.length > 0) {
    statusParts.push(`${mappedGroupCount} of ${productGroups.length} mapped`);
  }

  // Deductible total (old plan D5): the same allocation the retired left-card
  // note computed, from the effective tax + lines this card was handed. Appended
  // to the header status line (was a bottom footer).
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

  // A read-only Deductible mark for the Ded column (a check, not a chip).
  const dedMark = (key: string, on: boolean) => (
    <span className="receipt-line-items__ded-mark">
      {on && (
        <span data-testid={`chip-ded-${key}`} aria-label="Deductible">
          ✓
        </span>
      )}
    </span>
  );

  // Read-only group: mirrors the edit layout so both modes read the same. The
  // head carries the canonical name, its mapping badge (to the right of the
  // name, where edit mode puts the Map picker), and the group subtotal; member
  // rows sit in the same Product / Price / Ded columns with a check for
  // deductible lines.
  const renderViewGroup = (g: CollapsedReceiptLine, reduction: boolean) => {
    const d = groupDisplay(g, !reduction);
    const mappedTo = reduction
      ? undefined
      : mappedItemByLineId.get(g.ids[0] ?? '');
    const groupDed = !reduction && g.ids.some((id) => dedLineIds.has(id));
    // Mapped rows carry a "→ {Flow}" chip and reductions a "Reduction" chip; an
    // unmapped product shows NO badge (the header's "N of M mapped" count already
    // reports what remains, so a per-row "Unmapped" tag is just noise).
    const statusChip = reduction ? (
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
    ) : null;
    return (
      <li
        key={g.key}
        className="receipt-line-items__row"
        data-testid={`line-group-${g.key}`}
      >
        <div className="receipt-line-items__viewhead">
          <span className="receipt-line-items__namechip">
            <span className="receipt-line-items__canonical">
              {d.displayLabel}
            </span>
            {statusChip}
          </span>
          <span className="receipt-line-items__amt">
            {reduction ? '-' : ''}
            {formatCents(g.total, cur)}
          </span>
          {/* When a single-member group hides its member row, the check rides
              the head; otherwise it rides the member rows below. */}
          {dedMark(g.key, !d.showMembers && groupDed)}
        </div>
        {d.showMembers &&
          d.entries.map((e) => (
            <div key={e.key} className="receipt-line-items__viewline">
              <span className="receipt-line-items__subname">
                {e.nm}
                {rememberedMark(e.ids)}
              </span>
              <span className="receipt-line-items__amt">
                {memberAmount(e, cur)}
              </span>
              {dedMark(
                e.key,
                e.ids.some((id) => dedLineIds.has(id)),
              )}
            </div>
          ))}
      </li>
    );
  };

  // One editable member row. Identical printed lines collapse into a single
  // row (D2): each name / price / Ded edit fans out to EVERY source line the
  // row stands for, and the input buffers + aria-labels key off the first
  // member id (stable across the edit -> patchLine -> re-render round trip, so
  // typing focus holds). A merged row carries the view-mode "N x $unit" note.
  const renderMemberEdit = (m: GroupMemberEntry) => {
    const nameValue = nameBuffers[m.key] ?? m.nm;
    const priceValue = priceBuffers[m.key] ?? centsToDollars(m.unit, cur);
    const lineNo = lineById.get(m.key)?.line ?? m.key;
    const fanOut = (patch: ReceiptLinePatch) => {
      for (const id of m.ids) edit!.onEditLine(id, patch);
    };
    return (
      <div key={m.key} className="receipt-line-items__editline">
        <span className="receipt-line-items__name-cell">
          {rememberedMark(m.ids)}
          <IonInput
            className="receipt-line-items__name-input"
            aria-label={`Item name line ${lineNo}`}
            value={nameValue}
            onIonInput={(e) => {
              const v = e.detail.value ?? '';
              setNameBuffers((prev) => ({ ...prev, [m.key]: v }));
              fanOut({ nm: v });
            }}
          />
        </span>
        <div className="receipt-line-items__price">
          <IonInput
            aria-label={`Price line ${lineNo}`}
            inputmode="decimal"
            value={priceValue}
            onIonInput={(e) => {
              const v = e.detail.value ?? '0';
              setPriceBuffers((prev) => ({ ...prev, [m.key]: v }));
              fanOut({ tot: dollarsToCents(v, cur) });
            }}
          />
        </div>
        <span className="receipt-line-items__ded">
          <IonCheckbox
            aria-label={`Deductible line ${lineNo}`}
            checked={!!m.ded}
            onIonChange={(e) => fanOut({ ded: e.detail.checked })}
          />
        </span>
        {/* Drops to grid row 2 under the name, so it never lifts the name off
            the price / checkbox line (they share grid row 1). */}
        {m.count > 1 && (
          <span
            className="receipt-line-items__qty"
            data-testid={`member-qty-${m.key}`}
          >
            {`${m.count} × ${formatCents(m.unit, cur)}`}
          </span>
        )}
      </div>
    );
  };

  const renderEditGroup = (g: CollapsedReceiptLine, reduction: boolean) => {
    const d = groupDisplay(g, !reduction);
    const mappable = !reduction && !!g.prod;
    // Every product group carries its own Map picker (mapped shows its item,
    // unmapped shows the "Map" placeholder). Mapping is per canonical product
    // only - the header's "Map all" is the sole bulk action, never a per-row
    // multi-select.
    const currentItemId = mappable
      ? edit!.mappedItemIdByLineId.get(g.ids[0] ?? '')
      : undefined;
    const memberLines = g.ids
      .map((id) => lineById.get(id))
      .filter((l): l is DisplayLine => !!l);
    // Collapse identical printed lines (name + price + deductible state) into
    // one editable row; edits fan out to every merged id (D2).
    const memberEntries = collapseMembers(memberLines, { byDeductible: true });
    return (
      <li
        key={g.key}
        className="receipt-line-items__row receipt-line-items__row--edit"
        data-testid={`line-group-${g.key}`}
      >
        <div className="receipt-line-items__edithead">
          <span className="receipt-line-items__name receipt-line-items__canonical">
            {d.displayLabel}
          </span>
          {mappable ? (
            <IonSelect
              className="receipt-line-items__map"
              aria-label={`Map ${d.label}`}
              placeholder="Map"
              value={currentItemId || undefined}
              disabled={edit!.mapBusy}
              onIonChange={(e) => {
                const flowId = e.detail.value as string;
                if (flowId && g.prod) {
                  edit!.onMap(g.prod, g.taxonomyVer, flowId);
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
          // A reduction is display-only here: its printed name anchors the row
          // in the Name column and the credit amount sits under the Price
          // column. The Ded cell stays EMPTY: a reduction can never be
          // deductible (it is not spending), and a disabled checkbox would
          // imply the state could change. The grid column itself keeps the
          // row aligned with the product rows.
          <div className="receipt-line-items__editline receipt-line-items__editline--credit">
            <span
              className="receipt-line-items__credit-label"
              data-testid={`credit-label-${g.key}`}
            >
              {memberLines[0]?.nm ?? d.displayLabel}
            </span>
            <span className="receipt-line-items__credit-amt">
              -{formatCents(g.total, cur)}
            </span>
          </div>
        ) : (
          memberEntries.map((m) => renderMemberEdit(m))
        )}
      </li>
    );
  };

  const renderGroup = (g: CollapsedReceiptLine, reduction: boolean) =>
    editMode ? renderEditGroup(g, reduction) : renderViewGroup(g, reduction);

  return (
    <div className="receipt-line-items" data-testid="receipt-line-items-card">
      <div className="receipt-line-items__head">
        {/* stacked: the full-width label variant. The default (horizontal)
            variant is a label-beside-input treatment whose 130px min-width,
            12px right margin, and 8px top padding threw this card's header
            out of line with the receipt and event cards. */}
        <FieldLabel
          label="Receipt Line Items"
          stacked
          info="Every product the scan read off this receipt, with its mapping status. Start editing to map products to budget flows or mark lines tax-deductible."
        />
        <div className="receipt-line-items__status-row">
          <IonNote
            className="receipt-line-items__status"
            data-testid="line-items-status"
          >
            {statusParts.join(' · ')}
            {deductibleCount > 0 && (
              <>
                {' · '}
                <span data-testid="deductible-summary-line">
                  Deductible: {formatCents(allocation.deductibleSubtotal, cur)}
                </span>
              </>
            )}
          </IonNote>
          {/* "Map all" (D4): a value-less ACTION picker (never bound, so it
              returns to reading "Map all" after a pick) that maps every
              still-unmapped canonical product to the chosen Flow in one tap.
              Shown only in edit mode while something is still unmapped. */}
          {editMode && mappableGroups.length > 0 && (
            <IonSelect
              className="receipt-line-items__map-all"
              aria-label="Map all remaining products"
              placeholder="Map all"
              value={null}
              disabled={edit!.mapBusy}
              data-testid="map-all"
              onIonChange={(e) => {
                const flowId = e.detail.value as string;
                if (flowId) edit!.onMapAll(flowId);
              }}
            >
              {edit!.itemPickerOptions()}
            </IonSelect>
          )}
        </div>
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
              Auto-map with AI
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
      {/* Column header (D1): same grid template as the rows in BOTH modes, so
          "Price" / "Ded" sit exactly over their columns. Decorative
          (aria-hidden) - every control / mark keeps its own label. */}
      <div
        className="receipt-line-items__colhead"
        data-testid="line-items-colhead"
        aria-hidden="true"
      >
        <span>Product</span>
        <span className="receipt-line-items__colhead-price">Price</span>
        <span className="receipt-line-items__colhead-ded">Ded</span>
      </div>
      <ul className="receipt-line-items__list">
        {productGroups.map((g) => renderGroup(g, false))}
        {reductionGroups.map((g) => renderGroup(g, true))}
      </ul>
    </div>
  );
};

export default ReceiptLineItemsCard;
