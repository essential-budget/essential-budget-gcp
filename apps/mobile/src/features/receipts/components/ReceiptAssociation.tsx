/**
 * Receipt itemized-association panel (association plan, D7 / slice 5b;
 * unified line-items card per Track 3 slice C1, D13-D16).
 *
 * The association workspace on the receipt detail page. First in the column
 * sits the unified `ReceiptLineItemsCard` - the SOLE line-items surface (Track
 * 3 fold, DF1). It shows every product with its mapping status (joined from the
 * lines the page lifted out of the review body and the lineId -> Flow lookup
 * derived from the proposal here), and in EDIT mode it carries the folded-in
 * controls: a per-group Map picker, per-line name / price / Deductible inputs,
 * and a Suggest-with-AI toolbar. Mapping is per canonical product only (no
 * bulk multi-select). This component still OWNS the proposal, the mapping
 * handlers, and the draft state; it passes them into the card (`edit`). There
 * is NO separate "Transaction mapping" card. Below the
 * card sit the event-grouped bucket cards per budget Flow (its product lines +
 * the synthetic "Receipt taxes/fees" line + a card total), and the "Added to
 * Budget" total line with the running itemized total and the not-committable
 * reason, in the column's flow (the page's toolbar Save commits the split into
 * event transactions).
 *
 * Mapping picks are DRAFTS (the page edit-mode contract: nothing persists until
 * the toolbar Save): a pick lands in local draft state and the split preview
 * refetches with the drafts overlaid server-side, so lines move instantly with
 * nothing written. `commit()` persists the drafts through the same atomic bulk
 * endpoint as the shopping list's remembered rules (so a saved pick still
 * auto-resolves future receipts), then posts the split; `reset()` (the toolbar
 * undo arrow / Back-discard) drops them.
 * Each card's event can be re-targeted to another of the Flow's open events via
 * the "Change" picker (D3 / slice 5c); the chosen overrides ride the Confirm.
 * Slice 7 adds a one-tap "Suggest with AI"
 * that (premium) asks the model where every unmapped product belongs and saves
 * the confident matches via the same atomic bulk path; free users tap into the
 * upgrade paywall instead. Slice 8 (D5): an optional `targetEvent` (set when the
 * receipt was scanned/opened from inside an event) pre-selects that event as the
 * owning Flow's bucket default. An un-itemized receipt (no product lines)
 * renders nothing.
 */

