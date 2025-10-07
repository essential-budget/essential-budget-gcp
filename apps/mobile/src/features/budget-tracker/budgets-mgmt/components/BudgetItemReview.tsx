import React, { useState } from 'react';
import {
  IonButton,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonItem,
  IonLabel,
  IonInput,
  IonSelect,
  IonSelectOption,
  IonBadge,
  IonIcon,
  IonText,
  IonChip,
  IonGrid,
  IonRow,
  IonCol
} from '@ionic/react';
import { trash, checkmarkCircle, alertCircle } from 'ionicons/icons';
import type { SuggestedBudgetItem } from '@/features/ai/transaction-analysis/services/TransactionAnalysisService';

interface BudgetItemReviewProps {
  suggestions: SuggestedBudgetItem[];
  onConfirm: (items: SuggestedBudgetItem[]) => void;
  onCancel: () => void;
}

export const BudgetItemReview: React.FC<BudgetItemReviewProps> = ({ 
  suggestions: initialSuggestions, 
  onConfirm,
  onCancel 
}) => {
  const [items, setItems] = useState<SuggestedBudgetItem[]>(initialSuggestions);

  const updateItem = (index: number, updates: Partial<SuggestedBudgetItem>) => {
    const newItems = [...items];
    newItems[index] = { ...newItems[index], ...updates };
    setItems(newItems);
  };

  const removeItem = (index: number) => {
    setItems(items.filter((_, i) => i !== index));
  };

  const getConfidenceColor = (confidence: number): string => {
    if (confidence >= 80) return 'success';
    if (confidence >= 60) return 'warning';
    return 'medium';
  };

  const getFrequencyLabel = (frequency: string): string => {
    const labels: Record<string, string> = {
      'once': 'One-time',
      'weekly': 'Weekly',
      'biweekly': 'Bi-weekly',
      'monthly': 'Monthly',
      'yearly': 'Yearly'
    };
    return labels[frequency] || frequency;
  };

  const totalIncome = items.filter(i => i.isIncome).reduce((sum, i) => sum + i.amount, 0);
  const totalExpenses = items.filter(i => !i.isIncome).reduce((sum, i) => sum + i.amount, 0);

  return (
    <>
      <IonCard>
        <IonCardHeader>
          <IonCardTitle>Review Your Budget Items</IonCardTitle>
        </IonCardHeader>
        <IonCardContent>
          <IonText>
            <p>AI has analyzed your transactions and found {items.length} budget items. 
               Review and customize the names below:</p>
          </IonText>

          <IonGrid className="ion-margin-top">
            <IonRow>
              <IonCol>
                <IonChip color="success">
                  <IonLabel>Income: ${totalIncome.toFixed(2)}/mo</IonLabel>
                </IonChip>
              </IonCol>
              <IonCol>
                <IonChip color="danger">
                  <IonLabel>Expenses: ${totalExpenses.toFixed(2)}/mo</IonLabel>
                </IonChip>
              </IonCol>
            </IonRow>
          </IonGrid>
        </IonCardContent>
      </IonCard>

      {items.map((item, index) => (
        <IonCard key={index}>
          <IonCardContent>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <IonChip color={item.isIncome ? 'success' : 'danger'}>
                {item.isIncome ? 'Income' : 'Expense'}
              </IonChip>
              <IonBadge color={getConfidenceColor(item.confidence)}>
                <IonIcon icon={checkmarkCircle} style={{ marginRight: '4px' }} />
                {item.confidence}% confidence
              </IonBadge>
            </div>

            <IonItem>
              <IonLabel position="floating">Display Name *</IonLabel>
              <IonInput
                value={item.name}
                onIonChange={(e) => updateItem(index, { name: e.detail.value || '' })}
                placeholder="e.g., Streaming Subscription"
              />
            </IonItem>

            <IonItem>
              <IonLabel>Bank Statement Name</IonLabel>
              <IonText slot="end" style={{ fontSize: '0.9em', color: 'var(--ion-color-medium)' }}>
                {item.bankStatementName}
              </IonText>
            </IonItem>

            <IonGrid>
              <IonRow>
                <IonCol size="6">
                  <IonItem>
                    <IonLabel>Amount</IonLabel>
                    <IonInput
                      type="number"
                      value={item.amount.toString()}
                      onIonChange={(e) => updateItem(index, { 
                        amount: parseFloat(e.detail.value || '0') 
                      })}
                      slot="end"
                      style={{ textAlign: 'right' }}
                    />
                  </IonItem>
                </IonCol>
                <IonCol size="6">
                  <IonItem>
                    <IonLabel>Frequency</IonLabel>
                    <IonSelect 
                      value={item.frequency}
                      onIonChange={(e) => updateItem(index, { frequency: e.detail.value })}
                      slot="end"
                    >
                      <IonSelectOption value="once">One-time</IonSelectOption>
                      <IonSelectOption value="weekly">Weekly</IonSelectOption>
                      <IonSelectOption value="biweekly">Bi-weekly</IonSelectOption>
                      <IonSelectOption value="monthly">Monthly</IonSelectOption>
                      <IonSelectOption value="yearly">Yearly</IonSelectOption>
                    </IonSelect>
                  </IonItem>
                </IonCol>
              </IonRow>
            </IonGrid>

            <IonItem>
              <IonLabel>Category</IonLabel>
              <IonInput
                value={item.category}
                onIonChange={(e) => updateItem(index, { category: e.detail.value || '' })}
                placeholder="e.g., Entertainment"
                slot="end"
                style={{ textAlign: 'right' }}
              />
            </IonItem>

            <IonItem>
              <IonLabel>Start Date</IonLabel>
              <IonInput
                type="date"
                value={item.startDate}
                onIonChange={(e) => updateItem(index, { startDate: e.detail.value || '' })}
                slot="end"
              />
            </IonItem>

            <IonButton
              fill="clear"
              color="danger"
              onClick={() => removeItem(index)}
              style={{ marginTop: '8px' }}
            >
              <IonIcon icon={trash} slot="start" />
              Remove Item
            </IonButton>
          </IonCardContent>
        </IonCard>
      ))}

      {items.length === 0 && (
        <IonCard>
          <IonCardContent>
            <IonText color="medium">
              <p style={{ textAlign: 'center' }}>
                <IonIcon icon={alertCircle} style={{ fontSize: '48px' }} />
              </p>
              <p style={{ textAlign: 'center' }}>
                No budget items to review. All items have been removed.
              </p>
            </IonText>
          </IonCardContent>
        </IonCard>
      )}

      <div className="ion-padding">
        <IonButton 
          expand="block" 
          onClick={() => onConfirm(items)}
          disabled={items.length === 0}
        >
          Create Budget with {items.length} Items
        </IonButton>
        <IonButton 
          expand="block" 
          fill="clear"
          onClick={onCancel}
        >
          Cancel
        </IonButton>
      </div>
    </>
  );
};