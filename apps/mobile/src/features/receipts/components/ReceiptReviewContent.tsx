/**
 * Receipt review/edit body (receipt plan 1, 7.1 step 5 + 7.9), hosted by the
 * full-page `ReceiptDetailPage` (slice 5d-3 retired the legacy review modal, so
 * the page is now the only host).
 *
 * Exception-based review: confident parses never reach this screen. Editable
 * parsed fields and a computed effective tax rate next to the tax line (a 31%
 * rate is a parse error the user can eyeball). NO line-items UI lives here in
 * any mode: the unified `ReceiptLineItemsCard` in the association column is the
 * SOLE line-items surface (Track 3 fold, DF1/DF2), for both the read-only list
 * AND the edit controls. This body still OWNS the line draft: it reports the
 * effective lines up via `onLineItemsViewChange` so the card can render them,
 * and exposes `patchLine` so the card's edit controls (name / price /
 * deductible) reach that draft and ride the toolbar Save. Saving an edit marks
 * the receipt corrected and clears its review flag (deterministic recompute,
 * no AI re-parse).
 *
 * The body is host-agnostic: it owns all field state, the load, and the save,
 * and exposes `save()` via an imperative handle so each host renders Save in its
 * own chrome (the modal header / the page toolbar) with no duplicated form
 * markup. `onDone` is the host's "leave" action (page -> goBack, modal -> close),
 * fired after a successful save or a retry-scan. `onLoadedChange` lets the host
 * gate its Save affordance until the detail has loaded - which also resets when
 * the receiptId advances on a single instance, so a prior receipt's fields and
 * version can never be saved against the next id (the batch-triage cross-save
 * bug this screen has always guarded against).
 *
 * The parsed fields render as read-only labels until the HOST turns on edit
 * mode (the `editing` prop; the page toolbar owns the pencil/cancel/save).
 * The card's line edits (via `patchLine`) are draft editors: their edits report
 * back here (the line draft) and persist with everything else on the host's save
 * (lines first, then fields, each step advancing the receipt version; an
 * untouched needs-review receipt is marked reviewed last). `revert()` on the
 * imperative handle throws the in-progress edits away (re-seeds the fields,
 * drops the line draft) for the host's cancel. A parse-failed receipt reports
 * itself via `onParseFailedChange` so the host can auto-enter edit mode (the
 * fields must be typed in). `reloadProducts()` re-reads the rows, the name
 * token, the product records and the photographs IN PLACE after a scan wrote
 * a product record (photo-first capture P10), rebasing an open line draft on
 * the new rows rather than discarding it.
 */

import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { IonButton, IonInput, IonNote } from '@ionic/react';
import FieldLabel from '@/core/components/FieldLabel';
import AiPigLoader from '@/core/components/AiPigLoader';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import type {
  Receipt,
  ReceiptLineItem,
  ReceiptProductRecord,
} from '@my-eb-app/shared/schemas/budget-tracker';
import {
  receiptApiService,
  type ReceiptScanHint,
} from '../services/ReceiptApiService';
import {
  productRecordService,
  type ReceiptLineProductRecord,
} from '../services/productRecord.service';
import { computeTaxAllocation, formatRate } from '../utils/taxAllocation';
import { formatCents } from '../utils/receiptMoney';
import { DateUtils } from '@my-eb-app/shared';
import { useDateFormatPreference } from '@/core/contexts/DateFormatContext';
import type {
  ReceiptLineItemsView,
  ReceiptLinePatch,
} from './ReceiptLineItemsCard';
import ReceiptImageViewer from './ReceiptImageViewer';
import ReceiptLinkSection from './ReceiptLinkSection';
import RefundLinkSection from './RefundLinkSection';
import { NumberUtils } from '@/core/utils/NumberUtils';
import '../receipts.scss';

/**
 * One shared empty set for "no line is ranked yet". A fresh `new Set()` per
 * render would be a new reference every time, and the lift effect below reports
 * the view model to the page on every change of it.
 */
const EMPTY_SCAN_HINTS: ReadonlySet<number> = new Set<number>();

/**
 * The server's RANKED hints, reduced to the set of line numbers that were
 * ranked at all (D.6; strategy 6.6).
 *
 * Dropping the order here, at the one place the wire shape becomes state, is
 * the point: the hint guides effort and never gates it, so no consumer of this
 * component's view model is ever handed an order it could sort rows by, hide
 * rows by, or disable rows by. The score and the reasons are dropped for the
 * same reason - the card marks a line, it never grades one.
 */
function toScanHintLineNos(
  hints: ReceiptScanHint[] | undefined,
): ReadonlySet<number> {
  if (!hints?.length) return EMPTY_SCAN_HINTS;
  return new Set(hints.map((h) => h.lineNo));
}

/**
 * One shared empty map for "no line has a photograph", for the same reason
 * `EMPTY_SCAN_HINTS` exists: a fresh Map per render is a new reference every
 * render, and the lift below reports the view model on every change of it.
 */
const EMPTY_PHOTO_URLS: ReadonlyMap<string, string> = new Map<string, string>();

/** The same one-reference rule for "no line resolves to a trade item yet". */
const EMPTY_PRODUCTS: ReadonlyMap<string, ReceiptProductRecord> = new Map<
  string,
  ReceiptProductRecord
>();

/**
 * lineId -> the trade item that line resolves to, from the SAME read the
 * photographs come from (C.5).
 *
 * Keyed by line ID rather than the line NUMBER the server pairs on, because
 * everything downstream of here addresses a row by its id. A record for a line
 * this receipt no longer prints is dropped: it would key nothing, and the
 * provenance view reads a line's record by that line's id.
 *
 * The record's own `photo` object path is already absent by construction
 * (`ReceiptLineProductRecord`), which is what keeps a storage location out of
 * a view model that is rendered.
 */
