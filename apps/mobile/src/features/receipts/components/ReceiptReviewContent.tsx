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
 * The card's line edits (via `patchLine`) and the Clarify/Rename dialog are
 * draft editors: their edits report back here (the line draft / the name-draft
 * map) and persist with everything else on the host's save (clarify first,
 * then lines, then fields, each step advancing the receipt version; an
 * untouched needs-review receipt is marked reviewed last). `revert()` on the
 * imperative handle throws the in-progress edits away (re-seeds the fields,
 * drops both drafts) for the host's cancel. A parse-failed receipt reports
 * itself via `onParseFailedChange` so the host can auto-enter edit mode (the
 * fields must be typed in).
 */

import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useState,
} from 'react';
import { IonButton, IonInput, IonNote } from '@ionic/react';
import FieldLabel from '@/core/components/FieldLabel';
import AiPigLoader from '@/core/components/AiPigLoader';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { useAppToast } from '@/core/hooks/useAppToast';
import type {
  Receipt,
  ReceiptLineItem,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { receiptApiService } from '../services/ReceiptApiService';
import {
  markClarifyPrompted,
  wasClarifyPrompted,
} from '../utils/clarifyPromptRegistry';
import { computeTaxAllocation, formatRate } from '../utils/taxAllocation';
import { formatCents } from '../utils/receiptMoney';
import { isUnclearLine } from '../utils/receiptLines';
import type {
  ReceiptLineItemsView,
  ReceiptLinePatch,
} from './ReceiptLineItemsCard';
import ClarifyProductsDialog from './ClarifyProductsDialog';
import ReceiptImageViewer from './ReceiptImageViewer';
import ReceiptLinkSection from './ReceiptLinkSection';
import RefundLinkSection from './RefundLinkSection';
import { NumberUtils } from '@/core/utils/NumberUtils';
import '../receipts.scss';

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
   * Fires after a successful clarify-products save (line canonicals may have
   * changed), so the host can refresh the itemized split preview.
   */
  onProductsClarified?: () => void;
  /**
   * Fires with whether the receipt currently carries the needs-review flag,
   * so the host can offer Save even with nothing else to persist (saving an
   * untouched needs-review receipt marks it reviewed).
   */
  onNeedsReviewChange?: (needsReview: boolean) => void;
  /**
   * Asks the host to enter its edit mode. Fired when the clarify dialog's
   * first name edit lands while the page is read-only, so every draft always
   * lives inside the page's single edit session (undo arrow, discard guard).
   */
  onRequestEditing?: () => void;
  /**
   * Reports the effective line items (edit-session draft when one exists,
   * else the saved rows) plus the receipt fields the unified line-items card
   * needs (Track 3 D7 state lift). Null while a receipt is loading, so the
   * card never shows a previous receipt's lines.
   */
  onLineItemsViewChange?: (view: ReceiptLineItemsView | null) => void;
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

// The replaceLines wire row for a (possibly drafted) line item.
function toLinePayload(l: ReceiptLineItem): Record<string, unknown> {
  return {
    line: l.line,
    raw: l.raw,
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
      onProductsClarified,
      onNeedsReviewChange,
      onRequestEditing,
      onLineItemsViewChange,
    },
    ref,
  ) => {
    const { request, requestOrThrow } = useApiRequest();
    const { presentInfo } = useAppToast();
    const [receipt, setReceipt] = useState<Receipt | null>(null);
    const [lines, setLines] = useState<ReceiptLineItem[]>([]);
    // Un-saved line edits from the inline line-items editor (null = none).
    // They ride the toolbar Save with everything else and are dropped by
    // revert()/cancel.
    const [draftLines, setDraftLines] = useState<ReceiptLineItem[] | null>(
      null,
    );
    // Un-saved product names from the clarify/rename dialog (null = none),
    // keyed by line id. They ride the toolbar Save too: changed names persist
    // via the clarify endpoint (unclear lines get an AI re-match there).
    const [draftNames, setDraftNames] = useState<Record<string, string> | null>(
      null,
    );
    // One object URL per image segment (index 0 = the primary photo). A long
    // receipt captured as several overlapping photos has more than one; the
    // viewer renders a single image or a swipeable carousel accordingly.
    const [imageUrls, setImageUrls] = useState<string[]>([]);
    // The post-scan clarify dialog: auto-presented once per open when the scan
    // left unclear products, re-enterable from the banner.
    const [showClarify, setShowClarify] = useState(false);
    // True while an AI re-scan is in flight (shows the pig overlay).
    const [retrying, setRetrying] = useState(false);

    const [merchant, setMerchant] = useState('');
    const [date, setDate] = useState('');
    const [subtotal, setSubtotal] = useState('');
    const [tax, setTax] = useState('');
    const [tip, setTip] = useState('');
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
      // Object URLs created this run, revoked on cleanup (receiptId change /
      // unmount) so a long receipt's several blobs never leak.
      let createdUrls: string[] = [];
      // Reset all per-receipt state BEFORE fetching, so when the receiptId advances
      // on a single instance the form never shows (or saves) the previous receipt's
      // fields and version during the load window.
      setReceipt(null);
      setLines([]);
      setDraftLines(null);
      setDraftNames(null);
      setImageUrls([]);
      setShowClarify(false);
      setMerchant('');
      setDate('');
      setSubtotal('');
      setTax('');
      setTip('');
      setTotal('');
      void (async () => {
        const detail = await receiptApiService.getDetail(budgetId, receiptId);
        if (cancelled) return;
        setReceipt(detail.receipt);
        setLines(detail.lines);
        seedFields(detail.receipt);
        // A failed parse has nothing to read; tell the host so it can auto-enter
        // edit mode (filling the fields by hand is not an extra tap away).
        onParseFailedChange?.(detail.receipt.pst === 'F');
        // The best moment to clarify unclear products is right after the scan:
        // auto-present the clarify dialog the FIRST time a parsed receipt
        // opens with lines the scan could not confidently place - and never
        // again (per device). Later opens reach it through the banner's
        // edit-mode Clarify/Rename button instead of being re-interrupted.
        if (detail.receipt.pst === 'C' && detail.lines.some(isUnclearLine)) {
          const prompted = await wasClarifyPrompted(receiptId);
          if (!cancelled && !prompted) {
            setShowClarify(true);
            void markClarifyPrompted(receiptId);
          }
        }
        // Fetch every segment (segment 1 = the primary photo). Long receipts
        // store each captured photo as its own object; a single scan just
        // resolves one URL. Missing/failed segments drop out so the viewer
        // shows what exists.
        const segCount = detail.receipt.segs || 1;
        const urls = (
          await Promise.all(
            Array.from({ length: segCount }, (_, i) =>
              receiptApiService.getImageUrl(budgetId, receiptId, i + 1),
            ),
          )
        ).filter((u): u is string => u !== null);
        if (cancelled) {
          urls.forEach((u) => URL.revokeObjectURL(u));
          return;
        }
        createdUrls = urls;
        setImageUrls(urls);
      })();
      return () => {
        cancelled = true;
        createdUrls.forEach((u) => URL.revokeObjectURL(u));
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
        return (
          (d.nm ?? d.raw) !== (orig.nm ?? orig.raw) ||
          d.tot !== orig.tot ||
          d.ded !== orig.ded
        );
      });
    }, [draftLines, lines]);

    // The clarify/rename draft reduced to what would actually be submitted:
    // typed names that differ from the line's current display name (empty
    // input = unchanged). Unclear lines among these get an AI re-match at
    // save; the rest are display renames.
    const clarifyChanges = useMemo(() => {
      if (!draftNames) return [];
      const changes: Array<{ id: string; nm: string }> = [];
      for (const l of lines) {
        const typed = draftNames[l.id];
        if (typed === undefined) continue;
        const nm = typed.trim();
        if (nm && nm !== (l.nm ?? l.raw)) changes.push({ id: l.id, nm });
      }
      return changes;
    }, [draftNames, lines]);
    const clarifyDirty = clarifyChanges.length > 0;

    useEffect(() => {
      onDirtyChange?.(isDirty || linesDirty || clarifyDirty);
    }, [isDirty, linesDirty, clarifyDirty, onDirtyChange]);

    // Everything derived from the rows previews the draft when one exists, so
    // the card (deductible summary, tax-rate hint) tracks the dialog live.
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
    // math needs) up to the page, which hands them to the unified line-items
    // card in the association column (D7 state lift). Tracks the edit-session
    // drafts live, so an editor Ded toggle previews in the card's footer.
    useEffect(() => {
      onLineItemsViewChange?.(
        receipt
          ? {
              lines: effectiveLines,
              taxCents: dollarsToCentsOrNull(tax),
              cur: receipt.cur,
              country: receipt.country,
            }
          : null,
      );
    }, [receipt, effectiveLines, tax, onLineItemsViewChange]);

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
    // clarify/rename names first (it UPDATEs rows in place, so the line
    // draft's ids stay valid), then drafted line edits, then the field edits,
    // and finally mark-reviewed ONLY when there was no corrective edit (an
    // untouched flagged receipt); a corrective edit's server-recomputed
    // needs_review is authoritative and must not be cleared here.
    // Throws on failure (requestOrThrow is toast-silent by design) so the
    // host surfaces the error exactly once in its own chrome; a partial-save
    // retry is safe because each draft clears as its step lands.
    const saveFields = useCallback(async () => {
      if (!receipt) return;
      let current = receipt;
      // The line draft as a local so the clarify step can patch it before the
      // replaceLines step reads it (setState wouldn't be visible in time).
      let draftRows = draftLines;
      if (clarifyDirty) {
        const { receipt: afterClarify, results } = await requestOrThrow(
          (opts) =>
            receiptApiService.clarifyProducts(
              budgetId,
              receiptId,
              clarifyChanges,
              current.ver,
              opts,
            ),
          {
            context: 'clarify products',
            awaitSSEConfirmation: true,
            showErrorToast: false,
          },
        );
        current = afterClarify;
        setReceipt(afterClarify);
        setDraftNames(null);
        // A pending line draft still carries the pre-clarify name and
        // canonical for these rows; patch it so the replaceLines step below
        // can never clobber the AI re-match it just paid for.
        if (draftRows) {
          const nameById = new Map(clarifyChanges.map((p) => [p.id, p.nm]));
          const prodById = new Map(
            results.filter((r) => r.prod !== null).map((r) => [r.id, r.prod!]),
          );
          draftRows = draftRows.map((l) => ({
            ...l,
            nm: nameById.get(l.id) ?? l.nm,
            prod: prodById.get(l.id) ?? l.prod,
          }));
          setDraftLines(draftRows);
        }
        // The happy path is covered by the host's success toast; only the
        // "AI still couldn't place some" outcome needs its own guidance.
        const matched = results.filter((r) => r.prod !== null).length;
        if (results.length > 0 && matched < results.length) {
          presentInfo(
            "Couldn't match every product to a known item yet. The names were saved - try different words.",
          );
        }
        // Canonicals may have changed: refresh the rows (display-only) and
        // let the host refresh the itemized split preview.
        void receiptApiService
          .getDetail(budgetId, receiptId)
          .then((d) => setLines(d.lines))
          .catch(() => {});
        onProductsClarified?.();
      }
      if (linesDirty && draftRows) {
        const afterLines = await requestOrThrow(
          (opts) =>
            receiptApiService.replaceLines(
              budgetId,
              receiptId,
              draftRows.map(toLinePayload),
              current.ver,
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
            .then((d) => setLines(d.lines))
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
      const madeCorrectiveEdit = clarifyDirty || linesDirty || isDirty;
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
      clarifyDirty,
      clarifyChanges,
      linesDirty,
      draftLines,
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
      presentInfo,
      onProductsClarified,
    ]);

    // patchLine: the unified line-items card's edit controls reach this body's
    // line draft here. Seed the draft from the saved rows on the first edit,
    // merge the one line's patch, and (if the page is still read-only) ask the
    // host to open its edit session so the change gets the undo-arrow / discard
    // contract - exactly like the clarify dialog's first name edit does.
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

    // revert: the host's cancel-editing throws the in-progress edits away by
    // re-seeding every field from the loaded row and dropping any drafts
    // (line edits and clarify/rename names).
    useImperativeHandle(
      ref,
      () => ({
        save: saveFields,
        revert: () => {
          if (receipt) seedFields(receipt);
          setDraftLines(null);
          setDraftNames(null);
        },
        patchLine,
      }),
      [saveFields, receipt, seedFields, patchLine],
    );

    // Render nothing while the detail loads. The host page shows ONE centered
    // spinner and gates Save off the not-loaded state this reports via
    // onLoadedChange, so there is never a second spinner stacked under the page's.
    if (!receipt) return null;

    // The clarify/rename entry point. Any parsed receipt with renameable
    // product lines (everything except discount lines) can open the dialog:
    // when the scan left unclear lines the banner nudges a fix ("N need a
    // clearer name" + Clarify); otherwise it is a standing "rename anything"
    // affordance (+ Rename) so a fully-recognized scan is still reachable.
    // The BUTTON lives in the page's edit mode only (like every other form
    // action); read-only shows just the unclear-count note as status, and no
    // banner at all when nothing is unclear. Only unclear lines AUTO-open the
    // dialog (the load effect above) - a clean scan is never interrupted by a
    // modal, just offered the banner.
    const unclearCount = lines.filter(isUnclearLine).length;
    const hasRenameableLines = lines.some((l) => !l.disc);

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
                    {merchant || '-'}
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
                    {date || '-'}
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
                    {formatCents(receipt.sub, receipt.cur)}
                  </div>
                )}
              </div>
              <div className="receipt-field">
                <FieldLabel
                  label="Sales Tax"
                  info="The sales tax charged on this receipt. The rate shown next to the amount is what we calculated from the subtotal, so a misread is easy to spot."
                  stacked
                />
                <div className="receipt-field__inputrow">
                  {editing ? (
                    <IonInput
                      className="no-underline receipt-field__input"
                      inputmode="decimal"
                      placeholder="0.00"
                      aria-label="Sales Tax"
                      value={tax}
                      onIonInput={(e) => setTax(e.detail.value ?? '')}
                    />
                  ) : (
                    <div
                      className="receipt-field__value"
                      data-testid="tax-value"
                    >
                      {formatCents(receipt.tax, receipt.cur)}
                    </div>
                  )}
                  <IonNote
                    className="receipt-field__hint"
                    data-testid="effective-tax-rate"
                  >
                    {allocation.vatInclusive
                      ? 'incl.'
                      : formatRate(allocation.effectiveRate)}
                    {allocation.isEstimate && allocation.effectiveRate !== null
                      ? ' (est.)'
                      : ''}
                  </IonNote>
                </div>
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
                    {formatCents(receipt.tip, receipt.cur)}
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
                    {formatCents(receipt.tot, receipt.cur)}
                  </div>
                )}
              </div>
            </div>
            {/* The clarify/rename nudge sits right above the item fields it
                acts on. Read-only shows only the unclear-count status; the
                button lives in the edit session. */}
            {receipt.pst === 'C' &&
              hasRenameableLines &&
              (editing || unclearCount > 0) && (
                <div
                  className="receipt-review__clarify-banner"
                  data-testid="clarify-banner"
                >
                  <IonNote>
                    {unclearCount > 0
                      ? `${unclearCount} ${unclearCount === 1 ? 'product needs' : 'products need'} a clearer name.`
                      : 'Rename any product for a clearer name.'}
                  </IonNote>
                  {editing && (
                    <IonButton
                      size="small"
                      fill="outline"
                      onClick={() => setShowClarify(true)}
                      data-testid="clarify-open"
                    >
                      {unclearCount > 0 ? 'Clarify' : 'Rename'}
                    </IonButton>
                  )}
                </div>
              )}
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
        <ClarifyProductsDialog
          isOpen={showClarify}
          onClose={() => setShowClarify(false)}
          lines={lines}
          names={draftNames}
          onNamesChange={(next) => {
            setDraftNames(next);
            // A name edit is real drafting: pull the page into its single
            // edit session so the draft gets the undo arrow + discard guard.
            if (!editing) onRequestEditing?.();
          }}
        />
      </div>
    );
  },
);

ReceiptReviewContent.displayName = 'ReceiptReviewContent';

export default ReceiptReviewContent;
