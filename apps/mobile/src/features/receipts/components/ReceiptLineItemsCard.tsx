/**
 * Unified "Receipt Line Items" card: the ONE line-items surface on the receipt
 * detail page (the first card in the association column, right on desktop and
 * stacked on mobile). Every product renders as a collapsed canonical group in
 * mandatory alphabetical order (D14b), and rows NEVER leave the list: mapping
 * only changes a row's status (D15).
 *
 * VIEW mode (chips only): a row that stands for ONE product is a two-line row
 * with a leading 48px product thumbnail (photo-first capture P13, D9): the
 * name and its marks on the first line, the mapping chip and the package size
 * on the second, and a right-aligned price. A canonical heading that lists its
 * printed lines beneath it, and a reduction, keep the single-line shape and
 * carry no thumbnail slot. Status chips - a "-> {Flow}" chip when mapped (an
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
 *
 * SCANNING (barcode identity B.4; photo-first capture P12) rides read mode,
 * where every row is already one tap: a "Scan an item" action ARMS the scan,
 * the next row tap indicates the line, and what the session reads is attached
 * to the lines that row stands for. The rule for which lines those are lives
 * in `collapseReceiptLines` (`resolveScan`), because it is the collapse itself
 * that decides what one row means; the camera and the write are the caller's,
 * handed in as `scan`. The session is opened FOR the row: where the row
 * already resolves to a product record, the record's barcode is the one the
 * session expects (P14), so a scan on a known product can only replace that
 * product.
 *
 * THE ITEM DETAILS DIALOG (photo-first capture P14, P15): tapping a read-mode
 * row, or its thumbnail, opens the read-only item details dialog, and the card
 * hands it the trade-item record and the photo for the ONE product row that
 * was tapped (`productByLineId`, `photoUrlByLineId`). Its Scan again is the
 * SAME scan the armed tap runs, for the line's own row (D11): one entry point,
 * one target rule, one hand-off. A canonical heading over member rows opens
 * its first member row's dialog and hands that row's record and photo, never
 * the first found under the whole heading (which could be another member's).
 * That record is where a scanned or a typed origin lives, so a card handed
 * none can only ever report a line as remembered or guessed - and still offers
 * Scan again, which is how the record gets made.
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
import ReceiptItemDetailsModal from './ReceiptItemDetailsModal';
import {
  centsToDollars,
  dollarsToCents,
  formatCents,
} from '../utils/receiptMoney';
import { productSizeSummary } from '../utils/receiptProductSize';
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
   * trade item on that line (C.2). Optional the same way the item details
   * dialog's `product` is optional: the photo is addressed by TRADE ITEM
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
   * product-record read returns it (C.5). This is what lets the item details
   * dialog (R18) say "Scanned" or "Typed" about a name, a size or a barcode:
   * those facts and their origins live on the RECORD a scan wrote, never on the
   * printed line, so a dialog handed no record can only ever report a line as
   * remembered or guessed. It is also where the product row's second line reads
   * the package size it shows (P13).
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
 * What a row's scan session is opened FOR (photo-first capture P12, P14, D11):
 * the barcode the row's product record holds, when it has one. The session
 * then expects that barcode and refuses any other ("That barcode is not this
 * product's. Nothing was changed."), so a Scan again on a known product can
 * only ever replace THAT product's photo and facts. A row with no record
 * expects nothing, and the barcode read is checked against the line's printed
 * code alone, as every first scan is.
 */
export interface ReceiptLineScanTarget {
  expectedGtin?: string;
}

/**
 * The scan wiring (barcode identity B.4), DELEGATED the same way `edit` is: the
 * card owns which LINES a scan resolves and nothing else. Opening the camera
 * belongs to the session B.3 built (`useReceiptCapture.scanBarcodes`), and
 * writing the pairing belongs to the caller's product-record service, so both
 * arrive here as callbacks. Absent -> the card renders exactly as before, with
 * no scan affordance at all.
 *
 * ONE ENTRY POINT FOR EVERY ROW-SCOPED SCAN (D11, P12, P14). The arm-then-tap
 * **Scan an item** and the item details dialog's **Scan again** both run
 * `runScan` for the row's member entry: the same `onScan` (with the row's
 * expected barcode), the same `resolveScan` over the same entry, the same
 * `onResolved`. There is no second flow and no second callback for the dialog
 * to reach the camera through, so the two cannot drift.
 */
