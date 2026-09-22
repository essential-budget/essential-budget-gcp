import React, { useState, useMemo, useRef } from 'react';
import {
  IonButton,
  IonList,
  IonItem,
  IonLabel,
  IonText,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonSpinner,
  IonFooter,
  IonIcon,
} from '@ionic/react';
import { EBCheckbox } from '@/core/components/EBCheckbox';
import { Icon } from '@/core/components/Icon';
import {
  checkmarkCircleOutline,
  arrowForwardOutline,
  chevronDownOutline,
  chevronForwardOutline,
  calendarOutline,
} from 'ionicons/icons';
import type { FlowEvent } from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils } from '@my-eb-app/shared';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { useApp } from '@/core/features/app/contexts/AppContext';
import ProgressBar from '@/core/components/ProgressBar';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { calculateTrackingGroupTotals } from '../utils/projectedBalance';
import {
  recordedMatchLine,
  recordedSpend,
  RecordedMatchEdge,
} from './RecordedMatchEdge';
import { logOrphanMatch } from '../utils/orphanMatchDiagnostic';
import './MatchReviewModal.scss';
import { useDateFormatPreference } from '@/core/contexts/DateFormatContext';

// Match interface based on backend response
export interface TransactionMatch {
  itemId: string;
  eventPos: number;
  transactionIndex: number;
  confidence: number;
  scheduleId?: string; // Added when passing to resolver, extracted from flowEvent.schId
  matchReason:
    | 'exact_name'
    | 'bank_name'
    | 'amount_date'
    | 'fuzzy'
    | 'bank_name_amount'
    | 'category_date'
    | 'name_amount'
    | 'category_amount'
    | 'name_date'
    | 'exact_match'
    | string;
  rng?: boolean; // Whether the flow is due over a date range (derived during enhancement)
  transaction: {
    date: string;
    description: string;
    amount: number;
    hash?: string; // Transaction hash for duplicate detection
  };
  flowEvent?: FlowEvent;
  /** Set at confirm when the row corresponds to spend already on the event. */
  recorded?: 'keep' | 'add';
  /** Receipt that already posted the kept transaction. */
  existingReceiptId?: string;
}

// Returned by onConfirm so the modal can show truthful, API-driven counts
// instead of inferring from selectedMatches.length (which lies for tracking
// items where N selected transactions resolve into < N events).
export interface MatchConfirmResult {
  transactionsAdded?: number;
  eventsResolved?: number;
  errorCount?: number;
}

interface MatchReviewModalProps {
  isOpen: boolean;
  matches: TransactionMatch[];
  transactions?: any[]; // Array of transactions from the API
  flowEvents: FlowEvent[];
  onConfirm: (
    selectedMatches: TransactionMatch[],
  ) => void | MatchConfirmResult | Promise<void | MatchConfirmResult>;
  onCancel: () => void;
}

/**
 * Magnitude this selected row will move. Don't add again on a typed or
 * already-applied row moves nothing. Don't add again on a deferred receipt
 * moves that receipt's still-waiting postings on this event. Add this too,
 * and every ordinary match, moves the bank amount.
 */
function selectedKeepOrBankCents(
  match: TransactionMatch & { id: string },
  edgeMode: Record<string, 'keep' | 'add'>,
): number | null {
  const hit = recordedSpend(match);
  if (hit && (edgeMode[match.id] ?? 'keep') === 'keep') {
    if (!hit.rcptId || !hit.def) return 0;
    const txs = match.flowEvent?.change?.txs ?? [];
    const deferred = txs.filter(
      (tx: { rcptId?: string; def?: boolean; amount: number }) =>
        tx.rcptId === hit.rcptId && tx.def,
    );
    if (deferred.length === 0) return Math.abs(hit.amount);
    return deferred.reduce(
      (sum: number, tx: { amount: number }) => sum + Math.abs(tx.amount),
      0,
    );
  }
  const amt = match.transaction?.amount;
  if (typeof amt !== 'number') return null;
  return Math.abs(amt);
}

