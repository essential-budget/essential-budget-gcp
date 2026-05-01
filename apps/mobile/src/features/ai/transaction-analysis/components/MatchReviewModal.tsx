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
import type { ItemEvent } from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils } from '@my-eb-app/shared';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { useApp } from '@/core/features/app/contexts/AppContext';
import ProgressBar from '@/core/components/ProgressBar';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { calculateTrackingGroupTotals } from '../utils/projectedBalance';

// Match interface based on backend response
export interface TransactionMatch {
  itemId: string;
  eventPos: number;
  transactionIndex: number;
  confidence: number;
  scheduleId?: string; // Added when passing to resolver, extracted from itemEvent.schId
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
  isTracking?: boolean; // Whether item has track_actuals enabled (added during enhancement)
  transaction: {
    date: string;
    description: string;
    amount: number;
    hash?: string; // Transaction hash for duplicate detection
  };
  itemEvent?: ItemEvent;
}

interface MatchReviewModalProps {
  isOpen: boolean;
  matches: TransactionMatch[];
  transactions?: any[]; // Array of transactions from the API
  itemEvents: ItemEvent[];
  onConfirm: (selectedMatches: TransactionMatch[]) => void | Promise<void>;
  onCancel: () => void;
}


export const MatchReviewModal: React.FC<MatchReviewModalProps> = ({
  isOpen,
  matches,
  transactions = [],
  itemEvents,
  onConfirm,
  onCancel,
}) => {
  const { currency } = useApp();
  // Store original count using a ref so it doesn't change when matches array changes
  const originalMatchCountRef = useRef<number>(0);

  // Track remaining matches after batches are resolved
  const [remainingMatches, setRemainingMatches] = useState(matches);
  // Initialize with no matches selected - let user choose
  const [selectedMatchIds, setSelectedMatchIds] = useState<Set<string>>(
    new Set(),
  );
  const [isResolving, setIsResolving] = useState(false);
  const [batchesResolved, setBatchesResolved] = useState(0);
  const [totalResolved, setTotalResolved] = useState(0);

  // Track expanded state for accounts and grouped tracking items
  const [expandedAccounts, setExpandedAccounts] = useState<Set<string>>(
    new Set(),
  );
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());

  // Function to get period from tracking item event
  const getPeriodForTrackingItem = (
    itemEvent: ItemEvent | undefined,
  ): { start: string; end: string } | null => {
    if (
      !itemEvent?.item?.trk ||
      !itemEvent?.periodStart ||
      !itemEvent?.periodEnd
    )
      return null;

    return {
      start: itemEvent.periodStart,
      end: itemEvent.periodEnd,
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
      setTotalResolved(0);
      setSelectedMatchIds(new Set());
      processingRef.current = false;
      initialCountCaptured.current = false;
      awaitingSSERef.current = false;
    }

    if (!isOpen) {
      // Modal closed - reset for next open
      initialCountCaptured.current = false;
      awaitingSSERef.current = false;
    }

    wasOpenRef.current = isOpen;
  }, [isOpen, matches]);

  // When itemEvents updates (SSE arrived), clear the resolving state if we were waiting
  React.useEffect(() => {
    if (awaitingSSERef.current) {
      awaitingSSERef.current = false;
      setIsResolving(false);
    }
  }, [itemEvents]);

  // Enhance matches with item event data and transaction data
  const enhancedMatches = useMemo(() => {
    try {
      // First, collect all existing transaction hashes from all items
      // This filters out transactions that have already been resolved/added
      const existingHashes = new Set<string>();
      for (const event of itemEvents) {
        if (event.item?.txHsh && Array.isArray(event.item.txHsh)) {
          for (const hashEntry of event.item.txHsh) {
            existingHashes.add(hashEntry.h);
          }
        }
      }

      return remainingMatches
        .map((match, index) => {
          const itemEvent = itemEvents.find(
            (event) =>
              event.item?.id === match.itemId && event.pos === match.eventPos,
          );

          // Get transaction from the transactions array if not already on match
          const transaction =
            match.transaction || transactions[match.transactionIndex];

          return {
            ...match,
            transaction, // Add the transaction object
            itemEvent,
            id: `${index}`,
            isTracking: itemEvent?.item?.trk === true, // Add tracking indicator
          };
        })
        .filter((match) => {
          // Filter out transactions that have already been added to any item
          // This happens when SSE event updates items with new txHsh after resolution
          const txHash = match.transaction?.hash;
          if (txHash && existingHashes.has(txHash)) {
            return false;
          }

          // Filter out matches outside the period for tracking items
          if (!match.isTracking) return true; // Keep non-tracking items

          const period = getPeriodForTrackingItem(match.itemEvent);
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
    } catch (error) {
      console.error('Error enhancing matches:', error);
      // Return basic matches if enhancement fails
      return remainingMatches.map((match, index) => ({
        ...match,
        id: `${index}`,
        isTracking: false,
      }));
    }
  }, [remainingMatches, itemEvents, transactions]);

  // Capture the displayed count once when modal opens
  React.useEffect(() => {
    if (isOpen && !initialCountCaptured.current && enhancedMatches.length > 0) {
      originalMatchCountRef.current = enhancedMatches.length;
      initialCountCaptured.current = true;
    }
  }, [isOpen, enhancedMatches.length]);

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
      const accountId = match.itemEvent?.item?.account?.id || 'unknown';
      const accountName =
        match.itemEvent?.item?.account?.nm || 'Unknown Account';
      const accountBalance = match.itemEvent?.item?.account?.bal || 0;

      if (!accountGroups.has(accountId)) {
        accountGroups.set(accountId, {
          accountName,
          accountBalance,
          trackingGroups: new Map(),
          regularMatches: [],
        });
      }

      const accountGroup = accountGroups.get(accountId)!;

      if (match.isTracking) {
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
      // Get selected matches with itemEvent for tracking info
      const selectedWithEvents = enhancedMatches
        .filter((match) => selectedMatchIds.has(match.id));

      // Extract scheduleId from itemEvent and add to match before stripping itemEvent
      const selectedMatches = selectedWithEvents
        .map(({ id: _id, itemEvent, ...match }) => ({
          ...match,
          scheduleId: itemEvent?.schId, // Add scheduleId from itemEvent
        }));

      // Process the batch
      await onConfirm(selectedMatches);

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
      setTotalResolved((prev) => prev + selectedMatches.length);

      // Clear selection for next batch
      setSelectedMatchIds(new Set());

      // Keep spinner visible until SSE arrives with updated itemEvents
      // The effect watching itemEvents will clear isResolving when SSE arrives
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

            // Sum signed transaction amounts for selected matches in this account.
            // Sign convention: positive = income (raises balance), negative = expense
            // (lowers balance). accountGroup.accountBalance is sourced from the
            // bank's last_fetched_balance (Plaid's balances.current), which already
            // reflects every cleared transaction — including any sitting in
            // existingTransactions. Adding existingSignedSum on top would
            // double-count those amounts, so we project off newSignedSum only.
            let totalTransactionAmount = 0;

            accountGroup.trackingGroups.forEach((group) => {
              const firstMatch = group[0];
              const selectedGroupMatches = group.filter((m) =>
                selectedMatchIds.has(m.id),
              );

              const existingTransactions =
                firstMatch.itemEvent?.change?.txs || [];
              const totals = calculateTrackingGroupTotals(
                selectedGroupMatches,
                existingTransactions,
                firstMatch.itemEvent?.amt || 0,
              );

              if (totals.willResolve && selectedGroupMatches.length > 0) {
                totalTransactionAmount += totals.newSignedSum;
              }
            });

            // For regular items, also use transaction amounts
            accountGroup.regularMatches
              .filter((match) => selectedMatchIds.has(match.id))
              .forEach((match) => {
                if (match.transaction?.amount) {
                  // Transaction amounts are already in minor units (integers)
                  // Preserve sign: positive for income, negative for expenses
                  totalTransactionAmount += match.transaction.amount;
                }
              });

            // Calculate projected balance
            // Add transaction amounts: income (positive) increases balance, expenses (negative) decrease it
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
                            {totalMatches} match{totalMatches !== 1 ? 'es' : ''}{' '}
                            •
                            {accountGroup.trackingGroups.size > 0 &&
                              ` ${accountGroup.trackingGroups.size} tracking item${accountGroup.trackingGroups.size !== 1 ? 's' : ''} • `}
                            {accountGroup.regularMatches.length > 0 &&
                              ` ${accountGroup.regularMatches.length} regular item${accountGroup.regularMatches.length !== 1 ? 's' : ''}`}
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
                            isAccountExpanded ? chevronDownOutline : chevronForwardOutline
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
                            firstMatch.itemEvent?.change?.txs || [];
                          const totals = calculateTrackingGroupTotals(
                            selectedGroupMatches,
                            existingTransactions,
                            firstMatch.itemEvent?.amt || 0,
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
                                        }}
                                      >
                                        {firstMatch.itemEvent?.nm ||
                                          firstMatch.itemEvent?.displayName}
                                      </h3>
                                      {(() => {
                                        const period = getPeriodForTrackingItem(
                                          firstMatch.itemEvent,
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
                                              )}{' '}
                                              to{' '}
                                              {DateUtils.formatDate(
                                                DateUtils.toDateAtNoon(
                                                  period.end,
                                                ),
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
                                              {firstMatch.itemEvent?.dueOn
                                                ? DateUtils.formatDate(
                                                    firstMatch.itemEvent.dueOn,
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
                                            {Math.round(totals.progressPercentage)}%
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
                                      onClick={() => handleToggleMatch(match.id)}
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
                                                )
                                              : 'N/A'}{' '}
                                            •{' '}
                                            {NumberUtils.formatCurrency(
                                              match.transaction?.amount || 0,
                                              currency,
                                            )}
                                          </p>
                                        </div>
                                      </IonLabel>
                                    </IonItem>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        },
                      )}

                      {/* Render regular matches for this account */}
                      {accountGroup.regularMatches.length > 0 && (
                        <div style={{ paddingLeft: '16px' }}>
                          <IonLabel>
                            <h4
                              style={{
                                marginTop: '12px',
                                marginBottom: '8px',
                                color: 'var(--ion-color-medium)',
                              }}
                            >
                              Regular Items
                            </h4>
                          </IonLabel>
                          {accountGroup.regularMatches.map((match) => (
                            <IonItem
                              key={match.id}
                              lines="inset"
                              button
                              onClick={() => handleToggleMatch(match.id)}
                            >
                              <EBCheckbox
                                slot="start"
                                checked={selectedMatchIds.has(match.id)}
                              />
                              <IonLabel>
                                <div
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '16px',
                                  }}
                                >
                                  {/* Transaction Details */}
                                  <div style={{ flex: 1 }}>
                                    <IonText>
                                      <p
                                        style={{
                                          margin: '4px 0',
                                          fontWeight: 'bold',
                                        }}
                                      >
                                        {match.transaction?.description ||
                                          `Transaction #${match.transactionIndex}`}
                                      </p>
                                      <p style={{ margin: '4px 0' }}>
                                        {match.transaction?.date
                                          ? DateUtils.formatDate(
                                              DateUtils.toDateAtNoon(
                                                match.transaction.date,
                                              ),
                                            )
                                          : 'N/A'}{' '}
                                        •{' '}
                                        {NumberUtils.formatCurrency(
                                          match.transaction?.amount || 0,
                                          currency,
                                        )}
                                      </p>
                                    </IonText>
                                  </div>

                                  {/* Arrow Icon */}
                                  <Icon
                                    ionIcon={arrowForwardOutline}
                                    color="var(--ion-color-medium)"
                                    size="1.2em"
                                  />

                                  {/* Item Event Details */}
                                  <div style={{ flex: 1 }}>
                                    {match.itemEvent ? (
                                      <IonText>
                                        <p
                                          style={{
                                            margin: '4px 0',
                                            fontWeight: 'bold',
                                            color: 'var(--ion-color-primary)',
                                          }}
                                        >
                                          {match.itemEvent.nm ||
                                            match.itemEvent.displayName}
                                        </p>
                                        <p style={{ margin: '4px 0' }}>
                                          {match.itemEvent.dueOn
                                            ? DateUtils.formatDate(
                                                match.itemEvent.dueOn,
                                              )
                                            : 'N/A'}{' '}
                                          •
                                          {NumberUtils.formatCurrency(
                                            match.itemEvent.amt,
                                            currency,
                                          )}
                                        </p>
                                      </IonText>
                                    ) : (
                                      <IonText color="medium">
                                        <p>Item not found</p>
                                      </IonText>
                                    )}
                                  </div>
                                </div>
                              </IonLabel>
                            </IonItem>
                          ))}
                        </div>
                      )}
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

  const footerContent = remainingMatches.length > 0 ? (
    <IonFooter className="ion-no-border">
      <div style={{ padding: '12px 16px', paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}>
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
      <div style={{ padding: '16px', paddingBottom: remainingMatches.length > 0 ? '80px' : '16px' }}>
        {/* Summary */}
        <IonCard>
          <IonCardContent>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
              <h2 style={{ margin: 0 }}>Match Summary</h2>
              {remainingMatches.length > 0 && (
                <div style={{ display: 'flex', gap: '8px' }}>
                  <IonButton fill="outline" size="small" onClick={handleSelectAll}>
                    All
                  </IonButton>
                  <IonButton fill="outline" size="small" onClick={handleDeselectAll}>
                    None
                  </IonButton>
                </div>
              )}
            </div>
            <IonText color="medium">
              <p style={{ margin: 0 }}>
                {batchesResolved > 0
                  ? `Resolved ${totalResolved} of ${originalMatchCountRef.current} • `
                  : ''}
                {visibleSelectedCount} selected
              </p>
            </IonText>
          </IonCardContent>
        </IonCard>

        {/* Account Groups with all matches or completion message */}
        {remainingMatches.length > 0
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
                      All {originalMatchCountRef.current} transactions have been
                      successfully resolved.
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