export function productRecordsByLineId(
  records: readonly ReceiptLineProductRecord[],
  lines: readonly ReceiptLineItem[],
): ReadonlyMap<string, ReceiptProductRecord> {
  const idByLineNo = new Map(lines.map((l) => [l.line, l.id]));
  const byLineId = new Map<string, ReceiptProductRecord>();
  for (const p of records) {
    const id = idByLineNo.get(p.line);
    if (id !== undefined) byLineId.set(id, p.rec);
  }
  return byLineId;
}

/** Every stored image segment of one receipt, as object URLs (missing ones drop). */
async function imageSegmentUrls(
  budgetId: string,
  receiptId: string,
  segCount: number,
): Promise<string[]> {
  const urls = await Promise.all(
    Array.from({ length: segCount }, (_, i) =>
      receiptApiService.getImageUrl(budgetId, receiptId, i + 1),
    ),
  );
  return urls.filter((u): u is string => u !== null);
}

/**
 * lineId -> the front-of-package photograph held for the trade item that line
 * resolves to, as a displayable object URL (C.6; R17, B6).
 *
 * ADDRESSED BY TRADE ITEM. The record read says WHICH lines have a photograph
 * (`photoSrc`) and never where it lives - the object sits under the
 * photographer's prefix, which under B6 is frequently another member of the
 * household - so each photograph is asked for by GTIN and the server decides
 * whether this caller has an answer. A refusal comes back as null and simply
 * leaves that row's slot empty.
 *
 * ONE FETCH PER TRADE ITEM, not per row: a receipt printing the same product on
 * two lines holds ONE photograph, and a second download would be a second
 * object URL to revoke for the same bytes.
 *
 * Takes the records as a PROMISE so the caller can start that read before it
 * awaits anything else: nothing here depends on the receipt detail except the
 * line ids, which the caller already has by the time it calls.
 */
async function productPhotoUrlsByLineId(
  budgetId: string,
  records: Promise<ReceiptLineProductRecord[]>,
  lines: ReceiptLineItem[],
): Promise<ReadonlyMap<string, string>> {
  const resolved = await records;
  const idByLineNo = new Map(lines.map((l) => [l.line, l.id]));
  const photographed = resolved.filter(
    (p) =>
      p.rec.photoSrc !== undefined &&
      p.rec.photoSrc !== null &&
      idByLineNo.has(p.line),
  );
  const gtins = [...new Set(photographed.map((p) => p.rec.gtin))];
  // The record's photo version rides the request (P4), so a replaced
  // photograph is fetched afresh rather than served from the day-long cache
  // its unchanged path would otherwise hit. Two lines resolving to one trade
  // item resolve to one record, so any of them carries the GTIN's version.
  const photoVerByGtin = new Map(
    photographed.map((p) => [p.rec.gtin, p.rec.photoVer ?? null]),
  );
  const fetched = await Promise.all(
    gtins.map((gtin) =>
      receiptApiService.getProductPhotoUrl(
        budgetId,
        gtin,
        photoVerByGtin.get(gtin),
      ),
    ),
  );
  const urlByGtin = new Map<string, string>();
  gtins.forEach((gtin, i) => {
    const url = fetched[i];
    if (url) urlByGtin.set(gtin, url);
  });
  const byLineId = new Map<string, string>();
  for (const p of resolved) {
    const id = idByLineNo.get(p.line);
    const url = urlByGtin.get(p.rec.gtin);
    if (id !== undefined && url !== undefined) byLineId.set(id, url);
  }
  return byLineId;
}

/**
 * The photographs this body resolved for the rows it is reporting (C.6, R17).
 *
 * Declared HERE rather than on `ReceiptLineItemsView` because that interface
 * belongs to the card, and the card already takes `photoUrlByLineId` as a prop
 * of its own (D.2). What is still missing between the two is the forwarding:
 * the association column enumerates the card's props and does not pass this
 * one, and both of those files are outside this slice's boundary. So the map is
 * lifted to the host with the rows it belongs to, and the last hop is one prop
 * on `ReceiptLineItemsView` and one line in `ReceiptAssociation`.
 */
export interface ReceiptLineItemsPhotos {
  /** lineId -> a displayable URL for that line's trade item photograph. */
  photoUrlByLineId?: ReadonlyMap<string, string>;
}

export interface ReceiptReviewContentHandle {
  /**
   * Persist the edited fields. Resolves once the change is confirmed, throws on
   * failure so the host can surface the error. Navigation is the host's call: the
   * page now commits in place (Save stays on the page) rather than leaving here.
   */
  save: () => Promise<void>;
  /** Throw away in-progress edits: re-seed every field from the loaded row. */
  revert: () => void;
  /**
   * Patch ONE line's name/price/deductible from the unified line-items card's
   * edit controls (Track 3 fold): seeds the line draft from the saved rows on
   * the first edit, merges the patch, and asks the host to enter its edit
   * session so the change rides the toolbar Save with the undo-arrow / discard
   * contract intact. Money stays in integer cents (the card converts).
   */
  patchLine: (id: string, patch: ReceiptLinePatch) => void;
  /**
   * Re-read the rows, the name token, the ranking, the product records and the
   * photographs after a scan wrote a product record (photo-first capture P10),
   * and swap them in WITHOUT leaving the page and WITHOUT discarding an open
   * line draft: the draft is rebased on the new rows, keeping exactly the
   * fields the user changed. Rejects when the detail read fails (the host says
   * so); a failed product-record read degrades to no records, as the load does.
   */
  reloadProducts: () => Promise<void>;
}

