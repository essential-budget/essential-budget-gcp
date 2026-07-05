/**
 * Receipt itemized-association panel (association plan, D7 / slice 5b;
 * unified line-items card per Track 3 slice C1, D13-D16).
 *
 * The association workspace on the receipt detail page. First in the column
 * sits the unified `ReceiptLineItemsCard` (every product with its mapping
 * status, joined from the lines the page lifted out of the review body and
 * the lineId -> Item lookup derived from the proposal here). Below it, EDIT
 * MODE ONLY, the "Transaction mapping" checklist (single-product map, bulk
 * map, AI suggest) - read-only mapping status lives on the card's chips, so
 * the checklist renders no read-only copy of itself (D16). Then one
 * event-grouped card per budget Item (its product lines + the synthetic
 * "Receipt taxes/fees" line + a card total), and a sticky footer with the
 * running itemized total and the not-committable reason (the page's toolbar
 * Save commits the split into event transactions).
 *
 * Mapping picks are DRAFTS (the page edit-mode contract: nothing persists until
 * the toolbar Save): a pick lands in local draft state and the split preview
 * refetches with the drafts overlaid server-side, so lines move instantly with
 * nothing written. `commit()` persists the drafts through the same atomic bulk
 * endpoint as the shopping list's remembered rules (so a saved pick still
 * auto-resolves future receipts), then posts the split; `reset()` (the toolbar
 * undo arrow / Back-discard) drops them.
 * Each card's event can be re-targeted to another of the Item's open events via
 * the "Change" picker (D3 / slice 5c); the chosen overrides ride the Confirm.
 * Slice 6 adds multi-select bulk map. Slice 7 adds a one-tap "Suggest with AI"
 * that (premium) asks the model where every unmapped product belongs and saves
 * the confident matches via the same atomic bulk path; free users tap into the
 * upgrade paywall instead. Slice 8 (D5): an optional `targetEvent` (set when the
 * receipt was scanned/opened from inside an event) pre-selects that event as the
 * owning Item's bucket default. An un-itemized receipt (no product lines)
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
  IonCheckbox,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonSelect,
  IonSelectOption,
  IonSpinner,
} from '@ionic/react';
import type {
  AssociationEventChoice,
  ProposedBucket,
  ProposedEvent,
  ProposedLine,
  SetProductMapping,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { DateUtils, PRODUCT_TAXONOMY_VERSION } from '@my-eb-app/shared';
import { useProductMappings } from '@/features/shopping/hooks/useProductMappings';
import FieldLabel from '@/core/components/FieldLabel';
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
  type ReceiptLineItemsView,
} from './ReceiptLineItemsCard';
import '../receipts.scss';

interface ReceiptAssociationProps {
  budgetId: string;
  receiptId: string;
  /**
   * Slice 8 (D5): the event this receipt was opened from (scanned / tapped
   * inside an event-edit). The bucket whose Item owns this event pre-selects it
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
   * host page (Track 3 D7). Joined here with the proposal's lineId -> Item
   * mapping and rendered as the unified `ReceiptLineItemsCard` at the top of
   * this column. Null/absent while the receipt detail loads.
   */
  lineItems?: ReceiptLineItemsView | null;
}