import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useState,
} from 'react';
import {
  IonButton,
  IonIcon,
  IonNote,
  IonSelect,
  IonSelectOption,
} from '@ionic/react';
import { chevronDownOutline, chevronForwardOutline } from 'ionicons/icons';
import type {
  AssociationEventChoice,
  ProposedBucket,
  ProposedEvent,
  ProposedLine,
  SetProductMapping,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { DateUtils, PRODUCT_TAXONOMY_VERSION } from '@my-eb-app/shared';
import { useProductMappings } from '@/features/shopping/hooks/useProductMappings';
import AiPigLoader from '@/core/components/AiPigLoader';
import { useAppToast } from '@/core/hooks/useAppToast';
import { subscriptionService } from '@/core/features/subscription/services/SubscriptionService';
import { SubscribeToPremiumModal } from '@/core/features/subscription/components/SubscribeToPremiumModal';
import { useReceiptAssociation } from '../hooks/useReceiptAssociation';
import {
  byLineName,
  collapseReceiptLines,
  groupDisplay,
  memberAmount,
} from '../utils/collapseReceiptLines';
import { formatCents } from '../utils/receiptMoney';
import ReceiptEventPickerDialog from './ReceiptEventPickerDialog';
import ReceiptLineItemsCard, {
  type ReceiptLineItemsScan,
  type ReceiptLineItemsView,
  type ReceiptLinePatch,
} from './ReceiptLineItemsCard';
import '../receipts.scss';
import { useDateFormatPreference } from '@/core/contexts/DateFormatContext';
import { useApp } from '@/core/features/app/contexts/AppContext';
import type { FlowEvent } from '@my-eb-app/shared/types/budget-tracker';
import { duplicateWarning } from '@/features/budget-tracker/planner/utils/duplicateWarning';
import { DuplicateWarningNote } from '@/features/budget-tracker/planner/components/DuplicateWarningNote';

interface ReceiptAssociationProps {
  budgetId: string;
  receiptId: string;
  /**
   * Slice 8 (D5): the event this receipt was opened from (scanned / tapped
   * inside an event-edit). The bucket whose Flow owns this event pre-selects it
   * as its target, so a scan from an event lands one tap from a confirm toward
   * that exact event. The user can still re-target via the picker.
   */
  targetEvent?: { schId: string; pos: number };
  /**
   * Reports the split's commit-readiness to the host page so the single toolbar
   * Save can drive (and gate) the "add to budget" action - there is no longer a
   * confirm button down here. Fires on every change to the proposal / mapping.
   */
  onStateChange?: (state: AssociationCommitState) => void;
  /**
   * Host-controlled edit mode (the page toolbar's pencil): false renders the
   * split read-only (checkboxes, map/move pickers, AI suggest, and event
   * re-targeting disabled); true enables them. Defaults to true so standalone
   * use stays interactive.
   */
  editing?: boolean;
  /**
   * The receipt's effective line items, lifted out of the review body by the
   * host page (Track 3 D7). Joined here with the proposal's lineId -> Flow
   * mapping and rendered as the unified `ReceiptLineItemsCard` at the top of
   * this column. Null/absent while the receipt detail loads.
   *
   * It also carries `scanHintLineNos`, which arrived on the same detail read as
   * the lines (D.5/D.6), `photoUrlByLineId`, which the review body resolved
   * beside that read (C.6), and `productByLineId`, the trade-item records from
   * that same read (D.8), so nothing in this column fetches or waits for any of
   * them.
   */
  lineItems?: ReceiptLineItemsView | null;
  /**
   * Barcode scanning for the line-items card (barcode identity C.5). Owned by
   * the host page, which has the camera session and the product-record client;
   * passed straight through, exactly as `onEditLine` is. Absent leaves the
   * card's read-mode rows with no scan affordance at all.
   */
  scan?: ReceiptLineItemsScan;
  /**
   * Edit ONE line's name/price/deductible from the card's edit controls (Track
   * 3 fold, DF3): the page forwards this to the review body's `patchLine`, so
   * the edit rides the toolbar Save. Absent in standalone use.
   */
  onEditLine?: (lineId: string, patch: ReceiptLinePatch) => void;
}

/** The split's commit-readiness, surfaced to the host page's toolbar Save. */
export interface AssociationCommitState {
  /** The receipt has product lines to associate at all. */
  itemized: boolean;
  /** Lines still missing a budget Flow target (Save stays disabled while > 0). */
  unmappedCount: number;
  /** Ready to post (or re-post) the split to the budget right now. */
  canCommit: boolean;
  /** The user changed the split since it loaded / since it was last posted. */
  dirty: boolean;
  /**
   * Un-saved draft mapping picks exist. Unlike the old auto-saved rules they
   * are genuinely lose-able, so the page's Back guard warns on them and its
   * Save lights up to persist them (even when the split is not postable yet).
   */
  hasDrafts: boolean;
  /**
   * The split is already posted to the budget (transactions exist). Drives the
   * delete dialog's keep-or-delete-transactions choice on the host page.
   */
  posted: boolean;
  /**
   * Part of the receipt's postings are RESOLVED into History. History is
   * immutable, so the split is LOCKED: mapping/re-target controls disable and
   * the server rejects a confirm until the resolved event(s) are undone.
   */
  resolvedPostings: boolean;
  /** Why the split is not yet committable, for inline guidance (else null). */
  reason: string | null;
}

export interface ReceiptAssociationHandle {
  /**
   * The page toolbar's Save: persist any draft mapping picks first (throws on
   * failure so the page toasts it once and stays in edit mode), then post (or
   * re-post) the itemized split if it is ready. Resolves to whether the split
   * actually committed to the budget.
   */
  commit: () => Promise<boolean>;
  /**
   * The host's cancel-editing: drop ALL un-saved session state (draft mapping
   * picks, event re-targets, the pending-change flag, the multi-select) back
   * to the persisted server state.
   */
  reset: () => void;
  /**
   * Refetch the split preview (keeping any pending draft picks overlaid) - the
   * host calls this when something outside this panel changed the inputs the
   * proposal is computed from (e.g. clarify-products re-pointed canonicals).
   */
  refresh: () => void;
}

/** Draft picks are keyed per canonical, mirroring the server's rule identity. */
const draftKey = (prod: string, taxonomyVer: number) =>
  `${taxonomyVer}|${prod}`;

/**
 * The filed-to-History lock message. Informational first ("no action is
 * needed"): the receipt is fine as it stands - the undo path is only for a
 * user who WANTS to re-split. The affected cards carry a "Filed to History"
 * badge, so "marked below" points at exactly which parts are frozen.
 */
const FILED_LOCK_MESSAGE =
  'Part of this receipt is in completed events filed to History, marked ' +
  'below. No action is needed, but the split can no longer be changed. To ' +
  'change it, first undo those events in History.';

const ReceiptAssociation = forwardRef<
  ReceiptAssociationHandle,
  ReceiptAssociationProps
>(
  (
    {
      budgetId,
      receiptId,
      targetEvent,
      onStateChange,
      editing = true,
      lineItems,
      onEditLine,
      scan,
    },
    ref,
  ) => {
    const dateFormat = useDateFormatPreference();
    const { proposal, loading, error, reload, confirm } = useReceiptAssociation(
      budgetId,
      receiptId,
    );
    const mapping = useProductMappings(budgetId);
    // The "Map to" pickers list only EXPENSE Flows (a receipt line is a purchase,
    // so income/transfer Flows are never valid targets), sorted A-Z so a long list
    // is scannable. The full `mapping.flows` stays intact for resolving any existing
    // mapping; only the picker is narrowed.
    const pickerItems = useMemo(
      () =>
        mapping.flows
          .filter(
            (f) => mapping.categories.find((c) => c.id === f.cat)?.typ === 'E',
          )
          .sort((a, b) => a.nm.localeCompare(b.nm)),
      [mapping.flows, mapping.categories],
    );
    // Every flow event holds transactions, so the Map/Move pickers are one
    // plain A-Z list. `excludeItemId` drops the product's current flow from a
    // Move picker.
    const itemPickerOptions = (excludeItemId?: string) =>
      pickerItems
        .filter((it) => it.id !== excludeItemId)
        .map((it) => (
          <IonSelectOption key={it.id} value={it.id}>
            {it.nm}
          </IonSelectOption>
        ));
    // Premium status is session-stable (mirrors RecipesPage's AI gate), so the
    // client check is a fast pre-check; the suggest route also enforces premium.
    const isPremium = subscriptionService.isPremium();
    const { presentInfo, presentSuccess } = useAppToast();
    const { budgetTrackerService } = useApp();
    const [flowEvents, setFlowEvents] = useState<FlowEvent[]>([]);
    useEffect(() => {
      const sub = budgetTrackerService.flowEvents$.subscribe((events) => {
        setFlowEvents(events ?? []);
      });
      return () => sub.unsubscribe();
    }, [budgetTrackerService]);
    // True once the user changes the split (maps a product, re-targets an event)
    // after this receipt was already posted (`proposal.associated`). It re-enables
    // the button as "Update budget" for a re-confirm, then clears on a successful
    // confirm so the button settles back to a disabled "Added to budget". Reset per
    // receipt by the page `key`.
    const [dirty, setDirty] = useState(false);
    // Slice 7: the AI accept-all is in flight (disables the button, shows a label).
    const [suggesting, setSuggesting] = useState(false);
    // A manual map (single, move, or bulk) is in flight: the rule save plus the
    // proposal refetch that visibly moves the line. Shows the needs-head spinner
    // and disables the map controls, so the gap between tapping and the repaint
    // never reads as "nothing happened" (it used to be silent for seconds on a
    // slow request).
    const [mapBusy, setMapBusy] = useState(false);
    // Slice 7: free users who tap "Suggest with AI" open the upgrade paywall.
    const [showUpgrade, setShowUpgrade] = useState(false);
    // D3: per-Flow event re-targets the user picked, keyed by flowId. Kept across a
    // reload (mapping another product must not reset an event choice); the page
    // re-keys this component per receipt, so it resets when the receipt changes.
    const [overrides, setOverrides] = useState<
      Record<string, AssociationEventChoice>
    >({});
    // The bucket whose event picker is open (null = closed).
    const [pickerItemId, setPickerItemId] = useState<string | null>(null);
    // Bucket cards open COLLAPSED (head + total only): this set holds the flowIds
    // the user has expanded to reveal the line detail. Empty = every card
    // collapsed, so the split reads as a short summary until a card is opened.
    const [expandedBuckets, setExpandedBuckets] = useState<ReadonlySet<string>>(
      () => new Set(),
    );
    const toggleBucket = useCallback((flowId: string) => {
      setExpandedBuckets((prev) => {
        const next = new Set(prev);
        if (next.has(flowId)) next.delete(flowId);
        else next.add(flowId);
        return next;
      });
    }, []);
    // The page edit-mode's DRAFT mapping picks, keyed per canonical. Nothing
    // persists until the page's Save: the preview refetches with these overlaid
    // server-side, commit() saves them through the atomic bulk endpoint, and
    // reset() (cancel / Back-discard) drops them. Reset per receipt by the
    // page `key`.
    const [draftRules, setDraftRules] = useState<
      Record<string, SetProductMapping>
    >({});
    const draftList = useMemo(() => Object.values(draftRules), [draftRules]);
    const hasDrafts = draftList.length > 0;

    // Record picks as drafts and refetch the preview with them overlaid, so
    // the lines move out of Needs-mapping instantly while nothing is written.
    const applyDraftPicks = useCallback(
      async (picks: SetProductMapping[]) => {
        const next = { ...draftRules };
        for (const p of picks) {
          next[draftKey(p.prod, p.taxonomyVer ?? PRODUCT_TAXONOMY_VERSION)] = p;
        }
        setDraftRules(next);
        setDirty(true);
        setMapBusy(true);
        try {
          await reload(Object.values(next));
        } finally {
          setMapBusy(false);
        }
      },
      [draftRules, reload],
    );

    // A single "Map to..." / "Move to..." pick becomes one draft rule.
    const handleMap = useCallback(
      (prod: string, taxonomyVer: number, flowId: string) =>
        applyDraftPicks([{ prod, taxonomyVer, flowId, src: 'M' }]),
      [applyDraftPicks],
    );

    // "Map all" (D4): one draft rule per UNIQUE still-unmapped canonical
    // product, every one pointed at the chosen Flow. Read from the proposal's
    // needsMapping (the authoritative unmapped set, the same source the AI
    // accept-all uses), so already-mapped products are left untouched. Runs
    // through the same draft path: the preview moves now, nothing persists
    // until the page's Save.
    const handleMapAll = useCallback(
      (flowId: string) => {
        if (!proposal) return;
        const seen = new Set<string>();
        const picks: SetProductMapping[] = [];
        for (const l of proposal.needsMapping) {
          if (!l.prod) continue;
          const key = draftKey(
            l.prod,
            l.taxonomyVer ?? PRODUCT_TAXONOMY_VERSION,
          );
          if (seen.has(key)) continue;
          seen.add(key);
          picks.push({
            prod: l.prod,
            taxonomyVer: l.taxonomyVer,
            flowId,
            src: 'M',
          });
        }
        if (picks.length > 0) void applyDraftPicks(picks);
      },
      [proposal, applyDraftPicks],
    );

    // Slice 7 (premium): ask the model where every unmapped product belongs;
    // the confident matches (the model returns flowId=null when it is unsure,
    // so a non-null id IS the confidence signal) become DRAFT picks tagged src
    // 'A' (AI-confirmed), persisting with everything else on the page's Save.
    // A read failure (offline / 403 / 429) is already toasted by the request
    // seam; nothing drafts and the user falls back to the manual pickers.
    // Every outcome gives feedback so the action never appears to do nothing:
    // a success toast when rows map, and an info toast ("couldn't confidently
    // match") when the model returns no confident id.
    const handleAcceptAllAI = useCallback(
      async (lines: ProposedLine[]) => {
        const mappable = lines.filter(
          (l): l is ProposedLine & { prod: string } => !!l.prod,
        );
        if (mappable.length === 0) return;
        setSuggesting(true);
        try {
          const products = mappable.map((l) => ({
            prod: l.prod,
            nm: l.nm ?? l.prod,
          }));
          const res = await mapping.suggest(products);
          // A read failure (offline / 403 / 429) is already toasted by the request
          // seam; stop here so we don't also claim success.
          if (!res.ok || !res.data) return;
          const byProd = new Map(res.data.map((s) => [s.prod, s]));
          const picks: SetProductMapping[] = mappable.flatMap((l) => {
            const s = byProd.get(l.prod);
            return s && s.flowId
              ? [
                  {
                    prod: l.prod,
                    taxonomyVer: l.taxonomyVer,
                    flowId: s.flowId,
                    src: 'A' as const,
                  },
                ]
              : [];
          });
          // The model deliberately returns null when it is not confident, so an
          // empty result is the common "nothing was confident enough" case - tell
          // the user instead of silently doing nothing, and leave the rows for the
          // manual pickers.
          if (picks.length === 0) {
            presentInfo(
              "AI couldn't confidently match these. Map them from the list.",
            );
            return;
          }
          // Await the drafted preview so the pig overlay covers the whole
          // operation - the rows visibly move before the loader drops.
          await applyDraftPicks(picks);
          presentSuccess(
            picks.length < mappable.length
              ? `Mapped ${picks.length} of ${mappable.length} with AI. Map the rest from the list.`
              : `Mapped ${picks.length} ${picks.length === 1 ? 'product' : 'products'} with AI.`,
          );
        } finally {
          setSuggesting(false);
        }
      },
      [mapping, applyDraftPicks, presentInfo, presentSuccess],
    );

    // Free users tap into the upgrade paywall; premium users run the accept-all.
    const handleAiTap = useCallback(
      (lines: ProposedLine[]) => {
        if (!isPremium) {
          setShowUpgrade(true);
          return;
        }
        void handleAcceptAllAI(lines);
      },
      [isPremium, handleAcceptAllAI],
    );

    const handleConfirm = useCallback(async (): Promise<boolean> => {
      const choices = Object.values(overrides);
      const ok = await confirm(choices.length > 0 ? choices : undefined);
      // The displayed split is now committed: clear the pending-change flag so the
      // footer settles to "Added to budget" (the post-confirm reload has already
      // set proposal.associated). A failed confirm keeps dirty so the user can
      // retry. The boolean flows back to the page's Save for its toast.
      if (ok) setDirty(false);
      return ok;
    }, [confirm, overrides]);

    // The event a bucket will actually post toward: the user's override (resolved
    // against the Flow's candidate events) when present, else the server default.
    const effectiveEvent = useCallback(
      (b: ProposedBucket): ProposedEvent | null => {
        const o = overrides[b.flowId];
        if (!o) return b.event;
        return (
          b.events.find((e) => e.schId === o.schId && e.pos === o.pos) ?? null
        );
      },
      [overrides],
    );

    // Single source of truth for the split's status, computed null-safely so it is
    // available above the loading / empty early returns (the host page subscribes
    // to it on every render, including before the proposal resolves). Drives the
    // page's Save enablement + discard warning AND this component's footer notes.
    const derived = useMemo(() => {
      if (!proposal) {
        return {
          itemized: false,
          unmappedCount: 0,
          canConfirm: false,
          settled: false,
          canCommit: false,
          posted: false,
          resolvedPostings: false,
          reason: null as string | null,
        };
      }
      const { buckets, needsMapping } = proposal;
      // Confirm is ready when nothing is unmapped AND every bucket has an effective
      // event (server default OR a user override). The server's canConfirm is
      // override-unaware, so we recompute it to honor a pick that fills a bucket.
      const canConfirm =
        needsMapping.length === 0 &&
        buckets.length > 0 &&
        buckets.every((b) => effectiveEvent(b) !== null);
      // Part of the postings are filed to History: the split is locked (the
      // server rejects a confirm with 'resolved-postings'), so never re-post.
      const locked = !!proposal.resolvedPostings;
      // Already posted (survives leaving + reopening) and unchanged since: a settled
      // state, not a re-invite to post. A user edit re-opens it via `dirty`.
      const settled = proposal.associated && canConfirm && !dirty;
      const reason = locked
        ? FILED_LOCK_MESSAGE
        : !canConfirm
          ? needsMapping.length > 0
            ? 'Map every product to add to your budget.'
            : 'Pick an event for every group.'
          : null;
      return {
        itemized: buckets.length > 0 || needsMapping.length > 0,
        unmappedCount: needsMapping.length,
        canConfirm,
        settled,
        canCommit: canConfirm && !settled && !locked,
        posted: !!proposal.associated,
        resolvedPostings: locked,
        reason,
      };
    }, [proposal, dirty, effectiveEvent]);

    // lineId -> mapped budget Flow name (chip text) AND lineId -> Flow id (the
    // card's Map-picker value), both for the unified line-items card (D15).
    // Derived from the proposal's buckets, which already have any draft picks
    // overlaid (the preview refetches with them), so a drafted map updates the
    // chip and the picker instantly without persisting anything.
    const mappedItemByLineId = useMemo(() => {
      const byId = new Map<string, string>();
      for (const b of proposal?.buckets ?? []) {
        for (const l of b.lines) byId.set(l.id, b.flowNm);
      }
      return byId;
    }, [proposal]);
    const mappedItemIdByLineId = useMemo(() => {
      const byId = new Map<string, string>();
      for (const b of proposal?.buckets ?? []) {
        for (const l of b.lines) byId.set(l.id, b.flowId);
      }
      return byId;
    }, [proposal]);

    // The page toolbar's Save: persist the draft picks FIRST (Save saves
    // everything, even when the split is not postable yet), then post the
    // split if it is ready. A failed rule save throws so the page toasts it
    // once and stays in edit mode with the drafts intact.
    const commit = useCallback(async (): Promise<boolean> => {
      if (hasDrafts) {
        const result = await mapping.setMany(draftList);
        if (!result.ok || !result.data) {
          throw new Error('Could not save the product mappings');
        }
        setDraftRules({});
        if (result.data.skipped.length > 0) {
          // Persisted what it could; a skipped product (its target Flow is not
          // in this budget) stays unmapped, so surface it instead of posting a
          // split the user did not preview.
          void reload();
          const n = result.data.skipped.length;
          throw new Error(
            `${n} product${n === 1 ? '' : 's'} couldn't be mapped to that flow.`,
          );
        }
        if (!derived.canCommit) {
          // Rules saved but the split is not postable yet: settle the preview
          // on the now-persisted state and report "saved, not posted".
          await reload();
          return false;
        }
      }
      if (!derived.canCommit) return false;
      return handleConfirm();
    }, [
      hasDrafts,
      draftList,
      mapping,
      reload,
      derived.canCommit,
      handleConfirm,
    ]);

    // The host's cancel-editing: drop ALL un-saved session state back to the
    // persisted server state (refetch the un-drafted preview when draft picks
    // were pending).
    const reset = useCallback(() => {
      setOverrides({});
      setDirty(false);
      if (hasDrafts) {
        setDraftRules({});
        void reload();
      }
    }, [hasDrafts, reload]);

    // refresh: refetch the preview when the proposal's inputs changed outside
    // this panel (clarified canonicals), keeping pending drafts overlaid.
    const refresh = useCallback(() => {
      void reload(hasDrafts ? draftList : undefined);
    }, [reload, hasDrafts, draftList]);

    useImperativeHandle(ref, () => ({ commit, reset, refresh }), [
      commit,
      reset,
      refresh,
    ]);

    // Publish the split status to the host page (Save gating + discard warning).
    useEffect(() => {
      onStateChange?.({
        itemized: derived.itemized,
        unmappedCount: derived.unmappedCount,
        canCommit: derived.canCommit,
        dirty,
        hasDrafts,
        posted: derived.posted,
        resolvedPostings: derived.resolvedPostings,
        reason: derived.reason,
      });
    }, [derived, dirty, hasDrafts, onStateChange]);

    // Slice 8 (D5): seed the pre-targeted event as the override for whichever
    // bucket's Flow owns it, so the scan/open context's event becomes that
    // bucket's default (even when no date-derived event covered the receipt). A
    // freshly scanned receipt usually has no buckets yet, so this re-runs as the
    // user maps products and the owning bucket appears. Only buckets without an
    // existing pick are seeded, so a user re-target (or a prior seed) is never
    // clobbered; returns `prev` unchanged when there is nothing to add (no loop).
    useEffect(() => {
      if (!targetEvent || !proposal) return;
      setOverrides((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const b of proposal.buckets) {
          if (next[b.flowId]) continue;
          const match = b.events.find(
            (e) => e.schId === targetEvent.schId && e.pos === targetEvent.pos,
          );
          if (match) {
            next[b.flowId] = {
              flowId: b.flowId,
              schId: targetEvent.schId,
              pos: targetEvent.pos,
            };
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, [targetEvent, proposal]);

    // Render nothing while the split loads; the host page shows one centered
    // spinner. The receipt review above is the primary load, so this secondary
    // panel just appears once its proposal resolves (no stacked spinner).
    if (loading && !proposal) return null;

    if (error) {
      return (
        <div className="receipt-association" data-testid="association-error">
          <IonNote color="danger">{error}</IonNote>
          <IonButton
            fill="outline"
            size="small"
            // Retry with the pending drafts so a failed drafted preview does
            // not silently fall back to the persisted-only split.
            onClick={() => void reload(hasDrafts ? draftList : undefined)}
          >
            Try again
          </IonButton>
        </div>
      );
    }

    if (!proposal) return null;
    const { buckets, needsMapping, totals } = proposal;

    // Lines exist -> the unified card renders them even when nothing is
    // itemizable (e.g. every line is unclear or a reduction, so the proposal
    // is empty); without lines an un-itemized receipt renders nothing.
    const hasLines = !!lineItems && lineItems.lines.length > 0;
    if (buckets.length === 0 && needsMapping.length === 0 && !hasLines) {
      return null;
    }

    // Split status comes from `derived` (the single source the host page also
    // reads). The in-component confirm button is gone - the page's toolbar Save
    // commits - so the footer only needs `settled` and the not-ready `reason`.
    const {
      settled,
      resolvedPostings: splitLocked,
      reason: confirmReason,
    } = derived;

    // The mapping/re-target controls follow the page's edit mode EXCEPT when
    // part of the receipt is filed to History: History is immutable, so the
    // split is locked read-only (the server rejects a confirm too) until the
    // resolved event(s) are undone.
    const canEdit = editing && !splitLocked;

    // Cards sort alphabetically by budget flow name (the server emits them in
    // first-mapped order, which reads as random), matching the pickers' A-Z
    // order so a just-mapped product lands where the eye expects it.
    const orderedBuckets = [...buckets].sort((a, b) =>
      a.flowNm.localeCompare(b.flowNm),
    );

    const pickerBucket = buckets.find((b) => b.flowId === pickerItemId) ?? null;

    // The unmapped product lines the card's "Suggest with AI" asks the model
    // about (its canonical + display name). This list stays here because the AI
    // accept-all reads from the authoritative proposal, not the lifted display
    // lines.
    const mappableLines = needsMapping.filter((l) => !!l.prod);

    // Bucket cards collapse per PRODUCT canonical in edit mode (one Move
    // dropdown per rule) and per PRINTED line read-only (only true duplicates
    // merge).
    const collapseMode = canEdit ? 'product' : 'printed';

    // The card's edit-mode wiring, delegated here (the association owns the
    // proposal + handlers; the page owns the line draft via onEditLine). Passed
    // only when there ARE lines to render controls on.
    const cardEdit = hasLines
      ? {
          editing: canEdit,
          mappedItemIdByLineId,
          itemPickerOptions,
          onMap: (prod: string, taxonomyVer: number, flowId: string) => {
            void handleMap(prod, taxonomyVer, flowId);
          },
          onMapAll: (flowId: string) => handleMapAll(flowId),
          onSuggestAI: () => handleAiTap(mappableLines),
          onEditLine: (lineId: string, patch: ReceiptLinePatch) =>
            onEditLine?.(lineId, patch),
          mapBusy,
          showAiNote: !isPremium,
        }
      : undefined;

    return (
      <div className="receipt-association" data-testid="receipt-association">
        {suggesting && (
          <AiPigLoader
            fixed
            message="Matching products with AI..."
            testId="ai-suggest-loading"
          />
        )}
        {splitLocked && (
          <IonNote
            className="receipt-association__filed-note"
            data-testid="filed-banner"
          >
            {FILED_LOCK_MESSAGE}
          </IonNote>
        )}
        {/* The unified line-items card is the SOLE line-items surface (DF1):
            every product alphabetically, with its mapping status chip in view
            mode, and the Map picker + name/price/Deductible controls + bulk /
            AI toolbar folded IN for edit mode. There is no separate
            "Transaction mapping" card. */}
        {hasLines && (
          <ReceiptLineItemsCard
            lines={lineItems.lines}
            taxCents={lineItems.taxCents}
            cur={lineItems.cur}
            country={lineItems.country}
            mappedItemByLineId={mappedItemByLineId}
            edit={cardEdit}
            scan={scan}
            // Where a scan would pay, from the ranking that came back with
            // these very lines (D.5, R16). Passed straight through, exactly as
            // the lines are: this column decides nothing about it, and in
            // particular it neither reorders the card's rows nor withholds any
            // control from an unmarked one (strategy 6.6).
            scanHintLineNos={lineItems.scanHintLineNos}
            // The front-of-package photograph an earlier scan stored for the
            // trade item on a line (C.2), resolved by the same body that lifted
            // these lines (C.6). Passed straight through, exactly as the hint
            // is: this column resolves nothing, fetches nothing and decides
            // nothing about which row a picture belongs to (D.7).
            photoUrlByLineId={lineItems.photoUrlByLineId}
            // The trade item each line resolves to, from the same read (C.5),
            // lifted by the same body (D.8). This is what lets the provenance
            // view say "Scanned" or "Typed": those origins live on the RECORD,
            // never on the printed line, so a card handed none can only ever
            // report a line as remembered or guessed. Passed straight through,
            // exactly as the photograph is - which record belongs to which row
            // is the card's rule (per line, never per canonical group), and
            // this column decides nothing about it.
            productByLineId={lineItems.productByLineId}
          />
        )}

        {orderedBuckets.map((b) => {
          const ev = effectiveEvent(b);
          const isExpanded = expandedBuckets.has(b.flowId);
          return (
            <div
              key={b.flowId}
              className="receipt-association__card"
              data-testid={`bucket-${b.flowId}`}
            >
              <div className="receipt-association__card-head">
                <button
                  type="button"
                  className="receipt-association__card-toggle"
                  aria-expanded={isExpanded}
                  aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${
                    b.flowNm
                  }`}
                  data-testid={`bucket-toggle-${b.flowId}`}
                  onClick={() => toggleBucket(b.flowId)}
                >
                  <IonIcon
                    aria-hidden="true"
                    className="receipt-association__card-caret"
                    icon={
                      isExpanded ? chevronDownOutline : chevronForwardOutline
                    }
                  />
                  <span className="receipt-association__card-item">
                    {b.flowNm}
                    {(proposal.resolvedFlowIds ?? []).includes(b.flowId) && (
                      /* This Flow's amount from the receipt sits in a completed
                         event: the badge names exactly which part of the split
                         the filed-to-History lock is about. */
                      <span
                        className="receipt-association__filed-chip"
                        data-testid={`filed-badge-${b.flowId}`}
                      >
                        Filed to History
                      </span>
                    )}
                  </span>
                </button>
                <div className="receipt-association__card-event">
                  <span data-testid={`bucket-event-${b.flowId}`}>
                    {/* A chosen event shows its DUE DATE, not its display label:
                        the label is "{flow} ({n})", so next to the card's flow
                        title it read as a duplicate ("Groceries  Groceries (6)").
                        Three honest states when no event is selected: the flow
                        has no open events at all (dead end until one exists); no
                        open event covers the receipt's date (NAMED, so "this
                        date" never reads as "today" - Change can target any open
                        event); or the receipt has no date to match against. */}
                    {ev
                      ? DateUtils.formatDate(
                          DateUtils.toDateAtNoon(ev.dueOn),
                          dateFormat,
                        )
                      : b.events.length === 0
                        ? 'No open events for this flow'
                        : proposal.receiptDateIso
                          ? `No open event covers ${DateUtils.formatDate(
                              DateUtils.toDateAtNoon(proposal.receiptDateIso),
                              dateFormat,
                            )}`
                          : 'The receipt has no date; pick an event'}
                  </span>
                  {canEdit && b.events.length > 0 && (
                    <IonButton
                      fill="clear"
                      size="small"
                      onClick={() => setPickerItemId(b.flowId)}
                      data-testid={`change-event-${b.flowId}`}
                    >
                      Change
                    </IonButton>
                  )}
                </div>
              </div>
              <DuplicateWarningNote
                text={(() => {
                  if (!ev || !proposal.receiptDateIso) return null;
                  const live = flowEvents.find(
                    (event) => event.schId === ev.schId && event.pos === ev.pos,
                  );
                  const existing = (live?.change?.txs ?? []).filter(
                    (tx: { rcptId?: string }) => tx.rcptId !== receiptId,
                  );
                  return duplicateWarning(
                    b.amt,
                    proposal.receiptDateIso,
                    existing,
                    formatCents,
                  );
                })()}
              />
              {isExpanded && (
                <>
                  {collapseReceiptLines(
                    [...b.lines].sort(byLineName),
                    collapseMode,
                  ).map((g) => {
                    const d = groupDisplay(g, canEdit);
                    return (
                      <React.Fragment key={g.key}>
                        <div className="receipt-association__line">
                          <span className="receipt-association__line-name">
                            {d.displayLabel}
                            {!d.showMembers &&
                              g.count > 1 &&
                              g.unit !== null && (
                                <span className="receipt-association__line-qty">
                                  {`${g.count} × ${formatCents(g.unit)}`}
                                </span>
                              )}
                          </span>
                          <span className="receipt-association__line-end">
                            <span>{formatCents(g.total)}</span>
                            {/* Re-map this PRODUCT to a different budget flow (not
                          just a different event). The rule is per-product, so
                          the dropdown sits on the canonical group row and moves
                          every member line together; the current flow is
                          excluded from the choices. */}
                            {canEdit && g.prod && (
                              <IonSelect
                                className="receipt-association__move"
                                aria-label={`Move ${d.label} to a different flow`}
                                placeholder="Move"
                                value={null}
                                disabled={mapBusy}
                                onIonChange={(e) => {
                                  const flowId = e.detail.value as string;
                                  if (flowId && g.prod) {
                                    void handleMap(
                                      g.prod,
                                      g.taxonomyVer,
                                      flowId,
                                    );
                                  }
                                }}
                              >
                                {itemPickerOptions(b.flowId)}
                              </IonSelect>
                            )}
                          </span>
                        </div>
                        {d.showMembers &&
                          d.entries.map((e) => (
                            <div
                              key={e.key}
                              className="receipt-association__subline"
                            >
                              <span>{e.nm}</span>
                              <span>{memberAmount(e)}</span>
                            </div>
                          ))}
                      </React.Fragment>
                    );
                  })}
                  <div className="receipt-association__fee">
                    <span>{b.fee.label}</span>
                    <span>{formatCents(b.fee.amt)}</span>
                  </div>
                </>
              )}
              <div className="receipt-association__card-total">
                <span>Total</span>
                <span data-testid={`bucket-total-${b.flowId}`}>
                  {formatCents(b.amt)}
                </span>
              </div>
            </div>
          );
        })}

        {/* The footer speaks for the itemized split; a receipt whose card-only
            lines have nothing itemizable has no split to report. */}
        {derived.itemized && (
          <div
            className="receipt-association__footer"
            data-testid="association-footer"
          >
            <div className="receipt-association__total-row">
              <span>Added to Budget</span>
              <span data-testid="attributed-total">
                {formatCents(totals.attributed)}
              </span>
            </div>
            {settled && !splitLocked && (
              <IonNote
                className="receipt-association__track-note"
                data-testid="settled-note"
              >
                This receipt is in your budget. Change a group to update it.
              </IonNote>
            )}
            {confirmReason && !splitLocked && (
              /* The locked message renders once, as the banner up top - a
                 second copy in the footer is noise. */
              <IonNote
                className="receipt-association__track-note"
                data-testid="confirm-reason"
              >
                {confirmReason}
              </IonNote>
            )}
          </div>
        )}

        {canEdit && pickerBucket && (
          <ReceiptEventPickerDialog
            isOpen={pickerItemId !== null}
            onClose={() => setPickerItemId(null)}
            flowNm={pickerBucket.flowNm}
            candidates={pickerBucket.events}
            selected={effectiveEvent(pickerBucket)}
            defaultEvent={pickerBucket.event}
            onSelect={(schId, pos) => {
              setDirty(true);
              setOverrides((prev) => ({
                ...prev,
                [pickerBucket.flowId]: {
                  flowId: pickerBucket.flowId,
                  schId,
                  pos,
                },
              }));
              setPickerItemId(null);
            }}
          />
        )}

        <SubscribeToPremiumModal
          isOpen={showUpgrade}
          onClose={() => setShowUpgrade(false)}
        />
      </div>
    );
  },
);

ReceiptAssociation.displayName = 'ReceiptAssociation';

export default ReceiptAssociation;