export const MatchReviewModal: React.FC<MatchReviewModalProps> = ({
  isOpen,
  matches,
  transactions = [],
  flowEvents,
  onConfirm,
  onCancel,
}) => {
  const { currency } = useApp();
  // The denominator the user sees ("X of Y transactions resolved"). Captured
  // from the raw AI match count at modal-open so users can see when the
  // initial set was larger than what we're showing — e.g. matches whose
  // event vanished get filtered out of enhancedMatches and would otherwise
  // make Y silently shrink to match X.
  const dateFormat = useDateFormatPreference();
  const originalMatchCountRef = useRef<number>(0);

  // Track remaining matches after batches are resolved
  const [remainingMatches, setRemainingMatches] = useState(matches);
  // Initialize with no matches selected - let user choose
  const [selectedMatchIds, setSelectedMatchIds] = useState<Set<string>>(
    new Set(),
  );
  const [edgeMode, setEdgeMode] = useState<Record<string, 'keep' | 'add'>>({});
  const [isResolving, setIsResolving] = useState(false);
  const [batchesResolved, setBatchesResolved] = useState(0);
  // Cumulative API-driven counts across all batches in this modal session.
  // transactionsResolvedTotal grows by the API's transactionsAddedCount;
  // eventsResolvedTotal grows by the API's resolvedCount. Both fall back to
  // selectedMatches.length when the caller doesn't return result data, to
  // preserve old behavior for existing test mocks.
  const [transactionsResolvedTotal, setTransactionsResolvedTotal] = useState(0);
  const [eventsResolvedTotal, setEventsResolvedTotal] = useState(0);

  // Track expanded state for accounts and grouped tracking items
  const [expandedAccounts, setExpandedAccounts] = useState<Set<string>>(
    new Set(),
  );
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());

  // Function to get the date range from a range-flow event
  const getPeriodForTrackingItem = (
    flowEvent: FlowEvent | undefined,
  ): { start: string; end: string } | null => {
    if (
      !flowEvent?.item?.rng ||
      !flowEvent?.periodStart ||
      !flowEvent?.periodEnd
    )
      return null;

    return {
      start: flowEvent.periodStart,
      end: flowEvent.periodEnd,
    };
  };

  // Track if we're currently processing to avoid resets
  const processingRef = useRef(false);
  const wasOpenRef = useRef(false);
  const initialCountCaptured = useRef(false);

  // Track if we're awaiting SSE after resolution
  const awaitingSSERef = useRef(false);

  // Initialize ONLY when modal opens (not on matches updates)
  React.useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;

    if (justOpened) {
      // Modal just opened - reset state
      setRemainingMatches(matches);
      setBatchesResolved(0);
      setTransactionsResolvedTotal(0);
      setEventsResolvedTotal(0);
      setSelectedMatchIds(new Set());
      setEdgeMode({});
      processingRef.current = false;
      initialCountCaptured.current = false;
      awaitingSSERef.current = false;
      // Clear orphan-log dedup so a fresh modal session re-logs each orphan
      // (treats every open as an independent diagnostic window).
      loggedOrphanKeysRef.current = new Set();
    }

    if (!isOpen) {
      // Modal closed - reset for next open
      initialCountCaptured.current = false;
      awaitingSSERef.current = false;
    }

    wasOpenRef.current = isOpen;
  }, [isOpen, matches]);

  // When flowEvents updates (SSE arrived), clear the resolving state if we were waiting
  React.useEffect(() => {
    if (awaitingSSERef.current) {
      awaitingSSERef.current = false;
      setIsResolving(false);
    }
  }, [flowEvents]);

  // Tracks orphan-match keys we've already logged this modal session, so
  // a re-render doesn't fire the same diagnostic twice. Reset on open in
  // the open-effect above.
  const loggedOrphanKeysRef = useRef<Set<string>>(new Set());

  // Enhance matches with item event data and transaction data
  const enhancedResult = useMemo(() => {
    try {
      // First, collect all existing transaction hashes from all items
      // This filters out transactions that have already been resolved/added
      const existingHashes = new Set<string>();
      for (const event of flowEvents) {
        if (event.item?.txHsh && Array.isArray(event.item.txHsh)) {
          for (const hashEntry of event.item.txHsh) {
            existingHashes.add(hashEntry.h);
          }
        }
      }

      const enriched = remainingMatches.map((match, index) => {
        const flowEvent = flowEvents.find(
          (event) =>
            event.item?.id === match.itemId && event.pos === match.eventPos,
        );

        // Get transaction from the transactions array if not already on match
        const transaction =
          match.transaction || transactions[match.transactionIndex];

        return {
          ...match,
          transaction, // Add the transaction object
          flowEvent,
          id: `${index}`,
          rng: flowEvent?.item?.rng === true, // range-flow indicator
        };
      });

      const orphans: typeof enriched = [];
      const enhanced = enriched.filter((match) => {
        // A match is by definition (transaction, event). If we can't find
        // the event in the current flowEvents list, the match isn't
        // actionable: the event was resolved (and filtered out of the
        // planner stream), the item was deleted, or the AI returned an id
        // that never existed. In every case, leaving the row visible just
        // produces a row the user can click but can never resolve — and
        // useTransactionResolver would reject it with "Invalid UUID" once
        // it tries to send an empty scheduleId. Drop them silently and
        // emit a diagnostic so we can confirm the cause in production.
        if (!match.flowEvent) {
          orphans.push(match);
          return false;
        }

        // Filter out transactions that have already been added to any item
        // This happens when SSE event updates items with new txHsh after resolution
        const txHash = match.transaction?.hash;
        if (txHash && existingHashes.has(txHash)) {
          return false;
        }

        // Filter out matches outside the range for range flows
        if (!match.rng) return true; // dated flows keep every match

        const period = getPeriodForTrackingItem(match.flowEvent);
        if (!period) return true; // Keep if we can't determine the period

        const transactionDate = match.transaction?.date;
        if (!transactionDate) return true; // Keep if no transaction date

        // Check if transaction date is within the period
        const txDate = new Date(transactionDate);
        const periodStart = new Date(period.start);
        const periodEnd = new Date(period.end);

        // Transaction must be within the period (inclusive)
        return txDate >= periodStart && txDate <= periodEnd;
      });

      return { enhanced, orphans };
    } catch (error) {
      console.error('Error enhancing matches:', error);
      // Return basic matches if enhancement fails
      const fallback = remainingMatches.map((match, index) => ({
        ...match,
        id: `${index}`,
        rng: false,
      }));
      return { enhanced: fallback, orphans: [] as typeof fallback };
    }
  }, [remainingMatches, flowEvents, transactions]);

  const enhancedMatches = enhancedResult.enhanced;

  // Rows that already have a matching transaction start checked on
  // "Don't add again". Other rows stay unchecked.
  const seededRef = useRef(false);
  React.useEffect(() => {
    if (!isOpen) {
      seededRef.current = false;
      return;
    }
    if (seededRef.current || enhancedMatches.length === 0) return;
    const next = new Set<string>();
    for (const match of enhancedMatches) {
      if (recordedSpend(match)) next.add(match.id);
    }
    if (next.size > 0) setSelectedMatchIds(next);
    seededRef.current = true;
  }, [isOpen, enhancedMatches]);
  const droppedOrphans = enhancedResult.orphans;

  // Emit a diagnostic for each unique orphan we drop. Dedupe by
  // itemId|eventPos|hashPrefix so re-renders don't double-log; the ref is
  // cleared when the modal opens. Runs in an effect (not the useMemo
  // body) so the side effect is sequenced after the render commits.
  React.useEffect(() => {
    if (droppedOrphans.length === 0) return;
    for (const orphan of droppedOrphans) {
      const hashPrefix = orphan.transaction?.hash?.slice(0, 8) ?? '';
      const key = `${orphan.itemId}|${orphan.eventPos}|${hashPrefix}`;
      if (loggedOrphanKeysRef.current.has(key)) continue;
      loggedOrphanKeysRef.current.add(key);
      logOrphanMatch(orphan, flowEvents, {
        source: 'enhance-matches',
        batchesResolved,
      });
    }
  }, [droppedOrphans, flowEvents, batchesResolved]);

  // Capture the AI's original match count once when the modal opens. We use
  // the raw matches prop (not enhancedMatches) so the denominator reflects
  // what the AI returned, even if some entries get filtered out before
  // render — otherwise the user would see "8 of 8" the moment the modal
  // opens with stale matches and never learn that some were dropped.
  React.useEffect(() => {
    if (isOpen && !initialCountCaptured.current && matches.length > 0) {
      originalMatchCountRef.current = matches.length;
      initialCountCaptured.current = true;
    }
  }, [isOpen, matches.length]);

  // Drop selection ids that are no longer visible in enhancedMatches.
  // SSE updates can filter a leaf out (its tx hash arrived in txHsh) after the
  // user already checked it; without pruning, selectedMatchIds.size would
  // exceed the visible-checked count and the displayed "X selected" would lie.
  // Skip when enhancedMatches is empty so a momentary loading state doesn't
  // wipe a real selection.
  React.useEffect(() => {
    if (enhancedMatches.length === 0) return;
    setSelectedMatchIds((prev) => {
      if (prev.size === 0) return prev;
      const visibleIds = new Set(enhancedMatches.map((m) => m.id));
      const cleaned = new Set<string>();
      prev.forEach((id) => {
        if (visibleIds.has(id)) cleaned.add(id);
      });
      return cleaned.size === prev.size ? prev : cleaned;
    });
  }, [enhancedMatches]);

  // Number of currently visible matches that are selected. Use this for any
  // user-facing count or button-enable check — selectedMatchIds.size includes
  // ids that may still be in the set after their leaves were filtered out.
  const visibleSelectedCount = useMemo(
    () => enhancedMatches.filter((m) => selectedMatchIds.has(m.id)).length,
    [enhancedMatches, selectedMatchIds],
  );

  // Group matches by account first, then by tracking items
  const groupedByAccount = useMemo(() => {
    const accountGroups = new Map<
      string,
      {
        accountName: string;
        accountBalance: number;
        trackingGroups: Map<string, typeof enhancedMatches>;
        regularMatches: typeof enhancedMatches;
      }
    >();

    enhancedMatches.forEach((match) => {
      const accountId = match.flowEvent?.item?.account?.id || 'unknown';
      const accountName =
        match.flowEvent?.item?.account?.nm || 'Unknown Account';
      const accountBalance = match.flowEvent?.item?.account?.bal || 0;

      if (!accountGroups.has(accountId)) {
        accountGroups.set(accountId, {
          accountName,
          accountBalance,
          trackingGroups: new Map(),
          regularMatches: [],
        });
      }

      const accountGroup = accountGroups.get(accountId)!;

      if (match.rng) {
        const groupKey = `${match.itemId}-${match.eventPos}`;
        if (!accountGroup.trackingGroups.has(groupKey)) {
          accountGroup.trackingGroups.set(groupKey, []);
        }
        accountGroup.trackingGroups.get(groupKey)!.push(match);
      } else {
        accountGroup.regularMatches.push(match);
      }
    });

    return accountGroups;
  }, [enhancedMatches]);

  // Pre-compute the balance impact of the current selection on every account
  // shown in the modal. Sign comes from each linked event's category type
  // (income +, expense -). Transfers ('T') affect TWO accounts: source
  // debited, destination credited — so a single selected transfer match
  // can move two accounts' projections at once. Computed across the whole
  // selection (not per-account) so a transfer's destination delta lands on
  // the destination account even if no source-side match is on it.
  // Don't add again moves nothing for a typed or already-applied row, and
  // moves the deferred receipt amount (not the bank amount) when the
  // receipt is still waiting.
  const accountBalanceDeltas = useMemo(() => {
    const deltas = new Map<string, number>();
    for (const match of enhancedMatches) {
      if (!selectedMatchIds.has(match.id)) continue;
      const absAmt = selectedKeepOrBankCents(match, edgeMode);
      if (absAmt === null || absAmt === 0) continue;
      const item = match.flowEvent?.item;
      if (!item?.account?.id) continue;

      const categoryType = item.category?.typ;
      const sourceId = item.account.id;
      const destId = item.xfr;

      if (categoryType === 'T' && destId) {
        deltas.set(sourceId, (deltas.get(sourceId) || 0) - absAmt);
        deltas.set(destId, (deltas.get(destId) || 0) + absAmt);
      } else {
        const sign = categoryType === 'I' ? 1 : -1;
        deltas.set(sourceId, (deltas.get(sourceId) || 0) + sign * absAmt);
      }
    }
    return deltas;
  }, [enhancedMatches, selectedMatchIds, edgeMode]);

  const handleToggleMatch = (matchId: string) => {
    setSelectedMatchIds((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(matchId)) {
        newSet.delete(matchId);
      } else {
        newSet.add(matchId);
      }
      return newSet;
    });
  };

  const toggleEdge = (matchId: string) => {
    setEdgeMode((prev) => ({
      ...prev,
      [matchId]: (prev[matchId] ?? 'keep') === 'keep' ? 'add' : 'keep',
    }));
  };

  const toggleExpandAccount = (accountId: string) => {
    setExpandedAccounts((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(accountId)) {
        newSet.delete(accountId);
      } else {
        newSet.add(accountId);
      }
      return newSet;
    });
  };

  const handleToggleAccount = (accountId: string) => {
    const accountGroup = groupedByAccount.get(accountId);
    if (!accountGroup) return;

    // Get all matches in this account
    const allAccountMatches: typeof enhancedMatches = [];
    accountGroup.trackingGroups.forEach((group) => {
      allAccountMatches.push(...group);
    });
    allAccountMatches.push(...accountGroup.regularMatches);

    const allSelected = allAccountMatches.every((match) =>
      selectedMatchIds.has(match.id),
    );

    setSelectedMatchIds((prev) => {
      const newSet = new Set(prev);

      if (allSelected) {
        // Deselecting all
        allAccountMatches.forEach((match) => {
          newSet.delete(match.id);
        });
      } else {
        // Selecting all
        allAccountMatches.forEach((match) => {
          if (!newSet.has(match.id)) {
            newSet.add(match.id);
          }
        });
      }
      return newSet;
    });
  };

  const handleToggleTrackingGroup = (accountId: string, groupKey: string) => {
    const accountGroup = groupedByAccount.get(accountId);
    if (!accountGroup) return;

    const groupMatches = accountGroup.trackingGroups.get(groupKey);
    if (!groupMatches) return;

    const allSelected = groupMatches.every((match) =>
      selectedMatchIds.has(match.id),
    );

    setSelectedMatchIds((prev) => {
      const newSet = new Set(prev);

      if (allSelected) {
        // Deselecting all
        groupMatches.forEach((match) => {
          newSet.delete(match.id);
        });
      } else {
        // Selecting all
        groupMatches.forEach((match) => {
          if (!newSet.has(match.id)) {
            newSet.add(match.id);
          }
        });
      }
      return newSet;
    });
  };

  const toggleExpandGroup = (groupKey: string) => {
    setExpandedGroups((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(groupKey)) {
        newSet.delete(groupKey);
      } else {
        newSet.add(groupKey);
      }
      return newSet;
    });
  };

  const handleSelectAll = () => {
    setSelectedMatchIds(new Set(enhancedMatches.map((m) => m.id)));
  };

  const handleDeselectAll = () => {
    setSelectedMatchIds(new Set());
  };

  const handleCancel = () => {
    processingRef.current = false; // Clear processing flag when modal is closed
    onCancel();
  };

  const handleConfirm = async () => {
    setIsResolving(true);
    processingRef.current = true; // Mark as processing to prevent resets
    try {
      // Get selected matches with flowEvent for tracking info
      const selectedWithEvents = enhancedMatches.filter((match) =>
        selectedMatchIds.has(match.id),
      );

      // Extract scheduleId from flowEvent and add to match before stripping flowEvent
      const selectedMatches = selectedWithEvents.map(
        ({ id, flowEvent, ...match }) => {
          const hit = recordedSpend({
            transaction: match.transaction,
            flowEvent,
          });
          const mode = edgeMode[id] ?? 'keep';
          return {
            ...match,
            scheduleId: flowEvent?.schId,
            ...(hit
              ? {
                  recorded: mode,
                  ...(hit.rcptId ? { existingReceiptId: hit.rcptId } : {}),
                }
              : {}),
          };
        },
      );

      // Process the batch. Read the API-driven counts back so the summary
      // reflects what actually happened on the backend, not how many rows
      // the user clicked. For tracking items, N selected transactions can
      // resolve into 0 events (under budget) or 1 event (crossed budget) —
      // selectedMatches.length lies in both cases.
      const result = (await onConfirm(selectedMatches)) || undefined;
      const transactionsAddedThisBatch =
        result?.transactionsAdded ?? selectedMatches.length;
      const eventsResolvedThisBatch =
        result?.eventsResolved ?? selectedMatches.length;

      // Build new remaining matches
      const newRemainingMatches: TransactionMatch[] = [];

      // Check each remaining match
      remainingMatches.forEach((match, index) => {
        const matchId = `${index}`;

        if (selectedMatchIds.has(matchId)) {
          // This specific transaction was resolved, don't add it back
        } else {
          // This transaction wasn't selected, keep it
          newRemainingMatches.push(match);
        }
      });

      // Update state for next batch
      setRemainingMatches(newRemainingMatches);
      setBatchesResolved((prev) => prev + 1);
      setTransactionsResolvedTotal((prev) => prev + transactionsAddedThisBatch);
      setEventsResolvedTotal((prev) => prev + eventsResolvedThisBatch);

      // Clear selection for next batch
      setSelectedMatchIds(new Set());

      // Keep spinner visible until SSE arrives with updated flowEvents
      // The effect watching flowEvents will clear isResolving when SSE arrives
      awaitingSSERef.current = true;

      // Fallback timeout in case SSE doesn't arrive within 3 seconds
      setTimeout(() => {
        if (awaitingSSERef.current) {
          awaitingSSERef.current = false;
          setIsResolving(false);
        }
      }, 3000);
    } catch {
      // On error, stop the spinner
      setIsResolving(false);
    }
  };

  const renderAccountGroups = () => {
    if (groupedByAccount.size === 0) return null;

    return (
      <>
        {Array.from(groupedByAccount.entries()).map(
          ([accountId, accountGroup]) => {
            const isAccountExpanded = expandedAccounts.has(accountId);

            // Count total matches in this account
            let totalMatches = accountGroup.regularMatches.length;
            accountGroup.trackingGroups.forEach((group) => {
              totalMatches += group.length;
            });

            // Check if all matches in account are selected
            const allAccountMatches: typeof enhancedMatches = [];
            accountGroup.trackingGroups.forEach((group) => {
              allAccountMatches.push(...group);
            });
            allAccountMatches.push(...accountGroup.regularMatches);

            const allAccountSelected = allAccountMatches.every((match) =>
              selectedMatchIds.has(match.id),
            );
            const someAccountSelected = allAccountMatches.some((match) =>
              selectedMatchIds.has(match.id),
            );

            // The pre-computed delta for this account already accounts for
            // selected source-side matches (income/expense/transfer source)
            // AND any transfer destinations whose source-side match is under
            // a different account. See `accountBalanceDeltas` above.
            const totalTransactionAmount =
              accountBalanceDeltas.get(accountId) || 0;
            const projectedBalance =
              accountGroup.accountBalance + totalTransactionAmount;
            const balanceChanged = totalTransactionAmount !== 0;

            return (
              <IonCard key={accountId}>
                <IonCardHeader>
                  <IonItem lines="none" button={false}>
                    <EBCheckbox
                      slot="start"
                      checked={allAccountSelected}
                      indeterminate={someAccountSelected && !allAccountSelected}
                      onIonChange={() => handleToggleAccount(accountId)}
                    />
                    <IonLabel
                      onClick={() => toggleExpandAccount(accountId)}
                      style={{ cursor: 'pointer' }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                        }}
                      >
                        <div style={{ flex: 1 }}>
                          <h2 style={{ fontWeight: 'bold', fontSize: '1.2em' }}>
                            {accountGroup.accountName}
                          </h2>
                          <p style={{ margin: 0 }}>
                            {totalMatches} match{totalMatches !== 1 ? 'es' : ''}
                          </p>
                          <div
                            style={{
                              marginTop: '8px',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '12px',
                            }}
                          >
                            <div>
                              <small
                                style={{ color: 'var(--ion-color-medium)' }}
                              >
                                Current Balance:
                              </small>
                              <div style={{ fontWeight: '600' }}>
                                {NumberUtils.formatCurrency(
                                  accountGroup.accountBalance,
                                  currency,
                                )}
                              </div>
                            </div>
                            {balanceChanged && (
                              <>
                                <Icon
                                  ionIcon={arrowForwardOutline}
                                  color="var(--ion-color-medium)"
                                  size="1.2em"
                                />
                                <div>
                                  <small
                                    style={{ color: 'var(--ion-color-medium)' }}
                                  >
                                    Projected Balance:
                                  </small>
                                  <div
                                    style={{
                                      fontWeight: '600',
                                      color:
                                        projectedBalance < 0
                                          ? 'var(--ion-color-danger)'
                                          : 'inherit',
                                    }}
                                  >
                                    {NumberUtils.formatCurrency(
                                      projectedBalance,
                                      currency,
                                    )}
                                  </div>
                                </div>
                              </>
                            )}
                          </div>
                        </div>
                        <Icon
                          ionIcon={
                            isAccountExpanded
                              ? chevronDownOutline
                              : chevronForwardOutline
                          }
                        />
                      </div>
                    </IonLabel>
                  </IonItem>
                </IonCardHeader>

                {isAccountExpanded && (
                  <IonCardContent>
                    <IonList>
                      {/* Render tracking groups for this account */}
                      {Array.from(accountGroup.trackingGroups.entries()).map(
                        ([groupKey, groupMatches]) => {
                          const firstMatch = groupMatches[0];
                          const isExpanded = expandedGroups.has(groupKey);
                          const allSelected = groupMatches.every((match) =>
                            selectedMatchIds.has(match.id),
                          );
                          const someSelected = groupMatches.some((match) =>
                            selectedMatchIds.has(match.id),
                          );
                          const selectedGroupMatches = groupMatches.filter(
                            (m) => selectedMatchIds.has(m.id),
                          );
                          const existingTransactions =
                            firstMatch.flowEvent?.change?.txs || [];
                          const totals = calculateTrackingGroupTotals(
                            selectedGroupMatches,
                            existingTransactions,
                            firstMatch.flowEvent?.amt || 0,
                          );

                          return (
                            <div
                              key={groupKey}
                              style={{
                                marginBottom: '8px',
                                paddingLeft: '16px',
                              }}
                            >
                              {/* Tracking Item Group Header */}
                              <IonItem lines="none" button={false}>
                                <EBCheckbox
                                  slot="start"
                                  checked={allSelected}
                                  indeterminate={someSelected && !allSelected}
                                  onIonChange={() =>
                                    handleToggleTrackingGroup(
                                      accountId,
                                      groupKey,
                                    )
                                  }
                                />
                                <IonLabel
                                  onClick={() => toggleExpandGroup(groupKey)}
                                  style={{ cursor: 'pointer' }}
                                >
                                  <div
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'space-between',
                                    }}
                                  >
                                    <div>
                                      <h3
                                        style={{
                                          fontWeight: 'bold',
                                          color: 'var(--ion-color-primary)',
                                          display: 'flex',
                                          alignItems: 'center',
                                          // Title fills the row; the tracking
                                          // icon sits at the right edge of the
                                          // title's row (still inside the left
                                          // content column — the chevron stays
                                          // at the outer right of the header).
                                          justifyContent: 'space-between',
                                          gap: '8px',
                                        }}
                                      >
                                        <span>
                                          {firstMatch.flowEvent?.nm ||
                                            firstMatch.flowEvent?.displayName}
                                        </span>
                                        <span
                                          className="eb-mr-tracking-icon"
                                          role="img"
                                          aria-label="Transaction Tracked Event"
                                        />
                                      </h3>
                                      {(() => {
                                        const period = getPeriodForTrackingItem(
                                          firstMatch.flowEvent,
                                        );
                                        if (period) {
                                          // For tracking items, show period instead of single due date
                                          return (
                                            <p
                                              style={{
                                                fontSize: '0.9em',
                                                color:
                                                  'var(--ion-color-medium)',
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '4px',
                                              }}
                                            >
                                              <Icon
                                                ionIcon={calendarOutline}
                                                size="1em"
                                              />
                                              {DateUtils.formatDate(
                                                DateUtils.toDateAtNoon(
                                                  period.start,
                                                ),
                                                dateFormat,
                                              )}{' '}
                                              to{' '}
                                              {DateUtils.formatDate(
                                                DateUtils.toDateAtNoon(
                                                  period.end,
                                                ),
                                                dateFormat,
                                              )}
                                            </p>
                                          );
                                        } else {
                                          // For non-tracking items, show due date
                                          return (
                                            <p
                                              style={{
                                                fontSize: '0.9em',
                                                color:
                                                  'var(--ion-color-medium)',
                                              }}
                                            >
                                              Due:{' '}
                                              {firstMatch.flowEvent?.dueOn
                                                ? DateUtils.formatDate(
                                                    firstMatch.flowEvent.dueOn,
                                                    dateFormat,
                                                  )
                                                : 'N/A'}
                                            </p>
                                          );
                                        }
                                      })()}
                                      <p style={{ fontSize: '0.9em' }}>
                                        {selectedGroupMatches.length} of{' '}
                                        {groupMatches.length} selected • New:{' '}
                                        {NumberUtils.formatCurrency(
                                          totals.newAbsSum,
                                          currency,
                                        )}
                                        {totals.existingAbsSum > 0 &&
                                          ` • Existing: ${NumberUtils.formatCurrency(totals.existingAbsSum, currency)}`}
                                      </p>
                                      <div
                                        style={{
                                          marginTop: '8px',
                                          marginBottom: '4px',
                                        }}
                                      >
                                        <div
                                          style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '8px',
                                          }}
                                        >
                                          <ProgressBar
                                            value={totals.progressPercentage}
                                            height={6}
                                            style={{ flex: 1 }}
                                            allowOverflow={true}
                                            thresholds={{
                                              danger: 100, // Red at 100% and above
                                              warning: 999, // Never show yellow
                                              success: 1, // Green from 1% to 99%
                                            }}
                                          />
                                          <span
                                            style={{
                                              fontSize: '0.75em',
                                              color:
                                                totals.progressPercentage > 100
                                                  ? 'var(--ion-color-danger)'
                                                  : 'var(--ion-color-medium)',
                                              minWidth: '35px',
                                              textAlign: 'right',
                                            }}
                                          >
                                            {Math.round(
                                              totals.progressPercentage,
                                            )}
                                            %
                                          </span>
                                        </div>
                                        <p
                                          style={{
                                            fontSize: '0.85em',
                                            marginTop: '4px',
                                            color: 'var(--ion-color-medium)',
                                          }}
                                        >
                                          {NumberUtils.formatCurrency(
                                            totals.totalAbs,
                                            currency,
                                          )}{' '}
                                          of{' '}
                                          {NumberUtils.formatCurrency(
                                            totals.budgetAmount,
                                            currency,
                                          )}
                                          {totals.willResolve && (
                                            <IonText
                                              color="success"
                                              style={{ marginLeft: '8px' }}
                                            >
                                              ✓ Will Resolve
                                            </IonText>
                                          )}
                                        </p>
                                      </div>
                                    </div>
                                    <Icon
                                      ionIcon={
                                        isExpanded
                                          ? chevronDownOutline
                                          : chevronForwardOutline
                                      }
                                    />
                                  </div>
                                </IonLabel>
                              </IonItem>

                              {/* Expanded Transaction List */}
                              {isExpanded && (
                                <div
                                  style={{
                                    paddingLeft: '40px',
                                    paddingTop: '8px',
                                  }}
                                >
                                  {groupMatches.map((match) => (
                                    <IonItem
                                      key={match.id}
                                      lines="inset"
                                      button
                                      onClick={() =>
                                        handleToggleMatch(match.id)
                                      }
                                    >
                                      <EBCheckbox
                                        slot="start"
                                        checked={selectedMatchIds.has(match.id)}
                                      />
                                      <IonLabel>
                                        <div style={{ fontSize: '0.9em' }}>
                                          <p
                                            style={{
                                              margin: '2px 0',
                                              fontWeight: '600',
                                            }}
                                          >
                                            {match.transaction?.description ||
                                              `Transaction #${match.transactionIndex}`}
                                          </p>
                                          <p
                                            style={{
                                              margin: '2px 0',
                                              color: 'var(--ion-color-medium)',
                                            }}
                                          >
                                            Transaction:{' '}
                                            {match.transaction?.date
                                              ? DateUtils.formatDate(
                                                  DateUtils.toDateAtNoon(
                                                    match.transaction.date,
                                                  ),
                                                  dateFormat,
                                                )
                                              : 'N/A'}{' '}
                                            •{' '}
                                            {NumberUtils.formatCurrency(
                                              match.transaction?.amount || 0,
                                              currency,
                                            )}
                                          </p>
                                          {(() => {
                                            const hit = recordedSpend(match);
                                            if (!hit) return null;
                                            return (
                                              <p style={{ fontSize: '0.85em' }}>
                                                {recordedMatchLine(
                                                  hit,
                                                  currency,
                                                )}
                                              </p>
                                            );
                                          })()}
                                        </div>
                                      </IonLabel>
                                      {(() => {
                                        const hit = recordedSpend(match);
                                        if (!hit) return null;
                                        return (
                                          <RecordedMatchEdge
                                            label={
                                              (edgeMode[match.id] ?? 'keep') ===
                                              'keep'
                                                ? "Don't add again"
                                                : 'Add this too'
                                            }
                                            onToggle={() =>
                                              toggleEdge(match.id)
                                            }
                                          />
                                        );
                                      })()}
                                    </IonItem>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        },
                      )}

                      {/* Non-tracking matches — leaf nodes at the same hierarchy
                          level as tracking-group headers. No expand/collapse,
                          no progress bar, no children: a non-tracking item is a
                          1:1 match between one bank transaction and one event. */}
                      {accountGroup.regularMatches.map((match) => (
                        <div
                          key={match.id}
                          style={{
                            marginBottom: '8px',
                            paddingLeft: '16px',
                          }}
                        >
                          <IonItem
                            lines="none"
                            button
                            onClick={() => handleToggleMatch(match.id)}
                          >
                            <EBCheckbox
                              slot="start"
                              checked={selectedMatchIds.has(match.id)}
                            />
                            <IonLabel>
                              <h3
                                style={{
                                  fontWeight: 'bold',
                                  color: 'var(--ion-color-primary)',
                                }}
                              >
                                {match.flowEvent?.nm ||
                                  match.flowEvent?.displayName ||
                                  'Flow not found'}
                              </h3>
                              <p
                                style={{
                                  fontSize: '0.9em',
                                  color: 'var(--ion-color-medium)',
                                }}
                              >
                                Due:{' '}
                                {match.flowEvent?.dueOn
                                  ? DateUtils.formatDate(
                                      match.flowEvent.dueOn,
                                      dateFormat,
                                    )
                                  : 'N/A'}
                              </p>
                              <p style={{ fontSize: '0.9em' }}>
                                {match.transaction?.description ||
                                  `Transaction #${match.transactionIndex}`}
                                {' • '}
                                {match.transaction?.date
                                  ? DateUtils.formatDate(
                                      DateUtils.toDateAtNoon(
                                        match.transaction.date,
                                      ),
                                      dateFormat,
                                    )
                                  : 'N/A'}
                                {' • '}
                                {NumberUtils.formatCurrency(
                                  match.transaction?.amount || 0,
                                  currency,
                                )}
                              </p>
                              {(() => {
                                const hit = recordedSpend(match);
                                if (!hit) return null;
                                return (
                                  <p style={{ fontSize: '0.85em' }}>
                                    {recordedMatchLine(hit, currency)}
                                  </p>
                                );
                              })()}
                            </IonLabel>
                            {(() => {
                              const hit = recordedSpend(match);
                              if (!hit) return null;
                              return (
                                <RecordedMatchEdge
                                  label={
                                    (edgeMode[match.id] ?? 'keep') === 'keep'
                                      ? "Don't add again"
                                      : 'Add this too'
                                  }
                                  onToggle={() => toggleEdge(match.id)}
                                />
                              );
                            })()}
                          </IonItem>
                        </div>
                      ))}
                    </IonList>
                  </IonCardContent>
                )}
              </IonCard>
            );
          },
        )}
      </>
    );
  };

  // Footer/body decisions are driven by what the user can actually see and
  // act on (enhancedMatches), not what's left in remainingMatches. The two
  // diverge whenever a remaining match can't render (no flowEvent, hash
  // already in txHsh, outside tracking period). Without this, orphan matches
  // would keep the resolve footer up forever with nothing to click.
  const visibleMatchCount = enhancedMatches.length;
  const footerContent =
    visibleMatchCount > 0 ? (
      <IonFooter className="ion-no-border">
        <div
          style={{
            padding: '12px 16px',
            paddingBottom: 'max(12px, env(safe-area-inset-bottom))',
          }}
        >
          <IonButton
            expand="block"
            onClick={handleConfirm}
            disabled={visibleSelectedCount === 0 || isResolving}
          >
            {isResolving ? (
              <>
                <IonSpinner name="crescent" slot="start" />
                Resolving Transactions...
              </>
            ) : (
              <>
                <IonIcon icon={checkmarkCircleOutline} slot="start" />
                Resolve {visibleSelectedCount} Selected Match
                {visibleSelectedCount !== 1 ? 'es' : ''}
              </>
            )}
          </IonButton>
        </div>
      </IonFooter>
    ) : null;

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={handleCancel}
      title="Review Transaction Matches"
      canDismiss={!isResolving}
      breakpoints={[0, 1]}
      initialBreakpoint={1}
      footer={footerContent}
      useReadableFonts
    >
      <div
        style={{
          padding: '16px',
          paddingBottom: visibleMatchCount > 0 ? '80px' : '16px',
        }}
      >
        {/* Settlement reconciliation (receipt plan 1, 7.7): incoming bank
            transactions that look like the twin of a receipt-recorded
            transaction surface here, before matches are applied */}
        {/* Summary */}
        <IonCard>
          <IonCardContent>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: '8px',
              }}
            >
              <h2 style={{ margin: 0 }}>Match Summary</h2>
              {visibleMatchCount > 0 && (
                <div style={{ display: 'flex', gap: '8px' }}>
                  <IonButton
                    fill="outline"
                    size="small"
                    onClick={handleSelectAll}
                  >
                    All
                  </IonButton>
                  <IonButton
                    fill="outline"
                    size="small"
                    onClick={handleDeselectAll}
                  >
                    None
                  </IonButton>
                </div>
              )}
            </div>
            <IonText color="medium">
              <p style={{ margin: 0 }}>
                {batchesResolved > 0
                  ? `${transactionsResolvedTotal} of ${originalMatchCountRef.current} transactions resolved • ${eventsResolvedTotal} ${eventsResolvedTotal === 1 ? 'event' : 'events'} resolved • `
                  : ''}
                {visibleSelectedCount} selected
              </p>
            </IonText>
          </IonCardContent>
        </IonCard>

        {/* Account Groups with all matches or completion message */}
        {visibleMatchCount > 0
          ? renderAccountGroups()
          : batchesResolved > 0 && (
              <IonCard>
                <IonCardContent>
                  <div style={{ textAlign: 'center', padding: '2rem' }}>
                    <Icon
                      ionIcon={checkmarkCircleOutline}
                      size="48px"
                      color="var(--ion-color-success)"
                    />
                    <h3 style={{ marginTop: '1rem' }}>All Matches Resolved</h3>
                    <p style={{ color: 'var(--ion-color-medium)' }}>
                      {`${transactionsResolvedTotal} of ${originalMatchCountRef.current} transactions resolved • ${eventsResolvedTotal} ${eventsResolvedTotal === 1 ? 'event' : 'events'} resolved.`}
                    </p>
                    <IonButton
                      expand="block"
                      onClick={handleCancel}
                      style={{ marginTop: '1rem' }}
                    >
                      Close
                    </IonButton>
                  </div>
                </IonCardContent>
              </IonCard>
            )}
      </div>
    </StandardModalLayout>
  );
};