interface ReceiptReviewContentProps {
  budgetId: string;
  receiptId: string;
  /**
   * Host-controlled edit mode: false renders the parsed fields as read-only
   * labels, true renders the inputs. The page toolbar owns the toggle.
   */
  editing?: boolean;
  /** The host's "leave" action after a retry-scan (back to the processing list). */
  onDone: () => void;
  /** Reports load state so the host can gate (disable) its Save affordance. */
  onLoadedChange?: (loaded: boolean) => void;
  /**
   * Reports whether the editable fields differ from the saved receipt, so the
   * host can enable Save and warn before discarding on navigate-away.
   */
  onDirtyChange?: (dirty: boolean) => void;
  /**
   * Fires after each load with whether the parse failed ('F'). A failed parse
   * has nothing to read, so the host auto-enters edit mode for manual entry.
   */
  onParseFailedChange?: (failed: boolean) => void;
  /**
   * Fires with whether the receipt currently carries the needs-review flag,
   * so the host can offer Save even with nothing else to persist (saving an
   * untouched needs-review receipt marks it reviewed).
   */
  onNeedsReviewChange?: (needsReview: boolean) => void;
  /**
   * Asks the host to enter its edit mode. Fired when a line-items card edit
   * lands while the page is read-only, so every draft always lives inside the
   * page's single edit session (undo arrow, discard guard).
   */
  onRequestEditing?: () => void;
  /**
   * Reports the effective line items (edit-session draft when one exists,
   * else the saved rows) plus the receipt fields the unified line-items card
   * needs (Track 3 D7 state lift). Null while a receipt is loading, so the
   * card never shows a previous receipt's lines.
   */
  onLineItemsViewChange?: (
    view: (ReceiptLineItemsView & ReceiptLineItemsPhotos) | null,
  ) => void;
}

function centsToDollars(cents: number | undefined): string {
  return cents === undefined
    ? ''
    : NumberUtils.currencyToMajorUnits(cents, 'USD').toFixed(
        NumberUtils.getDecimalPlaces('USD'),
      );
}

function dollarsToCentsOrNull(value: string): number | null {
  if (!value.trim()) return null;
  try {
    return Math.abs(NumberUtils.currencyToMinorUnits(value, 'USD'));
  } catch {
    return null;
  }
}

/**
 * The fields of ONE drafted line the user changed against its saved row, as
 * the patch that would recreate them; empty when the line is untouched.
 *
 * ONE comparison rule for two questions: "is the draft dirty" (any line with a
 * non-empty patch) and "what does the draft keep when the saved rows move
 * under it" (`rebaseDraftLines`). A name is compared as displayed (`nm`, else
 * the printed text), the same way the card renders it, so editing a name back
 * to what it showed reads clean; a name CLEARED is a change (`nm` undefined
 * rides the patch as an own key, so the rebase keeps the clear).
 */
function draftedLineEdits(
  draft: ReceiptLineItem,
  saved: ReceiptLineItem,
): ReceiptLinePatch {
  const patch: ReceiptLinePatch = {};
  if ((draft.nm ?? draft.raw) !== (saved.nm ?? saved.raw)) patch.nm = draft.nm;
  if (draft.tot !== saved.tot) patch.tot = draft.tot;
  if (draft.ded !== saved.ded) patch.ded = draft.ded;
  return patch;
}

/**
 * Rebase an open line draft on freshly read saved rows (photo-first capture
 * P10): every line takes the NEW saved row, and only the fields the user
 * actually changed against the OLD saved row are laid back over it.
 *
 * WHY NOT LEAVE THE DRAFT ALONE. The draft is a full copy of the rows, seeded
 * when the first edit landed, and the save echoes every line's name back with
 * the name token the rows were read under (I.5). A scan that writes a product
 * record moves the resolver's answer for its line (the record's name now shows,
 * P5) and the token with it. Swapping in the new token under an unrebased draft
 * would send the OLD parse name for the scanned line with the NEW token, which
 * the server can only read as a rename typed by the person (a false typed
 * memory row over the name the scan just established, the exact false rename
 * D-I5-c exists to refuse); leaving the old token would have the save refused
 * for stale names and the draft thrown away. Rebasing keeps the person's own
 * edits (P10: "an open edit draft is not discarded") and makes the untouched
 * lines what the screen now shows, so their echo is an echo again.
 *
 * A drafted line the new rows no longer carry is dropped (the row it edited is
 * gone); a new row the draft never saw is taken as saved.
 */
function rebaseDraftLines(
  draft: readonly ReceiptLineItem[],
  previousSaved: readonly ReceiptLineItem[],
  nextSaved: readonly ReceiptLineItem[],
): ReceiptLineItem[] {
  const previousById = new Map(previousSaved.map((l) => [l.id, l]));
  const draftById = new Map(draft.map((l) => [l.id, l]));
  return nextSaved.map((next) => {
    const drafted = draftById.get(next.id);
    const previous = previousById.get(next.id);
    if (!drafted || !previous) return next;
    return { ...next, ...draftedLineEdits(drafted, previous) };
  });
}

