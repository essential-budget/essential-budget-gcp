/**
 * Unified "Receipt Line Items" card: the ONE line-items surface on the receipt
 * detail page (the first card in the association column, right on desktop and
 * stacked on mobile). Every product renders as a collapsed canonical group in
 * mandatory alphabetical order (D14b), and rows NEVER leave the list: mapping
 * only changes a row's status (D15).
 *
 * VIEW mode (chips only): a small leading product thumbnail (R17), the name,
 * the collapsed quantity note ("6 x $5.38"), a right-aligned price, and status
 * chips - a "-> {Flow}" chip when mapped (an unmapped product shows no badge),
 * a "Deductible" tag on flagged member lines, and a "Reduction" chip on
 * discount rows (not mappable, shown as a credit).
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
 *
 * SCANNING (barcode identity B.4) rides read mode, where every row is already
 * one tap: a "Scan an item" action ARMS the scan, the next row tap indicates
 * the line, and what the session reads is attached to the lines that row stands
 * for. The rule for which lines those are lives in `collapseReceiptLines`
 * (`resolveScan`), because it is the collapse itself that decides what one row
 * means; the camera and the write are the caller's, handed in as `scan`.
 *
 * WHERE EACH VALUE CAME FROM (R18): tapping a read-mode row opens the
 * read-only provenance view, and the card hands it the trade-item record for
 * the line that was tapped (`productByLineId`). That record is where a scanned
 * or a typed origin lives, so a card handed none can only ever report a line as
 * remembered or guessed.
 *
 * WHERE TO START (barcode identity D.5): a read-mode row whose line the server
 * ranked as worth a scan, and whose identity nobody has confirmed, carries a
 * quiet icon saying the name is our guess. It is an addition and never a
 * restriction - no row is hidden, disabled or reordered by it (strategy 6.6) -
 * and the ranking behind it is built from deterministic signals, never from the
 * model's own confidence about the parse (R16).
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  IonButton,
  IonCheckbox,
  IonIcon,
  IonInput,
  IonNote,
  IonSelect,
} from '@ionic/react';
import { alertOutline, imageOutline } from 'ionicons/icons';
import type {
  ReceiptLineItem,
  ReceiptProductRecord,
} from '@my-eb-app/shared/schemas/budget-tracker';
import FieldLabel from '@/core/components/FieldLabel';
import {
  collapseMembers,
  groupDisplay,
  memberAmount,
  receiptRows,
  resolveScan,
  type CollapsedReceiptLine,
  type DisplayLine,
  type GroupMemberEntry,
} from '../utils/collapseReceiptLines';
import { computeTaxAllocation } from '../utils/taxAllocation';
import ReceiptProvenanceModal from './ReceiptProvenanceModal';
import {
  centsToDollars,
  dollarsToCents,
  formatCents,
} from '../utils/receiptMoney';
import '../receipts.scss';

/**
 * The line-items view model `ReceiptReviewContent` reports up to the page
 * (D7 state lift): the EFFECTIVE lines (edit-session draft when one exists,
 * else the saved rows) plus the receipt fields the card's money math needs,
 * and what the same detail read said about where a scan would pay.
 */
