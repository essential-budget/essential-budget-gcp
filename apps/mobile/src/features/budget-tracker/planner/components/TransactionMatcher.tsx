import React, { useState } from 'react';
import {
  IonModal,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonContent,
  IonButton,
  IonButtons,
  IonIcon,
  IonList,
  IonItem,
  IonLabel,
  IonBadge,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonGrid,
  IonRow,
  IonCol,
  IonCheckbox,
  IonNote,
  IonChip,
} from '@ionic/react';
import { close, checkmark, closeCircle, alertCircle } from 'ionicons/icons';
import { DateUtils } from '@/core/utils/DateUtils';
import type { ItemResolution } from '@/../../backend/lib/transaction-analyzer';

export type { ItemResolution };

interface Transaction {
  date: string;
  description: string;
  amount: number;
  type?: 'debit' | 'credit';
}

interface TransactionMatcherProps {
  isOpen: boolean;
  onClose: () => void;
  transactions: Transaction[];
  matches: ItemResolution[];
  onConfirm: (resolutions: ItemResolution[]) => void;
}

const TransactionMatcher: React.FC<TransactionMatcherProps> = ({
  isOpen,
  onClose,
  transactions,
  matches,
  onConfirm,
}) => {
  const [selectedMatches, setSelectedMatches] = useState<Set<number>>(
    new Set(matches.map((_, index) => index))
  );

  const toggleMatch = (index: number) => {
    const newSelected = new Set(selectedMatches);
    if (newSelected.has(index)) {
      newSelected.delete(index);
    } else {
      newSelected.add(index);
    }
    setSelectedMatches(newSelected);
  };

  const handleConfirm = () => {
    const selectedResolutions = matches.filter((_, index) => 
      selectedMatches.has(index)
    );
    onConfirm(selectedResolutions);
    onClose();
  };

  const getConfidenceColor = (confidence: number): string => {
    if (confidence >= 90) return 'success';
    if (confidence >= 70) return 'warning';
    return 'danger';
  };

  const getMatchReasonLabel = (reason: string): string => {
    switch (reason) {
      case 'exact_name': return 'Exact Name Match';
      case 'bank_name': return 'Bank Name Match';
      case 'amount_date': return 'Amount & Date Match';
      case 'fuzzy': return 'Fuzzy Match';
      default: return 'Match';
    }
  };

  const formatCurrency = (amount: number): string => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD'
    }).format(amount);
  };

  return (
    <IonModal isOpen={isOpen} onDidDismiss={onClose}>
      <IonHeader>
        <IonToolbar>
          <IonTitle>Review Transaction Matches</IonTitle>
          <IonButtons slot="end">
            <IonButton onClick={onClose}>
              <IonIcon icon={close} />
            </IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      
      <IonContent>
        {/* Summary Card */}
        <IonCard>
          <IonCardHeader>
            <IonCardTitle>Match Summary</IonCardTitle>
          </IonCardHeader>
          <IonCardContent>
            <IonGrid>
              <IonRow>
                <IonCol>
                  <h3>{matches.length} Potential Matches</h3>
                </IonCol>
                <IonCol>
                  <h3>{selectedMatches.size} Selected</h3>
                </IonCol>
              </IonRow>
            </IonGrid>
          </IonCardContent>
        </IonCard>

        {/* Match List */}
        <IonList>
          <IonCardHeader>
            <IonCardTitle>Review Each Match</IonCardTitle>
            <IonNote>Uncheck any matches that look incorrect</IonNote>
          </IonCardHeader>
          
          {matches.map((match, index) => {
            const transaction = transactions[match.transactionIndex];
            if (!transaction) return null;

            return (
              <IonCard key={index}>
                <IonCardContent>
                  <IonItem lines="none">
                    <IonCheckbox
                      slot="start"
                      checked={selectedMatches.has(index)}
                      onIonChange={() => toggleMatch(index)}
                    />
                    <IonLabel>
                      <h2>Item: {match.itemId}</h2>
                      <p>Transaction: {transaction.description}</p>
                      <IonGrid>
                        <IonRow>
                          <IonCol size="6">
                            <IonNote>Date: {DateUtils.formatDateSafe(transaction.date)}</IonNote>
                          </IonCol>
                          <IonCol size="6">
                            <IonNote>Amount: {formatCurrency(transaction.amount)}</IonNote>
                          </IonCol>
                        </IonRow>
                      </IonGrid>
                    </IonLabel>
                    <IonBadge color={getConfidenceColor(match.confidence)}>
                      {match.confidence}%
                    </IonBadge>
                  </IonItem>
                  
                  <IonChip color={getConfidenceColor(match.confidence)}>
                    <IonLabel>{getMatchReasonLabel(match.matchReason)}</IonLabel>
                  </IonChip>

                  {/* Show discrepancies if any */}
                  {match.discrepancies && match.discrepancies.length > 0 && (
                    <div style={{ marginTop: '10px' }}>
                      <IonNote color="warning">
                        <IonIcon icon={alertCircle} /> Discrepancies found:
                      </IonNote>
                      {match.discrepancies.map((disc, dIndex) => (
                        <IonItem key={dIndex} lines="none">
                          <IonLabel>
                            <IonNote>
                              {disc.type}: Expected {disc.expected}, got {disc.actual} ({disc.variance})
                            </IonNote>
                            <p style={{ fontSize: '0.9em' }}>{disc.suggestion}</p>
                          </IonLabel>
                          <IonBadge slot="end" color={
                            disc.severity === 'high' ? 'danger' : 
                            disc.severity === 'medium' ? 'warning' : 'success'
                          }>
                            {disc.severity}
                          </IonBadge>
                        </IonItem>
                      ))}
                    </div>
                  )}
                </IonCardContent>
              </IonCard>
            );
          })}
          
          {matches.length === 0 && (
            <IonCard>
              <IonCardContent>
                <p>No matches found. Please review your transactions manually.</p>
              </IonCardContent>
            </IonCard>
          )}
        </IonList>
      </IonContent>

      {/* Footer with actions */}
      {matches.length > 0 && (
        <IonToolbar>
          <IonButtons slot="end">
            <IonButton fill="clear" onClick={onClose}>
              Cancel
            </IonButton>
            <IonButton 
              fill="solid" 
              onClick={handleConfirm}
              disabled={selectedMatches.size === 0}
            >
              <IonIcon icon={checkmark} slot="start" />
              Confirm {selectedMatches.size} Matches
            </IonButton>
          </IonButtons>
        </IonToolbar>
      )}
    </IonModal>
  );
};

export default TransactionMatcher;