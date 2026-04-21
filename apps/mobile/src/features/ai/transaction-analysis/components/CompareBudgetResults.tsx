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
import type { BudgetAnalysisResponse, AnalysisNewItem, AnalysisFrequency } from '@my-eb-app/shared';
import type { Item, Account, Category } from '@my-eb-app/shared/types/budget-tracker';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { useApp } from '@/core/features/app/contexts/AppContext';
import './CompareBudgetResults.scss';

/** Map analysis frequency to schedule fields for ItemEditModal pre-fill */
const frequencyToSchedule = (freq: AnalysisFrequency, amt: number) => {
  const absAmt = Math.round(Math.abs(amt));
  const today = new Date();
  const scheduleMap: Record<AnalysisFrequency, { amt: number; rep: boolean; beg: Date; weekly?: boolean; evy?: number; dts?: number[]; dys?: number[] }> = {
    weekly:       { amt: absAmt, rep: true, beg: today, weekly: true, evy: 1, dys: [2] },
    biweekly:     { amt: absAmt, rep: true, beg: today, weekly: false, evy: 2, dts: [1] },
    semi_monthly: { amt: absAmt, rep: true, beg: today, weekly: false, evy: 1, dts: [1, 15] },
    monthly:      { amt: absAmt, rep: true, beg: today, weekly: false, evy: 1, dts: [1] },
    quarterly:    { amt: absAmt, rep: true, beg: today, weekly: false, evy: 3, dts: [1] },
    annually:     { amt: absAmt, rep: true, beg: today, weekly: false, evy: 12, dts: [1] },
  };
  return scheduleMap[freq] || { amt: absAmt, rep: true, beg: today, weekly: false, evy: 1, dts: [1] };
};

const formatFrequency = (freq: string): string => {
  switch (freq) {
    case 'weekly': return '/wk';
    case 'biweekly': return '/2wk';
    case 'semi_monthly': return '/2mo';
    case 'monthly': return '/mo';
    case 'quarterly': return '/qtr';
    case 'annually': return '/yr';
    default: return '';
  }
};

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
  const [editingNewItem, setEditingNewItem] = useState<AnalysisNewItem | null>(null);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [dismissedNew, setDismissedNew] = useState<Set<number>>(new Set());
  const [dismissedUpdates, setDismissedUpdates] = useState<Set<string>>(new Set());
  const [dismissedRemovals, setDismissedRemovals] = useState<Set<string>>(new Set());

  const visibleNew = useMemo(
    () => (analysis.newItems ?? []).filter((_, i) => !dismissedNew.has(i)),
    [analysis.newItems, dismissedNew],
  );
  const visibleUpdates = useMemo(
    () => (analysis.updates ?? []).filter((u) => !dismissedUpdates.has(u.itemId)),
    [analysis.updates, dismissedUpdates],
  );
  const visibleRemovals = useMemo(
    () => (analysis.removals ?? []).filter((r) => !dismissedRemovals.has(r.itemId)),
    [analysis.removals, dismissedRemovals],
  );

  const isEmpty = visibleNew.length === 0 && visibleUpdates.length === 0 && visibleRemovals.length === 0;

  // Pre-fill Item for "Add" flow
  const prefillItem = useMemo((): Item | undefined => {
    if (!editingNewItem) return undefined;
    const schedule = frequencyToSchedule(editingNewItem.freq, editingNewItem.amt);
    const accountId = accounts.find((a) => a.nm === editingNewItem.act)?.id || '';
    return {
      id: '',
      bgt: budgetId,
      nm: editingNewItem.nm,
      des: '',
      act: accountId,
      cat: '',
      auto: false,
      sort: 0,
      bnk: editingNewItem.bnk,
      plaidStreamId: editingNewItem.pld,
      trk: editingNewItem.trk,
      upd: new Date().toISOString(),
      sch: [{ id: '', ...schedule }],
    } as Item;
  }, [editingNewItem, budgetId, accounts]);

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

    const updatedItem = {
      ...item,
      des: item.des ?? '',
      sch: item.sch.map((s, i) => {
        const schedule = i === 0 ? { ...s, amt: suggestedAmt } : { ...s };
        // Remove empty dys arrays — schema requires min 1 when present
        if (schedule.dys !== undefined && schedule.dys.length === 0) {
          const { dys: _, ...rest } = schedule;
          return rest;
        }
        return schedule;
      }),
    };

    await request(
      (opts) => budgetTrackerService.saveItem(updatedItem, true, opts),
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
      {analysis.summary && !isEmpty && (
        <div className="compare-budget-summary">
          <IonText color="medium">
            <p>{analysis.summary}</p>
          </IonText>
        </div>
      )}

      {isEmpty ? (
        <div className="compare-budget-empty">
          <Icon ionIcon={checkmarkCircleOutline} size="2.5rem" color="var(--ion-color-success)" />
          <IonText color="medium">
            <h3>Budget Up to Date</h3>
            <p>No adjustments needed. Your budget aligns with your recent transaction activity.</p>
          </IonText>
        </div>
      ) : (
        <IonList>
          {visibleNew.length > 0 && (
            <>
              <IonListHeader>
                <IonLabel>New Items</IonLabel>
              </IonListHeader>
              <IonNote style={{ padding: '0 16px 8px', display: 'block', fontSize: '0.8rem' }}>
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
                    <p style={{ fontSize: '0.75rem', color: 'var(--ion-color-medium)' }}>{item.reason}</p>
                  </IonLabel>
                  <IonButton slot="end" size="small" fill="outline" onClick={() => setEditingNewItem(item)}>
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
              <IonNote style={{ padding: '0 16px 8px', display: 'block', fontSize: '0.8rem' }}>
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
                        {NumberUtils.formatCurrency(update.currentAmt, currency)}
                        {' → '}
                        <span style={{ color: isIncrease ? 'var(--ion-color-danger)' : 'var(--ion-color-success)' }}>
                          {NumberUtils.formatCurrency(update.suggestedAmt, currency)}
                        </span>
                        {' ('}
                        {isIncrease ? '+' : ''}
                        {NumberUtils.formatCurrency(diff, currency)}
                        {')'}
                      </p>
                      <p style={{ fontSize: '0.75rem', color: 'var(--ion-color-medium)' }}>{update.reason}</p>
                    </IonLabel>
                    <div slot="end" style={{ display: 'flex', gap: '4px' }}>
                      <IonButton size="small" fill="outline" color="medium" onClick={() => setEditingItemId(update.itemId)}>
                        Review
                      </IonButton>
                      <IonButton size="small" fill="outline" onClick={() => handleUpdateAccept(update.itemId, update.suggestedAmt)}>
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
              <IonNote style={{ padding: '0 16px 8px', display: 'block', fontSize: '0.8rem' }}>
                These items may no longer be active.
              </IonNote>
              {visibleRemovals.map((removal) => {
                const item = items.find((i) => i.id === removal.itemId);
                if (!item) return null;
                return (
                  <IonItem key={`remove-${removal.itemId}`}>
                    <IonLabel>
                      <h2>{item.nm}</h2>
                      <p style={{ fontSize: '0.75rem', color: 'var(--ion-color-medium)' }}>{removal.reason}</p>
                    </IonLabel>
                    <IonButton slot="end" size="small" fill="outline" color="medium" onClick={() => setEditingItemId(removal.itemId)}>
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