/** The split's commit-readiness, surfaced to the host page's toolbar Save. */
export interface AssociationCommitState {
  /** The receipt has product lines to associate at all. */
  itemized: boolean;
  /** Lines still missing a budget Item target (Save stays disabled while > 0). */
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
    },
    ref,
  ) => {
    const { proposal, loading, error, reload, confirm } = useReceiptAssociation(
      budgetId,
      receiptId,
    );
    const mapping = useProductMappings(budgetId);
    // The "Map to" pickers list only EXPENSE Items (a receipt line is a purchase,
    // so income/transfer Items are never valid targets), sorted A-Z so a long list
    // is scannable. The full `mapping.items` stays intact for resolving any existing
    // mapping; only the picker is narrowed.
    const pickerItems = useMemo(
      () =>
        mapping.items
          .filter(
            (it) =>
              mapping.categories.find((c) => c.id === it.cat)?.typ === 'E',
          )
          .sort((a, b) => a.nm.localeCompare(b.nm)),
      [mapping.items, mapping.categories],
    );
    // The Map/Move pickers split the items by Transaction Tracking: tracked
    // items first (a receipt posts real transactions, so they are the natural
    // targets), then the untracked ones under a note that picking one turns
    // tracking ON (the confirm does that, Q-c) - the split makes that
    // consequence visible at pick time. Headers are disabled options
    // (IonSelect has no option groups). `excludeItemId` drops the product's
    // current item from a Move picker. Headers only render when both groups
    // exist or a note is needed; an all-tracked budget gets a plain list.
    const itemPickerOptions = (excludeItemId?: string) => {
      const tracked = pickerItems.filter(
        (it) => !!it.trk && it.id !== excludeItemId,
      );
      const untracked = pickerItems.filter(
        (it) => !it.trk && it.id !== excludeItemId,
      );
      const toOption = (it: (typeof pickerItems)[number]) => (
        <IonSelectOption key={it.id} value={it.id}>
          {it.nm}
        </IonSelectOption>
      );
      if (untracked.length === 0) return tracked.map(toOption);
      return [
        ...(tracked.length > 0
          ? [
              <IonSelectOption
                key="__tracked-header"
                value=""
                disabled
                className="receipt-association__picker-group"
              >
                Tracking transactions
              </IonSelectOption>,
              ...tracked.map(toOption),
            ]
          : []),
        <IonSelectOption
          key="__untracked-header"
          value=""
          disabled
          className="receipt-association__picker-group"
        >
          Selecting turns on transaction tracking
        </IonSelectOption>,
        ...untracked.map(toOption),
      ];
    };
    // Premium status is session-stable (mirrors RecipesPage's AI gate), so the
    // client check is a fast pre-check; the suggest route also enforces premium.
    const isPremium = subscriptionService.isPremium();
    const { presentInfo, presentSuccess } = useAppToast();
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
    // D3: per-Item event re-targets the user picked, keyed by itemId. Kept across a
    // reload (mapping another product must not reset an event choice); the page
    // re-keys this component per receipt, so it resets when the receipt changes.
    const [overrides, setOverrides] = useState<
      Record<string, AssociationEventChoice>
    >({});
    // The bucket whose event picker is open (null = closed).
    const [pickerItemId, setPickerItemId] = useState<string | null>(null);
    // Slice 6: receipt-line ids the user has multi-selected for a bulk map. Reset
    // per receipt by the page `key`; stale ids (a line already mapped away) are
    // ignored because every read intersects with the current Needs-mapping lines.
    const [selectedLineIds, setSelectedLineIds] = useState<Set<string>>(
      () => new Set(),
    );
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
      (prod: string, taxonomyVer: number, itemId: string) =>
        applyDraftPicks([{ prod, taxonomyVer, itemId, src: 'M' }]),
      [applyDraftPicks],
    );

    // Duplicate products now render as one collapsed row, so selection is
    // group-level: toggling a row flips ALL of that group's underlying line ids
    // together (checked only when every copy is already selected).
    const toggleGroup = useCallback((ids: string[]) => {
      setSelectedLineIds((prev) => {
        const next = new Set(prev);
        const allOn = ids.every((id) => next.has(id));
        for (const id of ids) {
          if (allOn) next.delete(id);
          else next.add(id);
        }
        return next;
      });
    }, []);

    // Draft every selected product to ONE Item (D7 bulk-manual-map), deduped by
    // product key (a collapsed duplicate row contributes several same-`prod`
    // lines), then preview. The picks are local, so the selection clears
    // immediately; persistence happens in one atomic bulk save on the page's
    // Save.
    const handleBulkMap = useCallback(
      async (itemId: string, lines: ProposedLine[]) => {
        const seen = new Set<string>();
        const picks: SetProductMapping[] = [];
        for (const l of lines) {
          if (!l.prod || seen.has(l.prod)) continue;
          seen.add(l.prod);
          picks.push({
            prod: l.prod,
            taxonomyVer: l.taxonomyVer,
            itemId,
            src: 'M',
          });
        }
        if (picks.length === 0) return;
        setSelectedLineIds(new Set());
        await applyDraftPicks(picks);
      },
      [applyDraftPicks],
    );

    // Slice 7 (premium): ask the model where every unmapped product belongs;
    // the confident matches (the model returns itemId=null when it is unsure,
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
            return s && s.itemId
              ? [
                  {
                    prod: l.prod,
                    taxonomyVer: l.taxonomyVer,
                    itemId: s.itemId,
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
          setSelectedLineIds(new Set());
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
    // against the Item's candidate events) when present, else the server default.
    const effectiveEvent = useCallback(
      (b: ProposedBucket): ProposedEvent | null => {
        const o = overrides[b.itemId];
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

    // lineId -> mapped budget Item name, for the unified line-items card's
    // status chips (D15). Derived from the proposal's buckets, which already
    // have any draft picks overlaid (the preview refetches with them), so a
    // drafted map updates the chip instantly without persisting anything.
    const mappedItemByLineId = useMemo(() => {
      const byId = new Map<string, string>();
      for (const b of proposal?.buckets ?? []) {
        for (const l of b.lines) byId.set(l.id, b.itemNm);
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
          // Persisted what it could; a skipped product (its target Item is not
          // in this budget) stays unmapped, so surface it instead of posting a
          // split the user did not preview.
          void reload();
          const n = result.data.skipped.length;
          throw new Error(
            `${n} product${n === 1 ? '' : 's'} couldn't be mapped to that item.`,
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
      setSelectedLineIds(new Set());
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
    // bucket's Item owns it, so the scan/open context's event becomes that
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
          if (next[b.itemId]) continue;
          const match = b.events.find(
            (e) => e.schId === targetEvent.schId && e.pos === targetEvent.pos,
          );
          if (match) {
            next[b.itemId] = {
              itemId: b.itemId,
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

    // Cards sort alphabetically by budget item name (the server emits them in
    // first-mapped order, which reads as random), matching the pickers' A-Z
    // order so a just-mapped product lands where the eye expects it.
    const orderedBuckets = [...buckets].sort((a, b) =>
      a.itemNm.localeCompare(b.itemNm),
    );

    const pickerBucket = buckets.find((b) => b.itemId === pickerItemId) ?? null;

    // Slice 6 bulk multi-select: the mappable Needs-mapping lines and the subset the
    // user has selected (intersected with the current lines so a stale id is a no-op).
    const mappableLines = needsMapping.filter((l) => !!l.prod);
    const mappableLineIds = mappableLines.map((l) => l.id);
    const selectedLines = mappableLines.filter((l) =>
      selectedLineIds.has(l.id),
    );
    const allSelected =
      mappableLineIds.length > 0 &&
      mappableLineIds.every((id) => selectedLineIds.has(id));

    // EDITING: one row per PRODUCT canonical, so the checklist row (and its
    // Map dropdown) speaks for exactly what the rule maps - every line of that
    // product. READ-ONLY: the printed lines as the receipt shows them (only
    // identical duplicates merge). Selection + bulk map still ride the
    // underlying line ids; the count shown to the user is the number of
    // distinct rows selected.
    const collapseMode = canEdit ? 'product' : 'printed';
    const needsGroups = collapseReceiptLines(
      [...needsMapping].sort(byLineName),
      collapseMode,
    );
    const selectedGroupCount = needsGroups.filter(
      (g) => g.prod && g.ids.every((id) => selectedLineIds.has(id)),
    ).length;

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
        {/* The unified line-items card leads the column (D13): every product,
            alphabetical, with its mapping status chip. */}
        {hasLines && (
          <ReceiptLineItemsCard
            lines={lineItems.lines}
            taxCents={lineItems.taxCents}
            cur={lineItems.cur}
            country={lineItems.country}
            mappedItemByLineId={mappedItemByLineId}
          />
        )}
        {/* The mapping checklist is an edit-mode workspace (D16): read-only,
            the unified card's chips already say what remains unmapped. */}
        {canEdit && needsMapping.length > 0 && (
          <div
            className="receipt-association__needs"
            data-testid="needs-mapping"
          >
            <div className="receipt-association__needs-head">
              <FieldLabel
                label="Transaction mapping"
                info="Match each scanned item to a budget item so its cost is added to your budget. Use Suggest with AI to fill these in, or pick from the list, then confirm to post them."
              />
              {mapBusy && (
                <IonSpinner
                  className="receipt-association__map-busy"
                  data-testid="map-busy"
                />
              )}
              {canEdit && mappableLineIds.length > 0 && (
                <IonButton
                  fill="outline"
                  size="small"
                  disabled={suggesting || mapBusy}
                  onClick={() => handleAiTap(mappableLines)}
                  data-testid="ai-suggest"
                >
                  Suggest with AI
                </IonButton>
              )}
            </div>
            {canEdit && !isPremium && mappableLineIds.length > 0 && (
              <div className="receipt-association__ai">
                <IonNote
                  className="receipt-association__ai-note"
                  data-testid="ai-premium-note"
                >
                  Premium maps every product in one tap.
                </IonNote>
              </div>
            )}
            {canEdit && mappableLineIds.length > 0 && (
              <IonItem
                lines="none"
                className="receipt-association__select-all"
                data-testid="select-all-row"
              >
                <IonCheckbox
                  slot="start"
                  aria-label="Select all products"
                  checked={allSelected}
                  indeterminate={selectedLines.length > 0 && !allSelected}
                  onIonChange={(e) =>
                    setSelectedLineIds(
                      e.detail.checked ? new Set(mappableLineIds) : new Set(),
                    )
                  }
                  data-testid="select-all-checkbox"
                />
                <IonLabel>Select all</IonLabel>
                {selectedGroupCount > 0 && (
                  <IonSelect
                    slot="end"
                    className="receipt-association__bulk-select"
                    aria-label={`Map ${selectedGroupCount} selected products`}
                    placeholder={`Map ${selectedGroupCount} to...`}
                    data-testid="bulk-map-bar"
                    // Controlled-null so the select always re-fires: an uncontrolled
                    // select keeps the picked value, and picking the SAME item again
                    // (retry after a failure / a second batch) never fires ionChange.
                    value={null}
                    disabled={mapBusy}
                    onIonChange={(e) => {
                      const itemId = e.detail.value as string;
                      if (itemId) void handleBulkMap(itemId, selectedLines);
                    }}
                  >
                    {itemPickerOptions()}
                  </IonSelect>
                )}
              </IonItem>
            )}
            <IonList>
              {needsGroups.map((g) => {
                const d = groupDisplay(g, canEdit);
                return (
                  <IonItem key={g.key} lines="none">
                    {canEdit && g.prod && (
                      <IonCheckbox
                        slot="start"
                        aria-label={`Select ${d.label}`}
                        checked={g.ids.every((id) => selectedLineIds.has(id))}
                        onIonChange={() => toggleGroup(g.ids)}
                      />
                    )}
                    <IonLabel>
                      {/* Same row anatomy as the Item bucket cards below:
                          name (with the collapsed-qty note under it) on the
                          left, the amount right-aligned on the same row. */}
                      <div className="receipt-association__line">
                        <span className="receipt-association__line-name">
                          {d.label}
                          {!d.showMembers && g.count > 1 && g.unit !== null && (
                            <span className="receipt-association__line-qty">
                              {`${g.count} × ${formatCents(g.unit)}`}
                            </span>
                          )}
                        </span>
                        <span className="receipt-association__line-end">
                          <span>{formatCents(g.total)}</span>
                        </span>
                      </div>
                      {d.showMembers &&
                        d.entries.map((e) => (
                          <span
                            key={e.key}
                            className="receipt-association__subline"
                          >
                            <span>{e.nm}</span>
                            <span>{memberAmount(e, g.count)}</span>
                          </span>
                        ))}
                    </IonLabel>
                    {canEdit && g.prod && (
                      <IonSelect
                        slot="end"
                        aria-label={`Map ${d.label}`}
                        placeholder="Map to..."
                        value={null}
                        disabled={mapBusy}
                        onIonChange={(e) => {
                          const itemId = e.detail.value as string;
                          if (itemId && g.prod) {
                            void handleMap(g.prod, g.taxonomyVer, itemId);
                          }
                        }}
                      >
                        {itemPickerOptions()}
                      </IonSelect>
                    )}
                  </IonItem>
                );
              })}
            </IonList>
          </div>
        )}

        {orderedBuckets.map((b) => {
          const ev = effectiveEvent(b);
          return (
            <div
              key={b.itemId}
              className="receipt-association__card"
              data-testid={`bucket-${b.itemId}`}
            >
              <div className="receipt-association__card-head">
                <span className="receipt-association__card-item">
                  {b.itemNm}
                  {(proposal.resolvedItemIds ?? []).includes(b.itemId) && (
                    /* This Item's amount from the receipt sits in a completed
                       event: the badge names exactly which part of the split
                       the filed-to-History lock is about. */
                    <span
                      className="receipt-association__filed-chip"
                      data-testid={`filed-badge-${b.itemId}`}
                    >
                      Filed to History
                    </span>
                  )}
                </span>
                <div className="receipt-association__card-event">
                  <span data-testid={`bucket-event-${b.itemId}`}>
                    {/* Three honest states when no event is selected: the
                        item has no open events at all (dead end until one
                        exists); no open event covers the receipt's date
                        (NAMED, so "this date" never reads as "today" -
                        Change can target any open event); or the receipt
                        has no date to match against. */}
                    {ev
                      ? ev.label || ev.dueOn
                      : b.events.length === 0
                        ? 'No open events for this item'
                        : proposal.receiptDateIso
                          ? `No open event covers ${DateUtils.formatDate(
                              DateUtils.toDateAtNoon(proposal.receiptDateIso),
                            )}`
                          : 'The receipt has no date; pick an event'}
                  </span>
                  {canEdit && b.events.length > 0 && (
                    <IonButton
                      fill="clear"
                      size="small"
                      onClick={() => setPickerItemId(b.itemId)}
                      data-testid={`change-event-${b.itemId}`}
                    >
                      Change
                    </IonButton>
                  )}
                </div>
              </div>
              {collapseReceiptLines(
                [...b.lines].sort(byLineName),
                collapseMode,
              ).map((g) => {
                const d = groupDisplay(g, canEdit);
                return (
                  <React.Fragment key={g.key}>
                    <div className="receipt-association__line">
                      <span className="receipt-association__line-name">
                        {d.label}
                        {!d.showMembers && g.count > 1 && g.unit !== null && (
                          <span className="receipt-association__line-qty">
                            {`${g.count} × ${formatCents(g.unit)}`}
                          </span>
                        )}
                      </span>
                      <span className="receipt-association__line-end">
                        <span>{formatCents(g.total)}</span>
                        {/* Re-map this PRODUCT to a different budget item (not
                          just a different event). The rule is per-product, so
                          the dropdown sits on the canonical group row and moves
                          every member line together; the current item is
                          excluded from the choices. */}
                        {canEdit && g.prod && (
                          <IonSelect
                            className="receipt-association__move"
                            aria-label={`Move ${d.label} to a different item`}
                            placeholder="Move to..."
                            value={null}
                            disabled={mapBusy}
                            onIonChange={(e) => {
                              const itemId = e.detail.value as string;
                              if (itemId && g.prod) {
                                void handleMap(g.prod, g.taxonomyVer, itemId);
                              }
                            }}
                          >
                            {itemPickerOptions(b.itemId)}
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
                          <span>{memberAmount(e, g.count)}</span>
                        </div>
                      ))}
                  </React.Fragment>
                );
              })}
              <div className="receipt-association__fee">
                <span>{b.fee.label}</span>
                <span>{formatCents(b.fee.amt)}</span>
              </div>
              <div className="receipt-association__card-total">
                <span>Total</span>
                <span data-testid={`bucket-total-${b.itemId}`}>
                  {formatCents(b.amt)}
                </span>
              </div>
              {!b.trk && (
                <IonNote
                  className="receipt-association__track-note"
                  data-testid={`track-note-${b.itemId}`}
                >
                  Adding to your budget will turn on tracking for this item.
                </IonNote>
              )}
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
            itemNm={pickerBucket.itemNm}
            candidates={pickerBucket.events}
            selected={effectiveEvent(pickerBucket)}
            defaultEvent={pickerBucket.event}
            onSelect={(schId, pos) => {
              setDirty(true);
              setOverrides((prev) => ({
                ...prev,
                [pickerBucket.itemId]: {
                  itemId: pickerBucket.itemId,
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
