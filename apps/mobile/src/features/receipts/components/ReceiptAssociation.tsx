/**
 * Receipt itemized-association panel (association plan, D7 / slice 5b).
 *
 * The association workspace on the receipt detail page: a pinned "Needs mapping"
 * section (single-product map), one event-grouped card per budget Item (its
 * product lines + the synthetic "Receipt taxes/fees" line + a card total), and a
 * sticky footer with the running itemized total, the Q-c "tracking will turn on"
 * note, and the Confirm action (disabled with a visible reason until every real
 * product line is mapped, D4). Confirm commits the split into event transactions.
 *
 * Mapping reuses the canonical `useProductMappings` hook (the same remembered
 * rule the shopping list edits), so a product mapped here auto-resolves on every
 * future receipt; after a map the recomputed split is refetched via `reload`.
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
} from '@ionic/react';
import type {
  AssociationEventChoice,
  ProposedBucket,
  ProposedEvent,
  ProposedLine,
  SetProductMapping,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { useProductMappings } from '@/features/shopping/hooks/useProductMappings';
import FieldLabel from '@/core/components/FieldLabel';
import AiPigLoader from '@/core/components/AiPigLoader';
import { useAppToast } from '@/core/hooks/useAppToast';
import { subscriptionService } from '@/core/features/subscription/services/SubscriptionService';
import { SubscribeToPremiumModal } from '@/core/features/subscription/components/SubscribeToPremiumModal';
import { useReceiptAssociation } from '../hooks/useReceiptAssociation';
import { collapseReceiptLines } from '../utils/collapseReceiptLines';
import { formatCents } from './ItemizeReceiptDialog';
import ReceiptEventPickerDialog from './ReceiptEventPickerDialog';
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
   * The split is already posted to the budget (transactions exist). Drives the
   * delete dialog's keep-or-delete-transactions choice on the host page.
   */
  posted: boolean;
  /** Why the split is not yet committable, for inline guidance (else null). */
  reason: string | null;
}

export interface ReceiptAssociationHandle {
  /**
   * Post (or re-post) the itemized split if it is ready. Resolves to whether it
   * actually committed to the budget. A no-op (returns false) when not ready.
   */
  commit: () => Promise<boolean>;
}

const ReceiptAssociation = forwardRef<
  ReceiptAssociationHandle,
  ReceiptAssociationProps