export interface ReceiptLineItemsView {
  lines: ReceiptLineItem[];
  /** Effective sales tax in cents (the drafted field value, else the saved). */
  taxCents: number | null;
  cur?: string;
  country?: string;
  /**
   * lineId -> a displayable URL for the front-of-package photo held for the
   * trade item on that line (C.2). Optional the same way the provenance view's
   * `product` is optional: the photo is addressed by TRADE ITEM
   * (`products/{pgUserId}/{gtin}.jpg`), so only a read of the receipt's product
   * records resolves it (C.6). Absent, or silent about a line, the row still
   * carries its slot and reads exactly as it did before.
   *
   * It sits on the VIEW rather than on a prop of its own for the reason
   * `scanHintLineNos` does: the body that resolves it reports it up with the
   * rows it belongs to, so nothing between here and the card fetches, awaits or
   * sequences anything to show a picture (D.7).
   */
  photoUrlByLineId?: ReadonlyMap<string, string>;
  /**
   * lineId -> the trade item that line resolves to, as the receipt's
   * product-record read returns it (C.5). This is what lets the provenance view
   * (R18) say "Scanned" or "Typed" about a name, a size or a product code:
   * those facts and their origins live on the RECORD a scan wrote, never on the
   * printed line, so a view handed no record can only ever report a line as
   * remembered or guessed.
   *
   * Optional exactly as `photoUrlByLineId` is, and it travels the same way, for
   * the same reason: the records come back with the rows from the same read
   * (C.6), so nothing between here and this card fetches, awaits or sequences
   * anything to answer "where did this come from" (D.8). Absent, or silent
   * about a line, that line reads exactly as it did before.
   */
  productByLineId?: ReadonlyMap<string, ReceiptProductRecord>;
  /**
   * The LINE NUMBERS a barcode scan would pay for, from the ranking the receipt
   * read returns (D.5, R16). Optional the same way `photoUrlByLineId` is:
   * absent, or silent about a line, the row renders exactly as it did before.
   *
   * It travels WITH the lines rather than on a prop of its own because it comes
   * from the same read they do, through the same lift, so there is no second
   * request and nothing for a page to fetch or sequence (D.6).
   *
   * A SET, NOT THE RANKED LIST, and that is the point. The ranking is ordered
   * and this card must never be: strategy 6.6 says the hint guides effort and
   * never gates it, so the order of these rows stays the mandatory alphabetical
   * canonical order (D14b) and every row stays scannable, tappable and editable
   * whether or not it is in here. Taking a set is what makes reordering by hint
   * impossible rather than merely unwritten.
   */
  scanHintLineNos?: ReadonlySet<number>;
}

/** A single line's edit patch, forwarded to the review body's `patchLine`. */
export interface ReceiptLinePatch {
  nm?: string;
  tot?: number;
  ded?: boolean;
}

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

/**
 * The scan wiring (barcode identity B.4), DELEGATED the same way `edit` is: the
 * card owns which LINES a scan resolves and nothing else. Opening the camera
 * belongs to the session B.3 built (`useReceiptCapture.scanBarcodes`), and
 * writing the pairing belongs to the caller's product-record service, so both
 * arrive here as callbacks. Absent -> the card renders exactly as before, with
 * no scan affordance at all.
 */
export interface ReceiptLineItemsScan {
  /** Open ONE scan session and resolve the verified GTINs it read (R9). */
  onScan: () => Promise<readonly string[]>;
  /** Bind one trade item to every receipt line the scan resolved. */
  onResolved: (gtin: string, lineIds: readonly string[]) => void;
  /** A scan session or the write that follows it is in flight. */
  busy?: boolean;
}

/**
 * Refusals a scan can meet, in the words the card shows. A barcode that
 * disagrees with the code printed on the indicated line attaches NOTHING: the
 * scanned GTIN is verified and the printed code is not (B1), but a
 * disagreement still means one of the two is about a different product, and
 * guessing which would write a false verified fact.
 */
const SCAN_MISMATCH_NOTE =
  'That barcode is not the code printed on this line, so nothing was attached.';
const SCAN_EXTRA_NOTE =
  'Only the first barcode was attached. Scan the others from their own lines.';

interface ReceiptLineItemsCardProps extends ReceiptLineItemsView {
  /** lineId -> mapped budget Flow name, derived from the split proposal. */
  mappedItemByLineId: ReadonlyMap<string, string>;
  /** Edit-mode controls; absent (or `editing: false`) keeps the chips-only view. */
  edit?: ReceiptLineItemsEdit;
  /** Scan wiring; absent keeps the read-mode rows exactly as they were. */
  scan?: ReceiptLineItemsScan;
}

