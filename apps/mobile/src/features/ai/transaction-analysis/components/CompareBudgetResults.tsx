import React, { useState, useMemo } from 'react';
import {
  IonList,
  IonItem,
  IonLabel,
  IonButton,
  IonText,
  IonListHeader,
  IonNote,
} from '@ionic/react';
import { checkmarkCircleOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import ItemEditModal from '@/features/budget-tracker/items-mgmt/components/ItemEditModal';
import { NumberUtils } from '@my-eb-app/shared';
import type {
  BudgetAnalysisResponse,
  AnalysisNewItem,
} from '@my-eb-app/shared';
import { frequencyToSchedule } from '../utils/frequencyToSchedule';
import type {
  Item,
  Account,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { useApp } from '@/core/features/app/contexts/AppContext';
import './CompareBudgetResults.scss';

const formatFrequency = (freq: string): string => {
  switch (freq) {
    case 'weekly':
      return '/wk';
    case 'biweekly':
      return '/2wk';
    case 'semi_monthly':
      return '/2mo';
    case 'monthly':
      return '/mo';
    case 'quarterly':
      return '/qtr';
    case 'annually':
      return '/yr';
    default:
      return '';
  }
};

// Derive a "Found N …" sentence from the live visible counts so the header
// stays in sync as the user dismisses or processes rows. Returns '' when
// nothing remains (the parent already hides the block in that case).
export function buildCompareBudgetSummary(
  newCount: number,
  updateCount: number,
  removalCount: number,
): string {
  const parts: string[] = [];
  if (newCount > 0)
    parts.push(`${newCount} new charge${newCount === 1 ? '' : 's'}`);
  if (updateCount > 0)
    parts.push(`${updateCount} budget update${updateCount === 1 ? '' : 's'}`);
  if (removalCount > 0)
    parts.push(`${removalCount} inactive item${removalCount === 1 ? '' : 's'}`);
  if (parts.length === 0) return '';
  if (parts.length === 1) return `Found ${parts[0]}.`;
  if (parts.length === 2) return `Found ${parts[0]} and ${parts[1]}.`;
  return `Found ${parts[0]}, ${parts[1]}, and ${parts[2]}.`;
}

interface CompareBudgetResultsProps {
  analysis: BudgetAnalysisResponse;
  accounts: Account[];
  categories: Category[];
  items: Item[];
  budgetId: string;
  currency: string;
}

/**
 * Results display for the "Compare Budget with Bank Activity" mode.
 * Shows new items, amount changes, and removals from AI budget analysis.
 *
 * Migrated from BudgetAnalysisModal — this is the content portion only,
 * without the StandardModalLayout wrapper (that's handled by ReconciliationDialog).
 */
export function CompareBudgetResults({
  analysis,
  accounts,
  categories,
  items,
  budgetId,
  currency,
}: CompareBudgetResultsProps) {
  const { budgetTrackerService } = useApp();
  const { request } = useApiRequest();
  const [editingNewItem, setEditingNewItem] = useState<AnalysisNewItem | null>(
    null,
  );
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [dismissedNew, setDismissedNew] = useState<Set<number>>(new Set());
  const [dismissedUpdates, setDismissedUpdates] = useState<Set<string>>(
    new Set(),
  );
  const [dismissedRemovals, setDismissedRemovals] = useState<Set<string>>(
    new Set(),
  );

  const visibleNew = useMemo(
    () => (analysis.newItems ?? []).filter((_, i) => !dismissedNew.has(i)),
    [analysis.newItems, dismissedNew],
  );
  const visibleUpdates = useMemo(
    () =>
      (analysis.updates ?? []).filter((u) => !dismissedUpdates.has(u.itemId)),
    [analysis.updates, dismissedUpdates],
  );
  const visibleRemovals = useMemo(
    () =>
      (analysis.removals ?? []).filter((r) => !dismissedRemovals.has(r.itemId)),
    [analysis.removals, dismissedRemovals],
  );

  const isEmpty =
    visibleNew.length === 0 &&
    visibleUpdates.length === 0 &&
    visibleRemovals.length === 0;

  const liveSummary = useMemo(
    () =>
      buildCompareBudgetSummary(
        visibleNew.length,
        visibleUpdates.length,
        visibleRemovals.length,
      ),
    [visibleNew.length, visibleUpdates.length, visibleRemovals.length],
  );

  // Pre-fill Item for "Add" flow
  const prefillItem = useMemo((): Item | undefined => {
    if (!editingNewItem) return undefined;
    const schedule = frequencyToSchedule(
      editingNewItem.freq,
      editingNewItem.amt,
    );
    const accountId =
      accounts.find((a) => a.nm === editingNewItem.act)?.id || '';

    // Look up the AI-suggested category by name across the (potentially nested)
    // category tree. Match the item's typ to avoid an income item landing in
    // an expense-typed category with the same name.
    let categoryId = '';
    if (editingNewItem.cat) {
      const findByName = (cats: Category[]): Category | undefined => {
        for (const c of cats) {
          if (c.nm === editingNewItem.cat && c.typ === editingNewItem.typ)
            return c;
          const fromChild = c.children ? findByName(c.children) : undefined;
          if (fromChild) return fromChild;
        }
        return undefined;
      };
      categoryId = findByName(categories)?.id || '';
    }

    return {
      id: '',
      bgt: budgetId,
      nm: editingNewItem.nm,
      des: '',
      act: accountId,
      cat: categoryId,
      auto: false,
      sort: 0,
      bnk: editingNewItem.bnk,
      plaidStreamId: editingNewItem.pld,
      trk: editingNewItem.trk,
      upd: new Date().toISOString(),
      sch: [{ id: '', ...schedule }],
    } as Item;
  }, [editingNewItem, budgetId, accounts, categories]);

  // Find item for "Review" flow
  const reviewItem = useMemo(() => {
    if (!editingItemId) return undefined;
    return items.find((i) => i.id === editingItemId);
  }, [editingItemId, items]);

  const handleNewItemSaved = () => {
    if (editingNewItem) {
      const idx = analysis.newItems.indexOf(editingNewItem);
      if (idx >= 0) {
        setDismissedNew((prev) => new Set(prev).add(idx));
      }
    }
    setEditingNewItem(null);
  };

  const handleUpdateAccept = async (itemId: string, suggestedAmt: number) => {
    const item = items.find((i) => i.id === itemId);
    if (!item?.sch?.[0]) return;

    // Send the full schedules array (the backend treats sch as the canonical
    // set — schedules absent from the array are treated as deleted, see
    // apps/backend/src/repositories/item.repository.ts:564-568) plus ver for
    // optimistic locking. Skip top-level Item fields like sort that may fail
    // UpdateItemSchema for legacy data (sortOrderSchema requires > 0). Strip
    // empty dts/dys arrays since the schedule schema requires min(1) when
    // those fields are present — see 2026-05-01 incident issue #1.
    const updatedSchedules = item.sch.map((s, i) => {
      const next = { ...s, ...(i === 0 ? { amt: suggestedAmt } : {}) };
      if (next.dys !== undefined && next.dys.length === 0) {
        delete (next as { dys?: unknown }).dys;
      }
      if (next.dts !== undefined && next.dts.length === 0) {
        delete (next as { dts?: unknown }).dts;
      }
      return next;
    });

    const updates: Partial<Item> = {
      sch: updatedSchedules,
      ...(item.ver !== undefined ? { ver: item.ver } : {}),
    };

    await request(
      (opts) => budgetTrackerService.updateItem(itemId, updates, opts),
      {
        context: 'update item amount',
        awaitSSEConfirmation: true,
        onSuccess: () => {
          setDismissedUpdates((prev) => new Set(prev).add(itemId));
        },
      },
    );
  };

  return (
    <>
      {!isEmpty && liveSummary && (
        <div className="compare-budget-summary">
          <IonText color="medium">
            <p>{liveSummary}</p>
          </IonText>
        </div>
      )}

      {isEmpty ? (
        <div className="compare-budget-empty">
          <Icon
            ionIcon={checkmarkCircleOutline}
            size="2.5rem"
            color="var(--ion-color-success)"
          />
          <IonText color="medium">
            <h3>Budget Up to Date</h3>
            <p>
              No adjustments needed. Your budget aligns with your recent
              transaction activity.
            </p>
          </IonText>
        </div>
      ) : (
        <IonList>
          {visibleNew.length > 0 && (
            <>
              <IonListHeader>
                <IonLabel>New Items</IonLabel>
              </IonListHeader>
              <IonNote
                style={{
                  padding: '0 16px 8px',
                  display: 'block',
                  fontSize: '0.8rem',
                }}
              >
                Recurring charges found in your transactions.
              </IonNote>
              {visibleNew.map((item, idx) => (
                <IonItem key={`new-${idx}`}>
                  <IonLabel>
                    <h2>{item.nm}</h2>
                    <p>
                      {NumberUtils.formatCurrency(Math.abs(item.amt), currency)}
                      {formatFrequency(item.freq)}
                      {item.typ === 'I' ? ' · Income' : ''}
                      {item.trk ? ' · Tracking' : ''}
                    </p>
                    <p
                      style={{
                        fontSize: '0.75rem',
                        color: 'var(--ion-color-medium)',
                      }}
                    >
                      {item.reason}
                    </p>
                  </IonLabel>
                  <IonButton
                    slot="end"
                    size="small"
                    fill="outline"
                    onClick={() => setEditingNewItem(item)}
                  >
                    Add
                  </IonButton>
                </IonItem>
              ))}
            </>
          )}

          {visibleUpdates.length > 0 && (
            <>
              <IonListHeader>
                <IonLabel>Amount Changes</IonLabel>
              </IonListHeader>
              <IonNote
                style={{
                  padding: '0 16px 8px',
                  display: 'block',
                  fontSize: '0.8rem',
                }}
              >
                Your actual spending differs from your budget.
              </IonNote>
              {visibleUpdates.map((update) => {
                const item = items.find((i) => i.id === update.itemId);
                if (!item) return null;
                const diff = update.suggestedAmt - update.currentAmt;
                const isIncrease = diff > 0;
                return (
                  <IonItem key={`update-${update.itemId}`}>
                    <IonLabel>
                      <h2>{item.nm}</h2>
                      <p>
                        {NumberUtils.formatCurrency(
                          update.currentAmt,
                          currency,
                        )}
                        {' → '}
                        <span
                          style={{
                            color: isIncrease
                              ? 'var(--ion-color-danger)'
                              : 'var(--ion-color-success)',
                          }}
                        >
                          {NumberUtils.formatCurrency(
                            update.suggestedAmt,
                            currency,
                          )}
                        </span>
                        {' ('}
                        {isIncrease ? '+' : ''}
                        {NumberUtils.formatCurrency(diff, currency)}
                        {')'}
                      </p>
                      <p
                        style={{
                          fontSize: '0.75rem',
                          color: 'var(--ion-color-medium)',
                        }}
                      >
                        {update.reason}
                      </p>
                    </IonLabel>
                    <div slot="end" className="compare-budget-action-stack">
                      <IonButton
                        size="small"
                        fill="outline"
                        color="medium"
                        onClick={() => setEditingItemId(update.itemId)}
                      >
                        Review
                      </IonButton>
                      <IonButton
                        size="small"
                        fill="outline"
                        onClick={() =>
                          handleUpdateAccept(update.itemId, update.suggestedAmt)
                        }
                      >
                        Update
                      </IonButton>
                    </div>
                  </IonItem>
                );
              })}
            </>
          )}

          {visibleRemovals.length > 0 && (
            <>
              <IonListHeader>
                <IonLabel>Items to Review</IonLabel>
              </IonListHeader>
              <IonNote
                style={{
                  padding: '0 16px 8px',
                  display: 'block',
                  fontSize: '0.8rem',
                }}
              >
                These items may no longer be active.
              </IonNote>
              {visibleRemovals.map((removal) => {
                const item = items.find((i) => i.id === removal.itemId);
                if (!item) return null;
                return (
                  <IonItem key={`remove-${removal.itemId}`}>
                    <IonLabel>
                      <h2>{item.nm}</h2>
                      <p
                        style={{
                          fontSize: '0.75rem',
                          color: 'var(--ion-color-medium)',
                        }}
                      >
                        {removal.reason}
                      </p>
                    </IonLabel>
                    <IonButton
                      slot="end"
                      size="small"
                      fill="outline"
                      color="medium"
                      onClick={() => setEditingItemId(removal.itemId)}
                    >
                      Review
                    </IonButton>
                  </IonItem>
                );
              })}
            </>
          )}
        </IonList>
      )}

      <ItemEditModal
        isOpen={!!editingNewItem}
        onClose={() => setEditingNewItem(null)}
        item={prefillItem}
        accounts={accounts}
        categories={categories}
        onSaved={handleNewItemSaved}
      />

      <ItemEditModal
        isOpen={!!reviewItem}
        onClose={() => {
          if (editingItemId) {
            setDismissedUpdates((prev) => new Set(prev).add(editingItemId));
            setDismissedRemovals((prev) => new Set(prev).add(editingItemId));
          }
          setEditingItemId(null);
        }}
        item={reviewItem}
        accounts={accounts}
        categories={categories}
      />
    </>
  );
}