>(({ budgetId, receiptId, targetEvent, onStateChange }, ref) => {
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
          (it) => mapping.categories.find((c) => c.id === it.cat)?.typ === 'E',
        )
        .sort((a, b) => a.nm.localeCompare(b.nm)),
    [mapping.items, mapping.categories],
  );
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

  // Persist the product's rule (the "always" mapping), then refetch the split so
  // the line moves out of Needs-mapping into its Item's card.
  const handleMap = useCallback(
    (prod: string, taxonomyVer: number, itemId: string) => {
      setDirty(true);
      void mapping.setAlways(prod, taxonomyVer, itemId).then(() => reload());
    },
    [mapping, reload],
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

  // Map every selected product to ONE Item in a single atomic request (D7 free
  // bulk-manual-map), clear the selection, then refetch the recomputed split.
  // Selecting a collapsed duplicate row contributes several same-`prod` lines,
  // so dedupe by product key - one rule per product, no redundant upserts.
  const handleBulkMap = useCallback(
    (itemId: string, lines: ProposedLine[]) => {
      const seen = new Set<string>();
      const inputs: SetProductMapping[] = [];
      for (const l of lines) {
        if (!l.prod || seen.has(l.prod)) continue;
        seen.add(l.prod);
        inputs.push({
          prod: l.prod,
          taxonomyVer: l.taxonomyVer,
          itemId,
          src: 'M',
        });
      }
      if (inputs.length === 0) return;
      setDirty(true);
      setSelectedLineIds(new Set());
      void mapping.setMany(inputs).then(() => reload());
    },
    [mapping, reload],
  );

  // Slice 7 (premium): ask the model where every unmapped product belongs, then
  // persist only the confident matches (the model returns itemId=null when it is
  // unsure, so a non-null id IS the confidence signal) in ONE atomic bulk call,
  // tagged src 'A' (AI-confirmed). A read failure (offline / 403 / 429) is
  // already toasted by the request seam; nothing maps and the user falls back to
  // the manual bulk path. Every outcome gives feedback so the action never
  // appears to do nothing: a success toast when rows map, and an info toast
  // ("couldn't confidently match") when the model returns no confident id.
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
        const inputs: SetProductMapping[] = mappable.flatMap((l) => {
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
        if (inputs.length === 0) {
          presentInfo(
            "AI couldn't confidently match these. Map them from the list.",
          );
          return;
        }
        setDirty(true);
        setSelectedLineIds(new Set());
        const result = await mapping.setMany(inputs);
        reload();
        // Only claim success when the save actually landed (a failed setMany is
        // already toasted by the request seam).
        if (result.ok) {
          const n = inputs.length;
          presentSuccess(
            n < mappable.length
              ? `Mapped ${n} of ${mappable.length} with AI. Map the rest from the list.`
              : `Mapped ${n} ${n === 1 ? 'product' : 'products'} with AI.`,
          );
        }
      } finally {
        setSuggesting(false);
      }
    },
    [mapping, reload, presentInfo, presentSuccess],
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
    // Already posted (survives leaving + reopening) and unchanged since: a settled
    // state, not a re-invite to post. A user edit re-opens it via `dirty`.
    const settled = proposal.associated && canConfirm && !dirty;
    const reason = !canConfirm
      ? needsMapping.length > 0
        ? 'Map every product to add to your budget.'
        : 'Pick an event for every group.'
      : null;
    return {
      itemized: buckets.length > 0 || needsMapping.length > 0,
      unmappedCount: needsMapping.length,
      canConfirm,
      settled,
      canCommit: canConfirm && !settled,
      posted: !!proposal.associated,
      reason,
    };
  }, [proposal, dirty, effectiveEvent]);

  // Post (or re-post) the split if it is ready - invoked by the page's toolbar
  // Save (the in-component confirm button is gone). No-op when not committable.
  const commit = useCallback(async (): Promise<boolean> => {
    if (!derived.canCommit) return false;
    return handleConfirm();
  }, [derived.canCommit, handleConfirm]);

  useImperativeHandle(ref, () => ({ commit }), [commit]);

  // Publish the split status to the host page (Save gating + discard warning).
  useEffect(() => {
    onStateChange?.({
      itemized: derived.itemized,
      unmappedCount: derived.unmappedCount,
      canCommit: derived.canCommit,
      dirty,
      posted: derived.posted,
      reason: derived.reason,
    });
  }, [derived, dirty, onStateChange]);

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
        <IonButton fill="outline" size="small" onClick={() => void reload()}>
          Try again
        </IonButton>
      </div>
    );
  }

  if (!proposal) return null;
  const { buckets, needsMapping, totals } = proposal;

  // No itemizable products (un-itemized receipt): nothing to associate.
  if (buckets.length === 0 && needsMapping.length === 0) return null;

  // Split status comes from `derived` (the single source the host page also
  // reads). The in-component confirm button is gone - the page's toolbar Save
  // commits - so the footer only needs `settled` and the not-ready `reason`.
  const { settled, reason: confirmReason } = derived;

  // Alphabetical-by-name ordering, applied to every product list so the
  // needs-mapping checklist and each card's mapped lines read in a predictable,
  // scannable order regardless of the receipt's printed line order.
  const byLineName = (a: ProposedLine, b: ProposedLine) =>
    (a.nm ?? a.prod ?? '').localeCompare(b.nm ?? b.prod ?? '');

  const pickerBucket = buckets.find((b) => b.itemId === pickerItemId) ?? null;

  // Slice 6 bulk multi-select: the mappable Needs-mapping lines and the subset the
  // user has selected (intersected with the current lines so a stale id is a no-op).
  const mappableLines = needsMapping.filter((l) => !!l.prod);
  const mappableLineIds = mappableLines.map((l) => l.id);
  const selectedLines = mappableLines.filter((l) => selectedLineIds.has(l.id));
  const allSelected =
    mappableLineIds.length > 0 &&
    mappableLineIds.every((id) => selectedLineIds.has(id));

  // Collapse duplicate products (same item + same price) into one row each, so
  // a receipt that rang the same thing up twice shows "x2" instead of two
  // identical rows. Selection + bulk map still ride the underlying line ids; the
  // count shown to the user is the number of distinct rows (groups) selected.
  const needsGroups = collapseReceiptLines([...needsMapping].sort(byLineName));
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
      {needsMapping.length > 0 && (
        <div className="receipt-association__needs" data-testid="needs-mapping">
          <div className="receipt-association__needs-head">
            <FieldLabel
              label="Transaction mapping"
              info="Match each scanned item to a budget item so its cost is added to your budget. Use Suggest with AI to fill these in, or pick from the list, then confirm to post them."
            />
            {mappableLineIds.length > 0 && (
              <IonButton
                fill="outline"
                size="small"
                disabled={suggesting}
                onClick={() => handleAiTap(mappableLines)}
                data-testid="ai-suggest"
              >
                Suggest with AI
              </IonButton>
            )}
          </div>
          {!isPremium && mappableLineIds.length > 0 && (
            <div className="receipt-association__ai">
              <IonNote
                className="receipt-association__ai-note"
                data-testid="ai-premium-note"
              >
                Premium maps every product in one tap.
              </IonNote>
            </div>
          )}
          {mappableLineIds.length > 0 && (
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
                  onIonChange={(e) => {
                    const itemId = e.detail.value as string;
                    if (itemId) handleBulkMap(itemId, selectedLines);
                  }}
                >
                  {pickerItems.map((it) => (
                    <IonSelectOption key={it.id} value={it.id}>
                      {it.nm}
                    </IonSelectOption>
                  ))}
                </IonSelect>
              )}
            </IonItem>
          )}
          <IonList>
            {needsGroups.map((g) => (
              <IonItem key={g.key} lines="none">
                {g.prod && (
                  <IonCheckbox
                    slot="start"
                    aria-label={`Select ${g.nm ?? g.prod}`}
                    checked={g.ids.every((id) => selectedLineIds.has(id))}
                    onIonChange={() => toggleGroup(g.ids)}
                  />
                )}
                <IonLabel>
                  {g.nm ?? g.prod ?? 'Item'}
                  {g.count > 1 && (
                    <span className="receipt-association__line-qty">
                      {`${g.count} × ${formatCents(g.unit)}`}
                    </span>
                  )}
                  <IonNote className="receipt-association__line-amt">
                    {formatCents(g.total)}
                  </IonNote>
                </IonLabel>
                {g.prod && (
                  <IonSelect
                    slot="end"
                    aria-label={`Map ${g.nm ?? g.prod}`}
                    placeholder="Map to..."
                    onIonChange={(e) => {
                      const itemId = e.detail.value as string;
                      if (itemId && g.prod) {
                        handleMap(g.prod, g.taxonomyVer, itemId);
                      }
                    }}
                  >
                    {pickerItems.map((it) => (
                      <IonSelectOption key={it.id} value={it.id}>
                        {it.nm}
                      </IonSelectOption>
                    ))}
                  </IonSelect>
                )}
              </IonItem>
            ))}
          </IonList>
        </div>
      )}

      {buckets.map((b) => {
        const ev = effectiveEvent(b);
        return (
          <div
            key={b.itemId}
            className="receipt-association__card"
            data-testid={`bucket-${b.itemId}`}
          >
            <div className="receipt-association__card-head">
              <span className="receipt-association__card-item">{b.itemNm}</span>
              <div className="receipt-association__card-event">
                <span data-testid={`bucket-event-${b.itemId}`}>
                  {ev ? ev.label || ev.dueOn : 'No open event for this date'}
                </span>
                {b.events.length > 0 && (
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
            {collapseReceiptLines([...b.lines].sort(byLineName)).map((g) => (
              <div key={g.key} className="receipt-association__line">
                <span className="receipt-association__line-name">
                  {g.nm ?? g.prod ?? 'Item'}
                  {g.count > 1 && (
                    <span className="receipt-association__line-qty">
                      {`${g.count} × ${formatCents(g.unit)}`}
                    </span>
                  )}
                </span>
                <span className="receipt-association__line-end">
                  <span>{formatCents(g.total)}</span>
                  {/* Re-map this product to a DIFFERENT budget item (not just a
                      different event). Reuses the remembered-rule path, so the
                      split refetches and the line moves to the chosen item's
                      card. The current item is excluded from the choices. */}
                  {g.prod && (
                    <IonSelect
                      className="receipt-association__move"
                      aria-label={`Move ${g.nm ?? g.prod} to a different item`}
                      placeholder="Move to..."
                      onIonChange={(e) => {
                        const itemId = e.detail.value as string;
                        if (itemId && g.prod) {
                          handleMap(g.prod, g.taxonomyVer, itemId);
                        }
                      }}
                    >
                      {pickerItems
                        .filter((it) => it.id !== b.itemId)
                        .map((it) => (
                          <IonSelectOption key={it.id} value={it.id}>
                            {it.nm}
                          </IonSelectOption>
                        ))}
                    </IonSelect>
                  )}
                </span>
              </div>
            ))}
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
        {settled && (
          <IonNote
            className="receipt-association__track-note"
            data-testid="settled-note"
          >
            This receipt is in your budget. Change a group to update it.
          </IonNote>
        )}
        {confirmReason && (
          <IonNote
            className="receipt-association__track-note"
            data-testid="confirm-reason"
          >
            {confirmReason}
          </IonNote>
        )}
      </div>

      {pickerBucket && (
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
});

ReceiptAssociation.displayName = 'ReceiptAssociation';

export default ReceiptAssociation;