const ReceiptLineItemsCard: React.FC<ReceiptLineItemsCardProps> = ({
  lines,
  taxCents,
  cur,
  country,
  mappedItemByLineId,
  edit,
  scan,
  photoUrlByLineId,
  productByLineId,
  scanHintLineNos,
}) => {
  const editMode = !!edit?.editing;
  // Local input buffers keep name/price typing snappy and decoupled from the
  // draft's round trip (edit -> patchLine -> page -> back down). Cleared when
  // edit mode ends so the next session seeds fresh from the saved rows.
  const [nameBuffers, setNameBuffers] = useState<Record<string, string>>({});
  const [priceBuffers, setPriceBuffers] = useState<Record<string, string>>({});
  // The line whose read-only provenance view is open (R18). Read mode only:
  // only `renderViewGroup` ever sets it, and edit-mode rows carry no handler.
  const [provenanceLine, setProvenanceLine] = useState<ReceiptLineItem | null>(
    null,
  );
  // A scan is ARMED: the next read-mode row tap indicates the line it belongs
  // to, instead of opening the provenance view. Read mode only, and only while
  // the card was handed the scan wiring.
  const [armed, setArmed] = useState(false);
  const [scanNote, setScanNote] = useState<string | null>(null);
  // One session at a time. A ref, not state: a second tap arriving while the
  // camera is opening must be dropped by the handler that reads it, and a
  // re-render is neither needed nor wanted for that.
  const scanInFlight = useRef(false);
  useEffect(() => {
    if (!editMode) {
      setNameBuffers({});
      setPriceBuffers({});
      return;
    }
    // An edit session takes the rows over (inputs, a checkbox, a Map picker),
    // so an armed scan has nothing left to tap and is dropped with it.
    setArmed(false);
    setScanNote(null);
  }, [editMode]);

  // Slice C4 owns the empty state (header-only card); until then an
  // un-itemized receipt simply has no line-items surface.
  if (lines.length === 0) return null;

  // The row model - named display lines, alphabetical canonical groups (D14b),
  // reductions collapsed per printed line - is SHARED with the detail page,
  // which matches a scanned barcode against these same rows. Building it here
  // would let the two drift, and a barcode would then attach to a row nobody
  // is looking at.
  const { productGroups, reductionGroups, lineById } = receiptRows(lines);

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

  // The lines a barcode scan would pay for (D.5, R16). Ranked server-side from
  // deterministic signals - a missing name, a name that is the printed text
  // handed back, a line nothing remembers, money that does not multiply out, a
  // costly line - and NEVER from the model's own confidence about the parse.
  //
  // THE MARK GUIDES, IT NEVER GATES (strategy 6.6). It adds a glyph to a row and
  // takes nothing away: every row keeps its tap, its scan and its edit controls,
  // and the list keeps its own order. An unmarked line is not "trusted" either -
  // it is one nothing fired on.
  //
  // IT IS AN ICON, NOT A LABELLED CHIP. The signal fires on most lines of a
  // receipt nobody has scanned yet, and a bordered two-word pill repeated down
  // every row reads as an alarm about the whole list rather than as a note
  // about one name. The icon carries the same meaning in its tooltip and its
  // accessible name, at a weight the row can hold.
  //
  // A BARE EXCLAMATION MARK (`alertOutline`), chosen against three glyphs that
  // are already spoken for: the question mark and the information circle are
  // the help affordance beside a form label, and sparkles is this app's sign
  // for "a model produced this" - one glyph cannot carry two meanings. The two
  // ENCLOSED exclamations are spoken for too (`alertCircleOutline` and
  // `warningOutline` mark errors), which is why this is the bare one.
  //
  // IT STAYS MEDIUM, NEVER DANGER. The colour is what separates this from the
  // error glyphs it resembles: strategy 6.6 says the mark may guide effort and
  // never gate it, and a name we have not confirmed is not an error - it is a
  // line nobody has scanned yet.
  //
  // A CONFIRMED LINE IS NEVER MARKED, whatever the ranking says. Two of the
  // server's signals - a costly line, and money that does not multiply out -
  // fire on a line whose identity a person already established, and a mark
  // that says "we guessed this" over a package YOU scanned is simply false.
  // Confirmed is the same pair of facts the ranking itself reads for
  // `hasMemoryEntry`: the budget's remembered name for the line (`rem`) or a
  // trade-item record standing behind it, both acts a person performed.
  const confirmedLineIds = new Set(
    lines
      .filter((l) => l.rem === true || productByLineId?.has(l.id))
      .map((l) => l.id),
  );
  const hintedLineIds = new Set(
    lines
      .filter(
        (l) =>
          !l.disc &&
          scanHintLineNos?.has(l.line) &&
          !confirmedLineIds.has(l.id),
      )
      .map((l) => l.id),
  );
  const scanHintMark = (ids: readonly string[] | null) =>
    ids?.some((id) => hintedLineIds.has(id)) ? (
      <IonIcon
        className="receipt-line-items__guess"
        icon={alertOutline}
        data-testid="scan-hint"
        aria-label="Name not confirmed"
        title="We read this name off the receipt, so it is our best guess. Scan the package to confirm it."
      />
    ) : null;

  // The collapse helper types `group.lines` as the mapping-only `ProposedLine`;
  // the card's edit controls need the full detail row (its `line` number, raw
  // text, and `ded` flag), so resolve members from the display lines by id.
  // A read-mode row is a control: it keeps its own markup (what it does is a
  // modal or a camera, so nothing here needs a button of its own) and gains the
  // keyboard equivalent a pointer-only handler would deny.
  const tapProps = (ariaLabel: string, activate: () => void) => ({
    role: 'button' as const,
    tabIndex: 0,
    'aria-label': ariaLabel,
    onClick: activate,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      activate();
    },
  });

  // Tapping a line OUTSIDE edit mode opens the read-only provenance view: where
  // each of its values came from (R18).
  const provenanceTap = (ids: readonly string[], label: string) => {
    const target = ids.map((id) => lineById.get(id)).find((l) => !!l) ?? null;
    return tapProps(`Where ${label} came from`, () =>
      setProvenanceLine(target),
    );
  };

  // Open the scan session for the row the user just indicated, and attach what
  // it read to the lines that row stands for (B15). The fan-out is `resolveScan`'s
  // and reaches the ENTRY's lines only - never the canonical group's - which is
  // what keeps one trade item off two different products.
  const runScan = async (entry: GroupMemberEntry) => {
    if (!scan || scanInFlight.current) return;
    scanInFlight.current = true;
    try {
      const gtins = await scan.onScan();
      // Nothing read is a cancelled session: the row stays indicated, so the
      // next attempt costs the same one tap rather than arming again.
      if (gtins.length === 0) return;
      const resolved = resolveScan(
        productGroups,
        lineById,
        gtins[0],
        entry.key,
      );
      if (!resolved) {
        setScanNote(SCAN_MISMATCH_NOTE);
        return;
      }
      // One indicated row takes ONE barcode. A session that read several is
      // the toolbar session's shape, and silently dropping the rest would look
      // like they had been attached somewhere.
      setScanNote(gtins.length > 1 ? SCAN_EXTRA_NOTE : null);
      setArmed(false);
      scan.onResolved(gtins[0], resolved.ids);
    } finally {
      scanInFlight.current = false;
    }
  };

  // What a read-mode row's tap does. While a scan is armed it INDICATES the
  // line for that scan; otherwise it opens the provenance view. `entry` is the
  // collapsed member row the scan would resolve, and null where there is
  // nothing to scan (a reduction, or a head whose members carry their own
  // rows), which leaves that row inert for the length of the arming.
  const rowTap = (
    label: string,
    ids: readonly string[],
    entry: GroupMemberEntry | null,
  ) => {
    if (!(scan && armed)) return provenanceTap(ids, label);
    if (!entry) return {};
    return tapProps(`Scan ${label}`, () => void runScan(entry));
  };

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

  // The read-mode row's LEADING thumbnail (R17): the front-of-package photo a
  // scan stored for this trade item (C.2), which is what lets a long list be
  // read by eye instead of name by name. READ MODE ONLY - an edit row already
  // carries two inputs, a checkbox and a Map picker, and has no room for it.
  //
  // The slot renders whether or not there is a photo, so every name starts at
  // one left edge instead of stepping in and out as photos arrive. `ids` is
  // null where the row is not one trade item, which is the rule `rowTap`
  // already applies to decide whether a scan may be taken from a row: a head
  // showing member rows spans every product the canonical collapsed, so any one
  // photo on it would be a guess about which, and a reduction is a coupon
  // rather than a package.
  const thumbnail = (key: string, ids: readonly string[] | null) => {
    const src = ids
      ? ids.map((id) => photoUrlByLineId?.get(id)).find((u) => !!u)
      : undefined;
    return src ? (
      <img
        className="receipt-line-items__thumb"
        data-testid={`line-thumb-${key}`}
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
      />
    ) : (
      // No photo: the slot still shows a picture - the default one - inside its
      // own outline, so an empty slot reads as "no photo yet" rather than as a
      // filled grey block sitting where a product should be.
      <span
        className="receipt-line-items__thumb receipt-line-items__thumb--empty"
        data-testid={`line-thumb-${key}`}
        aria-hidden="true"
      >
        <IonIcon icon={imageOutline} />
      </span>
    );
  };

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
        className="receipt-line-items__row receipt-line-items__row--view"
        data-testid={`line-group-${g.key}`}
      >
        <div
          className="receipt-line-items__viewhead"
          {...rowTap(
            d.displayLabel,
            g.ids,
            // A head is a scan target only when it is the whole row: a group
            // showing member rows is scanned from those, never from the
            // canonical head, whose ids span every product in the group.
            !reduction && !d.showMembers ? (d.entries[0] ?? null) : null,
          )}
        >
          <span className="receipt-line-items__lead">
            {thumbnail(
              `group-${g.key}`,
              !reduction && !d.showMembers ? g.ids : null,
            )}
            <span className="receipt-line-items__namechip">
              {/* The mark sits INSIDE the name, not beside the mapping chip:
                  it is a note about this name, and the name's own column
                  restacks below a card width (see the @container rule), which
                  would otherwise drop a lone glyph onto a line of its own.
                  Only when the head IS the row - a head that shows member rows
                  spans every product the canonical collapsed, so the mark
                  belongs on the member it describes, the same rule the
                  thumbnail and the scan target already follow. */}
              <span className="receipt-line-items__canonical">
                {d.displayLabel}
                {scanHintMark(!reduction && !d.showMembers ? g.ids : null)}
              </span>
              {statusChip}
            </span>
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
            <div
              key={e.key}
              className="receipt-line-items__viewline"
              {...rowTap(e.nm, e.ids, reduction ? null : e)}
            >
              <span className="receipt-line-items__lead">
                {thumbnail(`line-${e.key}`, reduction ? null : e.ids)}
                <span className="receipt-line-items__subname">
                  {e.nm}
                  {rememberedMark(e.ids)}
                  {scanHintMark(reduction ? null : e.ids)}
                </span>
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
      {/* Scanning a package needs no edit session (B16): the toolbar sits in
          READ mode, where the rows are still one tap each. Arming first is what
          makes indicating a line one tap rather than a control per row. */}
      {!editMode && scan && (
        <div
          className="receipt-line-items__toolbar"
          data-testid="line-items-scan-toolbar"
        >
          <div className="receipt-line-items__toolbar-row">
            <IonButton
              fill="outline"
              size="small"
              data-testid="scan-item"
              disabled={!!scan.busy}
              onClick={() => {
                setScanNote(null);
                setArmed((on) => !on);
              }}
            >
              {armed ? 'Cancel scan' : 'Scan an item'}
            </IonButton>
          </div>
          {armed && (
            <IonNote data-testid="scan-arm-note">
              Tap the line you are holding the package for.
            </IonNote>
          )}
          {scanNote && <IonNote data-testid="scan-note">{scanNote}</IonNote>}
        </div>
      )}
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
      {provenanceLine && (
        <ReceiptProvenanceModal
          isOpen={!!provenanceLine}
          onClose={() => setProvenanceLine(null)}
          line={provenanceLine}
          /* The record for the line that was TAPPED, which is what carries the
             origin of its name, its size and its product code. Without it the
             view has only the printed line to read, and two of the four words
             R18 names - "Scanned" and "Typed" - are unreachable however many
             barcodes have been scanned onto the receipt. Absent for a line
             nothing has scanned, which the view reports honestly rather than
             hiding. */
          product={productByLineId?.get(provenanceLine.id) ?? null}
          cur={cur}
        />
      )}
    </div>
  );
};

export default ReceiptLineItemsCard;
