import React, { useState, useMemo } from 'react';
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
  IonBadge,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
} from '@ionic/react';
import { checkmarkCircle, close, arrowForward, chevronDown, chevronForward } from 'ionicons/icons';
import type { ItemEvent } from '@/features/budget-tracker/types';
import { DateUtils } from '@/core/utils/DateUtils';

// Match interface based on backend response
export interface TransactionMatch {
  itemId: string;
  eventPos: number;
  transactionIndex: number;
  confidence: number;
  matchReason: 'exact_name' | 'bank_name' | 'amount_date' | 'fuzzy' |
    'bank_name_amount' | 'category_date' | 'name_amount' | 'category_amount' |
    'name_date' | 'exact_match' | string;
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
  onConfirm: (selectedMatches: TransactionMatch[]) => void;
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
  // Initialize all matches as selected
  const [selectedMatchIds, setSelectedMatchIds] = useState<Set<string>>(
    new Set(matches.map((_, index) => `${index}`))
  );

  // Track expanded state for grouped tracking items
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());

  // Enhance matches with item event data and transaction data
  const enhancedMatches = useMemo(() => {
    try {
      return matches.map((match, index) => {
      const itemEvent = itemEvents.find(
        (event) =>
          event.item?.id === match.itemId &&
          event.pos === match.eventPos
      );

      // Get transaction from the transactions array if not already on match
      const transaction = match.transaction || transactions[match.transactionIndex];

      return {
        ...match,
        transaction, // Add the transaction object
        itemEvent,
        id: `${index}`,
        isTracking: itemEvent?.item?.trk === true, // Add tracking indicator
      };
    });
    } catch (error) {
      console.error('Error enhancing matches:', error);
      // Return basic matches if enhancement fails
      return matches.map((match, index) => ({
        ...match,
        id: `${index}`,
        isTracking: false,
      }));
    }
  }, [matches, itemEvents, transactions]);

  // Group matches by tracking items and confidence level
  const groupedMatches = useMemo(() => {
    // First, group tracking items by itemId and eventPos
    const trackingGroups = new Map<string, typeof enhancedMatches>();
    const nonTrackingMatches: typeof enhancedMatches = [];

    enhancedMatches.forEach(match => {
      if (match.isTracking) {
        const groupKey = `${match.itemId}-${match.eventPos}`;
        if (!trackingGroups.has(groupKey)) {
          trackingGroups.set(groupKey, []);
        }
        trackingGroups.get(groupKey)!.push(match);
      } else {
        nonTrackingMatches.push(match);
      }
    });

    // Then group non-tracking matches by confidence
    const groups = {
      tracking: trackingGroups,
      high: nonTrackingMatches.filter(m => m.confidence >= 80),
      medium: nonTrackingMatches.filter(m => m.confidence >= 60 && m.confidence < 80),
      low: nonTrackingMatches.filter(m => m.confidence < 60),
    };
    return groups;
  }, [enhancedMatches]);

  const handleToggleMatch = (matchId: string) => {
    setSelectedMatchIds(prev => {
      const newSet = new Set(prev);
      if (newSet.has(matchId)) {
        newSet.delete(matchId);
      } else {
        newSet.add(matchId);
      }
      return newSet;
    });
  };

  const handleToggleTrackingGroup = (groupKey: string) => {
    const groupMatches = groupedMatches.tracking.get(groupKey);
    if (!groupMatches) return;

    const allSelected = groupMatches.every(match => selectedMatchIds.has(match.id));

    setSelectedMatchIds(prev => {
      const newSet = new Set(prev);
      groupMatches.forEach(match => {
        if (allSelected) {
          newSet.delete(match.id);
        } else {
          newSet.add(match.id);
        }
      });
      return newSet;
    });
  };

  const toggleExpandGroup = (groupKey: string) => {
    setExpandedGroups(prev => {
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
    setSelectedMatchIds(new Set(enhancedMatches.map(m => m.id)));
  };

  const handleDeselectAll = () => {
    setSelectedMatchIds(new Set());
  };

  const handleConfirm = () => {
    const selectedMatches = enhancedMatches
      .filter(match => selectedMatchIds.has(match.id))
      .map(({ id, itemEvent, ...match }) => match); // Remove added properties
    onConfirm(selectedMatches);
  };

  const getConfidenceBadgeColor = (confidence: number) => {
    if (confidence >= 80) return 'success';
    if (confidence >= 60) return 'warning';
    return 'danger';
  };

  const getMatchReasonLabel = (reason: string) => {
    switch (reason) {
      case 'exact_name': return 'Exact Name Match';
      case 'bank_name': return 'Bank Name Match';
      case 'amount_date': return 'Amount & Date Match';
      case 'fuzzy': return 'Fuzzy Match';
      // Additional patterns the AI might return
      case 'bank_name_amount': return 'Bank Name & Amount Match';
      case 'category_date': return 'Category & Date Match';
      case 'name_amount': return 'Name & Amount Match';
      case 'category_amount': return 'Category & Amount Match';
      case 'name_date': return 'Name & Date Match';
      case 'exact_match': return 'Exact Match';
      default: {
        // Try to format the raw value nicely
        return reason
          .split('_')
          .map(word => word.charAt(0).toUpperCase() + word.slice(1))
          .join(' ');
      }
    }
  };

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
    }).format(Math.abs(amount));
  };

  const renderTrackingGroups = () => {
    if (groupedMatches.tracking.size === 0) return null;

    return (
      <IonCard>
        <IonCardHeader>
          <IonCardTitle>
            Tracking Items ({groupedMatches.tracking.size} group{groupedMatches.tracking.size !== 1 ? 's' : ''})
          </IonCardTitle>
        </IonCardHeader>
        <IonCardContent>
          <IonList>
            {Array.from(groupedMatches.tracking.entries()).map(([groupKey, groupMatches]) => {
              const firstMatch = groupMatches[0];
              const isExpanded = expandedGroups.has(groupKey);
              const allSelected = groupMatches.every(match => selectedMatchIds.has(match.id));
              const someSelected = groupMatches.some(match => selectedMatchIds.has(match.id));
              const totalAmount = groupMatches.reduce((sum, match) => sum + (match.transaction?.amount || 0), 0);
              const budgetAmount = firstMatch.itemEvent?.amt || 0;
              const existingTransactions = firstMatch.itemEvent?.change?.txs || [];
              const existingTotal = existingTransactions.reduce((sum, tx) => sum + tx.amount, 0) / 100;
              const newTotal = totalAmount + existingTotal;
              const willResolve = newTotal >= budgetAmount / 100;

              return (
                <div key={groupKey} style={{ marginBottom: '8px' }}>
                  {/* Group Header */}
                  <IonItem lines="none">
                    <IonCheckbox
                      slot="start"
                      checked={allSelected}
                      indeterminate={someSelected && !allSelected}
                      onIonChange={() => handleToggleTrackingGroup(groupKey)}
                    />
                    <IonLabel onClick={() => toggleExpandGroup(groupKey)} style={{ cursor: 'pointer' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <div>
                          <h2 style={{ fontWeight: 'bold', color: 'var(--ion-color-primary)' }}>
                            {firstMatch.itemEvent?.nm || firstMatch.itemEvent?.displayName}
                          </h2>
                          <p style={{ fontSize: '0.9em' }}>
                            {groupMatches.length} transaction{groupMatches.length !== 1 ? 's' : ''} •
                            Total: {formatCurrency(totalAmount)} •
                            Budget: {formatCurrency(budgetAmount / 100)}
                            {existingTotal > 0 && ` • Existing: ${formatCurrency(existingTotal)}`}
                          </p>
                          {willResolve && (
                            <IonBadge color="success" style={{ marginTop: '4px' }}>
                              Will Resolve (${formatCurrency(newTotal)} ≥ ${formatCurrency(budgetAmount / 100)})
                            </IonBadge>
                          )}
                        </div>
                        <IonIcon icon={isExpanded ? chevronDown : chevronForward} />
                      </div>
                    </IonLabel>
                  </IonItem>

                  {/* Expanded Transaction List */}
                  {isExpanded && (
                    <div style={{ paddingLeft: '40px', paddingTop: '8px' }}>
                      {groupMatches.map((match) => (
                        <IonItem key={match.id} lines="inset">
                          <IonCheckbox
                            slot="start"
                            checked={selectedMatchIds.has(match.id)}
                            onIonChange={() => handleToggleMatch(match.id)}
                          />
                          <IonLabel>
                            <div style={{ fontSize: '0.9em' }}>
                              <p style={{ margin: '2px 0', fontWeight: '600' }}>
                                {match.transaction?.description || `Transaction #${match.transactionIndex}`}
                              </p>
                              <p style={{ margin: '2px 0', color: 'var(--ion-color-medium)' }}>
                                {match.transaction?.date || 'Unknown date'} •
                                {formatCurrency(match.transaction?.amount || 0)}
                              </p>
                              <IonBadge color={getConfidenceBadgeColor(match.confidence)}>
                                {match.confidence}% - {getMatchReasonLabel(match.matchReason)}
                              </IonBadge>
                            </div>
                          </IonLabel>
                        </IonItem>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </IonList>
        </IonCardContent>
      </IonCard>
    );
  };

  const renderMatchGroup = (
    title: string,
    matches: typeof enhancedMatches,
    defaultExpanded: boolean = true
  ) => {
    if (matches.length === 0) return null;

    return (
      <IonCard>
        <IonCardHeader>
          <IonCardTitle>
            {title} ({matches.length} matches)
          </IonCardTitle>
        </IonCardHeader>
        <IonCardContent>
          <IonList>
            {matches.map((match) => (
              <IonItem key={match.id} lines="full">
                <IonCheckbox
                  slot="start"
                  checked={selectedMatchIds.has(match.id)}
                  onIonChange={() => handleToggleMatch(match.id)}
                />
                <IonLabel>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                    <IonBadge color={getConfidenceBadgeColor(match.confidence)}>
                      {match.confidence}%
                    </IonBadge>
                    <IonText color="medium" style={{ fontSize: '0.85em' }}>
                      {getMatchReasonLabel(match.matchReason)}
                    </IonText>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                    {/* Transaction Details */}
                    <div style={{ flex: 1 }}>
                      <IonText>
                        <p style={{ margin: '4px 0', fontWeight: 'bold' }}>
                          {match.transaction?.description || `Transaction #${match.transactionIndex}`}
                        </p>
                        <p style={{ margin: '4px 0' }}>
                          {match.transaction?.date || 'Unknown date'} • {formatCurrency(match.transaction?.amount || 0)}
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
                          <p style={{ margin: '4px 0', fontWeight: 'bold', color: 'var(--ion-color-primary)' }}>
                            {match.itemEvent.nm || match.itemEvent.displayName}
                          </p>
                          <p style={{ margin: '4px 0' }}>
                            {match.itemEvent.dueOn ? DateUtils.formatDate(match.itemEvent.dueOn.toDate()) : 'N/A'} •
                            {formatCurrency(match.itemEvent.amt / 100)}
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
          </IonList>
        </IonCardContent>
      </IonCard>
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
            <IonButton onClick={onCancel} fill="clear">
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
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <IonText>
                    <h2 style={{ margin: '0 0 8px 0' }}>Match Summary</h2>
                    <p style={{ margin: 0 }}>
                      Found {matches.length} matches •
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

          {/* Tracking Groups */}
          {renderTrackingGroups()}

          {/* High Confidence Matches */}
          {renderMatchGroup('High Confidence', groupedMatches.high, true)}

          {/* Medium Confidence Matches */}
          {renderMatchGroup('Medium Confidence', groupedMatches.medium, true)}

          {/* Low Confidence Matches */}
          {renderMatchGroup('Low Confidence', groupedMatches.low, false)}
        </div>
      </IonContent>

      <div style={{
        padding: '16px',
        borderTop: '1px solid var(--ion-color-light-shade)',
        background: 'var(--ion-background-color)'
      }}>
        <IonButton
          expand="full"
          onClick={handleConfirm}
          disabled={selectedMatchIds.size === 0}
        >
          <IonIcon icon={checkmarkCircle} slot="start" />
          Resolve {selectedMatchIds.size} Selected Match{selectedMatchIds.size !== 1 ? 'es' : ''}
        </IonButton>
      </div>
    </IonModal>
  );
};