export interface ReceiptLineItemsScan {
  /**
   * Open ONE scan session for the indicated row and resolve the verified GTINs
   * it read (R9). `target` names the barcode the row's record holds, when it
   * has one, which the session then expects (P14).
   */
  onScan: (target: ReceiptLineScanTarget) => Promise<readonly string[]>;
  /** Bind one trade item to every receipt line the scan resolved. */
  onResolved: (gtin: string, lineIds: readonly string[]) => void;
  /**
   * A scan session or the write that follows it is in flight: the card opens
   * no session of its own (the arm button, an armed row's tap and the
   * dialog's Scan again all wait), so a second session cannot read on top of
   * captures the first one's write still owns.
   */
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
  // The row whose read-only item details dialog is open (P14): the line it is
  // about, and the ids of the ONE product row it is about, which is where the
  // row's photo and record are looked up (the same ids that row's thumbnail
  // reads). Never a canonical heading's ids: those span every product the
  // heading collapsed, and the first record found among them can be a
  // different member's. Read mode only: only `renderViewGroup` ever sets it,
  // and edit-mode rows carry no handler.
  const [details, setDetails] = useState<{
    line: ReceiptLineItem;
    ids: readonly string[];
  } | null>(null);
  // A scan is ARMED: the next read-mode row tap indicates the line it belongs
  // to, instead of opening the item details dialog. Read mode only, and only
  // while the card was handed the scan wiring.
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