// The replaceLines wire row for a (possibly drafted) line item.
function toLinePayload(l: ReceiptLineItem): Record<string, unknown> {
  return {
    line: l.line,
    raw: l.raw,
    // The save REPLACES every line, so the scanned product code has to ride
    // along or editing one name would erase the codes on the whole receipt.
    upc: l.upc,
    nm: l.nm || undefined,
    brand: l.brand,
    prod: l.prod,
    qty: l.qty,
    unit: l.unit,
    unitPrice: l.unitPrice,
    tot: l.tot,
    disc: l.disc,
    catHint: l.catHint,
    taxable: l.taxable,
    ded: l.ded,
    taxonomyVer: l.taxonomyVer,
  };
}

const ReceiptReviewContent = forwardRef<
  ReceiptReviewContentHandle,
  ReceiptReviewContentProps
>(
  (
    {
      budgetId,
      receiptId,
      editing = false,
      onDone,
      onLoadedChange,
      onDirtyChange,
      onParseFailedChange,
      onNeedsReviewChange,
      onRequestEditing,
      onLineItemsViewChange,
    },
    ref,
  ) => {
    const { request, requestOrThrow } = useApiRequest();
    const [receipt, setReceipt] = useState<Receipt | null>(() =>
      receiptApiService.getCachedReceipt(budgetId, receiptId),
    );
    const [lines, setLinesState] = useState<ReceiptLineItem[]>([]);
    // The saved rows as last SET, readable without a render: `reloadProducts`
    // rebases an open draft against the rows that draft was seeded from, and
    // by the time its reads land those may have moved under it (a save's own
    // background refetch regenerates the rows with new ids). A closure would
    // hold the rows as of the render the reload was called from; this holds
    // the rows as of the last set, which is what a draft seeded meanwhile was
    // seeded from. Written ONLY through `setLines` below, so the two cannot
    // disagree.
    const linesRef = useRef<ReceiptLineItem[]>([]);
    const setLines = useCallback((next: ReceiptLineItem[]) => {
      linesRef.current = next;
      setLinesState(next);
    }, []);
    // Un-saved line edits from the inline line-items editor (null = none).
    // They ride the toolbar Save with everything else and are dropped by
    // revert()/cancel.
    const [draftLines, setDraftLines] = useState<ReceiptLineItem[] | null>(
      null,
    );
    // The name answers the rows above were RESOLVED through (I.5). The card
    // renders the budget's own name for a product where it has one, so the save
    // has to say which answers it was showing: the server refuses a save whose
    // token has moved (someone corrected that product meanwhile) instead of
    // letting an untouched line's displayed name land as a rename.
    const [nameToken, setNameToken] = useState<string | undefined>(undefined);
    // Which lines a barcode scan would pay for, from the ranking the SAME detail
    // read returns (D.5). Held as a SET of line numbers, not the ranked list:
    // the hint guides effort and never gates it (strategy 6.6), so nothing
    // downstream is handed an order it could reorder, hide or disable rows by.
    // Empty until the detail resolves, and empty again for a receipt whose
    // lines nothing fired on - which is a receipt with no marks, not an error.
    const [scanHintLineNos, setScanHintLineNos] =
      useState<ReadonlySet<number>>(EMPTY_SCAN_HINTS);
    // One object URL per image segment (index 0 = the primary photo). A long
    // receipt captured as several overlapping photos has more than one; the
    // viewer renders a single image or a swipeable carousel accordingly.
    const [imageUrls, setImageUrls] = useState<string[]>([]);
    // lineId -> the front-of-package photograph held for that line's trade item
    // (C.6, R17). Empty until both reads land, and empty for every receipt whose
    // products nobody has photographed - which is a list of rows without
    // pictures, never an error.
    const [photoUrlByLineId, setPhotoUrlByLineId] =
      useState<ReadonlyMap<string, string>>(EMPTY_PHOTO_URLS);
    // lineId -> the trade item that line resolves to (C.5), from the SAME read
    // the photographs come from. It is what lets the provenance view name a
    // scanned or a typed origin (R18); empty until the read lands, and empty
    // for a receipt nobody has scanned a package on, which is a set of lines
    // that read as remembered or guessed, never an error.
    const [productByLineId, setProductByLineId] =
      useState<ReadonlyMap<string, ReceiptProductRecord>>(EMPTY_PRODUCTS);
    // True while an AI re-scan is in flight (shows the pig overlay).
    const [retrying, setRetrying] = useState(false);
    // The generation of the rows on screen: bumped by every load (a new
    // receipt) and every `reloadProducts`, and checked after each await, so a
    // read that resolves late applies nothing over rows read later than it
    // (two scans back to back are two reloads, and the network keeps no
    // order). Refs, not state: nothing renders from either.
    const loadGenRef = useRef(0);
    // The product-photograph object URLs currently held for the rows, so a
    // reload can revoke the ones it replaces and the unmount cleanup can
    // revoke whichever set is current then. The receipt's own segments stay
    // in the load effect's closure: nothing swaps them mid-life.
    const productPhotoUrlsRef = useRef<string[]>([]);

    const [merchant, setMerchant] = useState('');
    const [date, setDate] = useState('');
    const [subtotal, setSubtotal] = useState('');
    const [tax, setTax] = useState('');
    const [tip, setTip] = useState('');
    const dateFormat = useDateFormatPreference();
    const [total, setTotal] = useState('');

    // Seed the editable field state from a receipt row, deriving each value the
    // same way `isDirty` compares it, so a freshly seeded form always reads clean
    // (initial load, cancel-edit, and post-save normalization all land here).
    const seedFields = useCallback((r: Receipt) => {
      setMerchant(r.mer ?? '');
      setDate(r.dt ? new Date(r.dt).toISOString().split('T')[0] : '');
      setSubtotal(centsToDollars(r.sub));
      setTax(centsToDollars(r.tax));
      setTip(centsToDollars(r.tip));
      setTotal(centsToDollars(r.tot));
    }, []);

    useEffect(() => {
      let cancelled = false;
      // A new receipt supersedes any reload still in flight for the last one.
      loadGenRef.current += 1;
      // The receipt's own image object URLs created this run, revoked on
      // cleanup (receiptId change / unmount) so a long receipt's several blobs
      // never leak. The product photographs are held on `productPhotoUrlsRef`
      // instead, because a reload swaps them mid-life.
      let createdUrls: string[] = [];
      // Render the budget-scoped list cache immediately while the full detail
      // refreshes. A deep link or cache miss still starts empty. The keyed host
      // remount plus budget/id lookup prevents showing another receipt's data.
      const cachedReceipt = receiptApiService.getCachedReceipt(
        budgetId,
        receiptId,
      );
      setReceipt(cachedReceipt);
      setLines([]);
      setDraftLines(null);
      setNameToken(undefined);
      setScanHintLineNos(EMPTY_SCAN_HINTS);
      setImageUrls([]);
      setPhotoUrlByLineId(EMPTY_PHOTO_URLS);
      setProductByLineId(EMPTY_PRODUCTS);
      if (cachedReceipt) {
        seedFields(cachedReceipt);
        onParseFailedChange?.(cachedReceipt.pst === 'F');
      } else {
        setMerchant('');
        setDate('');
        setSubtotal('');
        setTax('');
        setTip('');
        setTotal('');
      }
      // BOTH READS START HERE, before either is awaited. The product records
      // need only the receipt this component was handed, so nothing about them
      // depends on the detail read, and an `await` is allowed only where the
      // next request needs the previous one's result. A failure degrades to no
      // photographs rather than failing the page: a thumbnail is decoration on
      // a row that renders perfectly well without one.
      const detailRead = receiptApiService.getDetail(budgetId, receiptId);
      const productRead = productRecordService
        .listForReceipt(budgetId, receiptId)
        .catch((): ReceiptLineProductRecord[] => []);
      void (async () => {
        const detail = await detailRead;
        if (cancelled) return;
        setReceipt(detail.receipt);
        setLines(detail.lines);
        setNameToken(detail.nameToken);
        setScanHintLineNos(toScanHintLineNos(detail.scanHints));
        seedFields(detail.receipt);
        // A failed parse has nothing to read; tell the host so it can auto-enter
        // edit mode (filling the fields by hand is not an extra tap away).
        onParseFailedChange?.(detail.receipt.pst === 'F');
        // The records themselves reach the rows as soon as they land, on their
        // own continuation rather than behind the photographs below: the
        // provenance view needs the record and never the picture, and a slow
        // image download must not be what decides when a line can say where its
        // name came from. A failed read is already an empty list (the catch
        // above), which reads as "nothing has been scanned here".
        void productRead.then((records) => {
          if (cancelled) return;
          setProductByLineId(productRecordsByLineId(records, detail.lines));
        });
        // Fetch every segment (segment 1 = the primary photo). Long receipts
        // store each captured photo as its own object; a single scan just
        // resolves one URL. Missing/failed segments drop out so the viewer
        // shows what exists. The product photographs resolve ALONGSIDE them,
        // not after: neither needs the other's answer.
        const [urls, photoUrls] = await Promise.all([
          imageSegmentUrls(budgetId, receiptId, detail.receipt.segs || 1),
          productPhotoUrlsByLineId(budgetId, productRead, detail.lines),
        ]);
        const photoUrlValues = [...new Set(photoUrls.values())];
        if (cancelled) {
          [...urls, ...photoUrlValues].forEach((u) => URL.revokeObjectURL(u));
          return;
        }
        createdUrls = urls;
        productPhotoUrlsRef.current = photoUrlValues;
        setImageUrls(urls);
        setPhotoUrlByLineId(photoUrls);
      })();
      return () => {
        cancelled = true;
        // Leaving supersedes a reload still in flight too: it must apply
        // nothing to a receipt no longer shown, and must free what it fetched.
        loadGenRef.current += 1;
        createdUrls.forEach((u) => URL.revokeObjectURL(u));
        productPhotoUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
        productPhotoUrlsRef.current = [];
      };
      // onParseFailedChange is a host callback, deliberately not a dependency:
      // a new identity must not refetch the receipt.
    }, [budgetId, receiptId, seedFields]);

    // Report load state to the host (true once the detail resolves, false while a
    // new receiptId is loading) so it can gate its Save affordance.
    useEffect(() => {
      onLoadedChange?.(receipt !== null);
    }, [receipt, onLoadedChange]);

    // Report the needs-review flag so the host offers Save on an untouched
    // needs-review receipt ("everything is right" is a saveable review too).
    useEffect(() => {
      onNeedsReviewChange?.(receipt?.review === true);
    }, [receipt, onNeedsReviewChange]);

    // Whether any editable field diverges from the saved receipt. Compared against
    // the loaded receipt the same way the load seeds each field, so a freshly
    // loaded (or freshly saved, since save swaps in the server row) form reads
    // clean. Drives the host's Save enablement and its discard-on-leave warning.
    const isDirty = useMemo(() => {
      if (!receipt) return false;
      const loadedDate = receipt.dt
        ? new Date(receipt.dt).toISOString().split('T')[0]
        : '';
      return (
        merchant !== (receipt.mer ?? '') ||
        date !== loadedDate ||
        subtotal !== centsToDollars(receipt.sub) ||
        tax !== centsToDollars(receipt.tax) ||
        tip !== centsToDollars(receipt.tip) ||
        total !== centsToDollars(receipt.tot)
      );
    }, [receipt, merchant, date, subtotal, tax, tip, total]);

    // Draft line edits count as dirty only while they actually differ from the
    // saved rows (editing a value back to the original reads clean again).
    const linesDirty = useMemo(() => {
      if (!draftLines) return false;
      return draftLines.some((d) => {
        const orig = lines.find((l) => l.id === d.id);
        if (!orig) return true;
        return Object.keys(draftedLineEdits(d, orig)).length > 0;
      });
    }, [draftLines, lines]);

    useEffect(() => {
      onDirtyChange?.(isDirty || linesDirty);
    }, [isDirty, linesDirty, onDirtyChange]);

    // Everything derived from the rows previews the draft when one exists, so
    // the card (deductible summary, tax-rate hint) tracks line edits live.
    const effectiveLines = draftLines ?? lines;
    const allocation = useMemo(
      () =>
        computeTaxAllocation({
          taxAmount: dollarsToCentsOrNull(tax) ?? undefined,
          storeCountry: receipt?.country,
          lines: effectiveLines,
        }),
      [tax, receipt?.country, effectiveLines],
    );
    // Report the effective lines (plus the money fields the card's allocation
    // math needs, and the scan ranking that came back with them) up to the
    // page, which hands them to the unified line-items card in the association
    // column (D7 state lift). Tracks the edit-session drafts live, so an editor
    // Ded toggle previews in the card's footer.
    //
    // The hints ride this same lift rather than a fetch of their own: they are
    // already in the detail response, so the marks a user sees cost no request
    // and no page-load ordering (D.6). The product photographs ride it too
    // (C.6): they DO cost a read, but one started beside the detail read rather
    // than behind it, and an empty map is the ordinary answer. The RECORDS ride
    // it as well (D.8), off that same read: the provenance view is answering a
    // question about the row already on screen, so it must not be the thing
    // that starts a request.
    useEffect(() => {
      onLineItemsViewChange?.(
        receipt
          ? {
              lines: effectiveLines,
              taxCents: dollarsToCentsOrNull(tax),
              cur: receipt.cur,
              country: receipt.country,
              scanHintLineNos,
              photoUrlByLineId,
              productByLineId,
            }
          : null,
      );
    }, [
      receipt,
      effectiveLines,
      tax,
      scanHintLineNos,
      photoUrlByLineId,
      productByLineId,
      onLineItemsViewChange,
    ]);

    const handleRetry = async () => {
      setRetrying(true);
      try {
        await request(
          (opts) => receiptApiService.retryParse(budgetId, receiptId, opts),
          {
            context: 'retry scan',
            successMessage: 'Scanning again',
            awaitSSEConfirmation: true,
            // Leave back to the list, where the processing card takes over.
            onSuccess: () => onDone(),
          },
        );
      } finally {
        setRetrying(false);
      }
    };

    // Persist the edits (the host toolbar's combined save, via the imperative
    // handle), each step advancing the receipt version the next must use:
    // drafted line edits first, then the field edits, and finally mark-reviewed
    // ONLY when there was no corrective edit (an untouched flagged receipt); a
    // corrective edit's server-recomputed needs_review is authoritative and must
    // not be cleared here.
    // Throws on failure (requestOrThrow is toast-silent by design) so the
    // host surfaces the error exactly once in its own chrome; a partial-save
    // retry is safe because each draft clears as its step lands.
    const saveFields = useCallback(async () => {
      if (!receipt) return;
      let current = receipt;
      if (linesDirty && draftLines) {
        const afterLines = await requestOrThrow(
          (opts) =>
            receiptApiService.replaceLines(
              budgetId,
              receiptId,
              draftLines.map(toLinePayload),
              current.ver,
              nameToken,
              opts,
            ),
          {
            context: 'save receipt line items',
            awaitSSEConfirmation: true,
            showErrorToast: false,
          },
        );
        if (afterLines) {
          current = afterLines;
          setReceipt(afterLines);
          setDraftLines(null);
          // The server regenerates the line rows; refresh them in the
          // background (display-only, nothing downstream awaits it).
          void receiptApiService
            .getDetail(budgetId, receiptId)
            .then((d) => {
              setLines(d.lines);
              // The save may have recorded a correction, which moves the
              // answers - so the token has to move with the rows it came with.
              setNameToken(d.nameToken);
              // And the ranking moves with them too: a name typed into the
              // editor is a person confirming that line, so the server stops
              // ranking it. Re-reading the rows without re-reading the hints
              // would leave the "our guess" mark on a line just resolved.
              setScanHintLineNos(toScanHintLineNos(d.scanHints));
            })
            .catch(() => {});
        }
      }
      if (isDirty) {
        const updated = await requestOrThrow(
          (opts) =>
            receiptApiService.updateFields(
              budgetId,
              receiptId,
              {
                mer: merchant || null,
                dt: date || null,
                sub: dollarsToCentsOrNull(subtotal),
                tax: dollarsToCentsOrNull(tax),
                tip: dollarsToCentsOrNull(tip),
                tot: dollarsToCentsOrNull(total),
                ver: current.ver,
              },
              opts,
            ),
          {
            context: 'save receipt review',
            awaitSSEConfirmation: true,
            showErrorToast: false,
          },
        );
        if (updated) {
          current = updated;
          setReceipt(updated);
          // Re-seed from the server row so the form reads clean: a raw entry
          // like "5" versus the server's "5.00" would otherwise leave isDirty
          // true right after a successful save.
          seedFields(updated);
        }
      }
      // Mark-reviewed is the "everything is right" path: the user opened a
      // flagged receipt and saved it WITHOUT changing anything, confirming the
      // parse, so clear needs_review (without marking user_corrected - a
      // confirmed-correct parse stays community-eligible). It must fire ONLY
      // when there was no corrective edit. Once the user edited line items or
      // the money totals, the edit paths above already recomputed needs_review
      // from reconciliation (G4): an edit that leaves the receipt un-summable
      // comes back STILL flagged, and that server verdict is authoritative.
      // Clearing it here would silently defeat the under-parse guard, so we
      // honour the flag the corrective save returned.
      const madeCorrectiveEdit = linesDirty || isDirty;
      if (current.review && !madeCorrectiveEdit) {
        const reviewed = await requestOrThrow(
          (opts) => receiptApiService.markReviewed(budgetId, receiptId, opts),
          {
            context: 'mark receipt reviewed',
            awaitSSEConfirmation: true,
            showErrorToast: false,
          },
        );
        if (reviewed) setReceipt(reviewed);
      }
    }, [
      receipt,
      linesDirty,
      draftLines,
      nameToken,
      isDirty,
      budgetId,
      receiptId,
      merchant,
      date,
      subtotal,
      tax,
      tip,
      total,
      requestOrThrow,
      seedFields,
    ]);

    // patchLine: the unified line-items card's edit controls reach this body's
    // line draft here. Seed the draft from the saved rows on the first edit,
    // merge the one line's patch, and (if the page is still read-only) ask the
    // host to open its edit session so the change gets the undo-arrow / discard
    // contract.
    const patchLine = useCallback(
      (id: string, patch: ReceiptLinePatch) => {
        setDraftLines((prev) => {
          const base = prev ?? lines;
          return base.map((l) => (l.id === id ? { ...l, ...patch } : l));
        });
        if (!editing) onRequestEditing?.();
      },
      [lines, editing, onRequestEditing],
    );

    // reloadProducts: after a scan wrote a product record, re-read what that
    // write can have moved and swap it in place (photo-first capture P10): the
    // rows (a record-supplied name now shows, `scn`), the name token (the
    // resolver's answers moved with it), the ranking (a scanned line is a
    // confirmed line), the records and the photographs (a replaced photo
    // arrives under a new `photoVer`, so it is fetched afresh). The receipt
    // row itself is not re-seeded: the write does not touch it, and the field
    // inputs are the person's. An open line draft is REBASED, not dropped
    // (`rebaseDraftLines`). The two reads start together, exactly as the load
    // starts them, and the records reach the rows before the photographs do.
    const reloadProducts = useCallback(async () => {
      const gen = ++loadGenRef.current;
      const detailRead = receiptApiService.getDetail(budgetId, receiptId);
      const productRead = productRecordService
        .listForReceipt(budgetId, receiptId)
        .catch((): ReceiptLineProductRecord[] => []);
      const [detail, records] = await Promise.all([detailRead, productRead]);
      if (gen !== loadGenRef.current) return;
      const previousSaved = linesRef.current;
      setLines(detail.lines);
      setNameToken(detail.nameToken);
      setScanHintLineNos(toScanHintLineNos(detail.scanHints));
      setProductByLineId(productRecordsByLineId(records, detail.lines));
      setDraftLines((draft) =>
        draft ? rebaseDraftLines(draft, previousSaved, detail.lines) : draft,
      );
      const photoUrls = await productPhotoUrlsByLineId(
        budgetId,
        productRead,
        detail.lines,
      );
      const photoUrlValues = [...new Set(photoUrls.values())];
      if (gen !== loadGenRef.current) {
        photoUrlValues.forEach((u) => URL.revokeObjectURL(u));
        return;
      }
      const replaced = productPhotoUrlsRef.current;
      productPhotoUrlsRef.current = photoUrlValues;
      setPhotoUrlByLineId(photoUrls);
      // Revoked AFTER the new ones are in place, so no row is ever pointed at
      // a URL that has already been freed.
      replaced.forEach((u) => URL.revokeObjectURL(u));
    }, [budgetId, receiptId, setLines]);

    // revert: the host's cancel-editing throws the in-progress edits away by
    // re-seeding every field from the loaded row and dropping the line-edit draft.
    useImperativeHandle(
      ref,
      () => ({
        save: saveFields,
        revert: () => {
          if (receipt) seedFields(receipt);
          setDraftLines(null);
        },
        patchLine,
        reloadProducts,
      }),
      [saveFields, receipt, seedFields, patchLine, reloadProducts],
    );

    // Render nothing while the detail loads. The host page shows ONE centered
    // spinner and gates Save off the not-loaded state this reports via
    // onLoadedChange, so there is never a second spinner stacked under the page's.
    if (!receipt) return null;

    // The effective tax rate rendered right after the amount as "(7.0%)", or null
    // when there is no meaningful rate to show (and the locale is not VAT-inclusive).
    const taxRateHint = allocation.vatInclusive
      ? 'incl.'
      : allocation.effectiveRate !== null
        ? `${formatRate(allocation.effectiveRate)}${
            allocation.isEstimate ? ' est.' : ''
          }`
        : null;

    return (
      <div className="receipt-review">
        {retrying && (
          <AiPigLoader
            message="Scanning your receipt again..."
            testId="receipt-retry-loading"
          />
        )}
        {receipt.pst === 'F' && (
          <>
            <IonNote color="danger" data-testid="parse-failed-note">
              Scan failed{receipt.perr ? `: ${receipt.perr}` : ''}. You can
              retry the scan, or fill the fields in manually.
            </IonNote>
            <IonButton
              size="small"
              fill="outline"
              onClick={() => void handleRetry()}
              data-testid="retry-parse-button"
            >
              Retry Scan
            </IonButton>
          </>
        )}
        <div className="receipt-review__body">
          <div className="receipt-review__media">
            <ReceiptImageViewer urls={imageUrls} />
          </div>
          <div className="receipt-review__form">
            <div className="receipt-fields">
              <div className="receipt-field receipt-field--full">
                <FieldLabel
                  label="Merchant"
                  info="The store or business where you made this purchase. We use it to match the receipt to your transactions."
                  stacked
                />
                {editing ? (
                  <IonInput
                    className="no-underline receipt-field__input"
                    aria-label="Merchant"
                    value={merchant}
                    onIonInput={(e) => setMerchant(e.detail.value ?? '')}
                  />
                ) : (
                  <div
                    className="receipt-field__value"
                    data-testid="merchant-value"
                  >
                    {merchant || 'Unknown merchant'}
                  </div>
                )}
              </div>
              <div className="receipt-field receipt-field--full">
                <FieldLabel
                  label="Date"
                  info="The date printed on the receipt. We use it to file the receipt in the right period and match it to a transaction."
                  stacked
                />
                {editing ? (
                  <IonInput
                    className="no-underline receipt-field__input"
                    type="date"
                    aria-label="Date"
                    value={date}
                    onIonInput={(e) => setDate(e.detail.value ?? '')}
                  />
                ) : (
                  <div
                    className="receipt-field__value"
                    data-testid="date-value"
                  >
                    {receipt.dt
                      ? DateUtils.formatDate(new Date(receipt.dt), dateFormat)
                      : 'No date'}
                  </div>
                )}
              </div>
              <div className="receipt-field">
                <FieldLabel
                  label="Subtotal"
                  info="The total of the items before sales tax and any tip."
                  stacked
                />
                {editing ? (
                  <IonInput
                    className="no-underline receipt-field__input"
                    inputmode="decimal"
                    placeholder="0.00"
                    aria-label="Subtotal"
                    value={subtotal}
                    onIonInput={(e) => setSubtotal(e.detail.value ?? '')}
                  />
                ) : (
                  <div
                    className="receipt-field__value"
                    data-testid="subtotal-value"
                  >
                    {formatCents(receipt.sub, receipt.cur, 'None')}
                  </div>
                )}
              </div>
              <div className="receipt-field">
                <FieldLabel
                  label="Sales Tax"
                  info="The sales tax charged on this receipt. The rate shown next to the amount is what we calculated from the subtotal, so a misread is easy to spot."
                  stacked
                />
                {editing ? (
                  <div className="receipt-field__inputrow">
                    <IonInput
                      className="no-underline receipt-field__input"
                      inputmode="decimal"
                      placeholder="0.00"
                      aria-label="Sales Tax"
                      value={tax}
                      onIonInput={(e) => setTax(e.detail.value ?? '')}
                    />
                    {taxRateHint && (
                      <IonNote
                        className="receipt-field__hint"
                        data-testid="effective-tax-rate"
                      >
                        ({taxRateHint})
                      </IonNote>
                    )}
                  </div>
                ) : (
                  <div className="receipt-field__value" data-testid="tax-value">
                    {formatCents(receipt.tax, receipt.cur, 'None')}
                    {taxRateHint && (
                      <IonNote
                        className="receipt-field__hint receipt-field__hint--inline"
                        data-testid="effective-tax-rate"
                      >
                        ({taxRateHint})
                      </IonNote>
                    )}
                  </div>
                )}
              </div>
              <div className="receipt-field">
                <FieldLabel
                  label="Tip"
                  info="Any tip or gratuity added to the bill."
                  stacked
                />
                {editing ? (
                  <IonInput
                    className="no-underline receipt-field__input"
                    inputmode="decimal"
                    placeholder="0.00"
                    aria-label="Tip"
                    value={tip}
                    onIonInput={(e) => setTip(e.detail.value ?? '')}
                  />
                ) : (
                  <div className="receipt-field__value" data-testid="tip-value">
                    {formatCents(receipt.tip, receipt.cur, 'None')}
                  </div>
                )}
              </div>
              <div className="receipt-field">
                <FieldLabel
                  label="Total"
                  info="The final amount you paid, including sales tax and tip."
                  stacked
                />
                {editing ? (
                  <IonInput
                    className="no-underline receipt-field__input"
                    inputmode="decimal"
                    placeholder="0.00"
                    aria-label="Total"
                    value={total}
                    onIonInput={(e) => setTotal(e.detail.value ?? '')}
                  />
                ) : (
                  <div
                    className="receipt-field__value"
                    data-testid="total-value"
                  >
                    {formatCents(receipt.tot, receipt.cur, 'None')}
                  </div>
                )}
              </div>
            </div>
            {/* No line-items UI lives here in ANY mode now: the unified
                ReceiptLineItemsCard in the association column is the SOLE
                line-items surface (Track 3 fold, DF1/DF2). Its edit controls
                reach this body's line draft through the page's `onEditLine`
                -> `patchLine`. */}
            <ReceiptLinkSection
              receipt={receipt}
              editing={editing}
              onChanged={setReceipt}
            />
            <RefundLinkSection
              receipt={receipt}
              budgetId={budgetId}
              editing={editing}
              onChanged={setReceipt}
            />
          </div>
        </div>
      </div>
    );
  },
);

ReceiptReviewContent.displayName = 'ReceiptReviewContent';

export default ReceiptReviewContent;
