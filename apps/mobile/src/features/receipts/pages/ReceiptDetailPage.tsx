/**
 * Receipt detail page (receipt itemized-association plan, D7 / slice 5a).
 *
 * A full page replaces the cramped review dialog: the receipt opens on its own
 * deep-linkable route with an EBToolbar header (Back + Save). The review/edit
 * body is the shared `ReceiptReviewContent` (image, editable fields, itemize,
 * link/refund, retry); below it sits `ReceiptAssociation` (the event-grouped
 * itemized split + needs-mapping section).
 *
 * The page opens read-only and owns ONE edit mode for everything on it: the
 * toolbar pencil enables the receipt fields' inputs AND the split card's
 * controls (checkboxes, map/move pickers, AI suggest, event re-targeting);
 * the toolbar undo arrow cancels (reverting un-saved edits and un-posted
 * split state).
 * Scan a product sits in the same toolbar and is deliberately NOT gated on
 * edit mode (R9): reading a package changes nothing on the receipt until the
 * user acts on it, and making a shopper enter an edit session to hold a box
 * up to the camera is the friction the barcode milestone exists to remove. It
 * opens ONE photo-first camera that stays open across every package
 * (`useReceiptCapture.scanBarcodes`; photo, the read, then the barcode saves,
 * D1), and is offered only where that session can actually run (the web
 * camera; a native build ships no scanner). It ATTACHES what it reads: a
 * barcode the receipt printed the code for lands on that line with no
 * question asked, and everything else queues for the scan-target picker
 * ("which item did you scan?", led by the name the person confirmed in the
 * camera), which is the common path because five of the six sampled chains
 * print no product code at all. It was a read-only check that threw every
 * barcode away, which named an action with no per-line control to find and
 * asked the shopper to pick the line BEFORE scanning; a shopper is holding a
 * package, so the scan comes first. The card's arm-then-tap **Scan an item**
 * and the item details dialog's **Scan again** run the SAME session with the
 * row pre-resolved (P12, P14, D11), and every write that follows goes through
 * ONE path (`handleScanResolved`): the Keep / Use package name prompt where a
 * typed name would otherwise be overwritten (P9, D8), the capture riding the
 * first write of a fan-out only (D5), then the in-place refresh of the rows,
 * the records and the photographs (P10).
 * Delete sits last in the toolbar, usable from the read-only view and
 * disabled while editing (deleting never competes with an edit session); the
 * single toolbar Save persists the field edits, any drafted line-item edits
 * (the inline line-items editor is a draft editor with no save of its own),
 * any drafted
 * mapping picks (map/move/bulk/AI picks are drafts too - nothing writes until
 * Save), AND posts the itemized split together, then STAYS on the page so the
 * user sees it land as "Added to
 * budget", dropping back to read-only. Save is gated until every product is
 * mapped (the split is ready). A parse-failed receipt auto-enters edit mode
 * (its fields must be typed in). Back is guarded: leaving with unsaved field
 * edits, or with split changes made this session that are postable but not
 * posted, prompts a discard confirm (mirroring the StandardModalLayout
 * "Discard Changes?" flow). Auto-persisted mapping rules and an untouched
 * auto-mapped receipt do NOT count as unsaved changes.
 */

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useLocation, useParams } from 'react-router';
import {
  IonContent,
  IonHeader,
  IonPage,
  IonSpinner,
  useIonAlert,
} from '@ionic/react';
import {
  arrowUndoOutline,
  barcodeOutline,
  chevronBackOutline,
  saveOutline,
} from 'ionicons/icons';
import { EBToolbar, type EBToolbarItem } from '@/core/components/EBToolbar';
import { IconButton } from '@/core/components/IconButton';
import { useNavigation } from '@/core/hooks/useNavigation';
import { useAppToast } from '@/core/hooks/useAppToast';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { useSetAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import ReceiptReviewContent, {
  type ReceiptReviewContentHandle,
} from '../components/ReceiptReviewContent';
import ReceiptAssociation, {
  type ReceiptAssociationHandle,
  type AssociationCommitState,
} from '../components/ReceiptAssociation';
import {
  type ReceiptLineItemsView,
  type ReceiptLinePatch,
  type ReceiptLineItemsScan,
  type ReceiptLineScanTarget,
} from '../components/ReceiptLineItemsCard';
import ReceiptDeleteDialog from '../components/ReceiptDeleteDialog';
import ReceiptScanTargetDialog from '../components/ReceiptScanTargetDialog';
import {
  collapseMembers,
  receiptRows,
  resolveScan,
  type GroupMemberEntry,
} from '../utils/collapseReceiptLines';
import { useReceiptCapture } from '../hooks/useReceiptCapture';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import { receiptApiService } from '../services/ReceiptApiService';
import { productRecordService } from '../services/productRecord.service';
import type { CapturedPackage } from '../components/ReceiptCameraModal';
import type { ProductCapture } from '@my-eb-app/shared/schemas/budget-tracker';
import '../receipts.scss';

interface RouteParams {
  budgetId: string;
  receiptId: string;
}

/**
 * How long the toolbar scan session's report stays up. Longer than the toast
 * default, because the message has a second sentence and that sentence is the
 * part that stops a shopper believing the scan was recorded.
 */
const SCAN_ITEMS_TOAST_MS = 5000;

/**
 * A picked row whose printed code names a DIFFERENT trade item takes nothing.
 * The scanned barcode is verified and the printed one is not (B1), but a
 * disagreement still means one of the two is about another product, and
 * guessing which would write a false verified fact. Same words the card's own
 * indicated-tap flow shows.
 */
const SCAN_MISMATCH_MESSAGE =
  'That barcode is not the code printed on this line, so nothing was attached.';

/**
 * The write landed and the rows could not be re-read (P10). The record is
 * saved; only the screen is behind, and reopening the receipt reads it fresh.
 */
const SCAN_REFRESH_FAILED_MESSAGE =
  'The scan was saved, but this receipt could not be refreshed. Reopen it to see the change.';

/**
 * A barcode the toolbar session read that no printed code placed, waiting in
 * the picker's queue with the name the person confirmed for it in the camera
 * (null for a Barcode only package), which is what leads the picker (P9).
 */
interface UnplacedPackage {
  gtin: string;
  nm: string | null;
}

/** A name with something in it, trimmed; undefined for blank or absent. */
function usableName(name: string | null | undefined): string | undefined {
  const trimmed = name?.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * A toolbar slot while its action is in flight: the icon gives way to a
 * spinner. Rendered through the item's `render` so the slot stays visibly
 * active where a greyed-out icon alone gave no sign work was underway (the
 * save's commit chain, a scan's photograph uploading).
 */
function toolbarSpinner(label: string, testId: string): React.ReactNode {
  return (
    <span
      className="receipt-detail__toolbar-spinner"
      role="status"
      aria-label={label}
      data-testid={testId}
    >
      <IonSpinner name="crescent" />
    </span>
  );
}

const INITIAL_ASSOC: AssociationCommitState = {
  itemized: false,
  unmappedCount: 0,
  canCommit: false,
  dirty: false,
  hasDrafts: false,
  posted: false,
  resolvedPostings: false,
  reason: null,
};

const ReceiptDetailPage: React.FC = () => {
  const { budgetId, receiptId } = useParams<RouteParams>();
  const { search } = useLocation();
  const { goBack } = useNavigation();
  const setConfig = useSetAppHeaderConfig();
  const { presentSuccess, presentError, presentInfo } = useAppToast();
  const { request, requestOrThrow } = useApiRequest();
  const [presentAlert] = useIonAlert();
  // The Keep / Use package name question has its OWN alert hook. `useIonAlert`
  // silently no-ops a `present` while an alert from the same hook is still
  // open, and the promise below settles only from the alert's handlers: on the
  // shared hook a discard prompt left open would leave a scan's write waiting
  // forever. Two hooks, two overlays, no way for one to swallow the other.
  const [presentNameAlert] = useIonAlert();
  const { scanBarcodes, canScan } = useReceiptCapture();

  // Slice 8 (D5): when opened from inside an event, the event rides the URL as
  // ?evSch=&evPos= so the association pre-selects it as the target for the
  // receipt's products. Absent / malformed -> no pre-target (the default flow).
  const targetEvent = useMemo<
    { schId: string; pos: number } | undefined
  >(() => {
    const params = new URLSearchParams(search);
    const schId = params.get('evSch');
    const posStr = params.get('evPos');
    if (!schId || posStr === null) return undefined;
    const pos = Number(posStr);
    return Number.isInteger(pos) ? { schId, pos } : undefined;
  }, [search]);

  const contentRef = useRef<ReceiptReviewContentHandle>(null);
  const assocRef = useRef<ReceiptAssociationHandle>(null);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  // The page-wide edit mode: read-only until the toolbar pencil turns it on.
  // It enables the fields' inputs AND the split card's controls together; Save
  // (or the toolbar undo arrow) drops back to read-only. Reset per receipt.
  const [editing, setEditing] = useState(false);
  // Uncommitted work, reported up by the two children: edited fields and the
  // split's commit-readiness. Together they drive Save enablement + the guard.
  const [fieldsDirty, setFieldsDirty] = useState(false);
  const [assoc, setAssoc] = useState<AssociationCommitState>(INITIAL_ASSOC);
  // Whether the receipt still carries the parse's needs-review flag. It keeps
  // Save offered even with nothing else to persist: saving an untouched
  // needs-review receipt IS the review ("everything is right"), and clears
  // the flag (and the Receipts page's yellow review chip) via the save.
  const [needsReview, setNeedsReview] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  // Packages this session read that no printed code matched, waiting for the
  // user to say which row each belongs to. A QUEUE, not one value: a session
  // can read a whole bagful, and the picker walks them one at a time.
  const [unplaced, setUnplaced] = useState<UnplacedPackage[]>([]);
  // True while a scan session is under way: the camera on screen and, for the
  // toolbar's session, the writes its matched packages trigger up to the
  // picker being handed the rest. Held for the WHOLE session rather than the
  // camera alone so no second session can open over one that is still writing
  // (a second session's captures and picker queue would otherwise land on top
  // of the first's).
  const [scanning, setScanning] = useState(false);
  // How many scan writes are in flight. A COUNT, not a flag: the picker asks
  // its next question while the previous answer's write is still uploading,
  // so two writes can overlap, and a flag the first one clears would report
  // "idle" with the second still running.
  const [scanWrites, setScanWrites] = useState(0);
  // ONE definition of "a scan is in flight" for the page: the toolbar's slot
  // and the card's controls wait on it together, so neither can start a
  // session on top of an unfinished one.
  const scanBusy = scanning || scanWrites > 0;
  // The effective line items the review body reports up (Track 3 D7 state
  // lift), handed to the association column's unified line-items card so it
  // can join them with the proposal's mapping state.
  const [lineItems, setLineItems] = useState<ReceiptLineItemsView | null>(null);

  // A new receipt on a reused page instance starts read-only again. Skip the
  // initial mount (functional-updater bail-out is not enough here): this effect
  // runs AFTER the children's, so an unconditional reset would clobber the
  // parse-failed auto-edit that a child reports during mount.
  const prevReceiptIdRef = useRef(receiptId);
  useEffect(() => {
    if (prevReceiptIdRef.current !== receiptId) {
      prevReceiptIdRef.current = receiptId;
      setEditing(false);
    }
  }, [receiptId]);

  // A parse-failed receipt has nothing to read: auto-enter edit mode so manual
  // entry is not an extra tap away.
  const handleParseFailedChange = useCallback((failed: boolean) => {
    if (failed) setEditing(true);
  }, []);

  // A line-items card edit made while the page is read-only pulls the page into
  // its single edit session so the draft is cancelable (undo arrow) and guarded
  // (discard prompt) like every other draft.
  const handleRequestEditing = useCallback(() => setEditing(true), []);

  // The unified line-items card (rendered by the association) edits a line's
  // name/price/deductible through here: forward it to the review body, which
  // owns the line draft and rides the toolbar Save (Track 3 fold, DF3).
  const handleEditLine = useCallback((id: string, patch: ReceiptLinePatch) => {
    contentRef.current?.patchLine(id, patch);
  }, []);

  useEffect(() => {
    setConfig({
      featureName: 'Receipts',
      contextName: editing ? 'Edit Receipt' : 'Review Receipt',
    });
    return () => setConfig({});
  }, [setConfig, editing]);

  // The single commit: persist field edits, then post (or re-post) the split to
  // the budget. Stays on the page so the user sees it settle as "Added to budget".
  const handleSave = useCallback(async () => {
    // Read BEFORE the commit: a re-post of an already-posted receipt (e.g. the
    // user only moved some products to another Item) is an update, not a first
    // add - the toast must not claim the receipt was just "added".
    const wasPosted = assoc.posted;
    // Saving line-item edits regenerates the receipt's line rows server-side
    // (new ids), which stales the split proposal's line-id -> Item join, so the
    // mapped "-> Item" badges would all disappear (rows reading as unmapped)
    // until a manual refresh.
    const editedFields = fieldsDirty;
    setSaving(true);
    try {
      // Unconditional: save() no-ops each of its steps when clean, and on a
      // needs-review receipt with nothing else to persist it still marks the
      // review saved (clearing the flag).
      await contentRef.current?.save();
      const posted = (await assocRef.current?.commit()) ?? false;
      // commit() only refetches the proposal when it actually posts or persists
      // a mapping; a plain line edit (e.g. toggling Ded) leaves it stale against
      // the regenerated line ids, so refresh explicitly to keep the mapped
      // "-> Item" badges from disappearing (rows reading as unmapped).
      if (editedFields) assocRef.current?.refresh();
      presentSuccess(
        posted
          ? wasPosted
            ? 'Budget updated.'
            : 'Receipt added to your budget.'
          : 'Receipt saved.',
      );
      // Everything landed: drop back to read-only. A failure stays in edit
      // mode so the user's changes remain on screen for a retry.
      setEditing(false);
    } catch (e) {
      presentError(
        e instanceof Error ? e.message : 'Could not save the receipt',
      );
    } finally {
      setSaving(false);
    }
  }, [assoc.posted, fieldsDirty, presentSuccess, presentError]);

  // Save is offered once loaded and enabled whenever there is ANYTHING to
  // persist: edited fields (which include drafted line-item and rename
  // edits), drafted mapping picks (savable even while the split is not
  // postable yet, so partial mapping progress is never trapped), a postable
  // split, or an un-reviewed receipt (saving it as-is marks it reviewed).
  const canSave =
    !saving &&
    (fieldsDirty || assoc.hasDrafts || assoc.canCommit || needsReview);

  // Anything the user would ACTUALLY lose by leaving now: edited fields (incl.
  // line drafts), drafted mapping picks, or split changes they made this
  // session that are ready to post but not posted. Deliberately narrower than
  // "anything at all": `assoc.canCommit` alone is an untouched receipt whose
  // products auto-mapped on open; prompting "discard changes?" there claimed
  // changes the user never made, so opening a receipt and pressing Back stays
  // silent.
  const hasUnsavedChanges =
    fieldsDirty || assoc.hasDrafts || (assoc.dirty && assoc.canCommit);

  // The ONE discard prompt: Back and the toolbar undo arrow throw away the
  // same unsaved work (field edits, drafted mapping picks, unposted split
  // changes), so they must warn identically. Resolves true when there is
  // nothing to lose or the user confirms the discard.
  const confirmDiscard = useCallback(async (): Promise<boolean> => {
    if (!hasUnsavedChanges) return true;
    return new Promise<boolean>((resolve) => {
      presentAlert({
        header: 'Discard Changes?',
        message:
          'You have unsaved changes. Are you sure you want to discard them?',
        buttons: [
          { text: 'Cancel', role: 'cancel', handler: () => resolve(false) },
          {
            text: 'Discard',
            role: 'destructive',
            handler: () => resolve(true),
          },
        ],
      });
    });
  }, [hasUnsavedChanges, presentAlert]);

  // The toolbar undo arrow: throw away un-saved edits (fields re-seed from the
  // loaded row, the split drops un-posted re-targets/selection) and leave edit
  // mode. Guarded by the same discard prompt as Back: a moved product or an
  // edited field is real work, and cancel must never destroy it silently.
  const handleCancelEdit = useCallback(async () => {
    if (!(await confirmDiscard())) return;
    contentRef.current?.revert();
    assocRef.current?.reset();
    setEditing(false);
  }, [confirmDiscard]);

  /**
   * The captures scan sessions took and no write has consumed yet, by GTIN
   * (photo-first capture C.2). A package the session photographed carries its
   * capture (the photograph, the held read and the confirmed values); a
   * Barcode only package carries none and writes decode-only. A write takes
   * its GTIN's capture out of the map as it starts (`handleScanResolved`).
   *
   * A ref rather than state because nothing renders from it and both ends of
   * its life are inside ONE user gesture: the session that fills it is awaited
   * by the card, which hands the resolved barcode straight back to the write
   * below. Rendering from it would only invite a re-render mid-session.
   */
  const scanCapturesRef = useRef<Map<string, ProductCapture>>(new Map());

  /**
   * Keep each package's capture where the write finds it. PER GTIN, never the
   * whole map: a session owns the packages IT read (a package photographed
   * again takes the newer capture; a package read Barcode only this time
   * drops an older capture of it, since this write must not carry a
   * photograph and a held read the person did not take this time), and leaves
   * every other GTIN alone. Replacing the map wholesale would let a later
   * session evict the captures a still-running fan-out, or a picker queue
   * still open, is waiting to write, and those writes would then land
   * barcode-only with the confirmed name and the photograph silently gone.
   */
  const keepCaptures = useCallback((packages: readonly CapturedPackage[]) => {
    for (const { gtin, capture } of packages) {
      if (capture) scanCapturesRef.current.set(gtin, capture);
      else scanCapturesRef.current.delete(gtin);
    }
  }, []);

  /**
   * The card's scan session (B.4's `onScan`; photo-first capture P12, P14):
   * open ONE photo-first camera in this budget FOR the row that was indicated
   * (or asked to Scan again), and hand back the verified GTINs. Which LINES
   * those resolve to is the card's, through `resolveScan`.
   *
   * `target.expectedGtin` is the barcode the row's product record holds, when
   * it has one: the session then refuses any other barcode in the camera
   * ("That barcode is not this product's. Nothing was changed.") and this
   * page writes none either, so a Scan again on a known product can only ever
   * replace THAT product's photo and facts (D3), never re-pair the row. The
   * filter here is the page's own guarantee of that, not a repeat of the
   * camera's: what reaches a write is decided where the write is.
   */
  const handleScan = useCallback(
    async ({
      expectedGtin,
    }: ReceiptLineScanTarget): Promise<readonly string[]> => {
      setScanning(true);
      try {
        const packages = await scanBarcodes(
          expectedGtin === undefined
            ? { budgetId }
            : { budgetId, expectedGtin },
        );
        const accepted =
          expectedGtin === undefined
            ? packages
            : packages.filter((p) => p.gtin === expectedGtin);
        keepCaptures(accepted);
        return accepted.map((p) => p.gtin);
      } finally {
        setScanning(false);
      }
    },
    [scanBarcodes, budgetId, keepCaptures],
  );

  /**
   * P9's ONE prompt, asked only when a write would otherwise overwrite a name
   * the person typed for this line: "You named this line X. Keep it, or use
   * the package name Y?" Resolves true for Use package name (the write carries
   * `replaceLineName: true` and the server withdraws the typed name in the
   * same transaction, P6) and false for Keep (the record is written, the row's
   * name is left; D8: a typed name is never overwritten without asking). No
   * backdrop dismissal: the held read behind the capture is single-use and
   * expiring (D5), so the question is answered one way or the other rather
   * than left hanging; a dismissal by any other route reads as Keep, the
   * answer that changes nothing the person did.
   */
  const confirmPackageName = useCallback(
    (typedName: string, packageName: string): Promise<boolean> =>
      new Promise<boolean>((resolve) => {
        let settled = false;
        const settle = (usePackageName: boolean) => {
          if (settled) return;
          settled = true;
          resolve(usePackageName);
        };
        presentNameAlert({
          header: 'Which name?',
          message: `You named this line "${typedName}". Keep it, or use the package name "${packageName}"?`,
          backdropDismiss: false,
          buttons: [
            { text: 'Keep', role: 'cancel', handler: () => settle(false) },
            { text: 'Use package name', handler: () => settle(true) },
          ],
          onDidDismiss: () => settle(false),
        });
      }),
    [presentNameAlert],
  );

  /**
   * Write what the scan resolved: one product record per line the collapsed
   * entry stands for (B15). THE ONE WRITE PATH for every way a barcode finds
   * its line: the toolbar's printed-code match, the picker's answer, the
   * card's armed tap and the dialog's Scan again all end here.
   *
   * SEQUENTIALLY, AND THE CAPTURE RIDES ONLY THE FIRST. The bytes are the
   * same picture of the same trade item for every line in the group, and the
   * held read is single-use (D5): sending the capture once is the difference
   * between a shopper on a phone uploading a photograph and uploading it four
   * times, and the only way the second write is not refused for a read the
   * first one consumed. The second write finds the row the first one made and
   * inherits from it, which is the same mechanism that lets a household member
   * inherit a photograph they never took. A failed first write STOPS the
   * fan-out (the loop throws out of `request`), so the barcode-only writes
   * behind it never run against a record that was not made.
   *
   * BEFORE THE WRITE, THE NAME QUESTION (P9): the entry's FIRST line drives it
   * (an entry's lines share one display name by construction). A line the
   * person named on this receipt or an earlier one (`rem`) whose name differs
   * from the name confirmed in the camera asks Keep / Use package name; a line
   * never renamed, a matching name, or a capture with no confirmed name asks
   * nothing.
   *
   * AFTER IT, THE REFRESH (P10): the review body re-reads the rows, the name
   * token, the records and the photographs in place, so the row shows the
   * name and the photo the scan just established without leaving the page.
   *
   * No `awaitSSEConfirmation`: a product record broadcasts no SSE event, and
   * asking for a confirmation that cannot arrive would spend the timeout on
   * every scan.
   */
  const handleScanResolved = useCallback(
    async (gtin: string, lineIds: readonly string[]): Promise<void> => {
      const byId = new Map((lineItems?.lines ?? []).map((l) => [l.id, l]));
      const resolvedLines = lineIds
        .map((id) => byId.get(id))
        .filter((l): l is NonNullable<typeof l> => l !== undefined);
      if (resolvedLines.length === 0) return;
      const capture = scanCapturesRef.current.get(gtin);
      scanCapturesRef.current.delete(gtin);
      setScanWrites((n) => n + 1);
      try {
        const first = resolvedLines[0];
        const packageName = usableName(capture?.nm);
        const typedName = first.rem === true ? usableName(first.nm) : undefined;
        const replaceLineName =
          packageName !== undefined &&
          typedName !== undefined &&
          typedName !== packageName
            ? await confirmPackageName(typedName, packageName)
            : false;
        const written = await request(
          async (opts) => {
            for (const [index, line] of resolvedLines.entries()) {
              await productRecordService.recordScannedProduct(
                budgetId,
                receiptId,
                line.line,
                {
                  gtin,
                  gtinSrc: 'decoder_verified',
                  ...(index === 0 && capture ? { capture } : {}),
                  // On EVERY write of the fan-out, not only the first: the
                  // answer withdraws the typed name under each key a line
                  // prints, and two lines of one entry can print two labels
                  // that were both named the same way. Withdrawing one and
                  // not the other would split the row the person answered
                  // for.
                  ...(replaceLineName ? { replaceLineName: true } : {}),
                },
                opts,
              );
            }
          },
          {
            context: 'record the scanned product',
            successMessage:
              resolvedLines.length === 1
                ? 'Barcode attached to this line.'
                : `Barcode attached to ${resolvedLines.length} lines.`,
          },
        );
        if (written.ok) {
          try {
            await contentRef.current?.reloadProducts();
          } catch {
            presentError(SCAN_REFRESH_FAILED_MESSAGE);
          }
        }
      } finally {
        setScanWrites((n) => n - 1);
      }
    },
    [budgetId, receiptId, lineItems, request, confirmPackageName, presentError],
  );

  /**
   * Handed to the association column, which passes it to the line-items card.
   * Absent while the receipt is still loading, so the card renders exactly as
   * it did before there was anything to scan against.
   */
  const scan = useMemo<ReceiptLineItemsScan | undefined>(
    () =>
      canScan && lineItems
        ? {
            onScan: handleScan,
            onResolved: (gtin, lineIds) =>
              void handleScanResolved(gtin, lineIds),
            busy: scanBusy,
          }
        : undefined,
    [canScan, lineItems, handleScan, handleScanResolved, scanBusy],
  );

  /**
   * Open the scan session from the TOOLBAR, and ATTACH what it reads.
   *
   * This used to be a read-only check that threw every barcode away and
   * toasted "use Scan an item on a line to record it", which named an action
   * with no per-line control to find and asked the shopper to pick the line
   * BEFORE scanning. A shopper is holding a package: the scan comes first and
   * the line comes after.
   *
   * TWO WAYS A BARCODE FINDS ITS LINE, in this order:
   *
   *  1. The receipt printed the code. `resolveScan` with no indicated row
   *     matches the barcode against the printed codes and attaches with no
   *     question asked. Free and exact - but rare: five of the six sampled
   *     chains print no product code at all.
   *  2. Nothing matched, so ASK. Every unmatched package queues for the
   *     picker, which lists the receipt's own product rows under the name the
   *     person confirmed for the package (P9), so a shopper matches a name to
   *     a row rather than a barcode to a row.
   *
   * The session's captures ride `scanCapturesRef`, the same way the card's
   * flow leaves them for `handleScanResolved` to pick up - including for a
   * barcode the user places minutes later through the picker. The matched
   * packages are written ONE AT A TIME (each write may ask P9's question, and
   * each refreshes the rows), so two prompts never stack.
   *
   * `scanning` is held from the camera opening to the picker being handed
   * the rest, not for the camera alone: the writes can take seconds on a
   * phone (a photograph is uploading), the toolbar is back on screen for all
   * of them, and a session opened over them would read on top of captures
   * these writes still own. What the picker cannot place is APPENDED to the
   * queue rather than replacing it, for the same reason: a question already
   * waiting is never dropped by a later session's.
   */
  const handleScanItems = useCallback(async () => {
    if (!lineItems) return;
    setScanning(true);
    try {
      const packages = await scanBarcodes({ budgetId });
      if (packages.length === 0) return;
      keepCaptures(packages);
      const { productGroups, lineById } = receiptRows(lineItems.lines);
      const queue: UnplacedPackage[] = [];
      for (const { gtin, capture } of packages) {
        const resolved = resolveScan(productGroups, lineById, gtin);
        if (resolved) {
          await handleScanResolved(gtin, resolved.ids);
        } else if (!queue.some((q) => q.gtin === gtin)) {
          // Deduplicated: one session that read the same package twice is one
          // question, not two identical ones in a row.
          queue.push({ gtin, nm: capture?.nm ?? null });
        }
      }
      if (queue.length > 0) {
        setUnplaced((waiting) => [
          ...waiting,
          ...queue.filter((q) => !waiting.some((w) => w.gtin === q.gtin)),
        ]);
      }
    } finally {
      setScanning(false);
    }
  }, [lineItems, scanBarcodes, budgetId, keepCaptures, handleScanResolved]);

  /**
   * Attach the barcode the picker is asking about to the row the user chose.
   *
   * It goes back through `resolveScan` WITH the chosen row rather than writing
   * the row's ids directly, so a pick meets the same rule an indicated tap
   * does: a row whose printed code names a different trade item takes nothing
   * (B1), and the fan-out reaches that member entry's lines only, never the
   * whole canonical group's (B15).
   */
  const handleScanTargetPicked = useCallback(
    (entry: GroupMemberEntry) => {
      const gtin = unplaced[0]?.gtin;
      if (!(gtin && lineItems)) return;
      const { productGroups, lineById } = receiptRows(lineItems.lines);
      const resolved = resolveScan(productGroups, lineById, gtin, entry.key);
      if (resolved) void handleScanResolved(gtin, resolved.ids);
      else presentInfo(SCAN_MISMATCH_MESSAGE, SCAN_ITEMS_TOAST_MS);
      setUnplaced((queue) => queue.slice(1));
    },
    [unplaced, lineItems, handleScanResolved, presentInfo],
  );

  /** The rows the picker offers: the card's own product rows, in its order. */
  const scanTargetEntries = useMemo<GroupMemberEntry[]>(
    () =>
      lineItems
        ? receiptRows(lineItems.lines).productGroups.flatMap((g) =>
            collapseMembers(g.lines),
          )
        : [],
    [lineItems],
  );

  const handleBack = useCallback(async () => {
    if (saving) return;
    if (!(await confirmDiscard())) return;
    goBack();
  }, [saving, confirmDiscard, goBack]);

  // Delete the receipt. keepTransactions chooses whether its posted budget
  // transactions survive (balance unchanged) or are reversed (balance restored).
  // requestOrThrow toasts + throws on failure so the dialog re-enables; on success
  // we leave the page back to the list.
  const handleDelete = useCallback(
    async (keepTransactions: boolean) => {
      await requestOrThrow(
        (opts) =>
          receiptApiService.delete(budgetId, receiptId, {
            ...opts,
            keepTransactions,
          }),
        {
          context: 'delete receipt',
          successMessage: 'Receipt deleted',
          awaitSSEConfirmation: true,
        },
      );
      goBack();
    },
    [budgetId, receiptId, requestOrThrow, goBack],
  );

  const toolbarActions = useMemo<EBToolbarItem[]>(
    () =>
      loaded
        ? [
            // The pencil turns on the page-wide edit mode; while editing, the
            // same slot becomes an UNDO arrow (cancel = revert the drafts).
            // Deliberately not an X: next to the trash icon an X reads as
            // another destructive/delete action, and undo matches the History
            // toolbar's revert affordance.
            editing
              ? {
                  id: 'cancel-edit',
                  icon: arrowUndoOutline,
                  label: 'Cancel editing',
                  testId: 'receipt-detail-cancel-edit',
                  disabled: saving,
                  onClick: () => void handleCancelEdit(),
                }
              : {
                  id: 'edit',
                  // The same pencil the planner toolbar's Edit uses, so the
                  // action reads identically across the app.
                  icon: '/assets/icons/pencil.svg',
                  label: 'Edit receipt',
                  testId: 'receipt-detail-edit',
                  disabled: saving,
                  onClick: () => setEditing(true),
                },
            // While saving, the icon slot becomes a spinner: the commit chain
            // (map -> confirm -> refetch) can run for several seconds, and a
            // greyed-out toolbar alone gave no sign work was underway, even
            // though every toolbar action is disabled during the save.
            saving
              ? {
                  id: 'save',
                  label: 'Saving',
                  render: () =>
                    toolbarSpinner('Saving', 'receipt-detail-saving'),
                }
              : {
                  id: 'save',
                  icon: saveOutline,
                  label: 'Save',
                  testId: 'receipt-detail-save',
                  disabled: !canSave,
                  onClick: () => void handleSave(),
                },
            // Scan a product: reachable from the READ-ONLY view (R9). It is
            // not disabled by `editing` either - a scan is not an edit, and
            // it is equally useful while the fields are open. Absent where no
            // scan session can run (native, or no camera provider). While a
            // scan is in flight (the camera, or the writes and refresh behind
            // one, which can run for seconds with the toolbar back on screen)
            // the slot is a spinner, the same as Save's: there is no action
            // to re-tap, so no second session can open over the first, and
            // the slot says work is underway rather than reading as an action
            // that did nothing.
            ...(canScan
              ? [
                  scanBusy
                    ? {
                        id: 'scan-items',
                        label: 'Scan in progress',
                        render: () =>
                          toolbarSpinner(
                            'Scan in progress',
                            'receipt-detail-scan-busy',
                          ),
                      }
                    : {
                        id: 'scan-items',
                        icon: barcodeOutline,
                        label: 'Scan a product',
                        testId: 'receipt-detail-scan-items',
                        disabled: saving,
                        onClick: () => void handleScanItems(),
                      },
                ]
              : []),
            // Delete sits LAST (far right), always visible: usable from the
            // read-only view (deleting needs no edit mode), disabled while
            // editing so the destructive action never competes with an
            // in-progress edit session.
            {
              id: 'delete',
              icon: 'Trash',
              isLucideIcon: true,
              label: 'Delete receipt',
              testId: 'receipt-detail-delete',
              disabled: saving || editing,
              onClick: () => setShowDelete(true),
            },
          ]
        : [],
    [
      loaded,
      canSave,
      saving,
      editing,
      canScan,
      scanBusy,
      handleCancelEdit,
      handleSave,
      handleScanItems,
    ],
  );

  return (
    <IonPage>
      <IonHeader className="ion-no-border">
        <EBToolbar
          testId="receipt-detail-toolbar"
          disableOverflow
          leftContent={
            <IconButton
              ionIcon={chevronBackOutline}
              ariaLabel="Back to receipts"
              onClick={() => void handleBack()}
            />
          }
          rightItems={toolbarActions}
        />
      </IonHeader>
      <IonContent>
        <div className="receipt-detail">
          <ReceiptReviewContent
            ref={contentRef}
            key={receiptId}
            budgetId={budgetId}
            receiptId={receiptId}
            editing={editing}
            onDone={goBack}
            onLoadedChange={setLoaded}
            onDirtyChange={setFieldsDirty}
            onParseFailedChange={handleParseFailedChange}
            onNeedsReviewChange={setNeedsReview}
            onRequestEditing={handleRequestEditing}
            onLineItemsViewChange={setLineItems}
          />
          <ReceiptAssociation
            ref={assocRef}
            key={`assoc-${receiptId}`}
            budgetId={budgetId}
            receiptId={receiptId}
            editing={editing}
            targetEvent={targetEvent}
            onStateChange={setAssoc}
            lineItems={lineItems}
            onEditLine={handleEditLine}
            scan={scan}
          />
        </div>
        {/* One centered spinner for the whole page while the receipt loads (the
            HistoryPage pattern). The two body sections render nothing until then,
            so there is never a second spinner. Sits below the toolbar so Back
            stays reachable during the load. */}
        {!loaded && (
          <div
            className="receipt-detail__loading"
            data-testid="receipt-detail-loading"
          >
            <DelayedSpinner delay={0} />
          </div>
        )}
      </IonContent>
      <ReceiptDeleteDialog
        isOpen={showDelete}
        onClose={() => setShowDelete(false)}
        posted={assoc.posted}
        onConfirm={handleDelete}
      />
      {/* Asks WHICH row, for each package the printed codes could not place,
          under the name the person confirmed for it. Skipping drops that one
          package and moves on; closing abandons the whole queue. */}
      {unplaced.length > 0 && (
        <ReceiptScanTargetDialog
          isOpen
          gtin={unplaced[0]!.gtin}
          productName={unplaced[0]!.nm}
          remaining={unplaced.length}
          entries={scanTargetEntries}
          cur={lineItems?.cur}
          onSelect={handleScanTargetPicked}
          onSkip={() => setUnplaced((queue) => queue.slice(1))}
          onClose={() => setUnplaced([])}
        />
      )}
    </IonPage>
  );
};

export default ReceiptDetailPage;