  // Lines whose name came from the PAIRED PRODUCT RECORD (photo-first capture
  // P5): the name a package photo was read for, or a person confirmed at
  // capture, shown in place of the parse's read. The server resolves it in the
  // one display resolver that also sets `rem`, and the two are exclusive by its
  // precedence (typed > record > parse), so a row carries one mark or the other.
  const scannedLineIds = new Set(
    lines.filter((l) => l.scn === true).map((l) => l.id),
  );
  const scannedMark = (ids: readonly string[]) =>
    ids.some((id) => scannedLineIds.has(id)) ? (
      <span
        className="receipt-line-items__remembered"
        data-testid="scanned-mark"
        title="This name came from the product's own package, read when it was scanned."
      >
        Scanned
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
      .filter(
        (l) => l.rem === true || l.scn === true || productByLineId?.has(l.id),
      )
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

  // The trade-item record and the photograph behind ONE product row, looked
  // up over that row's ids: the first found among the lines the row stands
  // for. ONE definition, read by the row's second line (the size), its
  // thumbnail, the item details dialog (the record is where "Scanned" and
  // "Typed" live) and the scan session's expected barcode (P14), so the
  // record a row SHOWS and the record a Scan again on it EXPECTS can never be
  // two different lookups. `ids` is always a product row's (a member entry's,
  // or the reduction's identical lines), never a heading's, whose first record
  // found could be another member's (B1).
  const recordFor = (ids: readonly string[]) =>
    ids.map((id) => productByLineId?.get(id)).find((p) => !!p) ?? null;
  const photoFor = (ids: readonly string[]) =>
    ids.map((id) => photoUrlByLineId?.get(id)).find((u) => !!u) ?? null;

  // The collapsed member entry a LINE belongs to: the row a scan on that line
  // is taken from. Built from the same `collapseMembers` over the same groups
  // that `resolveScan` walks, so the entry a dialog's Scan again names is the
  // entry `runScan` resolves. Null for a line no product row stands for (a
  // reduction), where there is no package to scan.
  const entryForLine = (line: ReceiptLineItem): GroupMemberEntry | null =>
    productGroups
      .flatMap((g) => collapseMembers(g.lines))
      .find((e) => e.ids.includes(line.id)) ?? null;

  // Open the item details dialog for ONE product row (P14): the first line the
  // row stands for is the line it is about, and the row's ids are where its
  // photo and record are found. `ids` is always a product row's (a member
  // entry's, or the reduction's identical lines), never a heading's.
  const openDetails = (ids: readonly string[]) => {
    const target = ids.map((id) => lineById.get(id)).find((l) => !!l) ?? null;
    setDetails(target ? { line: target, ids } : null);
  };

  // Tapping a line OUTSIDE edit mode opens the read-only item details dialog:
  // the photo, the product's facts and where each came from, and Scan again.
  const detailsTap = (ids: readonly string[], label: string) =>
    tapProps(`Details for ${label}`, () => openDetails(ids));

  // Open the scan session for the row the user just indicated (or asked to
  // Scan again from its dialog), and attach what it read to the lines that row
  // stands for (B15). The fan-out is `resolveScan`'s and reaches the ENTRY's
  // lines only - never the canonical group's - which is what keeps one trade
  // item off two different products. The session is opened FOR the row (P12,
  // P14): where the row already resolves to a product record, the record's
  // barcode is the one the session expects, so what comes back can only be
  // that product's, and this same target is what a Scan again means.
  const runScan = async (entry: GroupMemberEntry) => {
    // `scan.busy` covers a session or write the PAGE knows about (the
    // toolbar's, or a picker answer's write); `scanInFlight` covers this
    // card's own session, which the page only learns of once `onScan` runs.
    if (!scan || scan.busy || scanInFlight.current) return;
    scanInFlight.current = true;
    try {
      const gtins = await scan.onScan({
        expectedGtin: recordFor(entry.ids)?.gtin,
      });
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
  // line for that scan; otherwise it opens the item details dialog. `entry` is
  // the collapsed member row the scan would resolve, and null where there is
  // nothing to scan (a reduction, or a head whose members carry their own
  // rows), which leaves that row inert for the length of the arming.
  const rowTap = (
    label: string,
    ids: readonly string[],
    entry: GroupMemberEntry | null,
  ) => {
    if (!(scan && armed)) return detailsTap(ids, label);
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

  // The read-mode product row's LEADING thumbnail (R17; photo-first capture
  // P13, D9): the front-of-package photo a capture stored for this trade item,
  // which is what lets a long list be read by eye instead of name by name, and
  // the tap target for the item details dialog (P14). READ MODE ONLY - an edit
  // row already carries two inputs, a checkbox and a Map picker, and has no
  // room for it.
  //
  // `ids` is null where the row is NOT one product, and then there is no slot
  // at all - not an empty one. It is the rule `rowTap` already applies to
  // decide whether a scan may be taken from a row: a head showing member rows
  // spans every product the canonical collapsed, so any one photo on it would
  // be a guess about which, and a reduction is a coupon rather than a package.
  // Every row that IS one product carries the slot, photo or not, so their
  // names start at one left edge instead of stepping in and out as photos
  // arrive; a slot with no photo shows the default picture inside its own
  // outline, so it reads as "no photo yet" rather than as a filled grey block.
  //
  // IT IS A BUTTON INSIDE THE ROW, and a pointer shortcut only: it opens the
  // same dialog the row opens, whatever the row's tap currently does (an armed
  // scan included), and stops the tap reaching the row so one tap is one act.
  // The ROW is the accessible control (its name, its keyboard handler), so the
  // button is hidden from assistive technology and out of the tab order rather
  // than a second stop per row that says the same thing.
  const thumbnail = (key: string, ids: readonly string[] | null) => {
    if (!ids) return null;
    const src = photoFor(ids);
    return (
      <button
        type="button"
        className="receipt-line-items__thumb-btn"
        data-testid={`line-thumb-${key}`}
        tabIndex={-1}
        aria-hidden="true"
        onClick={(e) => {
          e.stopPropagation();
          openDetails(ids);
        }}
        onKeyDown={(e) => e.stopPropagation()}
      >
        {src ? (
          <img
            className="receipt-line-items__thumb"
            src={src}
            alt=""
            loading="lazy"
            decoding="async"
          />
        ) : (
          <span className="receipt-line-items__thumb receipt-line-items__thumb--empty">
            <IonIcon icon={imageOutline} />
          </span>
        )}
      </button>
    );
  };

  // The package size a product row shows on its second line (P13): the record
  // behind any line the row stands for, read as one phrase. Null where nothing
  // has been recorded for it. Called for product rows only, the same rows that
  // carry the thumbnail slot.
  const rowSize = (ids: readonly string[]) => {
    const record = recordFor(ids);
    const size = record ? productSizeSummary(record) : null;
    return size ? (
      <span className="receipt-line-items__size">{size}</span>
    ) : null;
  };

  // Read-only group: mirrors the edit layout so both modes read the same. A
  // head that IS the row (one product) is the two-line product row: thumbnail,
  // then the canonical name and its marks over the mapping chip and the size,
  // then the group subtotal. A head that lists member rows keeps the single
  // line (canonical name, mapping badge to its right where edit mode puts the
  // Map picker, subtotal) and its members are the product rows beneath it, in
  // the same Product / Price / Ded columns with a check for deductible lines.
  const renderViewGroup = (g: CollapsedReceiptLine, reduction: boolean) => {
    const d = groupDisplay(g, !reduction);
    const mappedTo = reduction
      ? undefined
      : mappedItemByLineId.get(g.ids[0] ?? '');
    const groupDed = !reduction && g.ids.some((id) => dedLineIds.has(id));
    // A head is one product only when it is the whole row: a group showing
    // member rows is scanned from those, never from the canonical head, whose
    // ids span every product in the group; a reduction is never a product.
    const headIsProduct = !reduction && !d.showMembers;
    // The product row the head's tap opens the dialog for. A head that IS the
    // row is its own (only) member entry, so these are the ids its thumbnail
    // reads and the row and its dialog cannot disagree. A heading over member
    // rows opens its FIRST member row's dialog (the line it is about is that
    // row's first line), and reads that ROW's ids: never the heading's own,
    // whose first record found could be another member's, which would show one
    // package's name, barcode and photo over a different line's printed text,
    // the identity error B1 refuses. A reduction has no member entries (it is
    // collapsed per printed line) and reads its own identical lines, which no
    // record ever answers for.
    const headEntry = d.entries[0] ?? null;
    const headDetailIds = headEntry?.ids ?? g.ids;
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
          className={`receipt-line-items__viewhead${
            headIsProduct ? ' receipt-line-items__viewhead--product' : ''
          }`}
          {...rowTap(
            d.displayLabel,
            headDetailIds,
            headIsProduct ? headEntry : null,
          )}
        >
          {headIsProduct ? (
            // The two-line product row (P13, D9): the marks sit on the FIRST
            // line with the name they describe, and the mapping chip drops to
            // the second beside the size, so a long name never pushes its
            // chip into the amount column.
            <span className="receipt-line-items__lead">
              {thumbnail(`group-${g.key}`, g.ids)}
              <span className="receipt-line-items__text">
                <span className="receipt-line-items__line1">
                  <span className="receipt-line-items__canonical">
                    {d.displayLabel}
                    {scanHintMark(g.ids)}
                  </span>
                  {scannedMark(g.ids)}
                  {rememberedMark(g.ids)}
                </span>
                <span className="receipt-line-items__line2">
                  {statusChip}
                  {rowSize(g.ids)}
                </span>
              </span>
            </span>
          ) : (
            // A heading over member rows (or a reduction): no slot, one line.
            <span className="receipt-line-items__namechip">
              <span className="receipt-line-items__canonical">
                {d.displayLabel}
              </span>
              {statusChip}
            </span>
          )}
          <span className="receipt-line-items__amt">
            {reduction ? '-' : ''}
            {formatCents(g.total, cur)}
          </span>
          {/* When a single-member group hides its member row, the check rides
              the head; otherwise it rides the member rows below. */}
          {dedMark(g.key, !d.showMembers && groupDed)}
        </div>
        {/* Member rows are always products: a reduction is one printed line
            and never lists members (`groupDisplay` with byCanonical off), so
            every row here carries the slot and the two-line block. */}
        {d.showMembers &&
          d.entries.map((e) => (
            <div
              key={e.key}
              className="receipt-line-items__viewline receipt-line-items__viewline--product"
              {...rowTap(e.nm, e.ids, e)}
            >
              <span className="receipt-line-items__lead">
                {thumbnail(`line-${e.key}`, e.ids)}
                <span className="receipt-line-items__text">
                  <span className="receipt-line-items__line1">
                    <span className="receipt-line-items__subname">
                      {e.nm}
                      {scanHintMark(e.ids)}
                    </span>
                    {scannedMark(e.ids)}
                    {rememberedMark(e.ids)}
                  </span>
                  <span className="receipt-line-items__line2">
                    {rowSize(e.ids)}
                  </span>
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
      {details && (
        <ReceiptItemDetailsModal
          isOpen={!!details}
          onClose={() => setDetails(null)}
          line={details.line}
          /* The record and the photo for the ONE product row the dialog is
             about, looked up over that row's ids (the same ids its thumbnail
             reads; a heading over member rows hands its first member row's
             ids, never its own). The record is what carries the origin of the
             name, the size and the barcode; without it the dialog has only the
             printed line to read, and two of the four words R18 names -
             "Scanned" and "Typed" - are unreachable however many barcodes have
             been scanned onto the receipt. Absent for a line nothing has
             scanned, which the dialog reports honestly and answers with Scan
             again. */
          product={recordFor(details.ids)}
          photoUrl={photoFor(details.ids)}
          cur={cur}
          /* Scan again is the SAME scan the armed row tap runs (D11, P14):
             the line's own member entry through `runScan`, with the row's
             record naming the barcode the session expects. Offered exactly
             when scanning is (no scan wiring, no camera, no Scan again), and
             waiting while a scan is busy, as the arm button does. It closes
             the dialog first: what follows is the camera, and the dialog has
             nothing to say until the write behind it has happened and the
             rows have been re-read. */
          scanBusy={!!scan?.busy}
          onScanAgain={
            scan
              ? (line) => {
                  setDetails(null);
                  const entry = entryForLine(line);
                  if (entry) void runScan(entry);
                }
              : undefined
          }
        />
      )}
    </div>
  );
};

export default ReceiptLineItemsCard;
