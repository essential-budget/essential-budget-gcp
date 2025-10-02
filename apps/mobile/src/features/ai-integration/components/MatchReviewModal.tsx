import React, { useState, useMemo, useRef } from 'react';
import {
  IonModal,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonContent,
  IonButton,
  IonButtons,
  IonList,
  IonItem,
  IonLabel,
  IonCheckbox,
  IonText,
  IonIcon,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonSpinner,
} from '@ionic/react';
import {
  checkmarkCircle,
  close,
  arrowForward,
  chevronDown,
  chevronForward,
  calendar,
  alertCircle,
} from 'ionicons/icons';
import type { ItemEvent } from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils } from '@/core/utils/DateUtils';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { useApp } from '@/core/features/app/contexts/AppContext';
import ProgressBar from '@/core/components/ProgressBar';

// Match interface based on backend response
export interface TransactionMatch {
  itemId: string;
  eventPos: number;
  transactionIndex: number;
  confidence: number;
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
  transaction: {
    date: string;
    description: string;
    amount: number;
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

// Maximum number of transactions that can be resolved in a single batch
// With ~4 Firestore operations per transaction and a 450 operation safety limit,
// we can safely handle 100 transactions (400 operations) in a single batch
const MAX_BATCH_SIZE = 100;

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

  // Initialize when modal opens or completely new matches arrive
  React.useEffect(() => {
    // Only reset when modal opens fresh or we get a completely different set of matches
    if (isOpen && !processingRef.current) {
      // Store the original count when modal first opens
      originalMatchCountRef.current = matches.length;
      setRemainingMatches(matches);
      setBatchesResolved(0);
      setTotalResolved(0);
      setSelectedMatchIds(new Set());
    }
  }, [isOpen, matches]);

  // Enhance matches with item event data and transaction data
  const enhancedMatches = useMemo(() => {
    try {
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
        // Check if adding this would exceed the batch size
        if (newSet.size >= MAX_BATCH_SIZE) {
          // Don't add, the limit message will explain why
          return prev;
        }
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
        // Selecting all - but respect the batch size limit
        let added = 0;
        for (const match of allAccountMatches) {
          if (!newSet.has(match.id)) {
            if (newSet.size + added >= MAX_BATCH_SIZE) {
              break; // Stop adding when we hit the limit
            }
            added++;
          }
        }

        // Now actually add them
        added = 0;
        for (const match of allAccountMatches) {
          if (!newSet.has(match.id)) {
            if (newSet.size >= MAX_BATCH_SIZE) {
              break;
            }
            newSet.add(match.id);
            added++;
          }
        }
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
        // Selecting all - but respect the batch size limit
        for (const match of groupMatches) {
          if (!newSet.has(match.id)) {
            if (newSet.size >= MAX_BATCH_SIZE) {
              break; // Stop adding when we hit the limit
            }
            newSet.add(match.id);
          }
        }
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
    // Select up to MAX_BATCH_SIZE matches
    const toSelect = enhancedMatches.slice(0, MAX_BATCH_SIZE);
    setSelectedMatchIds(new Set(toSelect.map((m) => m.id)));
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
      const selectedMatches = enhancedMatches
        .filter((match) => selectedMatchIds.has(match.id))
        .map(({ id, itemEvent, ...match }) => match); // Remove added properties

      // Process the batch
      await onConfirm(selectedMatches);

      // For tracking items that have multiple transactions in a match:
      // We need to handle partial resolution - if only some transactions from a match
      // are selected, we keep the match but remove only the selected transactions
      const resolvedTransactionIndices = new Set(
        selectedMatches.map((m) => m.transactionIndex),
      );

      // Build new remaining matches
      const newRemainingMatches: TransactionMatch[] = [];

      // Group selected matches by itemId and eventPos to track partial resolutions
      const selectedByItemEvent = new Map<string, Set<number>>();
      selectedMatches.forEach((match) => {
        const key = `${match.itemId}-${match.eventPos}`;
        if (!selectedByItemEvent.has(key)) {
          selectedByItemEvent.set(key, new Set());
        }
        selectedByItemEvent.get(key)!.add(match.transactionIndex);
      });

      // Check each remaining match
      remainingMatches.forEach((match, index) => {
        const matchId = `${index}`;
        const itemEventKey = `${match.itemId}-${match.eventPos}`;

        if (selectedMatchIds.has(matchId)) {
          // This specific transaction was resolved, don't add it back
          // But there might be other transactions for the same item event
        } else {
          // This transaction wasn't selected, keep it
          newRemainingMatches.push(match);
        }
      });

      // Update state for next batch
      setRemainingMatches(newRemainingMatches);
      setBatchesResolved((prev) => prev + 1);
      setTotalResolved((prev) => prev + selectedMatches.length);

      // Clear selection or auto-select next batch
      if (newRemainingMatches.length > 0) {
        // Don't auto-select, let user choose what to resolve next
        setSelectedMatchIds(new Set());
      } else {
        // All done, clear selection
        setSelectedMatchIds(new Set());
      }
    } finally {
      setIsResolving(false);
      // Keep processing flag true to prevent parent updates from resetting the modal
      // Only clear it when modal is closed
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

            // Calculate projected balance for this account
            const selectedAccountMatches = allAccountMatches.filter((match) =>
              selectedMatchIds.has(match.id),
            );
            const decimals = NumberUtils.getDecimalPlaces(currency);
            const conversionFactor = Math.pow(10, decimals);

            // Sum all transaction amounts from selected matches
            let totalTransactionAmount = 0;

            // For tracking items, sum all transaction amounts
            accountGroup.trackingGroups.forEach((group) => {
              const selectedGroupMatches = group.filter((m) =>
                selectedMatchIds.has(m.id),
              );
              selectedGroupMatches.forEach((match) => {
                if (match.transaction?.amount) {
                  // Transaction amounts are in major units, convert to minor units
                  // Use absolute value since we'll subtract from balance
                  totalTransactionAmount += Math.round(
                    Math.abs(match.transaction.amount) * conversionFactor,
                  );
                }
              });
            });

            // For regular items, also use transaction amounts
            accountGroup.regularMatches
              .filter((match) => selectedMatchIds.has(match.id))
              .forEach((match) => {
                if (match.transaction?.amount) {
                  // Transaction amounts are in major units, convert to minor units
                  // Use absolute value since we'll subtract from balance
                  totalTransactionAmount += Math.round(
                    Math.abs(match.transaction.amount) * conversionFactor,
                  );
                }
              });

            // Calculate projected balance
            // All matched transactions are expenses, so subtract from balance
            const projectedBalance =
              accountGroup.accountBalance - totalTransactionAmount;
            const balanceChanged = totalTransactionAmount !== 0;

            return (
              <IonCard key={accountId}>
                <IonCardHeader>
                  <IonItem lines="none" button={false}>
                    <IonCheckbox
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
                                <IonIcon
                                  icon={arrowForward}
                                  color="medium"
                                  style={{ fontSize: '1.2em' }}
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
                        <IonIcon
                          icon={
                            isAccountExpanded ? chevronDown : chevronForward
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
                          // Convert transaction amounts from major units to minor units
                          const decimals =
                            NumberUtils.getDecimalPlaces(currency);
                          const conversionFactor = Math.pow(10, decimals);
                          const totalAmount = selectedGroupMatches.reduce(
                            (sum, match) => {
                              if (!match.transaction?.amount) return sum;
                              // Transaction amounts are in major units (e.g., 332.00 for $332.00)
                              // Convert to minor units by multiplying by conversion factor
                              const amountInMinorUnits = Math.round(
                                Math.abs(match.transaction.amount) *
                                  conversionFactor,
                              );
                              return sum + amountInMinorUnits;
                            },
                            0,
                          );
                          const budgetAmount = Math.abs(
                            firstMatch.itemEvent?.amt || 0,
                          );
                          const existingTransactions =
                            firstMatch.itemEvent?.change?.txs || [];
                          const existingTotal = existingTransactions.reduce(
                            (sum: number, tx: { amount: number }) => sum + Math.abs(tx.amount),
                            0,
                          );
                          const newTotal = totalAmount + existingTotal;
                          const willResolve = newTotal >= budgetAmount;
                          const progressPercentage =
                            budgetAmount !== 0
                              ? (newTotal / budgetAmount) * 100
                              : 0;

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
                                <IonCheckbox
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
                                              <IonIcon
                                                icon={calendar}
                                                style={{ fontSize: '1em' }}
                                              />
                                              {DateUtils.formatDate(
                                                DateUtils.toDateAtNoonUTC(
                                                  period.start,
                                                ),
                                              )}{' '}
                                              to{' '}
                                              {DateUtils.formatDate(
                                                DateUtils.toDateAtNoonUTC(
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
                                          totalAmount,
                                          currency,
                                        )}
                                        {existingTotal > 0 &&
                                          ` • Existing: ${NumberUtils.formatCurrency(existingTotal, currency)}`}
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
                                            value={progressPercentage}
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
                                                progressPercentage > 100
                                                  ? 'var(--ion-color-danger)'
                                                  : 'var(--ion-color-medium)',
                                              minWidth: '35px',
                                              textAlign: 'right',
                                            }}
                                          >
                                            {Math.round(progressPercentage)}%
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
                                            newTotal,
                                            currency,
                                          )}{' '}
                                          of{' '}
                                          {NumberUtils.formatCurrency(
                                            budgetAmount,
                                            currency,
                                          )}
                                          {willResolve && (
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
                                    <IonIcon
                                      icon={
                                        isExpanded
                                          ? chevronDown
                                          : chevronForward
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
                                      button={false}
                                    >
                                      <IonCheckbox
                                        slot="start"
                                        checked={selectedMatchIds.has(match.id)}
                                        onIonChange={() =>
                                          handleToggleMatch(match.id)
                                        }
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
                                                  DateUtils.toDateAtNoonUTC(
                                                    match.transaction.date,
                                                  ),
                                                )
                                              : 'N/A'}{' '}
                                            •
                                            {NumberUtils.formatCurrency(
                                              (match.transaction?.amount || 0) *
                                                Math.pow(
                                                  10,
                                                  NumberUtils.getDecimalPlaces(
                                                    currency,
                                                  ),
                                                ),
                                              currency,
                                            )}
                                            {(() => {
                                              const period =
                                                getPeriodForTrackingItem(
                                                  match.itemEvent,
                                                );
                                              if (
                                                period &&
                                                match.transaction?.date
                                              ) {
                                                const txDate = new Date(
                                                  match.transaction.date,
                                                );
                                                const startDate = new Date(
                                                  period.start,
                                                );
                                                const endDate = new Date(
                                                  period.end,
                                                );
                                                const isInPeriod =
                                                  txDate >= startDate &&
                                                  txDate <= endDate;
                                                return null; // Remove period indicators since we're filtering them out anyway
                                              }
                                              return null;
                                            })()}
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
                              button={false}
                            >
                              <IonCheckbox
                                slot="start"
                                checked={selectedMatchIds.has(match.id)}
                                onIonChange={() => handleToggleMatch(match.id)}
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
                                              DateUtils.toDateAtNoonUTC(
                                                match.transaction.date,
                                              ),
                                            )
                                          : 'N/A'}{' '}
                                        •{' '}
                                        {NumberUtils.formatCurrency(
                                          (match.transaction?.amount || 0) *
                                            Math.pow(
                                              10,
                                              NumberUtils.getDecimalPlaces(
                                                currency,
                                              ),
                                            ),
                                          currency,
                                        )}
                                      </p>
                                    </IonText>
                                  </div>

                                  {/* Arrow Icon */}
                                  <IonIcon
                                    icon={arrowForward}
                                    color="medium"
                                    style={{ fontSize: '1.2em' }}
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

  return (
    <IonModal
      isOpen={isOpen}
      onDidDismiss={onCancel}
      backdropDismiss={false}
      showBackdrop={true}
      breakpoints={[0, 1]}
      initialBreakpoint={1}
    >
      <IonHeader>
        <IonToolbar>
          <IonTitle>Review Transaction Matches</IonTitle>
          <IonButtons slot="end">
            <IonButton
              onClick={handleCancel}
              fill="clear"
              disabled={isResolving}
            >
              <IonIcon icon={close} style={{ fontSize: '28px' }} />
            </IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>

      <IonContent>
        <div style={{ padding: '16px' }}>
          {/* Summary */}
          <IonCard>
            <IonCardContent>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <div>
                  <IonText>
                    <h2 style={{ margin: '0 0 8px 0' }}>Match Summary</h2>
                    <p style={{ margin: 0 }}>
                      {batchesResolved > 0 ? (
                        <>
                          Resolved {totalResolved} of{' '}
                          {originalMatchCountRef.current} matches •
                          {remainingMatches.length > 0 &&
                            ` ${remainingMatches.length} remaining • `}
                        </>
                      ) : (
                        <>Found {matches.length} matches • </>
                      )}
                      <br />
                      Selected {selectedMatchIds.size} for resolution
                    </p>
                  </IonText>
                </div>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <IonButton
                    fill="outline"
                    size="small"
                    onClick={handleSelectAll}
                  >
                    Select All
                  </IonButton>
                  <IonButton
                    fill="outline"
                    size="small"
                    onClick={handleDeselectAll}
                  >
                    Deselect All
                  </IonButton>
                </div>
              </div>
            </IonCardContent>
          </IonCard>

          {/* Batch size limit warning */}
          {selectedMatchIds.size >= MAX_BATCH_SIZE && (
            <IonCard color="warning">
              <IonCardContent>
                <div
                  style={{ display: 'flex', alignItems: 'center', gap: '12px' }}
                >
                  <IonIcon
                    icon={alertCircle}
                    style={{ fontSize: '24px', flexShrink: 0 }}
                  />
                  <div>
                    <strong>Batch Limit Reached</strong>
                    <p style={{ margin: '4px 0 0 0', fontSize: '0.9em' }}>
                      You can resolve up to {MAX_BATCH_SIZE} transactions at a
                      time. After resolving this batch, you can select and
                      resolve more.
                    </p>
                  </div>
                </div>
              </IonCardContent>
            </IonCard>
          )}

          {/* Account Groups with all matches or completion message */}
          {remainingMatches.length > 0
            ? renderAccountGroups()
            : batchesResolved > 0 && (
                <IonCard>
                  <IonCardContent>
                    <div style={{ textAlign: 'center', padding: '2rem' }}>
                      <IonIcon
                        icon={checkmarkCircle}
                        style={{
                          fontSize: '48px',
                          color: 'var(--ion-color-success)',
                        }}
                      />
                      <h3 style={{ marginTop: '1rem' }}>
                        All Matches Resolved
                      </h3>
                      <p style={{ color: 'var(--ion-color-medium)' }}>
                        All {originalMatchCountRef.current} transactions have
                        been successfully resolved.
                      </p>
                      <IonButton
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
      </IonContent>

      <div
        style={{
          padding: '16px',
          borderTop: '1px solid var(--ion-color-light-shade)',
          background: 'var(--ion-background-color)',
        }}
      >
        {remainingMatches.length > 0 ? (
          <IonButton
            expand="full"
            onClick={handleConfirm}
            disabled={selectedMatchIds.size === 0 || isResolving}
          >
            {isResolving ? (
              <>
                <IonSpinner name="crescent" slot="start" />
                Resolving Transactions...
              </>
            ) : (
              <>
                <IonIcon icon={checkmarkCircle} slot="start" />
                Resolve {selectedMatchIds.size} Selected Match
                {selectedMatchIds.size !== 1 ? 'es' : ''}
              </>
            )}
          </IonButton>
        ) : (
          <IonButton expand="full" onClick={handleCancel} color="medium">
            <IonIcon icon={close} slot="start" />
            Close
          </IonButton>
        )}
      </div>
    </IonModal>
  );
};
