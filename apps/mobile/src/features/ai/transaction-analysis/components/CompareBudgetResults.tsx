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
import FlowEditModal from '@/features/budget-tracker/items-mgmt/components/FlowEditModal';
import { NumberUtils, buildCompareBudgetSummary } from '@my-eb-app/shared';
import type {
  BudgetAnalysisResponse,
  AnalysisNewFlow,
} from '@my-eb-app/shared';
import { frequencyToSchedule } from '../utils/frequencyToSchedule';
import type {
  Flow,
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

// The "Found N …" header sentence is the shared buildCompareBudgetSummary
// (one builder for the backend deterministic path and this live header).
export { buildCompareBudgetSummary } from '@my-eb-app/shared';

interface CompareBudgetResultsProps {
  analysis: BudgetAnalysisResponse;
  accounts: Account[];
  categories: Category[];
  flows: Flow[];
  budgetId: string;
  currency: string;
}

/**
 * Results display for the "Compare Budget with Bank Activity" mode.
 * Shows new flows, amount changes, and removals from AI budget analysis.
 *
 * Migrated from BudgetAnalysisModal — this is the content portion only,
 * without the StandardModalLayout wrapper (that's handled by ReconciliationDialog).
 */
export function CompareBudgetResults({
  analysis,
  accounts,
  categories,
  flows,
  budgetId,
  currency,
}: CompareBudgetResultsProps) {
  const { budgetTrackerService } = useApp();
  const { request } = useApiRequest();
  const [editingNewFlow, setEditingNewFlow] = useState<AnalysisNewFlow | null>(
    null,
  );
  const [editingFlowId, setEditingFlowId] = useState<string | null>(null);
  const [dismissedNew, setDismissedNew] = useState<Set<number>>(new Set());
  const [dismissedUpdates, setDismissedUpdates] = useState<Set<string>>(
    new Set(),
  );
  const [dismissedRemovals, setDismissedRemovals] = useState<Set<string>>(
    new Set(),
  );

  const visibleNew = useMemo(
    () => (analysis.newFlows ?? []).filter((_, i) => !dismissedNew.has(i)),
    [analysis.newFlows, dismissedNew],
  );
  const visibleUpdates = useMemo(
    () =>
      (analysis.updates ?? []).filter((u) => !dismissedUpdates.has(u.flowId)),
    [analysis.updates, dismissedUpdates],
  );
  const visibleRemovals = useMemo(
    () =>
      (analysis.removals ?? []).filter((r) => !dismissedRemovals.has(r.flowId)),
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

  // Pre-fill Flow for the "Add" action
  const prefillFlow = useMemo((): Flow | undefined => {
    if (!editingNewFlow) return undefined;
    const schedule = frequencyToSchedule(
      editingNewFlow.freq,
      editingNewFlow.amt,
    );
    const accountId =
      accounts.find((a) => a.nm === editingNewFlow.act)?.id || '';

    // Look up the AI-suggested category by name across the (potentially nested)
    // category tree. Match the flow's typ to avoid an income flow landing in
    // an expense-typed category with the same name.
    let categoryId = '';
    if (editingNewFlow.cat) {
      const findByName = (cats: Category[]): Category | undefined => {
        for (const c of cats) {
          if (c.nm === editingNewFlow.cat && c.typ === editingNewFlow.typ)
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
      nm: editingNewFlow.nm,
      des: '',
      act: accountId,
      cat: categoryId,
      auto: false,
      sort: 0,
      bnk: editingNewFlow.bnk,
      plaidStreamId: editingNewFlow.pld,
      prg: editingNewFlow.rng,
      rng: editingNewFlow.rng,
      upd: new Date().toISOString(),
      sch: [{ id: '', ...schedule }],
    } as Flow;
  }, [editingNewFlow, budgetId, accounts, categories]);

  // Find the flow for the "Review" action
  const reviewFlow = useMemo(() => {
    if (!editingFlowId) return undefined;
    return flows.find((f) => f.id === editingFlowId);
  }, [editingFlowId, flows]);

  const handleNewFlowSaved = () => {
    if (editingNewFlow) {
      const idx = analysis.newFlows.indexOf(editingNewFlow);
      if (idx >= 0) {
        setDismissedNew((prev) => new Set(prev).add(idx));
      }
    }
    setEditingNewFlow(null);
  };

  const handleUpdateAccept = async (flowId: string, suggestedAmt: number) => {
    const flow = flows.find((f) => f.id === flowId);
    if (!flow?.sch?.[0]) return;

    // Send the full schedules array (the backend treats sch as the canonical
    // set — schedules absent from the array are treated as deleted, see
    // apps/backend/src/repositories/flow.repository.ts) plus ver for
    // optimistic locking. Skip top-level Flow fields like sort that may fail
    // UpdateFlowSchema for legacy data (sortOrderSchema requires > 0). Strip
    // empty dts/dys arrays since the schedule schema requires min(1) when
    // those fields are present — see 2026-05-01 incident issue #1.
    const updatedSchedules = flow.sch.map((s, i) => {
      const next = { ...s, ...(i === 0 ? { amt: suggestedAmt } : {}) };
      if (next.dys !== undefined && next.dys.length === 0) {
        delete (next as { dys?: unknown }).dys;
      }
      if (next.dts !== undefined && next.dts.length === 0) {
        delete (next as { dts?: unknown }).dts;
      }
      return next;
    });

    const updates: Partial<Flow> = {
      sch: updatedSchedules,
      ...(flow.ver !== undefined ? { ver: flow.ver } : {}),
    };

    await request(
      (opts) => budgetTrackerService.updateFlow(flowId, updates, opts),
      {
        context: 'update flow amount',
        awaitSSEConfirmation: true,
        onSuccess: () => {
          setDismissedUpdates((prev) => new Set(prev).add(flowId));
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
                <IonLabel>New Flows</IonLabel>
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
              {visibleNew.map((newFlow, idx) => (
                <IonItem key={`new-${idx}`}>
                  <IonLabel>
                    <h2>{newFlow.nm}</h2>
                    <p>
                      {NumberUtils.formatCurrency(
                        Math.abs(newFlow.amt),
                        currency,
                      )}
                      {formatFrequency(newFlow.freq)}
                      {newFlow.typ === 'I' ? ' · Income' : ''}
                      {newFlow.rng ? ' · Date range' : ''}
                    </p>
                    <p
                      style={{
                        fontSize: '0.75rem',
                        color: 'var(--ion-color-medium)',
                      }}
                    >
                      {newFlow.reason}
                    </p>
                  </IonLabel>
                  <IonButton
                    slot="end"
                    size="small"
                    fill="outline"
                    onClick={() => setEditingNewFlow(newFlow)}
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
                const flow = flows.find((f) => f.id === update.flowId);
                if (!flow) return null;
                const diff = update.suggestedAmt - update.currentAmt;
                const isIncrease = diff > 0;
                return (
                  <IonItem key={`update-${update.flowId}`}>
                    <IonLabel>
                      <h2>{flow.nm}</h2>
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
                        onClick={() => setEditingFlowId(update.flowId)}
                      >
                        Review
                      </IonButton>
                      <IonButton
                        size="small"
                        fill="outline"
                        onClick={() =>
                          handleUpdateAccept(update.flowId, update.suggestedAmt)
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
                <IonLabel>Flows to Review</IonLabel>
              </IonListHeader>
              <IonNote
                style={{
                  padding: '0 16px 8px',
                  display: 'block',
                  fontSize: '0.8rem',
                }}
              >
                These flows may no longer be active.
              </IonNote>
              {visibleRemovals.map((removal) => {
                const flow = flows.find((f) => f.id === removal.flowId);
                if (!flow) return null;
                return (
                  <IonItem key={`remove-${removal.flowId}`}>
                    <IonLabel>
                      <h2>{flow.nm}</h2>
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
                      onClick={() => setEditingFlowId(removal.flowId)}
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

      <FlowEditModal
        isOpen={!!editingNewFlow}
        onClose={() => setEditingNewFlow(null)}
        flow={prefillFlow}
        accounts={accounts}
        categories={categories}
        onSaved={handleNewFlowSaved}
      />

      <FlowEditModal
        isOpen={!!reviewFlow}
        onClose={() => {
          if (editingFlowId) {
            setDismissedUpdates((prev) => new Set(prev).add(editingFlowId));
            setDismissedRemovals((prev) => new Set(prev).add(editingFlowId));
          }
          setEditingFlowId(null);
        }}
        flow={reviewFlow}
        accounts={accounts}
        categories={categories}
      />
    </>
  );
}
